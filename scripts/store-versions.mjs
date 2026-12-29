// ---------------------------------------------------------------------------
// What each store actually serves (#708)
//
// `CLIENT_LATEST_VERSION` is raised in the release's bump PR, so it went live
// on the deploy that followed — before EAS had built anything, and days before
// Apple and Google had approved it. Every member saw "une mise à jour est
// disponible", pressed it, and found the version they already had.
//
// So the server no longer advertises a version on the var's word alone: it
// advertises the lower of the var and what the stores publish. This script is
// the "what the stores publish" half. It reads both, and writes one row per
// platform into `store_releases`, which `GET /api/client-version` reads.
//
//   App Store  The public lookup — no credential, and it answers the version
//              on the product page. It lags a release by a few hours (Apple
//              caches it), which is the harmless direction.
//   Play       No public endpoint. The Play Developer API, with the service
//              account EAS Submit already uses: the most public track that
//              holds a release (see PUBLIC_TRACKS). Only a release Google has
//              PUBLISHED counts, and to everyone: one in review is not in the
//              store yet (#903), and a staged rollout cannot be
//              installed by anyone outside its fraction, even by hand.
//
// A store that cannot be read is NOT written: the last known row stays, and the
// script exits non-zero so the run is red. Unknown never becomes a version.
//
// And the App Store's row never goes backwards (#838). Apple's lookup answers
// the old version and the new one in turn for hours after a release (1.11.0 at
// 08:54, 1.10.0 at 09:25), so writing every read made the banner come and go.
// A read older than the stored row is logged and left out. A release actually
// pulled from the App Store is rare enough to fix by hand in the table. Play is
// not held: Google's API states each release's own state, so an older answer
// there is a release halted, or one announced too early.
//
// Run by .github/workflows/store-versions.yml every hour. By hand it prints
// what it read and writes nothing without --apply.
// ---------------------------------------------------------------------------

import { execFileSync } from 'node:child_process'
import { createSign } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DB = 'clubping-fr-prod'

/** Both stores list the app under this id (mobile/app.json). */
export const APP_ID = 'fr.clubping.app'

// The same grammar as src/lib/clientVersion.ts: dotted digits, at most four
// parts. A value outside it is never written — the worker would drop it anyway,
// and SQL is built from it below.
const DOTTED = /^\d+(?:\.\d+){0,3}$/

export const isDotted = (value) => typeof value === 'string' && DOTTED.test(value)

const parts = (v) => v.split('.').map(Number)

/** -1, 0 or 1, missing trailing parts counting as 0 — compareVersions' rule. */
export function compareDotted(a, b) {
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0)
    if (diff !== 0) return diff < 0 ? -1 : 1
  }
  return 0
}

/** The version the App Store lookup answers, or null when it names none. */
export function appStoreVersion(lookup) {
  const version = lookup?.results?.[0]?.version
  return isDotted(version) ? version : null
}

/**
 * The version a Play release is named for.
 *
 * Play names a release after its bundle's versionName when the uploader sets
 * no name ("1.7.0"); the console's own default is "<versionCode> (1.7.0)". The
 * dotted part is the version either way — a bare versionCode has no dot, so it
 * cannot be mistaken for one.
 */
export function releaseVersion(name) {
  const match = typeof name === 'string' ? name.match(/\d+(?:\.\d+){1,3}/) : null
  return match ? match[0] : null
}

/**
 * The tracks members can install from, most public first. `internal` is not
 * one: it is the release crew's track, where every build lands before anyone
 * else sees it (eas.json submits there).
 *
 * The app went out on closed testing (`alpha`) and production had no release
 * at all when this was written — so "production" alone read as "nothing
 * published" and the banner never showed on Android. Reading the most public
 * track that holds a release is right on both days: it is closed testing now,
 * and production by itself the day its first release is rolled out.
 */
export const PUBLIC_TRACKS = ['production', 'beta', 'alpha']

const PUBLISHED = 'RELEASE_LIFECYCLE_STATE_PUBLISHED'

/**
 * The newest version a track serves to EVERYONE on it, or null.
 *
 * Two lists of the same releases, because neither says enough (#903):
 *
 *   `summaries`  (tracks.releases.list) says whether Google has published a
 *                release — but calls a 10% rollout, or a halted one, published.
 *   `track`      (edits.tracks) says how far a release is rolled out — but as
 *                the console was last left: `completed` from the moment it is
 *                sent for review, with the version members still have gone from
 *                the list. 1.13.0 was announced that way hours before Google
 *                had looked at it.
 *
 * So: published by the first, and not partial by the second. A release also
 * listed in another state (a change to it in review) waits for the answer.
 */
export function trackVersion(track, summaries) {
  const codes = (releases, of) => new Set(releases.flatMap(of).map(String))
  const codesOf = (r) => (r.activeArtifacts ?? []).map((a) => a.versionCode)
  const all = summaries?.releases ?? []
  const waiting = codes(all.filter((r) => r.releaseLifecycleState !== PUBLISHED), codesOf)
  const partial = codes(
    (track?.releases ?? []).filter((r) => r.status !== 'completed'),
    (r) => r.versionCodes ?? [],
  )
  const versions = all
    .filter((r) => r.releaseLifecycleState === PUBLISHED)
    .filter((r) => !codesOf(r).some((code) => waiting.has(String(code)) || partial.has(String(code))))
    .map((r) => releaseVersion(r.releaseName))
    .filter(isDotted)
  if (versions.length === 0) return null
  return versions.reduce((a, b) => (compareDotted(a, b) >= 0 ? a : b))
}

/**
 * What Play serves members: the most public track that has a version.
 * `summaries` is each public track's release list, by track name.
 */
export function playPublicVersion(listing, summaries) {
  const tracks = listing?.tracks ?? []
  for (const name of PUBLIC_TRACKS) {
    const version = trackVersion(tracks.find((t) => t.track === name), summaries?.[name])
    if (version) return { track: name, version }
  }
  return null
}

/** Whose reads can lag behind themselves, and are held for it. */
const LAGGING = ['ios']

/**
 * What may be written: every read, but an App Store one older than its stored
 * row (#838).
 * `held` lists the reads left out, to be said in the log — a lagging lookup is
 * expected after a release, not a failure, so it does not turn the run red.
 * A stored value that is not a version does not hold anything back.
 */
export function forwardOnly(found, stored) {
  const write = {}
  const held = []
  for (const [platform, read] of Object.entries(found)) {
    const kept = stored?.[platform]
    if (LAGGING.includes(platform) && isDotted(read) && isDotted(kept) && compareDotted(read, kept) < 0) held.push({ platform, read, kept })
    else write[platform] = read
  }
  return { write, held }
}

/** One upsert per platform read. Values are checked here, not trusted. */
export function upsertSql(found, checkedAt) {
  const rows = Object.entries(found).filter(([, v]) => isDotted(v))
  if (rows.length === 0) return null
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(checkedAt)) throw new Error(`bad timestamp: ${checkedAt}`)
  const values = rows.map(([platform, v]) => {
    if (platform !== 'ios' && platform !== 'android') throw new Error(`unknown platform: ${platform}`)
    return `('${platform}', '${v}', '${checkedAt}')`
  })
  return (
    'INSERT INTO store_releases (platform, version, checked_at) VALUES ' +
    values.join(', ') +
    ' ON CONFLICT(platform) DO UPDATE SET version = excluded.version, checked_at = excluded.checked_at'
  )
}

/** The rows `wrangler d1 execute --json` answers, as { platform: version }. */
export function storedVersions(output) {
  const rows = JSON.parse(output)?.[0]?.results ?? []
  return Object.fromEntries(rows.filter((r) => isDotted(r.version)).map((r) => [r.platform, r.version]))
}

function readStored() {
  const output = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', DB, '--remote', '--json', '--command', 'SELECT platform, version FROM store_releases'],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  )
  return storedVersions(output)
}

// --- Reading the stores ----------------------------------------------------

async function readAppStore() {
  // country=fr: the lookup answers per storefront, and this app is French.
  const res = await fetch(`https://itunes.apple.com/lookup?bundleId=${APP_ID}&country=fr`)
  if (!res.ok) throw new Error(`App Store lookup answered ${res.status}`)
  const version = appStoreVersion(await res.json())
  if (!version) throw new Error('App Store lookup named no version')
  return version
}

const base64url = (data) => Buffer.from(data).toString('base64url')

/** An OAuth access token for the service account, by the JWT-bearer grant. */
async function googleAccessToken(key) {
  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64url(
    JSON.stringify({
      iss: key.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: key.token_uri ?? 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 600,
    }),
  )
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(key.private_key, 'base64url')
  const res = await fetch(key.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.access_token) {
    // Google's own words: they name the account and what it lacks.
    throw new Error(`Google token refused (${res.status}): ${body.error_description ?? body.error ?? 'no body'}`)
  }
  return body.access_token
}

/**
 * The service account: the CI secret's JSON, or the file EAS Submit and
 * fastlane already read on a release machine.
 */
function playKey() {
  const fromEnv = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT
  if (fromEnv) return JSON.parse(fromEnv)
  const file = path.join(ROOT, 'mobile', 'google-play-service-account.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  throw new Error('no Play service account (GOOGLE_PLAY_SERVICE_ACCOUNT, or mobile/google-play-service-account.json)')
}

async function readPlay() {
  const token = await googleAccessToken(playKey())
  const app = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${APP_ID}`
  const api = `${app}/edits`
  const call = async (url, method = 'GET') => {
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` } })
    const body = res.status === 204 ? null : await res.json().catch(() => null)
    if (!res.ok) throw new Error(`Play answered ${res.status} to ${method} ${url}: ${body?.error?.message ?? ''}`)
    return body
  }
  // Whether Google has published each release (#903). A track this
  // cannot be read for fails the whole read: guessing is how 1.13.0 went out.
  const summaries = Object.fromEntries(
    await Promise.all(PUBLIC_TRACKS.map(async (t) => [t, await call(`${app}/tracks/${t}/releases`)])),
  )
  // Tracks are only readable inside an edit. Nothing is changed in it, and it
  // is deleted rather than committed: an edit left open blocks nothing, but it
  // is somebody else's console state.
  const edit = await call(api, 'POST')
  try {
    const found = playPublicVersion(await call(`${api}/${edit.id}/tracks`), summaries)
    if (!found) throw new Error(`no release published to everyone, with a version name, on ${PUBLIC_TRACKS.join(', ')}`)
    console.log(`  (Play track: ${found.track})`)
    return found.version
  } finally {
    await call(`${api}/${edit.id}`, 'DELETE').catch(() => {})
  }
}

// --- Main ------------------------------------------------------------------

async function main() {
  const apply = process.argv.includes('--apply')
  const found = {}
  const failures = []
  for (const [platform, read] of [
    ['ios', readAppStore],
    ['android', readPlay],
  ]) {
    try {
      found[platform] = await read()
      console.log(`✔ ${platform}: ${found[platform]}`)
    } catch (error) {
      failures.push(platform)
      console.error(`✘ ${platform}: ${error.message} — its last known row is kept`)
    }
  }

  // Without the stored rows, nothing tells a lagging read from a new one: the
  // write is skipped rather than risk going backwards (#838). By hand, without
  // --apply, the plan is still printed from what was read.
  let stored = {}
  try {
    stored = readStored()
  } catch (error) {
    if (apply) {
      console.error(`✘ store_releases unreadable, nothing written: ${error.message}`)
      process.exit(1)
    }
    console.error(`(store_releases unreadable — the plan below ignores it: ${error.message})`)
  }
  const { write, held } = forwardOnly(found, stored)
  for (const { platform, read, kept } of held) {
    console.log(`↺ ${platform}: the store answered ${read}, older than ${kept} — ${kept} is kept`)
  }

  const sql = upsertSql(write, new Date().toISOString())
  if (!sql) {
    console.error('Nothing read, nothing written.')
  } else if (!apply) {
    console.log(`\nWould run on ${DB}:\n  ${sql}\n\nNothing written — pass --apply.`)
  } else {
    execFileSync('npx', ['wrangler', 'd1', 'execute', DB, '--remote', '--command', sql], {
      cwd: ROOT,
      stdio: 'inherit',
    })
  }
  if (failures.length > 0) process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
