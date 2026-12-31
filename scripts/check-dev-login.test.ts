import { describe, expect, it } from 'vitest'
import { complaint, openDeployments } from './check-dev-login.mjs'

// Before real names reach the dev database, every preview online must ask for
// the password (#909) — the ones built before it existed read the same rows.
const deployment = (id: string, status = 'success') => ({
  id, url: `https://${id}.example.test`, latest_stage: { status }, deployment_trigger: { metadata: { branch: `pr-${id}` } },
})
const answering = (byId: Record<string, number>) => (async (url: string) => {
  const status = byId[/https:\/\/(\w+)\./.exec(url)![1]]
  if (!status) throw new Error('refused')
  return { status }
}) as unknown as typeof fetch

describe('check-dev-login', () => {
  it('passes a preview that asks, and one with no dev login', async () => {
    const pages = { list: async (env: string) => (env === 'preview' ? [deployment('a'), deployment('b')] : []) }
    expect(await openDeployments(pages, answering({ a: 401, b: 404 }))).toEqual({ count: 2, open: [] })
  })

  it('names one that lists members, whichever environment it is in', async () => {
    const pages = { list: async (env: string) => (env === 'preview' ? [deployment('a')] : [deployment('old')]) }
    const { open } = await openDeployments(pages, answering({ a: 401, old: 200 }))
    expect(open).toEqual([{ id: 'old', url: 'https://old.example.test', branch: 'pr-old', wrong: 'lists every member without a password' }])
  })

  it('does not take silence or an error for a password', async () => {
    expect(await complaint('https://a.example.test', answering({ a: 500 }))).toBe('answered 500')
    expect(await complaint('https://gone.example.test', answering({}))).toMatch(/could not be asked/)
  })

  it('leaves out a build that never went online', async () => {
    const pages = { list: async (env: string) => (env === 'preview' ? [deployment('broken', 'failure')] : []) }
    expect(await openDeployments(pages, answering({ broken: 200 }))).toEqual({ count: 0, open: [] })
  })
})
