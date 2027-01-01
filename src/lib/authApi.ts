import type { DevUser, Profile, User } from '@/types'

// ---------------------------------------------------------------------------
// Low-level helpers (web — same-origin /api)
// ---------------------------------------------------------------------------
export interface ApiError extends Error {
  status: number
  code?: string
}

function apiError(status: number, code?: string): ApiError {
  const e = new Error(code ?? `HTTP ${status}`) as ApiError
  e.status = status
  e.code = code
  return e
}

async function parse<T>(res: Response): Promise<T> {
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    /* no body */
  }
  if (!res.ok) throw apiError(res.status, (data as { error?: string } | null)?.error)
  return data as T
}

function postJson<T>(path: string, body: unknown, token?: string): Promise<T> {
  return fetch(`/api${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  }).then(parse<T>)
}

// ---------------------------------------------------------------------------
// Auth API
// ---------------------------------------------------------------------------
export interface AuthSession {
  token: string
  user: User
  /**
   * Every profile the address signs in as, the signed-in one included (#640).
   * Optional for a server older than the feature, which sends none.
   */
  profiles?: Profile[]
}

/** Who is signed in, and the other profiles of their address (#640). */
export interface Me {
  user: User
  profiles: Profile[]
}

/** Request an email OTP. `devCode` is only returned in local dev (no email provider). */
export function requestEmailCode(email: string): Promise<{ ok: true; devCode?: string }> {
  return postJson('/auth/email/request', { email })
}

export function verifyEmailCode(email: string, code: string): Promise<AuthSession> {
  return postJson('/auth/email/verify', { email, code })
}

export function oauthLogin(provider: 'google' | 'apple', idToken: string): Promise<AuthSession> {
  return postJson('/auth/oauth', { provider, idToken })
}

/**
 * The signed-in user. The token is optional since #370: with no argument the
 * session cookie authenticates the call, which is how a browser that has lost
 * its localStorage entry — Safari drops it after 7 days — gets its session back.
 */
export async function fetchMe(token?: string): Promise<Me> {
  const res = await fetch('/api/auth/me', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  const { user, profiles } = await parse<{ user: User; profiles?: Profile[] }>(res)
  return { user, profiles: profiles ?? [] }
}

/**
 * Become another profile of the same address (#640). A new session comes
 * back — cookie and token both — and the one presented is revoked. Same
 * optional token as fetchMe: a cookie session has none to send.
 */
export function switchProfile(userId: string, token?: string): Promise<AuthSession> {
  return postJson('/auth/switch', { userId }, token)
}

// --- Dev login (preview deployments only, #313) -----------------------------
// Both answer 404 unless the backend has a dev login, so a rejection here is the
// normal case — local `vite dev` has no backend at all and falls back to the
// mock user list. A 401 is a preview asking for its password (#909).

/** The preview database's own users, for the picker. Each carries the club name
 *  and captained team numbers (#345), administrators first. */
export async function fetchDevUsers(password?: string): Promise<DevUser[]> {
  const { users } = password
    ? await postJson<{ users: DevUser[] }>('/auth/dev/users', { password })
    : await fetch('/api/auth/dev/users').then(parse<{ users: DevUser[] }>)
  return users
}

/** Sign in as any user. Returns a real session. */
export function devLogin(userId: string, password?: string): Promise<AuthSession> {
  return postJson('/auth/dev/login', { userId, password })
}

/** Revoke the session and clear its cookie. Same optional token as fetchMe. */
export async function logout(token?: string): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  }).catch(() => {})
}
