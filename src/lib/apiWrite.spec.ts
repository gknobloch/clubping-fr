import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { api, forgetFailedSaves, retryFailedSaves, saveTargets, useFailedSaves } from './apiWrite'

const patch = (body: object) => ({ method: 'PATCH', body: JSON.stringify(body) })
const post = (body: object) => ({ method: 'POST', body: JSON.stringify(body) })
const answer = (status: number, body: object = {}) => async () => new Response(JSON.stringify(body), { status })
const failed = () => renderHook(() => useFailedSaves()).result

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => {
  forgetFailedSaves()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('api', () => {
  it('keeps what did not land, and says nothing of what did', async () => {
    const list = failed()
    vi.stubGlobal('fetch', vi.fn(answer(200)))
    await api('/teams/t1', patch({ captainId: 'a' }))
    expect(list.current).toEqual([])
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(await api('/teams/t1', patch({ captainId: 'a' }))).toBeUndefined()
    await waitFor(() => expect(list.current).toMatchObject([{ what: 'équipe', reason: 'Connexion indisponible.', retryable: true }]))
  })

  it('leaves the answer to the caller to read', async () => {
    vi.stubGlobal('fetch', vi.fn(answer(409, { error: 'lineup_imported', playerIds: ['a'] })))
    const list = failed()
    const res = await api('/game-selections/set', post({ gameId: 'g', teamId: 't', playerIds: [] }))
    expect(await res!.json()).toMatchObject({ playerIds: ['a'] })
    await waitFor(() => expect(list.current).toMatchObject([{ what: 'composition', retryable: false }]))
  })

  it('says nothing of a write nobody asked for, nor to another session', async () => {
    const list = failed()
    vi.stubGlobal('fetch', vi.fn(answer(500)))
    await api('/games/g/score', post({}), { quiet: true })
    vi.stubGlobal('fetch', vi.fn(async () => {
      window.localStorage.setItem('pp-club-session', 'another')
      return new Response('', { status: 500 })
    }))
    await api('/teams/t1', patch({ captainId: 'a' }))
    expect(list.current).toEqual([])
  })
})

it('forgets a write that fails after a newer one of the same thing', async () => {
  const list = failed()
  let fail: (error: Error) => void = () => {}
  vi.stubGlobal('fetch', vi.fn(() => new Promise((_, reject) => { fail = reject })))
  const slow = api('/teams/t1', patch({ captainId: 'a' }))
  vi.stubGlobal('fetch', vi.fn(answer(200)))
  await api('/teams/t1', patch({ captainId: 'b' }))
  fail(new TypeError('Failed to fetch'))
  await slow
  expect(list.current).toEqual([])
})

describe('retryFailedSaves', () => {
  it('sends them again in order, a refusal that hung on the first included', async () => {
    const list = failed()
    vi.stubGlobal('fetch', vi.fn(answer(503)))
    await api('/clubs', post({ id: 'c1' }))
    vi.stubGlobal('fetch', vi.fn(answer(404)))
    await api('/clubs/c1/channels', post({ id: 'ch1' }))
    await waitFor(() => expect(list.current).toHaveLength(2))
    const fetch = vi.fn(answer(200))
    vi.stubGlobal('fetch', fetch)
    expect(await retryFailedSaves()).toBe(2)
    expect(fetch.mock.calls.map(([url]: unknown[]) => url)).toEqual(['/api/clubs', '/api/clubs/c1/channels'])
    await waitFor(() => expect(list.current).toEqual([]))
  })

  it('never sends an older change over a newer one', async () => {
    const list = failed()
    vi.stubGlobal('fetch', vi.fn(answer(503)))
    await api('/game-selections/set', post({ gameId: 'g1', teamId: 't1', playerIds: ['a'] }))
    await api('/teams/batch', post({ updates: [{ id: 't1', playerIds: ['a'] }, { id: 't2', playerIds: ['b'] }] }))
    await waitFor(() => expect(list.current).toHaveLength(2))
    vi.stubGlobal('fetch', vi.fn(answer(200)))
    // The same line-up through the other route, and half of the batch.
    await api('/game-selections/batch', post({ updates: [{ gameId: 'g1', teamId: 't1', playerIds: ['b'] }] }))
    await api('/teams/t1', patch({ playerIds: ['c'], captainId: 'c' }))
    await waitFor(() => expect(list.current).toMatchObject([{ what: 'équipe', retryable: false, reason: expect.stringMatching(/Modifié entre-temps/) }]))
    const fetch = vi.fn(answer(200))
    vi.stubGlobal('fetch', fetch)
    expect(await retryFailedSaves()).toBe(0)
    expect(fetch).not.toHaveBeenCalled()
  })
})

it('saveTargets tells two answers, two fields and two rows apart', () => {
  const same = (a: [string, object], b: [string, object]) =>
    expect(saveTargets(a[0], a[1])).toEqual(saveTargets(b[0], b[1]))
  same(['/game-availabilities/set', post({ gameId: 'g', playerId: 'p', status: 'available' })],
    ['/game-availabilities/clear', post({ playerId: 'p', gameId: 'g' })])
  expect(saveTargets('/training-availabilities/set', post({ trainingId: 't', date: '2026-10-01', playerId: 'p' })))
    .not.toEqual(saveTargets('/training-availabilities/set', post({ trainingId: 't', date: '2026-10-08', playerId: 'p' })))
  expect(saveTargets('/teams/t1', patch({ captainId: 'a' }))).toEqual(['/teams/t1#captainId'])
  expect(saveTargets('/clubs/c1', { method: 'DELETE' })).toEqual(['/clubs/c1'])
})
