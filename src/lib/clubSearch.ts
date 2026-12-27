// Finding a club to invite by its name or its number (#852).
//
// Three sources: the clubs the app holds, the FFTT's own directory, and the
// AGR's two, the Haut-Rhin's (#857) and the Bas-Rhin's (#858).
import type { Club } from '../types'
import { agrDirectoryClubFor, searchAgrDirectory, type AgrDirectoryClub } from './agrDirectory'
import { isValidAffiliationNumber } from './clubAdminRequests'
import { AGR_SITE_ORGANIZATIONS, agrSiteOfAffiliation, agrSiteOfNumber, departmentOf, type AgrSite } from './agrSites'
import { matchFederationClub } from './federationClubMatch'
import { AGR_FEDERATION_ID, clubAffiliations } from './federations'
import { clubNameFromFederation, normalizeFfttName } from './ffttNames'
import { parseFlatXmlRecords } from './ffttPlayers'

export interface FoundClub {
  /** Ours, when we hold it. */
  clubId?: string
  clubName: string
  ffttNumber: string
  agrNumber: string
  agrName: string
  organizationId: string
}

/** What the FFTT's search is worth below this: hundreds of clubs. */
export const CLUB_SEARCH_MIN_LETTERS = 3
/** Of each source: more is a query to refine, not a list to read. */
export const CLUB_SEARCH_LIMIT = 12

/** The AGR's short forms: « STBG CTS » is a club of Strasbourg. */
const SHORT_FORMS: Readonly<Record<string, string>> = { st: 'saint', ste: 'sainte', stbg: 'strasbourg' }

/** Words as both sides are compared: no accent, no case, « St » as « Saint ». */
const wordsOf = (text: string): string[] =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\./g, '').split(/[^a-z0-9]+/).filter(Boolean)
    .map((w) => SHORT_FORMS[w] ?? w)

/** What a town's name is joined with, and the AGR writes « WILLER/THUR » without. */
const JOINING = new Set(['sur', 'sous', 'en', 'de', 'du', 'des', 'la', 'le', 'les'])

/** Every word typed starts a word of the name, in any order — « sur » and the like aside. */
export function clubNameMatches(name: string, query: string): boolean {
  const words = wordsOf(name)
  const typed = wordsOf(query)
  const telling = typed.filter((w) => !JOINING.has(w))
  const asked = telling.length > 0 ? telling : typed
  return asked.length > 0 && asked.every((q) => words.some((w) => w.startsWith(q)))
}

/** Words so many clubs carry that the FFTT would answer with all of them. */
const COMMON = new Set(['saint', 'sainte', 'tennis', 'table', 'club', 'ping', 'pong', 'sur', 'les'])

/**
 * The one word to ask the FFTT for. Its search looks for a single run of
 * characters: « saint louis » misses SAINT-LOUIS and « ppa rixheim » misses
 * RIXHEIM PPA. So it is asked the most telling word, and `clubNameMatches`
 * reads the rest. Null when there is nothing worth asking.
 */
export function ffttSearchTerm(query: string): string | null {
  const words = wordsOf(query).filter((w) => w.length >= CLUB_SEARCH_MIN_LETTERS)
  const telling = words.filter((w) => !COMMON.has(w))
  return (telling.length > 0 ? telling : words)
    .reduce<string | null>((best, w) => (!best || w.length > best.length ? w : best), null)
}

/** A number typed whole, whichever federation's; null for a name. */
export function clubNumberOf(query: string): string | null {
  const q = query.replace(/\s/g, '')
  return /^\d+$/.test(q) ? q : null
}

/** `xml_club_b.php`: every club whose name holds the term. */
export function parseClubListXml(xml: string): FoundClub[] {
  return parseFlatXmlRecords(xml, 'club')
    .filter((r) => r.nom && isValidAffiliationNumber(r.numero ?? ''))
    .map((r) => ({
      clubName: normalizeFfttName(r.nom), ffttNumber: r.numero, agrNumber: '', agrName: '', organizationId: '',
    }))
}

/** The clubs the app already holds, by name, AGR name or either number. */
export function searchOwnClubs(query: string, clubs: readonly Club[]): FoundClub[] {
  const number = clubNumberOf(query)
  return clubs.flatMap((c) => {
    const agr = clubAffiliations(c).find((a) => a.federationId === AGR_FEDERATION_ID)
    const hit = number
      ? c.affiliationNumber === number || agr?.affiliationNumber === number
      : [c.displayName, agr?.name ?? ''].some((n) => clubNameMatches(n, query))
    return hit ? [{
      clubId: c.id, clubName: c.displayName, ffttNumber: c.affiliationNumber ?? '',
      agrNumber: agr?.affiliationNumber ?? '', agrName: agr?.name ?? '', organizationId: agr?.organizationId ?? '',
    }] : []
  })
}

/**
 * The town of the AGR's clubs whose name holds none of it. The directory lists
 * names alone, a town being on each club's own page: 124 to open for one search.
 */
const AGR_TOWNS: Readonly<Record<string, string>> = {
  670065: 'Oberhaslach', // Vallée de la Hasel
  670157: 'Willgottheim', // Avenir Kochersberg
  670171: 'Souffelweyersheim', // TT-Souffel
}

/**
 * The clubs of one of the AGR's sites, by name, town or number (#857) — less those we
 * hold: by their number, or by the name that can only be theirs. Only a club of
 * that site can be one of its own: both sides of the border have an « ASL ».
 */
export function searchAgrClubs(
  query: string, directory: readonly AgrDirectoryClub[], clubs: readonly Club[], site: AgrSite,
): FoundClub[] {
  const held = new Set(clubs.flatMap((c) =>
    (agrSiteOfAffiliation(clubAffiliations(c).find((a) => a.federationId === AGR_FEDERATION_ID)) === site
      ? agrDirectoryClubFor(c, directory)?.number ?? [] : [])))
  return searchAgrDirectory(directory, clubNumberOf(query), (d) => clubNameMatches(`${d.name} ${AGR_TOWNS[d.number] ?? ''}`, query))
    .filter((d) => !held.has(d.number))
    .map((d) => ({
      clubName: clubNameFromFederation(d.name.replace(/\bSTBG\b/, 'STRASBOURG')), ffttNumber: '', agrNumber: d.number, agrName: d.name,
      organizationId: AGR_SITE_ORGANIZATIONS[site],
    }))
}

/** Ours first, then both federations' by name; the FFTT's record of a club we hold would only be its double. */
export function mergeFoundClubs<F extends FoundClub>(own: readonly F[], published: readonly F[], clubs: readonly Club[]): F[] {
  const held = new Set(clubs.map((c) => c.affiliationNumber).filter(Boolean))
  const byName = (a: FoundClub, b: FoundClub) => a.clubName.localeCompare(b.clubName, 'fr')
  return [...[...own].sort(byName), ...published.filter((c) => !held.has(c.ffttNumber)).sort(byName)]
}

/**
 * The first of each source, in the order given: Strasbourg's eleven clubs of
 * the FFTT must not push the AGR's off the list.
 */
export function limitFoundClubs<F extends FoundClub>(found: readonly F[]): F[] {
  const seen: Record<string, number> = {}
  return found.filter((c) => {
    const source = c.clubId ? 'own' : c.ffttNumber ? 'fftt' : 'agr'
    seen[source] = (seen[source] ?? 0) + 1
    return seen[source] <= CLUB_SEARCH_LIMIT
  })
}

/** One line of the list: a club of ours, or one federation's record. */
export const foundClubKey = (c: FoundClub): string => c.clubId ?? (c.ffttNumber || c.agrNumber)

/** Two lines that can be one club: one number each, of two federations, and not two records of ours (#730). */
const canBeOne = (a: FoundClub, b: FoundClub): boolean =>
  !(a.clubId && b.clubId) && !(a.ffttNumber && b.ffttNumber) && !(a.agrNumber && b.agrNumber)

/** The FFTT record an AGR one most likely is, in its own département. */
function ffttRecordOf(agr: FoundClub, found: readonly FoundClub[]): FoundClub | undefined {
  const there = found.filter((c) => c.ffttNumber && !c.agrNumber && departmentOf(c.ffttNumber) === agrSiteOfNumber(agr.agrNumber))
  const hit = matchFederationClub(agr.clubName, there.map((c) => ({
    id: foundClubKey(c), displayName: c.clubName, affiliations: [], isArchived: false,
  })), AGR_FEDERATION_ID)
  return hit && there.find((c) => foundClubKey(c) === hit.id)
}

/**
 * The same club in the other federation, among those found: by its name, or as
 * the only one of its town. One to one, or nothing — Colmar's three clubs of
 * the FFTT cannot all be the AGR's one, so which is left to be ticked by hand.
 */
export function counterpartOf<F extends FoundClub>(club: F, found: readonly F[]): F | undefined {
  if (!!club.ffttNumber === !!club.agrNumber) return undefined
  const pairs = found.filter((c) => c.agrNumber && !c.ffttNumber).map((agr) => ({ agr, fftt: ffttRecordOf(agr, found) }))
  const key = foundClubKey(club)
  const mine = pairs.filter(({ agr, fftt }) => foundClubKey(agr) === key || (fftt && foundClubKey(fftt) === key))
  if (mine.length !== 1 || !mine[0].fftt) return undefined
  const { agr, fftt } = mine[0]
  if (pairs.filter((p) => p.fftt === fftt).length !== 1 || !canBeOne(agr, fftt!)) return undefined
  return foundClubKey(agr) === key ? found.find((c) => foundClubKey(c) === foundClubKey(fftt!)) : agr
}

/**
 * The lines ticked once this one is touched: with the same club in the other
 * federation when one is found, which can be unticked. Ticked beside a line it
 * can be one club with, it joins it; beside another, it takes its place.
 */
export function toggleFoundClub<F extends FoundClub>(ticked: readonly F[], club: F, found: readonly F[]): F[] {
  const key = foundClubKey(club)
  if (ticked.some((c) => foundClubKey(c) === key)) return ticked.filter((c) => foundClubKey(c) !== key)
  if (ticked.length > 0 && ticked.every((c) => canBeOne(c, club))) return [...ticked, club]
  const other = counterpartOf(club, found)
  return other ? [club, other] : [club]
}

/** The lines ticked as the one club they are: the FFTT's name before the AGR's. */
export function asOneClub(ticked: readonly FoundClub[]): FoundClub | null {
  if (ticked.length === 0) return null
  const fftt = ticked.find((c) => c.ffttNumber)
  const agr = ticked.find((c) => c.agrNumber)
  const clubId = ticked.find((c) => c.clubId)?.clubId
  return {
    ...(clubId ? { clubId } : {}), clubName: (fftt ?? ticked[0]).clubName, ffttNumber: fftt?.ffttNumber ?? '',
    agrNumber: agr?.agrNumber ?? '', agrName: agr?.agrName ?? '', organizationId: agr?.organizationId ?? '',
  }
}
