import type { Address, Club } from '../types'
import { UNNAMED_HALL } from './address'
import { agrDirectoryClubFor, parseAgrClub, parseAgrClubs, type AgrDirectoryFetch } from './agrDirectory'
import { agrSiteOfAffiliation, type AgrSite } from './agrSites'
import { AGR_FEDERATION_ID, clubAffiliations } from './federations'
import { hasVenueInfo, parseClubDetailXml } from './ffttClub'

/**
 * Filling an opponent's hall from FFTT (#613).
 *
 * The imports create an opponent's club with a number and a name, so an away
 * match had no place to show (#611). FFTT publishes each club's hall, but
 * blocks Cloudflare's egress: the browser reads it and hands it to
 * `POST /clubs/:id/fftt-venue`, which only ever fills a club with no address.
 *
 * A club of the AGR alone has no FFTT record: its hall is in the directory of
 * its AGR site (#857, #858), found by its number or its name.
 *
 * The reading and the writing are passed in, so this is the rule alone —
 * which clubs to ask about, what counts as a hall, and what the run tallies.
 */

export type ClubVenue = Omit<Address, 'id' | 'isDefault'>

export interface VenueFillDeps {
  /** The club's FFTT detail XML, or null when FFTT did not answer. */
  fetchXml: (affiliationNumber: string) => Promise<string | null>
  /** The AGR's pages, for the clubs the FFTT does not know (#857). */
  fetchAgr?: AgrDirectoryFetch
  /** Writes the hall; false when the API refused or failed. */
  write: (clubId: string, venue: ClubVenue) => Promise<boolean>
  /** Called after each club, for a progress line. */
  onProgress?: (done: number, total: number) => void
}

export interface VenueFillResult {
  /** Clubs that now have their hall. */
  filled: number
  /** The federation answered, with no address to give. */
  noInfo: number
  /** It did not answer, or the write did not land. */
  failed: number
}

/** How many requests run at once — a courtesy to small servers. */
const CONCURRENCY = 4

/** The AGR site a club's hall is read off: none for a club the FFTT knows. */
const agrSiteFor = (c: Club): AgrSite | null => (c.affiliationNumber ? null
  : agrSiteOfAffiliation(clubAffiliations(c).find((a) => a.federationId === AGR_FEDERATION_ID)))

/** The clubs worth asking about: one a federation publishes the hall of, and no address yet. */
export function clubsMissingVenue(clubs: Club[]): Club[] {
  return clubs.filter((c) => !c.isArchived && (!!c.affiliationNumber || agrSiteFor(c) !== null) && (c.addresses ?? []).length === 0)
}

/** The hall a club detail describes, or null when it gives no place at all. */
export function venueFromClubDetailXml(xml: string): ClubVenue | null {
  const d = parseClubDetailXml(xml)
  if (!d || !hasVenueInfo(d)) return null
  return { label: d.venueLabel || UNNAMED_HALL, street: d.street, postalCode: d.postalCode, city: d.city }
}

export async function fillVenuesFromFftt(clubs: Club[], deps: VenueFillDeps): Promise<VenueFillResult> {
  const queue = clubsMissingVenue(clubs)
  const result: VenueFillResult = { filled: 0, noInfo: 0, failed: 0 }
  let next = 0
  let done = 0

  // One directory per site for the whole run: it is where each club's page is found.
  const directories = new Map<AgrSite, Promise<string | null>>()
  /** The hall; null when there is none to give, undefined when nobody answered. */
  const read = async (club: Club): Promise<ClubVenue | null | undefined> => {
    const site = agrSiteFor(club)
    if (!site) {
      const xml = await deps.fetchXml(club.affiliationNumber)
      return xml === null ? undefined : venueFromClubDetailXml(xml)
    }
    if (!deps.fetchAgr) return null
    if (!directories.has(site)) directories.set(site, deps.fetchAgr({ page: 'clubs' }, site))
    const list = await directories.get(site)!
    if (list === null) return undefined
    const entry = agrDirectoryClubFor(club, parseAgrClubs(list))
    if (!entry) return null
    const page = await deps.fetchAgr({ page: 'club', club: entry.value }, site)
    return page === null ? undefined : parseAgrClub(page)?.venue ?? null
  }

  const worker = async () => {
    while (next < queue.length) {
      const club = queue[next++]
      const venue = await read(club)
      if (venue === undefined) result.failed++
      else if (venue === null) result.noInfo++
      else if (await deps.write(club.id, venue)) result.filled++
      else result.failed++
      deps.onProgress?.(++done, queue.length)
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))
  return result
}
