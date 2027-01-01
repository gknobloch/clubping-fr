import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { DevUser, Profile, User } from '@/types'
import {
  mockClubs,
  mockPhases,
  mockTeams,
  mockUsers,
  getDisplayNameForUser,
  getRoleLabel,
} from '@/mock/data'
import {
  devLogin as apiDevLogin,
  fetchDevUsers,
  fetchMe,
  logout as apiLogout,
  oauthLogin,
  requestEmailCode,
  switchProfile as apiSwitchProfile,
  verifyEmailCode,
  type AuthSession,
} from '@/lib/authApi'
import { IS_PR_PREVIEW } from '@/lib/preview'
import { isSessionRefused } from '@/lib/sessionRefusal'

const SESSION_KEY = 'pp-club-session'
const DEV_USER_KEY = 'clubping-dev-user-id'
/** The preview's password, so that it is typed once per preview (#909). */
const DEV_PASSWORD_KEY = 'clubping-dev-password'
/**
 * The signed-in member, kept so a boot with no network can restore the session
 * instead of showing the sign-in form (#387). Identity only — everything the
 * app actually renders comes from DataContext's own cache.
 */
const USER_KEY = 'pp-club-user'

// Defensive localStorage access (guards SSR and test environments without a
// working Storage implementation).
const storage = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      /* ignore */
    }
  },
  remove(key: string) {
    try {
      window.localStorage.removeItem(key)
    } catch {
      /* ignore */
    }
  },
}

function readStoredUser(): User | null {
  const raw = storage.get(USER_KEY)
  if (!raw) return null
  try {
    const user = JSON.parse(raw) as User
    return user && typeof user.id === 'string' ? user : null
  } catch {
    return null
  }
}

// Dev login ("pick any user") stays available in dev builds / E2E (the E2E
// server runs `vite dev` with no backend, so real auth can't be exercised there).
// eslint-disable-next-line react-refresh/only-export-components
export const DEV_LOGIN = import.meta.env.DEV || import.meta.env.VITE_DEV_LOGIN === 'true'

// Fallback list for local `vite dev` and E2E, where there is no backend at all.
// On a preview the real list is fetched from /api/auth/dev/users instead — see
// devUsers below. Enriched and ordered exactly as that endpoint does (#345), so
// the picker has one shape to render whichever list it got.
//
// Captaincy is scoped to the active phase, as the endpoint's subquery is: a
// team number is reused from one phase to the next, so counting every phase
// listed the same team once per phase it was captained.
const activePhaseIds = new Set(
  mockPhases.filter((p) => p.status === 'active').map((p) => p.id),
)

const allSelectableUsers: DevUser[] = mockUsers
  .map((u): DevUser => {
    const captainOf = [
      ...new Set(
        mockTeams
          .filter(
            (t) => t.captainId === u.id && !t.isArchived && activePhaseIds.has(t.phaseId),
          )
          .map((t) => t.number),
      ),
    ].sort((a, b) => a - b)
    const club = u.clubId ? mockClubs.find((c) => c.id === u.clubId) : undefined
    return {
      ...u,
      ...(club ? { clubName: club.displayName } : {}),
      ...(captainOf.length > 0 ? { captainOf } : {}),
    }
  })
  .sort((a, b) => {
    const rank = (r: User['role']) =>
      r === 'general_admin' ? 0 : r === 'club_admin' ? 1 : 2
    return (
      rank(a.role) - rank(b.role) ||
      (a.lastName ?? '').localeCompare(b.lastName ?? '') ||
      (a.firstName ?? '').localeCompare(b.firstName ?? '') ||
      (a.email ?? '').localeCompare(b.email ?? '')
    )
  })

interface AuthContextValue {
  user: User | null
  /** Session token for the real auth session (null for dev login). */
  token: string | null
  displayName: string
  roleLabel: string
  isAuthenticated: boolean
  loading: boolean
  /** Real auth */
  requestCode: (email: string) => Promise<{ devCode?: string }>
  verifyCode: (email: string, code: string) => Promise<void>
  loginWithIdToken: (provider: 'google' | 'apple', idToken: string) => Promise<void>
  logout: () => void
  /**
   * Take a session the API opened outside the sign-in form: accepting a
   * club's invitation proves the address with its own code (#852).
   */
  adoptSession: (session: AuthSession) => void
  /**
   * Every profile the member's address signs in as, them included (#640).
   * Empty until the server has said — offline, the switcher is not offered:
   * switching mints a session, which takes a network.
   */
  profiles: Profile[]
  /** Become another of `profiles`. Rejects when the server refuses or is unreachable. */
  switchProfile: (userId: string) => Promise<void>
  /**
   * Ask the server again which profiles this session reaches — after a
   * delegation is given up (#655), say. Silent when it cannot be reached.
   */
  refreshProfiles: () => Promise<void>
  /** Dev login (gated by DEV_LOGIN) */
  devUsers: DevUser[]
  devLoginAs: (userId: string) => Promise<void>
  /**
   * What stands before the picker on a preview (#909): its password, or
   * nothing to sign in with because nobody has set one.
   */
  devLoginGate: 'password' | 'closed' | null
  /** Rejects when the password is refused. */
  unlockDevLogin: (password: string) => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Real authenticated session (email OTP / OAuth).
  const [realUser, setRealUser] = useState<User | null>(null)
  const [realToken, setRealToken] = useState<string | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  // Dev-login selection (no server session).
  const [devUserId, setDevUserId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // The picker's list, and whether the backend can mint a session for it.
  // Defaults to the mock fixtures so local dev and E2E, which have no backend,
  // behave exactly as before.
  const [devUsers, setDevUsers] = useState<DevUser[]>(allSelectableUsers)
  const [serverDevLogin, setServerDevLogin] = useState(false)
  const [devLoginGate, setDevLoginGate] = useState<'password' | 'closed' | null>(null)

  // Held here too: storage may refuse, and the sign-in needs it again.
  const devPassword = useRef(storage.get(DEV_PASSWORD_KEY) ?? undefined)

  const loadDevUsers = useCallback(async (password?: string) => {
    const users = await fetchDevUsers(password)
    setDevLoginGate(null)
    if (users.length === 0) return
    setDevUsers(users)
    setServerDevLogin(true)
  }, [])

  const forgetDevPassword = useCallback(() => {
    devPassword.current = undefined
    storage.remove(DEV_PASSWORD_KEY)
    setDevLoginGate('password')
  }, [])

  // A preview exposes /api/auth/dev/users; anywhere else this 404s or fails
  // outright, and the mock list stands (#313). Only the sign-in form shows it,
  // so it is asked for once nobody turned out to be signed in (#880).
  const wantsDevUsers = DEV_LOGIN && !loading && !realUser
  useEffect(() => {
    if (!wantsDevUsers) return
    loadDevUsers(devPassword.current).catch((e: { status?: number }) => {
      if (e.status === 401) forgetDevPassword()
      else if (e.status === 429) {
        setDevLoginGate('password')
      } else if (e.status === 404 && IS_PR_PREVIEW) {
        setDevLoginGate('closed')
      }
      // Anything else: no server-side dev login here — keep the mock list.
    })
  }, [wantsDevUsers, loadDevUsers, forgetDevPassword])

  const unlockDevLogin = useCallback(async (password: string) => {
    await loadDevUsers(password)
    devPassword.current = password
    storage.set(DEV_PASSWORD_KEY, password)
  }, [loadDevUsers])

  // Restore a persisted session on mount.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const token = storage.get(SESSION_KEY)
        if (token) {
          try {
            const me = await fetchMe(token)
            if (!cancelled) {
              setRealUser(me.user)
              setProfiles(me.profiles)
              setRealToken(token)
              storage.set(USER_KEY, JSON.stringify(me.user))
            }
            return
          } catch (err) {
            if (isSessionRefused(err)) {
              storage.remove(SESSION_KEY) // expired / revoked
              storage.remove(USER_KEY)
            } else {
              // Offline, or a server in trouble (#872) — not signed out.
              // Dropping the token here used to mean a sports hall with no
              // signal showed the sign-in form — and, with no member to key it
              // to, put the offline data cache out of reach as well (#387).
              // Keep the session and carry on with what we know. With nobody
              // remembered there is nothing to show, but the token still
              // stays: the next start that gets an answer settles it.
              const stored = readStoredUser()
              if (stored && !cancelled) {
                setRealUser(stored)
                setRealToken(token)
                return
              }
            }
          }
        }
        // No usable token — but the session cookie may still be there, and
        // usually is: Safari deletes localStorage after 7 days without a visit
        // while leaving server-set cookies alone (#370). This is what turns
        // that from "log in again" into nothing the member notices.
        try {
          const me = await fetchMe()
          if (!cancelled) {
            setRealUser(me.user)
            setProfiles(me.profiles)
            storage.set(USER_KEY, JSON.stringify(me.user))
          }
          return
        } catch (err) {
          // Same distinction as above: no answer is not signed out. A cookie
          // session has no token to keep, so the remembered member is all there
          // is to go on — and the cookie will still be there when the network
          // is (#387).
          if (isSessionRefused(err)) {
            storage.remove(USER_KEY)
          } else {
            const stored = readStoredUser()
            if (stored && !cancelled) {
              setRealUser(stored)
              return
            }
          }
          /* no cookie session either — carry on to dev login / the form */
        }
        if (DEV_LOGIN) {
          const stored = storage.get(DEV_USER_KEY)
          if (stored && !cancelled) setDevUserId(stored)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const devUser = useMemo(
    () => (devUserId ? (devUsers.find((u) => u.id === devUserId) ?? null) : null),
    [devUserId, devUsers],
  )

  // Local dev and E2E have no backend to name the profiles (#640), so they are
  // read off the picker's own list: whoever shares the selected member's
  // address. That is what lets the shared address in the fixtures show the
  // switcher under plain `npm run dev`.
  const devProfiles = useMemo<Profile[]>(() => {
    const address = devUser?.email?.trim().toLowerCase()
    if (!devUser || !address) return []
    return devUsers
      .filter((u) => u.email?.trim().toLowerCase() === address)
      .map((u) => ({
        id: u.id, role: u.role,
        ...(u.firstName ? { firstName: u.firstName } : {}),
        ...(u.lastName ? { lastName: u.lastName } : {}),
        ...(u.clubId ? { clubId: u.clubId } : {}),
        ...(u.clubName ? { clubName: u.clubName } : {}),
        ...(u.status ? { status: u.status } : {}),
        // What the server says from the person (#749); here, the name is all
        // there is to go on — the fixtures' shared address is two people.
        ...(u.id === devUser.id ? { signedIn: true as const } : {}),
        ...(u.firstName !== devUser.firstName || u.lastName !== devUser.lastName ? { managed: true as const } : {}),
      }))
  }, [devUser, devUsers])

  const user = realUser ?? devUser

  const applySession = useCallback((session: AuthSession) => {
    storage.set(SESSION_KEY, session.token)
    // Rewritten on a switch too (#640): a boot with no network restores the
    // member named here, and must not reopen the profile switched away from.
    storage.set(USER_KEY, JSON.stringify(session.user))
    storage.remove(DEV_USER_KEY)
    setRealToken(session.token)
    setRealUser(session.user)
    setProfiles(session.profiles ?? [])
    setDevUserId(null)
  }, [])

  const requestCode = useCallback(async (email: string) => {
    const { devCode } = await requestEmailCode(email)
    return { devCode }
  }, [])

  const verifyCode = useCallback(
    async (email: string, code: string) => {
      const session = await verifyEmailCode(email, code)
      applySession(session)
    },
    [applySession],
  )

  const loginWithIdToken = useCallback(
    async (provider: 'google' | 'apple', idToken: string) => {
      const session = await oauthLogin(provider, idToken)
      applySession(session)
    },
    [applySession],
  )

  const logout = useCallback(() => {
    // Not gated on the token since #370: a cookie session has none to send,
    // and skipping the call would leave the cookie in place — the next reload
    // would sign the member straight back in. Gated on there being a session
    // at all, because DataContext calls this on any 401, including the ones
    // the login page makes before anybody has signed in.
    if (realToken || realUser) apiLogout(realToken ?? undefined)
    storage.remove(SESSION_KEY)
    storage.remove(USER_KEY)
    storage.remove(DEV_USER_KEY)
    setRealUser(null)
    setRealToken(null)
    setProfiles([])
    setDevUserId(null)
  }, [realToken, realUser])

  // Not a logout (#640): nothing is cleared. DataContext sees a new member and
  // refetches, and its cache already refuses another member's entry (#387).
  const switchProfile = useCallback(
    async (userId: string) => {
      // The local picker's session is the selection itself: switching is
      // selecting another member of the same address.
      if (!realUser && devUser) {
        if (!devProfiles.some((p) => p.id === userId)) throw new Error('not_allowed')
        setDevUserId(userId)
        storage.set(DEV_USER_KEY, userId)
        return
      }
      applySession(await apiSwitchProfile(userId, realToken ?? undefined))
    },
    [realUser, devUser, devProfiles, realToken, applySession],
  )

  const refreshProfiles = useCallback(async () => {
    if (!realUser) return
    try {
      const me = await fetchMe(realToken ?? undefined)
      // Their role and its federations too (#877): both can change under a session.
      setRealUser(me.user)
      storage.set(USER_KEY, JSON.stringify(me.user))
      setProfiles(me.profiles)
    } catch {
      // Offline keeps the list it had: a stale switcher is better than none.
    }
  }, [realUser, realToken])

  const devLoginAs = useCallback(
    async (userId: string) => {
      if (!DEV_LOGIN) return
      // On a preview, take a real session — the selection alone authenticates
      // nothing, and every API call would come back 401 (#313).
      if (serverDevLogin) {
        try {
          applySession(await apiDevLogin(userId, devPassword.current))
        } catch (e) {
          // The password was changed since the list was read.
          if ((e as { status?: number }).status === 401) forgetDevPassword()
          throw e
        }
        return
      }
      // Local dev / E2E: no backend to ask, so the selection is the session.
      setDevUserId(userId)
      storage.set(DEV_USER_KEY, userId)
    },
    [serverDevLogin, applySession, forgetDevPassword],
  )

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token: realToken,
      displayName: user ? getDisplayNameForUser(user) : '',
      roleLabel: user ? getRoleLabel(user.role) : '',
      isAuthenticated: !!user,
      loading,
      requestCode,
      verifyCode,
      loginWithIdToken,
      logout,
      adoptSession: applySession,
      profiles: realUser ? profiles : devProfiles,
      refreshProfiles,
      switchProfile,
      devUsers: DEV_LOGIN ? devUsers : [],
      devLoginAs,
      devLoginGate,
      unlockDevLogin,
    }),
    // devUsers matters: the list arrives asynchronously on a preview, and
    // omitting it would leave the picker showing the mock fallback forever.
    [user, realToken, loading, requestCode, verifyCode, loginWithIdToken, logout, applySession, realUser, profiles, devProfiles, switchProfile, refreshProfiles, devUsers, devLoginAs, devLoginGate, unlockDevLogin],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// Hook and provider are intentionally in the same file for co-location
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
