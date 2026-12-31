import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { AuthProvider, useAuth } from './AuthContext'

// ---------------------------------------------------------------------------
// Session restore (#370)
//
// The session used to live in localStorage alone. Safari deletes that after
// 7 days without a first-party visit, so members came back to a login screen
// with a session that still had weeks to run. The API now also sets an
// HttpOnly cookie, and these pin what the client does with it — a cookie the
// client never consults would fix nothing.
// ---------------------------------------------------------------------------
const SESSION_KEY = 'pp-club-session'

// happy-dom 20 ships no localStorage, which is why AuthContext wraps every
// access in a try/catch. Tests that care about the stored token need a real
// one; `useStorage(false)` takes it away again, which is both this
// environment's default and what a Safari private tab looks like.
function useStorage(available: boolean) {
  if (!available) {
    Reflect.deleteProperty(window, 'localStorage')
    return
  }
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
}

const member = {
  id: 'u1',
  role: 'player' as const,
  isPlayer: true,
  firstName: 'Bo',
  lastName: 'Martin',
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const unauthorized = { ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) }

const mockFetch = vi.fn()

/** Requests made so far, as [url, init] pairs. */
const callTo = (path: string) =>
  mockFetch.mock.calls.find(([url]) => String(url).includes(path)) as [string, RequestInit] | undefined

function render() {
  return renderHook(() => useAuth(), { wrapper: AuthProvider })
}

beforeEach(() => {
  useStorage(true)
  mockFetch.mockReset()
  // The picker's list is fetched once nobody is signed in when dev login is on,
  // which it is in a test build; answer it so it never reaches the assertions below.
  mockFetch.mockImplementation(async (url: string) =>
    String(url).includes('/auth/dev/users') ? ok({ users: [] }) : unauthorized,
  )
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  useStorage(false)
})

describe('restoring a session', () => {
  it('signs in from the cookie when localStorage has been wiped', async () => {
    // Safari's 7-day cap in one line: no stored token, cookie still good.
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me') ? ok({ user: member }) : ok({ users: [] }),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.user).toEqual(member)
    // Nothing to send: the browser attaches the cookie itself.
    expect(result.current.token).toBeNull()
    expect(callTo('/auth/me')?.[1]?.headers).toEqual({})
  })

  it('still prefers a stored token when there is one', async () => {
    window.localStorage.setItem(SESSION_KEY, 'stored-token')
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me') ? ok({ user: member }) : ok({ users: [] }),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    expect(result.current.token).toBe('stored-token')
    expect(callTo('/auth/me')?.[1]?.headers).toEqual({ Authorization: 'Bearer stored-token' })
  })

  it('falls back to the cookie when the stored token is stale', async () => {
    window.localStorage.setItem(SESSION_KEY, 'revoked-token')
    let seen = 0
    mockFetch.mockImplementation(async (url: string) => {
      if (!String(url).includes('/auth/me')) return ok({ users: [] })
      // First call carries the dead token; the retry carries nothing but the
      // cookie, which is still valid.
      return ++seen === 1 ? unauthorized : ok({ user: member })
    })

    const { result } = render()

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull()
    expect(result.current.token).toBeNull()
  })

  it('signs in from the cookie even when storage is unavailable', async () => {
    // A Safari private tab, or any browser that refuses storage: before the
    // cookie there was no way to stay signed in at all.
    useStorage(false)
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me') ? ok({ user: member }) : ok({ users: [] }),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
  })

  it('shows no user when neither credential works', async () => {
    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Offline restore (#387)
//
// A sports hall is usually a basement. Every /auth/me above fails there, and
// the client used to read that as "signed out" — it dropped the token and
// showed the login form, which also put the offline data cache, keyed to the
// member, out of reach. Unreachable and rejected are now told apart.
// ---------------------------------------------------------------------------
describe('restoring a session with no network', () => {
  const USER_KEY = 'pp-club-user'
  // What `fetch` throws when the network is down: no status anywhere on it.
  const offline = () => Promise.reject(new TypeError('Failed to fetch'))

  function signedInPreviously() {
    window.localStorage.setItem(SESSION_KEY, 'good-token')
    window.localStorage.setItem(USER_KEY, JSON.stringify(member))
  }

  it('keeps the member signed in when the server cannot be reached', async () => {
    signedInPreviously()
    mockFetch.mockImplementation((url: string) =>
      String(url).includes('/auth/me') ? offline() : Promise.resolve(ok({ users: [] })),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.user).toEqual(member)
    // The token survives, so the next call once there is signal is authorised.
    expect(window.localStorage.getItem(SESSION_KEY)).toBe('good-token')
  })

  // The distinction this all rests on: a 401 is the server saying no, and must
  // still sign the member out however weak the signal was.
  it('still signs out when the server rejects the token', async () => {
    signedInPreviously()

    const { result } = render() // default mock answers 401 everywhere

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
    expect(window.localStorage.getItem(SESSION_KEY)).toBeNull()
    expect(window.localStorage.getItem(USER_KEY)).toBeNull()
  })

  // #872 — a database past its quota answers 500 to everybody. That is a server
  // in trouble, not a session it refuses. 403 is not a refusal of the session
  // either: /auth/me has no such answer, so one comes from in front of the API.
  it.each([500, 503, 429, 403])('keeps the session when the server answers %i', async (status) => {
    signedInPreviously()
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me')
        ? { ok: false, status, json: async () => ({ error: 'nope' }) }
        : ok({ users: [] }),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toEqual(member)
    expect(result.current.token).toBe('good-token')
    expect(window.localStorage.getItem(SESSION_KEY)).toBe('good-token')
    expect(JSON.parse(window.localStorage.getItem(USER_KEY)!)).toEqual(member)
  })

  it.each([
    ['no network', offline],
    ['a 500', async () => ({ ok: false, status: 500, json: async () => null })],
  ])('keeps the token on %s even with no member to show', async (_, answer) => {
    window.localStorage.setItem(SESSION_KEY, 'good-token')
    mockFetch.mockImplementation((url: string) =>
      String(url).includes('/auth/me') ? answer() : Promise.resolve(ok({ users: [] })),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
    expect(window.localStorage.getItem(SESSION_KEY)).toBe('good-token')
  })

  it('keeps a cookie session when the server answers 500', async () => {
    window.localStorage.setItem(USER_KEY, JSON.stringify(member))
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me') ? { ok: false, status: 500, json: async () => null } : ok({ users: [] }),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toEqual(member)
    expect(window.localStorage.getItem(USER_KEY)).not.toBeNull()
  })

  it('restores a cookie session offline, which has no token to remember', async () => {
    window.localStorage.setItem(USER_KEY, JSON.stringify(member))
    mockFetch.mockImplementation((url: string) =>
      String(url).includes('/auth/me') ? offline() : Promise.resolve(ok({ users: [] })),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toEqual(member)
    expect(result.current.token).toBeNull()
  })

  it('shows the login form offline when nobody was signed in here before', async () => {
    mockFetch.mockImplementation((url: string) =>
      String(url).includes('/auth/me') ? offline() : Promise.resolve(ok({ users: [] })),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
  })

  it('remembers the member on a successful restore, ready for the next boot', async () => {
    window.localStorage.setItem(SESSION_KEY, 'good-token')
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me') ? ok({ user: member }) : ok({ users: [] }),
    )

    const { result } = render()

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    expect(JSON.parse(window.localStorage.getItem(USER_KEY)!)).toEqual(member)
  })
})

describe('logging out', () => {
  it('calls the API even with no token to send, so the cookie is cleared', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me') ? ok({ user: member }) : ok({ users: [] }),
    )
    const { result } = render()
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    mockFetch.mockClear()

    act(() => {
      result.current.logout()
    })

    // Skipping the request would leave the cookie in place — and the next
    // reload would sign the member straight back in.
    const [url, init] = callTo('/auth/logout') ?? []
    expect(url).toBeTruthy()
    expect(init?.method).toBe('POST')
    expect(result.current.isAuthenticated).toBe(false)
  })

  it('says nothing to the API when nobody was signed in', async () => {
    // DataContext calls logout() on any 401, including the ones the login page
    // itself makes — telling the server to end a session that never began just
    // answers 401 back.
    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))
    mockFetch.mockClear()

    act(() => {
      result.current.logout()
    })

    expect(callTo('/auth/logout')).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// Several profiles behind one address (#640)
// ---------------------------------------------------------------------------
describe('switching profile', () => {
  const benjamin = { ...member, id: 'benjamin', firstName: 'Benjamin', lastName: 'Henaut' }
  const sacha = { ...member, id: 'sacha', firstName: 'Sacha', lastName: 'Henaut' }
  const profiles = [
    { id: 'benjamin', role: 'player', firstName: 'Benjamin', clubId: 'c1', clubName: 'PPA Rixheim' },
    { id: 'sacha', role: 'player', firstName: 'Sacha', clubId: 'c1', clubName: 'PPA Rixheim' },
  ]

  function signedInAsBenjamin() {
    window.localStorage.setItem(SESSION_KEY, 'tok-benjamin')
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/auth/me')) return ok({ user: benjamin, profiles })
      if (String(url).includes('/auth/switch')) {
        const { userId } = JSON.parse(String(init?.body))
        return userId === 'sacha'
          ? ok({ token: 'tok-sacha', user: sacha, profiles })
          : { ok: false, status: 403, json: async () => ({ error: 'not_allowed' }) }
      }
      return ok({ users: [] })
    })
  }

  it('knows the other profiles of the address from a restored session', async () => {
    signedInAsBenjamin()
    const { result } = render()
    await waitFor(() => expect(result.current.user?.id).toBe('benjamin'))
    expect(result.current.profiles.map((p) => p.id)).toEqual(['benjamin', 'sacha'])
  })

  it('becomes the child, with the new token, and remembers who for the next boot', async () => {
    signedInAsBenjamin()
    const { result } = render()
    await waitFor(() => expect(result.current.user?.id).toBe('benjamin'))
    await act(() => result.current.switchProfile('sacha'))
    expect(result.current.user?.id).toBe('sacha')
    expect(result.current.token).toBe('tok-sacha')
    expect(window.localStorage.getItem(SESSION_KEY)).toBe('tok-sacha')
    expect(JSON.parse(window.localStorage.getItem('pp-club-user')!).id).toBe('sacha')
    // The old session is sent with the request — it is what proves the address.
    const [, init] = callTo('/auth/switch')!
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-benjamin')
  })

  it('stays who it was when the server refuses', async () => {
    signedInAsBenjamin()
    const { result } = render()
    await waitFor(() => expect(result.current.user?.id).toBe('benjamin'))
    await expect(result.current.switchProfile('stranger')).rejects.toMatchObject({ status: 403 })
    expect(result.current.user?.id).toBe('benjamin')
  })
})

describe('switching profile with no backend — local dev and E2E (#640)', () => {
  // The fixtures give Fabrice and Bastien Dangelser one address.
  it('reads the profiles off the picker and switches by selection', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(() => result.current.devLoginAs('p2-player-9'))
    expect(result.current.profiles.map((p) => p.id).sort()).toEqual(['p2-player-17', 'p2-player-9'])

    await act(() => result.current.switchProfile('p2-player-17'))
    expect(result.current.user?.firstName).toBe('Bastien')
  })

  it('offers nothing to a member whose address is their own', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(() => result.current.devLoginAs('p2-player-4'))
    expect(result.current.profiles.map((p) => p.id)).toEqual(['p2-player-4'])
    await expect(result.current.switchProfile('p2-player-17')).rejects.toThrow('not_allowed')
  })
})

// The picker's list is a query over every member, and only the sign-in form
// shows it: asked on every start, it was most of what a preview read (#880).
describe('the preview picker', () => {
  it('is not asked for when a session is restored', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes('/auth/me') ? ok({ user: member }) : ok({ users: [] }),
    )
    const { result } = render()

    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    await act(async () => {})
    expect(callTo('/auth/dev/users')).toBeUndefined()
  })

  it('is asked for when nobody is signed in, and again after signing out', async () => {
    const { result } = render()
    await waitFor(() => expect(callTo('/auth/dev/users')).toBeDefined())

    act(() => result.current.adoptSession({ token: 't', user: member }))
    mockFetch.mockClear()
    act(() => result.current.logout())
    await waitFor(() => expect(callTo('/auth/dev/users')).toBeDefined())
  })
})

// #909 — the preview's password: typed once, sent with the list and the sign-in.
describe('the preview’s password', () => {
  const status = (code: number, error: string) => ({ ok: false, status: code, json: async () => ({ error }) })
  /** Answers the dev routes, against a password that may change. */
  function guarded(current: { password: string }) {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (!String(url).includes('/auth/dev/')) return unauthorized
      const { password } = JSON.parse(String(init?.body ?? '{}'))
      if (password !== current.password) return status(401, password ? 'wrong_password' : 'password_required')
      return ok(String(url).endsWith('/login') ? { token: 't', user: member } : { users: [member] })
    })
  }

  it('is kept for the next visit, and goes with the sign-in', async () => {
    guarded({ password: 'bon' })
    const first = render()
    await waitFor(() => expect(first.result.current.devLoginGate).toBe('password'))
    await act(async () => {
      await expect(first.result.current.unlockDevLogin('mauvais')).rejects.toMatchObject({ code: 'wrong_password' })
    })
    await act(() => first.result.current.unlockDevLogin('bon'))
    expect(first.result.current.devLoginGate).toBeNull()
    first.unmount()

    const { result } = render()
    await waitFor(() => expect(result.current.devUsers.map((u) => u.id)).toEqual([member.id]))
    expect(result.current.devLoginGate).toBeNull()
    await act(() => result.current.devLoginAs(member.id))
    expect(result.current.isAuthenticated).toBe(true)
  })

  it('is asked for again once it has been changed', async () => {
    const current = { password: 'bon' }
    guarded(current)
    const first = render()
    await waitFor(() => expect(first.result.current.devLoginGate).toBe('password'))
    await act(() => first.result.current.unlockDevLogin('bon'))

    current.password = 'nouveau'
    await act(async () => {
      await expect(first.result.current.devLoginAs(member.id)).rejects.toMatchObject({ status: 401 })
    })
    expect(first.result.current.devLoginGate).toBe('password')
    expect(first.result.current.isAuthenticated).toBe(false)
  })
})
