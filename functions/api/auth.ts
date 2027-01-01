import { Hono } from 'hono'
import type { Context } from 'hono'
import { adminScopeField, type UserRow } from './rows'
import { sendEmail } from './email'
import { profileReaches, reaches } from './reach'
import { parsePreferences } from '../../src/lib/notificationPreferences'

// Shared environment for the whole API. Secrets/vars are configured as
// Cloudflare Pages bindings (see wrangler.toml notes).
export type Env = {
  Bindings: {
    DB: D1Database
    RESEND_API_KEY?: string
    RESEND_FROM?: string
    // When set, EVERY outgoing e-mail goes here instead of its real
    // recipient, carrying the original address in an X-Original-Recipient
    // header and at the top of the body (#474). Set on preview and in local
    // dev; never in production, where it would silently swallow every message
    // the app sends. See functions/api/email.ts.
    EMAIL_REDIRECT_TO?: string
    GOOGLE_CLIENT_IDS?: string // comma-separated accepted audiences
    APPLE_CLIENT_IDS?: string // comma-separated accepted audiences
    // When 'true', the session guard is bypassed (local dev only — set in
    // .dev.vars so the dev user-picker login works without a real session).
    AUTH_GUARD_DISABLED?: string
    // /auth/dev/* lists the users and signs in as any of them (#313). 'true',
    // on previews, asks for DEV_LOGIN_PASSWORD: their database names real
    // members (#909). 'open' asks for nothing and is a local machine's alone,
    // on seed data. NEVER in production; src/test/workflows.spec.ts holds
    // wrangler.toml to all three.
    DEV_LOGIN_ENABLED?: string
    // A secret of the preview project. Unset, the dev login is closed.
    DEV_LOGIN_PASSWORD?: string
    // App Store / Play Store review sign-in. The stores demand a working
    // login, but a reviewer cannot receive our emailed one-time code (the app
    // is passwordless). This designated account accepts REVIEW_LOGIN_CODE in
    // place of the emailed code — nothing else changes, and it is scoped to
    // this one email. Both must be set (as production Pages *secrets*) for the
    // bypass to exist; the same pair goes in the store's review notes. The
    // account must still be a real user row: only the emailed code is skipped.
    REVIEW_LOGIN_EMAIL?: string
    REVIEW_LOGIN_CODE?: string
    // Expo push (#495). Optional: exp.host accepts unauthenticated sends
    // unless the Expo project turns push security on, and setting it then is
    // the whole change. See functions/api/push.ts.
    EXPO_ACCESS_TOKEN?: string
    // The shared secret POST /api/notifications/dispatch is called with.
    // Pages Functions have no cron trigger, so the daily sweep is driven from
    // outside (.github/workflows/notify.yml) and there is nobody at the
    // keyboard to hold a session. UNSET MEANS THE ENDPOINT DOES NOT EXIST:
    // an env without the secret answers 404, so a preview cannot be made to
    // notify a whole club by guessing a URL. See notificationRoutes.ts.
    NOTIFY_SECRET?: string
    // The version floor the store clients check themselves against (#508).
    // Plain [vars] in wrangler.toml, not secrets: they are two version numbers
    // every binary already contains, and keeping them there is what makes
    // raising the floor a one-line change and a deploy rather than a release.
    // UNSET MEANS NO FLOOR — every build is allowed, which is the right answer
    // for a local server and for any environment nobody has configured.
    CLIENT_MIN_VERSION?: string
    CLIENT_LATEST_VERSION?: string
  }
  Variables: {
    user: UserRow
  }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const OTP_TTL_MS = 10 * 60 * 1000 // 10 minutes
const OTP_MAX_ATTEMPTS = 5
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

const OAUTH_PROVIDERS = {
  google: {
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['accounts.google.com', 'https://accounts.google.com'],
    audEnv: 'GOOGLE_CLIENT_IDS' as const,
  },
  apple: {
    jwksUrl: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
    audEnv: 'APPLE_CLIENT_IDS' as const,
  },
}
type Provider = keyof typeof OAUTH_PROVIDERS

// ---------------------------------------------------------------------------
// Crypto / encoding helpers
// ---------------------------------------------------------------------------
const enc = new TextEncoder()

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function sha256Hex(input: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(input)))
}

export function randomToken(bytes = 32): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The code in the answer itself, so that the flow is testable on a machine with
 * no mail key. A local machine only, never on the missing key alone: a
 * deployment that lost it would hand anybody's code to whoever asks, and a
 * preview would be entered without its password (#909).
 */
export const shownCode = (env: Env['Bindings'], code: string): { devCode?: string } =>
  env.DEV_LOGIN_ENABLED === 'open' && !env.RESEND_API_KEY ? { devCode: code } : {}

/** 6-digit numeric one-time code, zero-padded. */
export function genOtp(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000
  return String(n).padStart(6, '0')
}

/** Hash an OTP bound to the email so codes are not interchangeable across users. */
export function hashOtp(email: string, code: string): Promise<string> {
  return sha256Hex(`${email.toLowerCase()}:${code}`)
}

function base64UrlDecode(input: string): Uint8Array {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=')
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function decodeJwtPart(part: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(part)))
}

// ---------------------------------------------------------------------------
// OIDC ID-token verification (Google / Apple) — RS256 via Web Crypto, no deps
// ---------------------------------------------------------------------------
interface Jwk {
  kid: string
  kty: string
  alg?: string
  use?: string
  n: string
  e: string
}

export interface OidcClaims {
  sub: string
  email?: string
  email_verified?: boolean | string
  [k: string]: unknown
}

interface VerifyOpts {
  jwksUrl: string
  issuers: string[]
  audiences: string[]
  fetchJwks?: (url: string) => Promise<{ keys: Jwk[] }>
  now?: number
}

/**
 * Verify a signed OIDC ID token (RS256) and return its claims.
 * Checks signature against the provider JWKS, plus iss / aud / exp.
 * Throws on any failure.
 */
export async function verifyOidcJwt(idToken: string, opts: VerifyOpts): Promise<OidcClaims> {
  const parts = idToken.split('.')
  if (parts.length !== 3) throw new Error('malformed token')
  const [headerB64, payloadB64, sigB64] = parts

  const header = decodeJwtPart(headerB64) as { kid?: string; alg?: string }
  if (header.alg !== 'RS256') throw new Error('unsupported alg')

  const fetchJwks =
    opts.fetchJwks ??
    (async (url: string) => {
      const r = await fetch(url)
      if (!r.ok) throw new Error('jwks fetch failed')
      return (await r.json()) as { keys: Jwk[] }
    })
  const { keys } = await fetchJwks(opts.jwksUrl)
  const jwk = keys.find((k) => k.kid === header.kid)
  if (!jwk) throw new Error('signing key not found')

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlDecode(sigB64),
    enc.encode(`${headerB64}.${payloadB64}`),
  )
  if (!valid) throw new Error('bad signature')

  const claims = decodeJwtPart(payloadB64) as OidcClaims & { iss?: string; aud?: string | string[]; exp?: number }
  const now = opts.now ?? Date.now()
  if (!claims.iss || !opts.issuers.includes(claims.iss)) throw new Error('bad issuer')
  const auds = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : []
  if (!auds.some((a) => opts.audiences.includes(a))) throw new Error('bad audience')
  if (!claims.exp || claims.exp * 1000 <= now) throw new Error('token expired')

  return claims
}

// ---------------------------------------------------------------------------
// Email (Resend)
// ---------------------------------------------------------------------------
/**
 * Send the OTP code by email. Delivery — the dev redirect, and the "no Resend
 * key means log it" rule local dev relies on — belongs to sendEmail (#474);
 * this only decides what the message says.
 */
async function sendOtpEmail(env: Env['Bindings'], to: string, code: string): Promise<void> {
  await sendEmail(env, {
    to,
    subject: `Votre code de connexion : ${code}`,
    text: `Votre code de connexion Club Ping est : ${code}\n\nIl expire dans 10 minutes.`,
  })
}

// ---------------------------------------------------------------------------
// Users / sessions
// ---------------------------------------------------------------------------
// UserRow used to be declared here, looser (role and status as plain strings).
// It moved to rows.ts in #285 so the users table has one shape shared with the
// rest of the API rather than two that can drift apart.

function serializeUser(r: UserRow) {
  return {
    id: r.id,
    role: r.role,
    isPlayer: r.is_player === 1,
    // Omitted rather than sent as null when the member has no address (#315),
    // matching every other optional field below and the client's `email?`.
    ...(r.email ? { email: r.email } : {}),
    ...(r.first_name ? { firstName: r.first_name } : {}),
    ...(r.last_name ? { lastName: r.last_name } : {}),
    ...(r.license_number ? { licenseNumber: r.license_number } : {}),
    ...(r.phone ? { phone: r.phone } : {}),
    ...(r.birth_date ? { birthDate: r.birth_date } : {}),
    ...(r.birth_place ? { birthPlace: r.birth_place } : {}),
    ...(r.status ? { status: r.status } : {}),
    ...(r.club_id ? { clubId: r.club_id } : {}),
    ...adminScopeField(r),
    // The person behind this club profile (#655) — what « Mon compte » manages
    // delegations for.
    ...(r.person_id ? { personId: r.person_id } : {}),
    // Always sent, never omitted: the mobile switch has to draw itself before
    // the member has ever touched it, and `undefined` would read as off (#495).
    // It rides here rather than in GET /api/data because this is the endpoint
    // that answers about the person asking — one member's preference is not
    // part of the club's dataset.
    notificationsEnabled: r.notifications_enabled !== 0,
    // Per category (#608), sparse: only what the member changed. The client
    // resolves the defaults, so a default revised later reaches everyone who
    // never touched it.
    notificationPreferences: parsePreferences(r.notification_preferences),
  }
}

/**
 * The profile an address signs in as (#640).
 *
 * An address may belong to several members since 0060 — a parent and a child
 * sharing the parent's. Signing in opens the one used most recently, so a
 * parent who lives on their own profile lands there, and a phone the child
 * last held reopens on the child's. Decided here rather than on the device,
 * so it holds from one device to the next: `last_seen_at` is written by every
 * session, whatever opened it.
 *
 * Never seen at all breaks ties by id, which is arbitrary but stable — the
 * same address always opens on the same profile until one of them is used.
 */
/**
 * The profile an address opens, and `origin_id` — the address's own profile,
 * the one that signed in (#702). They differ when a delegate last acted as
 * the person who delegated to them.
 */
async function userByEmail(db: D1Database, email: string): Promise<(UserRow & { origin_id: string }) | null> {
  // Among every profile the address reaches (#655) — a delegate who last
  // acted as their child reopens there, as a shared address did (#640).
  return db
    .prepare(
      `SELECT u.*, o.id AS origin_id FROM profiles o JOIN profiles u ON ${reaches('o', 'u')}
        WHERE lower(o.email) = lower(?)
        ORDER BY COALESCE(u.last_seen_at, 0) DESC, u.id
        LIMIT 1`,
    )
    .bind(email)
    .first<UserRow & { origin_id: string }>()
}

type ProfileRow = Pick<UserRow, 'id' | 'first_name' | 'last_name' | 'role' | 'club_id' | 'status'> & {
  club_name: string | null
  /** 1 for a profile of another person, reached by delegation (#749). */
  managed?: number | null
  /** 1 for the profile that signed in — the session's origin (#702, #749). */
  signed_in?: number | null
}

function serializeProfile(r: ProfileRow) {
  return {
    id: r.id,
    role: r.role,
    ...(r.first_name ? { firstName: r.first_name } : {}),
    ...(r.last_name ? { lastName: r.last_name } : {}),
    ...(r.club_id ? { clubId: r.club_id } : {}),
    ...(r.club_name ? { clubName: r.club_name } : {}),
    ...(r.status ? { status: r.status } : {}),
    ...(r.managed ? { managed: true as const } : {}),
    ...(r.signed_in ? { signedIn: true as const } : {}),
  }
}

/**
 * Every profile the member's address signs in as, the member included (#640).
 *
 * Read from who signed in (`rootId`, #702), not from the profile the session
 * is now: Nathan acting as Chloé is offered Nathan back, and Chloé's own
 * delegators stay out of his reach — one level (#655).
 *
 * A member with no address has only themselves: an empty address is not
 * shared with the others that have none. And the member is in the answer
 * whatever the query says — the switcher must always be able to name who is
 * signed in.
 */
async function profilesOf(db: D1Database, user: UserRow, rootId: string = user.id) {
  let found: ProfileRow[] = []
  // A supplement to the session, never a condition of it: a list that cannot
  // be read leaves a switcher with nothing to offer, not a member signed out.
  try {
    // Every profile this one reaches (#655): the person's own in other clubs,
    // those of whoever delegated to them, and — until they are cleaned up —
    // the profiles sharing the address (#640).
    const rows = await db
      .prepare(
        `SELECT DISTINCT u.id, u.first_name, u.last_name, u.role, u.club_id, u.status,
                c.display_name AS club_name,
                -- Whose it is (#749): the switcher sets the person's own clubs
                -- apart from the profiles delegated to them, and says so when
                -- the session is one of the latter. The client cannot tell —
                -- names and addresses are not who a person is (#655).
                CASE WHEN u.id = o.id OR (o.person_id IS NOT NULL AND u.person_id = o.person_id)
                     THEN 0 ELSE 1 END AS managed,
                CASE WHEN u.id = o.id THEN 1 ELSE 0 END AS signed_in
           FROM profiles o
           JOIN profiles u ON ${reaches('o', 'u')}
           LEFT JOIN clubs c ON c.id = u.club_id
          WHERE o.id = ?`,
      )
      .bind(rootId)
      .all<ProfileRow>()
    found = rows?.results ?? []
  } catch (e) {
    console.error('[auth] profils non lus', e)
  }
  const self: ProfileRow = found.find((r) => r.id === user.id) ?? { ...user, club_name: null }
  return [self, ...found.filter((r) => r.id !== user.id)].map(serializeProfile)
}

/**
 * What goes in `sessions.token` (#410): the SHA-256 of the value the client
 * holds, never the value itself.
 *
 * The table next door already worked this way — `auth_otp` stores a `code_hash`
 * for a code that lives ten minutes, while the session token, good for thirty
 * days, was kept in the clear. Anyone able to read the database held a usable
 * bearer credential for every signed-in member; a digest cannot be replayed.
 *
 * No salt and no KDF: the token is 32 random bytes (see `randomToken`), so
 * there is no low-entropy secret to grind at. This is lookup-key hardening,
 * not password storage.
 *
 * Exported for the test fixtures that stand in for D1: a fake `sessions` row
 * has to answer to the key the lookup actually binds, and deriving it there
 * with a second SHA-256 would let the two drift apart silently.
 */
export const sessionKey = (token: string) => sha256Hex(token)

/**
 * Match a session by the digest of the presented token (#410).
 *
 * Only ever the digest: the presented value is never compared against the
 * stored one. That is the whole property — reading the table yields no
 * credential to replay, because what it holds is not what the client sends.
 *
 * The transitional second arm is gone with the rows it existed for: phase 1
 * reached production on 19/08/2026, and the last plaintext session expired on
 * 17/09 — checked, not assumed. `sessions.token_hashed` still exists and is no
 * longer read; a follow-up drops it, deliberately in a LATER deploy than this
 * one. Migrations run before the worker is swapped, so a column dropped in the
 * same deploy would be missing from under the code still serving traffic, and
 * every authenticated request in that window would fail — which the client
 * reads as a rejected session and signs the member out (#387).
 *
 * Returns the matched row's key, because the caller has to delete the row it
 * actually matched.
 */
const SESSION_BY_TOKEN =
  'SELECT token, user_id, expires_at, origin_user_id FROM sessions WHERE token = ?'

interface SessionRow {
  token: string
  user_id: string
  expires_at: number
  /** Who signed in, when the session is someone they reach (#702). */
  origin_user_id: string | null
}

/** The profile a session's reach is read from: who signed in (#702). */
export async function sessionRoot(db: D1Database, token: string, user: UserRow): Promise<string> {
  return (await sessionByToken(db, token))?.origin_user_id ?? user.id
}

async function sessionByToken(db: D1Database, token: string) {
  return db
    .prepare(SESSION_BY_TOKEN)
    .bind(await sessionKey(token))
    .first<SessionRow>()
}

async function createSession(db: D1Database, userId: string, originId?: string | null): Promise<string> {
  const token = randomToken()
  const now = Date.now()
  await db
    .prepare(
      'INSERT INTO sessions (token, user_id, created_at, expires_at, origin_user_id)' +
      ' VALUES (?, ?, ?, ?, ?)',
    )
    // No origin when the session is who signed in.
    .bind(await sessionKey(token), userId, now, now + SESSION_TTL_MS, originId && originId !== userId ? originId : null)
    .run()
  // Expired sessions were never swept (#409): rows left only at logout, or
  // lazily when a dead token happened to be presented again, so a session that
  // quietly lapsed stayed for good — production still held rows from June.
  // Signing in is the natural moment to tidy up after this member. Bounded by
  // expires_at, so their live sessions on other devices are untouched.
  await db
    .prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?')
    .bind(userId, now)
    .run()
  // The session row is not the record of this (#406): it is deleted at logout
  // and gone after 30 days, so a club that shared the app could not tell a
  // member who tried it once from one who never opened the link. COALESCE is
  // what makes first_login_at the FIRST login rather than the latest.
  await db
    .prepare('UPDATE users SET first_login_at = COALESCE(first_login_at, ?), last_seen_at = ? WHERE id = ?')
    .bind(now, now, userId)
    .run()
  return token
}

/**
 * How stale `users.last_seen_at` may get before a request refreshes it (#406).
 *
 * Every authenticated request passes through the guard, so writing there
 * unconditionally would put a D1 write in front of every page load — for a
 * value read as a date on one admin screen. An hour bounds it to one write per
 * member per hour and still answers the question anyone asks of it ("did they
 * come back this week?").
 */
const LAST_SEEN_REFRESH_MS = 60 * 60 * 1000

/**
 * Bring `last_seen_at` up to date if it has gone stale, mutating the row so the
 * rest of the request sees the value it just wrote.
 *
 * And record the app build the request came from, when it says (#604): that is
 * what tells us when no member is left on a build old enough to need the
 * compatibility rows `GET /api/data` still sends. Written on change only, so
 * it costs one write per app update, not one per request. The web sends no
 * version and leaves the value alone.
 */
async function touchLastSeen(db: D1Database, user: UserRow, clientVersion?: string | null): Promise<void> {
  const version = clientVersion?.trim().slice(0, 32) || null
  if (version && user.last_client_version !== version) {
    await db.prepare('UPDATE users SET last_client_version = ? WHERE id = ?').bind(version, user.id).run()
    user.last_client_version = version
  }
  const now = Date.now()
  // `typeof` rather than a null check: a database still missing the 0039
  // columns hands back undefined, and treating that as "fresh" would leave the
  // column empty for good.
  if (typeof user.last_seen_at === 'number' && now - user.last_seen_at < LAST_SEEN_REFRESH_MS) return
  await db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(now, user.id).run()
  user.last_seen_at = now
}

export function bearer(authHeader: string | undefined | null): string | null {
  if (!authHeader) return null
  const m = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
  return m ? m[1] : null
}

// ---------------------------------------------------------------------------
// Session cookie (#370)
//
// The web used to keep the session in localStorage alone. Safari caps
// script-writable storage and deletes it after 7 days without a first-party
// visit, so members came back to a login screen while their session still had
// weeks to run — the browser had thrown away the key, not the server the lock.
// A cookie set by the server is not subject to that cap.
//
// HttpOnly, so no script on the page can read the session; SameSite=Lax, so it
// rides along on top-level navigations but never on a cross-site POST, which
// is what keeps cookie auth from being a CSRF hole.
//
// The mobile app stays on Bearer: a native client has no cookie jar to lean
// on, and SecureStore is subject to none of this.
// ---------------------------------------------------------------------------
export const SESSION_COOKIE = 'cp_session'

/** The session token carried by a request's Cookie header, if any. */
export function sessionCookie(cookieHeader: string | undefined | null): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() !== SESSION_COOKIE) continue
    const value = part.slice(eq + 1).trim()
    return value ? decodeURIComponent(value) : null
  }
  return null
}

/** The credential on a request, from either scheme. */
export function requestToken(req: {
  header(name: string): string | undefined
}): string | null {
  return bearer(req.header('Authorization')) ?? sessionCookie(req.header('Cookie'))
}

/**
 * `Set-Cookie` carrying the session, or clearing it when `token` is null.
 *
 * `Secure` follows the request's scheme rather than being unconditional: a
 * local `npm run dev:full` serves http, and Safari drops a Secure cookie there
 * — which would silently un-fix this on the machine where it gets tested.
 */
export function sessionCookieHeader(token: string | null, requestUrl: string): string {
  const secure = new URL(requestUrl).protocol === 'https:' ? '; Secure' : ''
  const attrs = `Path=/; HttpOnly; SameSite=Lax${secure}`
  return token
    ? `${SESSION_COOKIE}=${token}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; ${attrs}`
    : `${SESSION_COOKIE}=; Max-Age=0; ${attrs}`
}

export async function userFromToken(
  db: D1Database,
  token: string,
  /** `X-Client-Version`, when the caller has it (#604). */
  clientVersion?: string | null,
): Promise<UserRow | null> {
  const session = await sessionByToken(db, token)
  if (!session) return null
  if (session.expires_at <= Date.now()) {
    // By the key actually matched, not the presented value — which is not what
    // the row is keyed by, so the delete would miss and the row would outlive
    // its own expiry, to be re-checked and re-skipped forever (#410).
    await db
      .prepare('DELETE FROM sessions WHERE token = ?')
      .bind(session.token)
      .run()
    return null
  }
  const user = await db
    .prepare('SELECT * FROM profiles WHERE id = ?')
    .bind(session.user_id)
    .first<UserRow>()
  // Every authenticated request lands here, which makes it the one place that
  // knows a member is still using the app between sign-ins (#406). Throttled —
  // see LAST_SEEN_REFRESH_MS.
  if (user) await touchLastSeen(db, user, clientVersion)
  return user
}

// ---------------------------------------------------------------------------
// Routes (mounted at /api/auth)
// ---------------------------------------------------------------------------
export const authApp = new Hono<Env>()

/**
 * The answer to every successful sign-in: the session as a cookie for the web
 * (#370) and in the body for the mobile app, which stores it in SecureStore.
 * Routing them both through here is what stops a new sign-in path from minting
 * a session and forgetting the cookie.
 */
async function sessionResponse(c: Context<Env>, token: string, user: UserRow, rootId: string = user.id) {
  c.header('Set-Cookie', sessionCookieHeader(token, c.req.url))
  return c.json({ token, user: serializeUser(user), profiles: await profilesOf(c.env.DB, user, rootId) })
}

/**
 * Open a session on a profile whose address has just been proved elsewhere —
 * the invitation of a club (#852), whose code went to that address. Never a
 * shortcut around proving it.
 */
export async function signInAs(c: Context<Env>, userId: string) {
  const user = await c.env.DB.prepare('SELECT * FROM profiles WHERE id = ?').bind(userId).first<UserRow>()
  if (!user) return c.json({ error: 'no_account' }, 403)
  return sessionResponse(c, await createSession(c.env.DB, user.id), user)
}

// The store-review account, if configured (see the Env type). Both the email
// and the code must be set for the bypass to exist at all — otherwise
// REVIEW_LOGIN_EMAIL is just an ordinary address on the normal OTP path.
const reviewLoginConfigured = (env: Env['Bindings']) =>
  !!env.REVIEW_LOGIN_EMAIL && !!env.REVIEW_LOGIN_CODE

const isReviewEmail = (env: Env['Bindings'], email: string) =>
  reviewLoginConfigured(env) && email.toLowerCase() === env.REVIEW_LOGIN_EMAIL!.toLowerCase()

// Request an email OTP. Always returns ok (don't leak account existence).
authApp.post('/email/request', async (c) => {
  const { email } = await c.req.json<{ email?: string }>()
  if (!email || !email.includes('@')) return c.json({ error: 'invalid_email' }, 400)

  // The review account never receives an email: its code is fixed and set out
  // of band, so requesting one is a no-op the reviewer can tap through.
  if (isReviewEmail(c.env, email)) return c.json({ ok: true })

  const user = await userByEmail(c.env.DB, email)
  // Only generate/send a code when an account exists, but respond identically.
  if (!user) return c.json({ ok: true })

  const code = genOtp()
  const codeHash = await hashOtp(email, code)
  await c.env.DB.prepare(
    `INSERT INTO auth_otp (email, code_hash, expires_at, attempts)
     VALUES (lower(?), ?, ?, 0)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`,
  )
    .bind(email, codeHash, Date.now() + OTP_TTL_MS)
    .run()

  await sendOtpEmail(c.env, email, code)

  return c.json({ ok: true, ...shownCode(c.env, code) })
})

// Verify an email OTP and create a session.
authApp.post('/email/verify', async (c) => {
  const { email, code } = await c.req.json<{ email?: string; code?: string }>()
  if (!email || !code) return c.json({ error: 'invalid_request' }, 400)

  // Store-review bypass: the fixed code stands in for the emailed one, for the
  // one configured account only. A real user row is still required, so this
  // grants no more access than the account itself has. A wrong code falls
  // through and fails on the empty OTP table below, as any bad code would.
  if (isReviewEmail(c.env, email) && code === c.env.REVIEW_LOGIN_CODE) {
    const user = await userByEmail(c.env.DB, email)
    if (!user) return c.json({ error: 'no_account' }, 403)
    const token = await createSession(c.env.DB, user.id, user.origin_id)
    return sessionResponse(c, token, user, user.origin_id)
  }

  const row = await c.env.DB.prepare(
    'SELECT code_hash, expires_at, attempts FROM auth_otp WHERE email = lower(?)',
  )
    .bind(email)
    .first<{ code_hash: string; expires_at: number; attempts: number }>()

  if (!row || row.expires_at <= Date.now()) return c.json({ error: 'invalid_code' }, 401)
  if (row.attempts >= OTP_MAX_ATTEMPTS) return c.json({ error: 'too_many_attempts' }, 429)

  const codeHash = await hashOtp(email, code)
  if (codeHash !== row.code_hash) {
    await c.env.DB.prepare('UPDATE auth_otp SET attempts = attempts + 1 WHERE email = lower(?)')
      .bind(email)
      .run()
    return c.json({ error: 'invalid_code' }, 401)
  }

  const user = await userByEmail(c.env.DB, email)
  if (!user) return c.json({ error: 'no_account' }, 403)

  await c.env.DB.prepare('DELETE FROM auth_otp WHERE email = lower(?)').bind(email).run()
  const token = await createSession(c.env.DB, user.id, user.origin_id)
  return sessionResponse(c, token, user, user.origin_id)
})

// Sign in with a Google/Apple ID token.
authApp.post('/oauth', async (c) => {
  const { provider, idToken } = await c.req.json<{ provider?: string; idToken?: string }>()
  if (!provider || !idToken || !(provider in OAUTH_PROVIDERS)) {
    return c.json({ error: 'invalid_request' }, 400)
  }
  const cfg = OAUTH_PROVIDERS[provider as Provider]
  const audiences = (c.env[cfg.audEnv] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (audiences.length === 0) return c.json({ error: 'provider_not_configured' }, 500)

  let claims: OidcClaims
  try {
    claims = await verifyOidcJwt(idToken, { jwksUrl: cfg.jwksUrl, issuers: cfg.issuers, audiences })
  } catch (e) {
    console.error('[auth] oauth verify failed', (e as Error).message)
    return c.json({ error: 'invalid_token' }, 401)
  }

  const db = c.env.DB
  // Prefer an existing identity link, else match by email.
  const link = await db
    .prepare('SELECT user_id FROM auth_identities WHERE provider = ? AND subject = ?')
    .bind(provider, claims.sub)
    .first<{ user_id: string }>()

  let user: UserRow | null = null
  let originId: string | undefined
  if (link) {
    user = await db.prepare('SELECT * FROM profiles WHERE id = ?').bind(link.user_id).first<UserRow>()
  } else if (claims.email) {
    const found = await userByEmail(db, claims.email)
    user = found
    originId = found?.origin_id
    if (found) {
      // Linked to the address's own profile, not to the one it landed on
      // (#702): Nathan's Google account is Nathan's, even if it opened Chloé's.
      await db
        .prepare('INSERT OR IGNORE INTO auth_identities (provider, subject, user_id) VALUES (?, ?, ?)')
        .bind(provider, claims.sub, found.origin_id)
        .run()
    }
  }

  if (!user) return c.json({ error: 'no_account' }, 403)
  const token = await createSession(db, user.id, originId)
  return sessionResponse(c, token, user, originId)
})

// Current user from either credential — the cookie is how the web restores a
// session it no longer holds a token for (#370).
authApp.get('/me', async (c) => {
  const token = requestToken(c.req)
  if (!token) return c.json({ error: 'unauthorized' }, 401)
  const user = await userFromToken(c.env.DB, token, c.req.header('X-Client-Version'))
  if (!user) return c.json({ error: 'unauthorized' }, 401)
  // The profiles too (#640): a boot that restores a session has signed in
  // without the sign-in response, and the switcher needs the list either way.
  // From who signed in (#702), so a delegate is always offered their own.
  return c.json({
    user: serializeUser(user),
    profiles: await profilesOf(c.env.DB, user, await sessionRoot(c.env.DB, token, user)),
  })
})

/**
 * Become another profile of the same address (#640): a parent signed in as
 * themselves opens their child's, without a second code.
 *
 * A session stays one member's. Every rule the API asks — `administers`,
 * `mayAnswerFor`, `mayManageTeam` — is a question about one member, and a
 * session standing for a family would have to answer it for several at once.
 * So switching is signing in again: a fresh session for the target, and the
 * one presented is revoked, so a device never holds two.
 *
 * The address is read now, not when the session was opened: an administrator
 * who gives the child an address of their own has taken the child out of the
 * parent's reach, and that has to hold from that moment.
 *
 * The refusal is the same for a member who does not exist and one who exists
 * elsewhere — 403 either way — so the route cannot be used to learn who has an
 * account.
 */
authApp.post('/switch', async (c) => {
  const token = requestToken(c.req)
  if (!token) return c.json({ error: 'unauthorized' }, 401)
  const current = await userFromToken(c.env.DB, token, c.req.header('X-Client-Version'))
  if (!current) return c.json({ error: 'unauthorized' }, 401)

  const { userId } = await c.req.json<{ userId?: unknown }>().catch(() => ({ userId: undefined }))
  if (typeof userId !== 'string' || !userId) return c.json({ error: 'invalid_request' }, 400)
  // What is reachable is read from who signed in, not from the profile the
  // session is now (#702): Nathan, acting as Chloé who delegated to him, goes
  // back to Nathan — and never on to whoever delegated to Chloé.
  const root = await sessionRoot(c.env.DB, token, current)
  if (userId === current.id) return sessionResponse(c, token, current, root)

  // Read now, not when the session opened: a delegation withdrawn, or a
  // child given an address of their own, takes effect at once (#640, #655).
  const target = await c.env.DB.prepare('SELECT * FROM profiles WHERE id = ?').bind(userId).first<UserRow>()
  if (!target || !(await profileReaches(c.env.DB, root, target.id))) {
    return c.json({ error: 'not_allowed' }, 403)
  }

  const fresh = await createSession(c.env.DB, target.id, root)
  await c.env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(await sessionKey(token)).run()
  return sessionResponse(c, fresh, target, root)
})

// Revoke the current session: the row goes, and so does the cookie — leaving
// it would send a dead credential on every subsequent request.
authApp.post('/logout', async (c) => {
  const token = requestToken(c.req)
  // By digest, the form the row is stored in (#410).
  if (token) {
    await c.env.DB
      .prepare('DELETE FROM sessions WHERE token = ?')
      .bind(await sessionKey(token))
      .run()
  }
  c.header('Set-Cookie', sessionCookieHeader(null, c.req.url))
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Dev login — preview deployments only (#313)
// ---------------------------------------------------------------------------
//
// Previews are a production build against a real backend, so the client-side
// "pick any user" login cannot work: it mints no session, and every API call
// is rejected. These two endpoints give the picker a real session instead.
//
// Both are a deliberate way in and exist ONLY where DEV_LOGIN_ENABLED says so.
// Anywhere else they answer 404, so the feature is invisible rather than merely
// refused. A preview's address is public and its database names real members
// (#909), so there one shared password stands before the LIST as well as before
// the sign-in: the list alone would publish everybody.
const DEV_PASSWORD_ATTEMPTS = 10
const DEV_PASSWORD_WINDOW_MS = 15 * 60 * 1000

/** Why this request may not use the dev login, or null. `password` absent is a question, not a try. */
async function devLoginRefusal(c: Context<Env>, password: unknown): Promise<Response | null> {
  const mode = c.env.DEV_LOGIN_ENABLED
  if (mode === 'open') return null
  const expected = c.env.DEV_LOGIN_PASSWORD
  if (mode !== 'true' || !expected) return c.json({ error: 'not_found' }, 404)
  if (typeof password !== 'string' || !password) return c.json({ error: 'password_required' }, 401)

  // Counted before it is compared, per address, in the table of the codes: no
  // e-mail looks like this key. A success clears the count.
  const now = Date.now()
  const key = `dev-login:${await sha256Hex(c.req.header('CF-Connecting-IP') ?? '')}`
  const row = await c.env.DB.prepare(
    `INSERT INTO auth_otp (email, code_hash, expires_at, attempts) VALUES (?1, '', ?2, 1)
     ON CONFLICT(email) DO UPDATE SET
       attempts = CASE WHEN expires_at <= ?3 THEN 1 ELSE attempts + 1 END,
       expires_at = CASE WHEN expires_at <= ?3 THEN ?2 ELSE expires_at END
     RETURNING attempts`,
  ).bind(key, now + DEV_PASSWORD_WINDOW_MS, now).first<{ attempts: number }>()
  if ((row?.attempts ?? Infinity) > DEV_PASSWORD_ATTEMPTS) return c.json({ error: 'too_many_attempts' }, 429)
  // Digests, so how long the comparison takes says nothing about the password.
  if ((await sha256Hex(password)) !== (await sha256Hex(expected))) return c.json({ error: 'wrong_password' }, 401)
  await c.env.DB.prepare('DELETE FROM auth_otp WHERE email = ?').bind(key).run()
  return null
}

// A user row plus the two derived columns the picker needs. Both come from the
// LEFT JOIN / subquery below, so both are absent for a member with no club and
// no captaincy — and undefined when a caller hands us a plain user row.
type DevUserRow = UserRow & {
  club_name?: string | null
  captain_team_numbers?: string | null
}

function serializeDevUser(r: DevUserRow) {
  // group_concat gives '3,5' (or NULL when the member captains nothing). D1
  // types the column as string, but SQLite hands back a number when a single
  // team matches, so coerce before splitting.
  const captainOf = r.captain_team_numbers
    ? [
        ...new Set(
          String(r.captain_team_numbers)
            .split(',')
            .map((n) => Number(n))
            .filter((n) => Number.isFinite(n)),
        ),
      ].sort((a, b) => a - b)
    : []
  return {
    ...serializeUser(r),
    ...(r.club_name ? { clubName: r.club_name } : {}),
    ...(captainOf.length > 0 ? { captainOf } : {}),
  }
}

// The picker's list. Deliberately the preview database's own users, not the
// mock fixtures — logging in as somebody who does not exist there is what made
// every screen come up empty.
//
// A name does not say who administers what (#345), so each row carries the club
// name and the teams the member captains — captaincy is derived from
// teams.captain_id, which the client cannot see before signing in.
//
// GET is how a client learns which it is — open, asking for a password, or not
// there; POST carries the password.
authApp.get('/dev/users', async (c) => (await devLoginRefusal(c, undefined)) ?? devUsers(c))
authApp.post('/dev/users', async (c) => {
  const { password } = await c.req.json<{ password?: string }>().catch(() => ({ password: undefined }))
  return (await devLoginRefusal(c, password)) ?? devUsers(c)
})

async function devUsers(c: Context<Env>) {
  const { results } = await c.env.DB.prepare(
    `SELECT u.*,
            c.display_name AS club_name,
            k.numbers AS captain_team_numbers
       FROM profiles u
       LEFT JOIN clubs c ON c.id = u.club_id
       -- Every captaincy in one pass over the teams (#880): asked per member,
       -- it read the whole table once for each of them.
       -- Scoped to the active phases. Unscoped, a captain who has held team 5
       -- for three phases came back as "5, 5, 5", and past captaincies are not
       -- what one is about to test anyway.
       LEFT JOIN (SELECT t.captain_id, group_concat(t.number) AS numbers
                    FROM teams t
                    JOIN phases p ON p.id = t.phase_id
                   WHERE t.captain_id <> ''
                     AND t.is_archived = 0
                     AND p.status = 'active'
                   GROUP BY t.captain_id) k ON k.captain_id = u.id
      ORDER BY CASE u.role
                 WHEN 'general_admin' THEN 0
                 WHEN 'club_admin' THEN 1
                 ELSE 2
               END,
               u.last_name, u.first_name, u.email`,
  ).all<DevUserRow>()
  return c.json({ users: (results ?? []).map(serializeDevUser) })
}

// Sign in as any user. Issues exactly the same session as
// the OTP and OAuth paths, so everything downstream is unchanged.
authApp.post('/dev/login', async (c) => {
  const { userId, password } = await c.req.json<{ userId?: string; password?: string }>()
    .catch(() => ({ userId: undefined, password: undefined }))
  const refusal = await devLoginRefusal(c, password)
  if (refusal) return refusal
  if (!userId) return c.json({ error: 'invalid_user' }, 400)
  const user = await c.env.DB.prepare('SELECT * FROM profiles WHERE id = ?')
    .bind(userId)
    .first<UserRow>()
  if (!user) return c.json({ error: 'no_account' }, 403)
  const token = await createSession(c.env.DB, user.id)
  return sessionResponse(c, token, user)
})
