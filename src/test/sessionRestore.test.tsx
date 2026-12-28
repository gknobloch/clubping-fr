import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { DataProvider, useAppData } from '@/contexts/DataContext'
import { mockClubs } from '@/mock/data'

// ---------------------------------------------------------------------------
// The whole chain at startup, web side (#872) — the counterpart of the app's
// mobile/__tests__/offline-cold-start.test.tsx.
//
// AuthContext decides whether the session stands; DataContext empties its cache
// when nobody is signed in. Each has its own suite, with the other mocked, and
// neither could see that a boot emptied the cache before the session had been
// restored. So both providers are real here.
// ---------------------------------------------------------------------------
const SESSION_KEY = 'pp-club-session'
const USER_KEY = 'pp-club-user'
const CACHE_KEY = 'pp-club-data-cache'

const member = { id: 'u1', role: 'player', isPlayer: true, firstName: 'Bo', lastName: 'Martin' }

const cachedData = {
  seasons: [], phases: [], divisions: [], clubs: [mockClubs[0]], groups: [], teams: [],
  players: [], playerPhasePoints: [], matchDays: [], games: [],
  gameAvailabilities: [], gameSelections: [], users: [],
}

function Probe() {
  const { isAuthenticated, loading } = useAuth()
  const { clubs, staleSince } = useAppData()
  return <p>{`loading:${loading} auth:${isAuthenticated} clubs:${clubs.length} stale:${!!staleSince}`}</p>
}

/** Mounted the way App.tsx does: AuthProvider outside DataProvider. */
const mount = () =>
  render(
    <AuthProvider>
      <DataProvider>
        <Probe />
      </DataProvider>
    </AuthProvider>,
  )

/** Every /api call answers this status, as when the database refuses queries. */
const answering = (status: number) =>
  vi.fn(async () => ({ ok: false, status, json: async () => ({ error: 'nope' }) }))

beforeEach(() => {
  const map = new Map<string, string>()
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
    },
  })
  window.localStorage.setItem(SESSION_KEY, 'stored-token')
  window.localStorage.setItem(USER_KEY, JSON.stringify(member))
  window.localStorage.setItem(
    CACHE_KEY,
    JSON.stringify({ version: 1, userId: member.id, fetchedAt: '2026-12-26T18:00:00.000Z', data: cachedData }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'localStorage')
})

describe('opening the app when the server cannot answer (#872)', () => {
  it.each([
    ['a 500', () => answering(500)],
    ['a 429', () => answering(429)],
    ['no network', () => vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))],
  ])('keeps the member, their session and their cached data on %s', async (_, fetchMock) => {
    vi.stubGlobal('fetch', fetchMock())

    mount()

    await waitFor(() =>
      expect(screen.getByText('loading:false auth:true clubs:1 stale:true')).toBeInTheDocument(),
    )
    expect(window.localStorage.getItem(SESSION_KEY)).toBe('stored-token')
    expect(window.localStorage.getItem(USER_KEY)).not.toBeNull()
    expect(window.localStorage.getItem(CACHE_KEY)).not.toBeNull()
  })
})

describe('opening the app against a revoked session (#872)', () => {
  // Clubs share phones: a session that is really over takes its data with it.
  it('signs the member out and empties the cache', async () => {
    vi.stubGlobal('fetch', answering(401))

    mount()

    await waitFor(() => expect(window.localStorage.getItem(SESSION_KEY)).toBeNull())
    expect(window.localStorage.getItem(USER_KEY)).toBeNull()
    await waitFor(() => expect(window.localStorage.getItem(CACHE_KEY)).toBeNull())
  })
})
