import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { DevUser } from '@shared/types'
import { getSessionToken, getSessionUserId, setSession } from '@/utils/api'
import { AuthProvider, useAuth } from './AuthContext'

// ---------------------------------------------------------------------------
// Dev login (#358). The picker used to be fed from DataContext's `users`, i.e.
// from `GET /api/data` — which needs a session and therefore 401s on the login
// screen, leaving the list empty. It now comes from the sessionless
// `/api/auth/dev/users`, and picking someone takes a real session.
// ---------------------------------------------------------------------------

// Dev login is gated on the app targeting a local backend; the module's default
// is the production host, which would switch it off in tests.
// Spread the real module rather than replace it: this mock only ever meant to
// point the base URL at a local server, and a hand-listed stub silently loses
// whatever the module gains next (it lost `clientHeaders`, #508).
jest.mock('@/constants/api', () => ({
  ...jest.requireActual('@/constants/api'),
  API_BASE_URL: 'http://127.0.0.1:8788',
  IS_PRODUCTION_API: false,
  apiUrl: (path: string) => `http://127.0.0.1:8788/api${path}`,
}))

const admin: DevUser = {
  id: 'u-admin',
  role: 'general_admin',
  isPlayer: false,
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.org',
}

const captain: DevUser = {
  id: 'u-captain',
  role: 'player',
  isPlayer: true,
  firstName: 'Bo',
  lastName: 'Martin',
  email: 'bo@example.org',
  clubName: 'Ping Club',
  captainOf: [3, 5],
}

const okResponse = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const errorResponse = (status: number, error: string) => ({
  ok: false,
  status,
  json: async () => ({ error }),
})

const mockFetch = jest.fn()

function render() {
  return renderHook(() => useAuth(), { wrapper: AuthProvider })
}

/** URLs of every request made so far, in order. */
const requestedUrls = () => mockFetch.mock.calls.map(([url]) => url as string)

beforeEach(async () => {
  // SecureStore is in-memory for the whole file (jest.setup.js): without this
  // a session written by one test is restored by the next one's first mount.
  await SecureStore.deleteItemAsync('pp-club-session')
  await AsyncStorage.removeItem('pp-club-user')
  mockFetch.mockReset()
  global.fetch = mockFetch as unknown as typeof fetch
})

afterEach(() => {
  // The token lives in a module holder shared across tests; a leftover value
  // would make the next mount think a user is signed in.
  setSession(null, null)
})

describe('AuthProvider — dev user list', () => {
  it('populates the picker from /api/auth/dev/users', async () => {
    mockFetch.mockResolvedValue(okResponse({ users: [admin, captain] }))

    const { result } = render()

    await waitFor(() => expect(result.current.availableUsers).toHaveLength(2))
    // Server order is kept as-is (administrators first), and the picker's two
    // distinguishing fields survive the round trip.
    expect(result.current.availableUsers.map((u) => u.id)).toEqual(['u-admin', 'u-captain'])
    expect(result.current.availableUsers[1].clubName).toBe('Ping Club')
    expect(result.current.availableUsers[1].captainOf).toEqual([3, 5])
  })

  it('asks the sessionless endpoint, never /api/data', async () => {
    mockFetch.mockResolvedValue(okResponse({ users: [admin] }))

    const { result } = render()

    await waitFor(() => expect(result.current.availableUsers).toHaveLength(1))
    expect(requestedUrls()).toContain('http://127.0.0.1:8788/api/auth/dev/users')
    expect(requestedUrls().some((url) => url.endsWith('/api/data'))).toBe(false)
  })

  it('leaves the picker empty when the backend has no dev login', async () => {
    // 404 is the normal answer without DEV_LOGIN_ENABLED, and must not throw.
    mockFetch.mockResolvedValue(errorResponse(404, 'not_found'))

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.availableUsers).toEqual([])
  })

  it('is not asked for when a session is restored', async () => {
    // A query over every member, for a list only the sign-in screen shows (#880).
    await SecureStore.setItemAsync('pp-club-session', 'stored-token')
    mockFetch.mockResolvedValue(okResponse({ user: captain }))

    const { result } = render()

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(requestedUrls().some((url) => url.endsWith('/dev/users'))).toBe(false)
  })
})

describe('AuthProvider — devLoginAs', () => {
  async function mounted() {
    mockFetch.mockResolvedValue(okResponse({ users: [admin, captain] }))
    const rendered = render()
    await waitFor(() => expect(rendered.result.current.availableUsers).toHaveLength(2))
    mockFetch.mockReset()
    return rendered
  }

  it('takes a real session and signs the user in', async () => {
    const { result } = await mounted()
    mockFetch.mockResolvedValue(okResponse({ token: 'dev-session', user: captain }))

    await act(async () => {
      await result.current.devLoginAs('u-captain')
    })

    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8788/api/auth/dev/login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ userId: 'u-captain' })

    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.user).toEqual(captain)
    expect(result.current.displayName).toBe('Bo Martin')
    // The token has to reach the module holder, or DataContext's fetch of
    // /api/data comes back 401 and every screen is empty (#138).
    expect(getSessionToken()).toBe('dev-session')
  })

  it('surfaces a rejection instead of signing anybody in', async () => {
    const { result } = await mounted()
    mockFetch.mockResolvedValue(errorResponse(403, 'no_account'))

    await act(async () => {
      await expect(result.current.devLoginAs('u-captain')).rejects.toMatchObject({
        status: 403,
        code: 'no_account',
      })
    })

    expect(result.current.isAuthenticated).toBe(false)
    expect(getSessionToken()).toBeNull()
  })

  it('restores the session on the next mount', async () => {
    const { result, unmount } = await mounted()
    mockFetch.mockResolvedValue(okResponse({ token: 'dev-session', user: captain }))
    await act(async () => {
      await result.current.devLoginAs('u-captain')
    })
    unmount()
    setSession(null, null)

    // Fresh launch: the stored token is validated through /api/auth/me, the
    // same path a real OTP session takes.
    mockFetch.mockReset()
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith('/api/auth/me')
        ? okResponse({ user: captain })
        : okResponse({ users: [admin, captain] }),
    )
    const second = render()

    await waitFor(() => expect(second.result.current.isAuthenticated).toBe(true))
    expect(second.result.current.user).toEqual(captain)
    expect(getSessionToken()).toBe('dev-session')
  })
})

// ---------------------------------------------------------------------------
// Restoring a session at cold start (#513)
//
// The restore path used to catch everything and treat it as a revocation. A
// gymnasium basement has no signal, so opening the app there deleted the
// session token — signing the member out of an app they could no longer sign
// into, since a new code arrives by e-mail — and, through DataContext's
// logout handler, took the offline cache down with it: the one thing that boot
// existed to read.
//
// Each case below fails the way the real thing does: a bare TypeError for no
// network, an ApiError with a status for an answer — of which only a 401 is a
// refusal of the session (#872, src/lib/sessionRefusal.ts).
// ---------------------------------------------------------------------------
const NETWORK_DOWN = new TypeError('Network request failed')

/** A stored session, plus the member it belongs to. */
async function signedInPreviously(user: DevUser = captain) {
  await SecureStore.setItemAsync('pp-club-session', 'stored-token')
  await AsyncStorage.setItem('pp-club-user', JSON.stringify(user))
}

describe('cold start with no network (#513)', () => {
  it('keeps the member signed in, from what was stored', async () => {
    await signedInPreviously()
    mockFetch.mockRejectedValue(NETWORK_DOWN)

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.user).toEqual(captain)
  })

  it('keeps the session token, which is what makes the next launch work', async () => {
    await signedInPreviously()
    mockFetch.mockRejectedValue(NETWORK_DOWN)

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(await SecureStore.getItemAsync('pp-club-session')).toBe('stored-token')
  })

  // The token holder going null is what DataContext reads as a logout, and a
  // logout is what empties the cache. It must not move here.
  it('never signals a logout, so the offline cache survives', async () => {
    await signedInPreviously()
    mockFetch.mockRejectedValue(NETWORK_DOWN)

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(getSessionToken()).toBe('stored-token')
  })

  // An install from before this change, or storage that refused to answer.
  // Nothing can be shown, but nothing is destroyed either.
  it('leaves the session alone when it has no stored member to fall back on', async () => {
    await SecureStore.setItemAsync('pp-club-session', 'stored-token')
    mockFetch.mockRejectedValue(NETWORK_DOWN)

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.isAuthenticated).toBe(false)
    expect(await SecureStore.getItemAsync('pp-club-session')).toBe('stored-token')
    expect(getSessionToken()).toBe('stored-token')
  })
})

describe('cold start against a refusal (#513)', () => {
  // The other half: a session the server has actually rejected still goes.
  // Keeping it would leave a member staring at stale data with no way back.
  it('drops a session the server refuses with 401', async () => {
    await signedInPreviously()
    mockFetch.mockResolvedValue(errorResponse(401, 'unauthorized'))

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.isAuthenticated).toBe(false)
    expect(await SecureStore.getItemAsync('pp-club-session')).toBeNull()
    expect(await AsyncStorage.getItem('pp-club-user')).toBeNull()
    // And this is a real logout, so DataContext is told to empty the cache.
    expect(getSessionToken()).toBeNull()
  })
})

describe('cold start against a server in trouble (#872)', () => {
  // A database past its quota answers 500 to everybody: it refuses nobody.
  // Neither does a 403 — /auth/me has no such answer, so it comes from in front
  // of the API.
  it.each([500, 503, 429, 403])('keeps the session and the member on %i', async (status) => {
    await signedInPreviously()
    mockFetch.mockResolvedValue(errorResponse(status, 'nope'))

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.user).toEqual(captain)
    expect(await SecureStore.getItemAsync('pp-club-session')).toBe('stored-token')
    expect(await AsyncStorage.getItem('pp-club-user')).not.toBeNull()
    // Never null, which DataContext would read as a sign-out.
    expect(getSessionToken()).toBe('stored-token')
  })

  it('leaves the session alone with no stored member to fall back on', async () => {
    await SecureStore.setItemAsync('pp-club-session', 'stored-token')
    mockFetch.mockResolvedValue(errorResponse(500, 'nope'))

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.isAuthenticated).toBe(false)
    expect(await SecureStore.getItemAsync('pp-club-session')).toBe('stored-token')
    expect(getSessionToken()).toBe('stored-token')
  })
})

describe('the stored member (#513)', () => {
  it('is written on sign-in, so the first offline launch has something to read', async () => {
    mockFetch.mockResolvedValue(okResponse({ token: 'new-session', user: captain }))

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.verifyCode('bo@example.org', '123456')
    })

    expect(JSON.parse((await AsyncStorage.getItem('pp-club-user'))!)).toEqual(captain)
  })

  it('is refreshed by a successful restore', async () => {
    await signedInPreviously(admin)
    mockFetch.mockResolvedValue(okResponse({ user: captain }))

    const { result } = render()
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    expect(JSON.parse((await AsyncStorage.getItem('pp-club-user'))!)).toEqual(captain)
  })

  it('is forgotten on sign-out', async () => {
    await signedInPreviously()
    mockFetch.mockResolvedValue(okResponse({ user: captain }))
    const { result } = render()
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))

    await act(async () => {
      await result.current.logout()
    })

    expect(await AsyncStorage.getItem('pp-club-user')).toBeNull()
  })

  // Garbage in storage must not take the boot down with it.
  it('is ignored when it cannot be read', async () => {
    await SecureStore.setItemAsync('pp-club-session', 'stored-token')
    await AsyncStorage.setItem('pp-club-user', 'not json')
    mockFetch.mockRejectedValue(NETWORK_DOWN)

    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.isAuthenticated).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Several profiles behind one address (#640)
// ---------------------------------------------------------------------------
describe('AuthProvider — switching profile', () => {
  const benjamin = { id: 'benjamin', role: 'player' as const, isPlayer: true, firstName: 'Benjamin', email: 'henaut@example.org' }
  const sacha = { id: 'sacha', role: 'player' as const, isPlayer: true, firstName: 'Sacha', email: 'henaut@example.org' }
  const profiles = [
    { id: 'benjamin', role: 'player', firstName: 'Benjamin', clubId: 'c1', clubName: 'PPA Rixheim' },
    { id: 'sacha', role: 'player', firstName: 'Sacha', clubId: 'c1', clubName: 'PPA Rixheim' },
  ]

  async function signedInAsBenjamin() {
    await SecureStore.setItemAsync('pp-club-session', 'tok-benjamin')
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/me')) return okResponse({ user: benjamin, profiles })
      if (url.endsWith('/auth/switch')) {
        const { userId } = JSON.parse(String(init?.body))
        return userId === 'sacha'
          ? okResponse({ token: 'tok-sacha', user: sacha, profiles })
          : errorResponse(403, 'not_allowed')
      }
      return okResponse({ users: [] })
    })
  }

  it('knows the other profiles from the restored session', async () => {
    await signedInAsBenjamin()
    const { result } = render()
    await waitFor(() => expect(result.current.user?.id).toBe('benjamin'))
    expect(result.current.profiles.map((p) => p.id)).toEqual(['benjamin', 'sacha'])
  })

  it('becomes the child — new token stored, member published, remembered for an offline boot', async () => {
    await signedInAsBenjamin()
    const { result } = render()
    await waitFor(() => expect(result.current.user?.id).toBe('benjamin'))
    await act(() => result.current.switchProfile('sacha'))
    expect(result.current.user?.id).toBe('sacha')
    expect(await SecureStore.getItemAsync('pp-club-session')).toBe('tok-sacha')
    // The holder DataContext keys its cache on (#509): token and member together.
    expect(getSessionToken()).toBe('tok-sacha')
    expect(getSessionUserId()).toBe('sacha')
    expect(JSON.parse((await AsyncStorage.getItem('pp-club-user'))!).id).toBe('sacha')
  })

  it('stays who it was when the server refuses', async () => {
    await signedInAsBenjamin()
    const { result } = render()
    await waitFor(() => expect(result.current.user?.id).toBe('benjamin'))
    await expect(result.current.switchProfile('stranger')).rejects.toMatchObject({ status: 403 })
    expect(result.current.user?.id).toBe('benjamin')
    expect(getSessionToken()).toBe('tok-benjamin')
  })
})
