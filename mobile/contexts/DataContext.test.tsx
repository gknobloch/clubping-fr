import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import { setSession } from '@/utils/api'
import { readCache, writeCache } from '@/utils/offlineCache'
import { DataProvider, useAppData } from './DataContext'

// ---------------------------------------------------------------------------
// Offline behaviour of DataProvider (#144, #147) plus the availability write
// path (#282/#319), which nothing covered on the client side.
// ---------------------------------------------------------------------------

/** The `GET /api/data` payload — every collection the provider stores. */
function payload(overrides: Record<string, unknown> = {}) {
  return {
    clubs: [],
    seasons: [],
    phases: [],
    divisions: [],
    groups: [],
    teams: [],
    players: [],
    matchDays: [],
    games: [],
    gameAvailabilities: [],
    gameSelections: [],
    users: [],
    ...overrides,
  }
}

const club = (id: string, name: string) => ({ id, name })

/** A promise whose settlement the test controls, to observe in-flight state. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const okResponse = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

// The cache is keyed to a member since #509, so these tests need one signed in
// before the provider mounts — otherwise there is nobody to attribute a cache
// entry to and nothing is ever written.
const MEMBER = 'u-member'

const mockFetch = jest.fn()

function render() {
  return renderHook(() => useAppData(), { wrapper: DataProvider })
}

beforeEach(async () => {
  await AsyncStorage.clear()
  setSession('session-token', MEMBER)
  mockFetch.mockReset()
  global.fetch = mockFetch as unknown as typeof fetch
})

afterEach(() => {
  // The session lives in a module holder shared across tests; a leftover value
  // would make the next provider mount think a user is signed in.
  setSession(null, null)
})

describe('DataProvider — cold start hydration', () => {
  it('renders cached data before the first fetch resolves', async () => {
    await writeCache(MEMBER, payload({ clubs: [club('c1', 'Ping Club')] }), '2026-01-15T10:00:00.000Z')
    const inflight = deferred<unknown>()
    mockFetch.mockReturnValue(inflight.promise)

    const { result } = render()

    // Cache first: usable content, flagged stale, while the network request is
    // still in the air.
    await waitFor(() => expect(result.current.clubs).toEqual([club('c1', 'Ping Club')]))
    expect(result.current.stale).toBe(true)
    expect(result.current.lastSyncedAt).toBe('2026-01-15T10:00:00.000Z')
    // No spinner over content we can already show: hydration succeeded, so the
    // in-flight fetch runs in 'background' mode and raises neither flag.
    expect(result.current.loading).toBe(false)
    expect(result.current.refreshing).toBe(false)

    await act(async () => {
      inflight.resolve(okResponse(payload({ clubs: [club('c1', 'Ping Club rénové')] })))
    })

    // The fetch then wins and the stale flag drops.
    await waitFor(() => expect(result.current.stale).toBe(false))
    expect(result.current.clubs).toEqual([club('c1', 'Ping Club rénové')])
  })

  it('keeps the full-screen loading flag when there is nothing to show', async () => {
    const inflight = deferred<unknown>()
    mockFetch.mockReturnValue(inflight.promise)

    const { result } = render()

    // The other half of the branch above: with no cache there is no content to
    // protect, so the initial fetch does own the full-screen spinner.
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(result.current.loading).toBe(true)

    await act(async () => {
      inflight.resolve(okResponse(payload({ clubs: [club('c1', 'Ping Club')] })))
    })

    expect(result.current.loading).toBe(false)
  })

  it('starts empty and not stale when nothing is cached', async () => {
    mockFetch.mockResolvedValue(okResponse(payload({ clubs: [club('c1', 'Ping Club')] })))

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.stale).toBe(false)
    expect(result.current.clubs).toEqual([club('c1', 'Ping Club')])
  })
})

describe('DataProvider — successful fetch', () => {
  it('clears stale, records the sync time and writes the cache', async () => {
    const body = payload({ clubs: [club('c1', 'Ping Club')] })
    mockFetch.mockResolvedValue(okResponse(body))

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.stale).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.lastSyncedAt).not.toBeNull()

    // Persisted for the next cold start, with the same timestamp the UI shows.
    await waitFor(async () => expect(await readCache(MEMBER)).not.toBeNull())
    expect(await readCache(MEMBER)).toEqual({
      data: body,
      lastSyncedAt: result.current.lastSyncedAt,
    })
  })

  it('treats a non-2xx response as a failure', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })

    const { result } = render()

    await waitFor(() => expect(result.current.error).toBe('HTTP 500'))
    expect(result.current.stale).toBe(true)
    // Nothing half-written: a rejected fetch must not poison the cache.
    expect(await readCache(MEMBER)).toBeNull()
  })
})

describe('DataProvider — fetch failure', () => {
  it('keeps the cached data on screen and flags it stale', async () => {
    const cached = payload({ clubs: [club('c1', 'Ping Club')] })
    await writeCache(MEMBER, cached, '2026-01-15T10:00:00.000Z')
    mockFetch.mockRejectedValue(new Error('Network request failed'))

    const { result } = render()

    await waitFor(() => expect(result.current.error).toBe('Network request failed'))
    expect(result.current.clubs).toEqual([club('c1', 'Ping Club')])
    expect(result.current.stale).toBe(true)
    // The cache is still there for the next launch — a failed fetch never
    // invalidates it.
    expect(await readCache(MEMBER)).toEqual({ data: cached, lastSyncedAt: '2026-01-15T10:00:00.000Z' })
    expect(result.current.lastSyncedAt).toBe('2026-01-15T10:00:00.000Z')
  })

  it('keeps previously fetched data when a later refresh fails', async () => {
    mockFetch.mockResolvedValueOnce(okResponse(payload({ clubs: [club('c1', 'Ping Club')] })))
    const { result } = render()
    await waitFor(() => expect(result.current.clubs).toHaveLength(1))
    const syncedAt = result.current.lastSyncedAt

    mockFetch.mockRejectedValueOnce(new Error('Network request failed'))
    await act(async () => {
      result.current.refresh()
    })

    await waitFor(() => expect(result.current.stale).toBe(true))
    expect(result.current.clubs).toEqual([club('c1', 'Ping Club')])
    // Still the time of the last *successful* sync, which is what the offline
    // banner reports.
    expect(result.current.lastSyncedAt).toBe(syncedAt)
  })
})

describe('DataProvider — logout', () => {
  it('drops the cache and resets state when the session token is cleared', async () => {
    mockFetch.mockResolvedValue(okResponse(payload({ clubs: [club('c1', 'Ping Club')] })))
    const { result } = render()
    await waitFor(() => expect(result.current.clubs).toHaveLength(1))
    expect(await readCache(MEMBER)).not.toBeNull()

    // Sign in, then out. Only the second transition is a logout; the first is
    // what makes it one.
    await act(async () => {
      setSession('session-token-2', MEMBER)
    })
    await waitFor(() => expect(result.current.clubs).toHaveLength(1))

    mockFetch.mockRejectedValue(new Error('Unauthorized'))
    await act(async () => {
      setSession(null, null)
    })

    // No trace of the previous user, on screen or on disk.
    await waitFor(() => expect(result.current.clubs).toEqual([]))
    expect(result.current.lastSyncedAt).toBeNull()
    await waitFor(async () => expect(await readCache(MEMBER)).toBeNull())
  })

  it('refetches when a user signs in', async () => {
    // Mounted signed out, which is what the login screen actually is — the
    // holder carries the member now, so "a session appeared" has to be a real
    // transition rather than the same value set twice.
    setSession(null, null)
    mockFetch.mockResolvedValue(okResponse(payload()))
    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))
    const initialCalls = mockFetch.mock.calls.length

    mockFetch.mockResolvedValue(okResponse(payload({ clubs: [club('c1', 'Ping Club')] })))
    await act(async () => {
      setSession('session-token', MEMBER)
    })

    await waitFor(() => expect(result.current.clubs).toHaveLength(1))
    expect(mockFetch.mock.calls.length).toBeGreaterThan(initialCalls)
  })
})

// #319 left "does availability still work on mobile?" unchecked. The API route
// is covered by functions/api/gameAvailability.test.ts; these fix the client
// half — the optimistic row keyed on (gameId, playerId), and the request.
describe('DataProvider — setAvailability', () => {
  async function mounted(initial = payload()) {
    mockFetch.mockResolvedValue(okResponse(initial))
    const rendered = render()
    await waitFor(() => expect(rendered.result.current.loading).toBe(false))
    mockFetch.mockClear()
    mockFetch.mockResolvedValue(okResponse({}))
    return rendered
  }

  it('adds an optimistic row and posts it', async () => {
    const { result } = await mounted()

    await act(async () => {
      await result.current.setAvailability('p1', 'g1', 'available')
    })

    expect(result.current.gameAvailabilities).toEqual([
      { playerId: 'p1', gameId: 'g1', status: 'available' },
    ])
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toContain('/api/game-availabilities/set')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      playerId: 'p1',
      gameId: 'g1',
      status: 'available',
    })
  })

  it('sends who answered, when it was not the player themselves', async () => {
    // `game_availabilities.overridden_by` is written on every upsert, so the
    // fourth argument is not decoration: without it a captain's answer is
    // stored as though the player had given it (#462).
    const { result } = await mounted()

    await act(async () => {
      await result.current.setAvailability('p1', 'g1', 'available', 'captain')
    })

    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      playerId: 'p1',
      gameId: 'g1',
      status: 'available',
      overriddenBy: 'captain',
    })
    expect(result.current.gameAvailabilities[0].overriddenBy).toBe('captain')
  })

  it('clears a previous override when the player answers for themselves', async () => {
    const { result } = await mounted(
      payload({
        gameAvailabilities: [
          { playerId: 'p1', gameId: 'g1', status: 'available', overriddenBy: 'captain' },
        ],
      }),
    )

    await act(async () => {
      await result.current.setAvailability('p1', 'g1', 'unavailable')
    })

    expect(result.current.gameAvailabilities[0].overriddenBy).toBeUndefined()
  })

  it('updates the existing row in place rather than duplicating it', async () => {
    const { result } = await mounted(
      payload({ gameAvailabilities: [{ playerId: 'p1', gameId: 'g1', status: 'available' }] }),
    )

    await act(async () => {
      await result.current.setAvailability('p1', 'g1', 'unavailable')
    })

    // One row, not two: since 0033 (#282) the pair is the identity, and the
    // API upserts on it — a duplicate here would desync on the next reload.
    expect(result.current.gameAvailabilities).toEqual([
      { playerId: 'p1', gameId: 'g1', status: 'unavailable' },
    ])
  })

  it('leaves other players and other games untouched', async () => {
    const others = [
      { playerId: 'p2', gameId: 'g1', status: 'available' as const },
      { playerId: 'p1', gameId: 'g2', status: 'available' as const },
    ]
    const { result } = await mounted(payload({ gameAvailabilities: others }))

    await act(async () => {
      await result.current.setAvailability('p1', 'g1', 'unavailable')
    })

    expect(result.current.gameAvailabilities).toEqual([
      ...others,
      { playerId: 'p1', gameId: 'g1', status: 'unavailable' },
    ])
  })

  it('removes the row and posts a clear when the answer is withdrawn', async () => {
    const { result } = await mounted(
      payload({
        gameAvailabilities: [
          { playerId: 'p1', gameId: 'g1', status: 'available' },
          { playerId: 'p2', gameId: 'g1', status: 'available' },
        ],
      }),
    )

    await act(async () => {
      await result.current.clearAvailability('p1', 'g1')
    })

    expect(result.current.gameAvailabilities).toEqual([
      { playerId: 'p2', gameId: 'g1', status: 'available' },
    ])
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toContain('/api/game-availabilities/clear')
    expect(JSON.parse(init.body)).toEqual({ playerId: 'p1', gameId: 'g1' })
  })

  // #884 — it used to show the answer, send nothing, and say nothing.
  it('says an answer given offline is not saved, and takes it back', async () => {
    mockFetch.mockRejectedValue(new Error('Network request failed'))
    const { result } = render()
    await waitFor(() => expect(result.current.stale).toBe(true))
    mockFetch.mockClear()

    await act(async () => {
      await result.current.setAvailability('p1', 'g1', 'available')
    })

    expect(result.current.gameAvailabilities).toEqual([])
    expect(result.current.saveFailures).toEqual([
      expect.objectContaining({ what: 'disponibilité', reason: 'Connexion indisponible.' }),
    ])
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

// #861 — awaited: nothing is claimed moved that the server did not take.
describe('DataProvider — moveGame', () => {
  const body = payload({
    matchDays: [{ id: 'md1', groupId: 'g', number: 6, date: '2026-05-22' }],
    games: [
      { id: 'g1', matchDayId: 'md1', homeTeamId: 't1', awayTeamId: 't2', date: '2026-05-22' },
      { id: 'g2', matchDayId: 'md1', homeTeamId: 't3', awayTeamId: 't4', date: '2027-05-23' },
    ],
  })

  async function ready() {
    mockFetch.mockResolvedValue(okResponse(body))
    const { result } = render()
    await waitFor(() => expect(result.current.games).toHaveLength(2))
    return result
  }

  it('writes the slot, then the journée follows its matches', async () => {
    const result = await ready()
    let refusal: string | null = 'unset'
    await act(async () => {
      refusal = await result.current.moveGame('g1', { date: '2027-05-22', time: '20h00' })
    })

    expect(refusal).toBeNull()
    const [url, init] = mockFetch.mock.calls.at(-1)!
    expect(url).toMatch(/\/games\/g1$/)
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ date: '2027-05-22', time: '20h00' })
    expect(result.current.games[0]).toMatchObject({ date: '2027-05-22', time: '20h00', source: 'manual' })
    expect(result.current.matchDays[0].date).toBe('2027-05-22')
  })

  it('swaps the sides, the result with them, and marks no slot as set by hand', async () => {
    const result = await ready()
    await act(async () => { await result.current.setGameScore('g1', { home: 9, away: 5 }) })
    await act(async () => { await result.current.moveGame('g1', { homeTeamId: 't2', awayTeamId: 't1' }) })
    expect(result.current.games[0]).toMatchObject({ homeTeamId: 't2', awayTeamId: 't1', homeScore: 5, awayScore: 9 })
    expect(result.current.games[0].source).not.toBe('manual')
  })

  it.each([
    ['the server refuses', () => mockFetch.mockResolvedValue({ ok: false, status: 403, json: async () => ({}) })],
    ['there is no network', () => mockFetch.mockRejectedValue(new TypeError('Network request failed'))],
  ])('changes nothing when %s', async (_, fail) => {
    const result = await ready()
    fail()
    let refusal: string | null = null
    await act(async () => { refusal = await result.current.moveGame('g1', { date: '2027-05-22' }) })
    expect(refusal).toBeTruthy()
    expect(result.current.games[0].date).toBe('2026-05-22')
  })
})

// #884 — a change shown on screen and never saved, without a word.
describe('DataProvider — a change that does not land', () => {
  const answer = (status: string) => ({ playerId: 'p1', gameId: 'g1', status })
  const refused = (status: number, body: unknown = {}) => ({ ok: false, status, json: async () => body })
  /** With or without the reader's scope (#889). */
  const isData = (url: string) => /\/data(\?|$)/.test(url)
  /** `/data` answers `data`; everything else, `write`. */
  function server(data: () => unknown, write: () => unknown) {
    mockFetch.mockImplementation(async (url: string) => (isData(url) ? okResponse(data()) : write()))
  }
  const writes = () => mockFetch.mock.calls.filter(([url]) => !isData(String(url)))
  async function ready() {
    const { result } = render()
    await waitFor(() => expect(result.current.stale).toBe(false))
    await waitFor(() => expect(result.current.loading).toBe(false))
    return result
  }

  it('goes back to the saved answer, then sends it again when asked', async () => {
    let up = false
    server(() => payload({ gameAvailabilities: [answer('unavailable')] }),
      () => { if (!up) throw new TypeError('Network request failed'); return okResponse({}) })
    const result = await ready()
    await act(async () => { await result.current.setAvailability('p1', 'g1', 'available') })
    expect(result.current.gameAvailabilities).toEqual([answer('unavailable')])
    expect(result.current.saveFailures).toHaveLength(1)

    up = true
    await act(async () => { await result.current.retrySaves() })
    expect(result.current.gameAvailabilities[0].status).toBe('available')
    expect(result.current.saveFailures).toEqual([])
    expect(writes()).toHaveLength(2)
  })

  it('never sends a line-up again over one somebody has changed since', async () => {
    let held = [{ teamId: 't1', gameId: 'g1', playerIds: ['a', 'b'] }]
    server(() => payload({ gameSelections: held }), () => refused(503))
    const result = await ready()
    await act(async () => { await result.current.setGameSelection('t1', 'g1', ['a', 'c']) })
    expect(result.current.saveFailures[0]).toMatchObject({ what: 'composition', reason: 'Le serveur ne répond pas.' })

    held = [{ teamId: 't1', gameId: 'g1', playerIds: ['d', 'e'] }]
    await act(async () => { await result.current.retrySaves() })
    expect(result.current.gameSelections[0].playerIds).toEqual(['d', 'e'])
    expect(result.current.saveFailures).toEqual([
      expect.objectContaining({ reason: 'Modifié entre-temps : vérifiez avant de refaire ce changement.', retry: null }),
    ])
    expect(writes()).toHaveLength(1)
  })

  it('forgets a failure the server turns out to hold', async () => {
    let held = [answer('unavailable')]
    server(() => payload({ gameAvailabilities: held }), () => { throw new TypeError('timeout') })
    const result = await ready()
    await act(async () => { await result.current.setAvailability('p1', 'g1', 'available') })
    held = [answer('available')]
    await act(async () => { result.current.refresh() })
    await waitFor(() => expect(result.current.saveFailures).toEqual([]))
    expect(result.current.gameAvailabilities[0].status).toBe('available')
  })

  it('says why the server refused, and does not offer to insist', async () => {
    server(() => payload(), () => refused(403, { error: 'not_allowed' }))
    const result = await ready()
    await act(async () => { await result.current.setAvailability('p1', 'g1', 'available') })
    expect(result.current.saveFailures).toEqual([
      expect.objectContaining({ reason: 'Vous n’avez pas le droit de faire cette modification.', retry: null }),
    ])
    act(() => result.current.dismissSaveFailures())
    expect(result.current.saveFailures).toEqual([])
  })

  it('shows the result imported meanwhile, and says so', async () => {
    server(() => payload({ games: [{ id: 'g1', matchDayId: 'm', homeTeamId: 't1', awayTeamId: 't2' }] }),
      () => refused(409, { error: 'score_imported', homeScore: 9, awayScore: 5, scoreImported: true }))
    const result = await ready()
    await act(async () => { await result.current.setGameScore('g1', { home: 8, away: 6 }) })
    expect(result.current.games[0]).toMatchObject({ homeScore: 9, awayScore: 5, scoreImported: true })
    expect(result.current.saveFailures[0].reason).toBe('Le résultat officiel a été importé entre-temps.')
  })

  // The cache is on screen before the first fetch is back: an answer given then
  // was never sent, and the fetch put the old one back over it.
  it('keeps and sends an answer given before the first fetch is back', async () => {
    await writeCache(MEMBER, payload(), '2026-09-01T10:00:00.000Z')
    const first = deferred<unknown>()
    mockFetch.mockImplementation(async (url: string) => (isData(url) ? first.promise : okResponse({})))
    const { result } = render()
    await waitFor(() => expect(result.current.stale).toBe(true))
    await act(async () => { await result.current.setAvailability('p1', 'g1', 'available') })
    expect(writes()).toHaveLength(0)
    await act(async () => { first.resolve(okResponse(payload())) })
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(result.current.gameAvailabilities[0].status).toBe('available')
    expect(result.current.saveFailures).toEqual([])
  })

  it('sends two answers to the same question in the order given', async () => {
    const slow = deferred<unknown>()
    let sent = 0
    server(() => payload(), () => (sent++ === 0 ? slow.promise : okResponse({})))
    const result = await ready()
    await act(async () => {
      void result.current.setAvailability('p1', 'g1', 'available')
      void result.current.setAvailability('p1', 'g1', 'unavailable')
    })
    expect(writes()).toHaveLength(1)
    expect(result.current.gameAvailabilities[0].status).toBe('unavailable')
    await act(async () => { slow.resolve(okResponse({})) })
    await waitFor(() => expect(writes()).toHaveLength(2))
    expect(JSON.parse(writes()[1][1].body).status).toBe('unavailable')
  })

  it('leaves nothing of it to the next member', async () => {
    server(() => payload(), () => { throw new TypeError('Network request failed') })
    const result = await ready()
    await act(async () => { await result.current.setAvailability('p1', 'g1', 'available') })
    expect(result.current.saveFailures).toHaveLength(1)
    await act(async () => { setSession('other-token', 'u-other') })
    expect(result.current.saveFailures).toEqual([])
  })
})
