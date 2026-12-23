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

/** Fetch a URL's raw text body from the browser; null when unreachable. Used for the dafunker XML endpoints (see ffttClub.ts, ffttGamesXml.ts). */
export async function fetchTextFromBrowser(url: string): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null
    return await res.text()
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

/** The FFTT current season, read on the `Current-Season` header ("27" → "2026/2027"). */
export async function fetchFfttCurrentSeasonFromBrowser(): Promise<{ id: string; displayName: string } | null> {
  const r = await fetchSmartpingFromBrowser(SMARTPING_CONTESTS_URL_FOR_SEASON)
  return seasonFromCurrentSeasonHeader(r?.season)
}
