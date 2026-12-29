// Browser-side FFTT client (#231 follow-up, #853). FFTT blocks Cloudflare's
// egress IPs for some of its hosts, so the team, pool and calendar reads run
// in the browser and the parsed payload is handed to our API, which stays
// authoritative over validation and persistence. apiv2's public smartping
// endpoints send `access-control-allow-origin: *` and expose the
// `Current-Season` header; its GraphQL API answers 401 since December 2026.

import { CURRENT_SEASON_HEADER, SMARTPING_CONTESTS_URL_FOR_SEASON, seasonFromCurrentSeasonHeader } from './ffttSmartping'

const TIMEOUT_MS = 15000

/** One smartping GET from the browser: its JSON body and the season it was served for; null when unreachable. */
export async function fetchSmartpingFromBrowser(url: string): Promise<{ body: unknown; season: string | null } | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal })
    if (!res.ok) return null
    return { body: await res.json(), season: res.headers.get(CURRENT_SEASON_HEADER) }
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * How dafunker is asked (#883): one small server, for every import. Bringing a
 * club in reads a hundred pages of it, so they go a few at a time, and one it
 * drops is asked again after a pause. A request waiting to be retried keeps its
 * place, so when they all fail the whole queue waits.
 */
export const DAFUNKER = {
  atOnce: 4,
  /** Milliseconds before the second and the third try. */
  retryAfter: [700, 2500] as readonly number[],
}

let running = 0
const waiting: (() => void)[] = []

async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (running >= DAFUNKER.atOnce) await new Promise<void>((resolve) => waiting.push(resolve))
  else running++
  try {
    return await run()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

/** One try: the body, or null and whether asking again may help. */
async function tryText(url: string): Promise<{ text: string } | { text: null; again: boolean }> {
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => { timedOut = true; controller.abort() }, TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (res.ok) return { text: await res.text() }
    return { text: null, again: res.status === 429 || res.status >= 500 }
  } catch {
    // Dropped, or refused without a CORS header, which reads the same here. A
    // page that has already taken fifteen seconds is not waited for twice.
    return { text: null, again: !timedOut }
  } finally {
    clearTimeout(timeout)
  }
}

/** A dafunker page's text, from the browser or the app; null when it could not be read (ffttClub.ts, ffttGamesXml.ts, ffttPlayers.ts). */
export function fetchTextFromBrowser(url: string): Promise<string | null> {
  return inTurn(async () => {
    for (let tries = 0; ; tries++) {
      const read = await tryText(url)
      if (read.text !== null || !read.again || tries >= DAFUNKER.retryAfter.length) return read.text
      await new Promise((resolve) => setTimeout(resolve, DAFUNKER.retryAfter[tries]))
    }
  })
}

/** The FFTT current season, read on the `Current-Season` header ("27" → "2026/2027"). */
export async function fetchFfttCurrentSeasonFromBrowser(): Promise<{ id: string; displayName: string } | null> {
  const r = await fetchSmartpingFromBrowser(SMARTPING_CONTESTS_URL_FOR_SEASON)
  return seasonFromCurrentSeasonHeader(r?.season)
}
