import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAFUNKER, fetchTextFromBrowser } from './ffttClient'

// #883 — bringing a club in asks dafunker for a hundred pages: a few at a time,
// and one it drops is asked again rather than read as « nothing published ».
describe('fetchTextFromBrowser', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    DAFUNKER.retryAfter = [700, 2500]
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    DAFUNKER.retryAfter = []
  })
  const answers = (...replies: (Response | Error)[]) => {
    const fetch = vi.fn(async () => {
      const reply = replies.length > 1 ? replies.shift()! : replies[0]
      if (reply instanceof Error) throw reply
      return reply.clone()
    })
    vi.stubGlobal('fetch', fetch)
    return fetch
  }
  const read = async () => {
    const text = fetchTextFromBrowser('https://example.invalid/')
    await vi.runAllTimersAsync()
    return text
  }

  it('asks again when the server is overloaded or drops the connection', async () => {
    const fetch = answers(new Response('', { status: 503 }), new TypeError('Failed to fetch'), new Response('<liste/>'))
    expect(await read()).toBe('<liste/>')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('gives up after three tries, and at once on a page that is not there', async () => {
    const down = answers(new Response('', { status: 429 }))
    expect(await read()).toBeNull()
    expect(down).toHaveBeenCalledTimes(3)
    const missing = answers(new Response('', { status: 404 }))
    expect(await read()).toBeNull()
    expect(missing).toHaveBeenCalledTimes(1)
  })

  it('never has more than four under way, a page waiting to be retried included', async () => {
    let under = 0, most = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      most = Math.max(most, ++under)
      await new Promise((r) => setTimeout(r, 100))
      under--
      return new Response(url)
    }))
    const all = Promise.all(Array.from({ length: 15 }, (_, i) => fetchTextFromBrowser(String(i))))
    await vi.runAllTimersAsync()
    expect(await all).toHaveLength(15)
    expect(most).toBe(4)
  })
})
