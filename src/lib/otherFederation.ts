// One club, two federations (#852): its record in the other one, and whether
// the same people run both.
//
// Shared domain logic — the invitation form and a club's administrators. The
// pages are read by the caller's own fetchers (the FFTT from the browser, the
// AGR through our relay).
//
// The rule is about people, not about names of clubs: a club whose two
// federations publish the same correspondent is one club to set up; with two
// different ones it stays two, until one of them is made an administrator
// beside the other.
import { agrDirectoryClubFor, parseAgrClub, parseAgrClubs, type AgrDirectoryFetch } from './agrDirectory'
import { AGR_SITE_ORGANIZATIONS, agrSiteOf, agrSiteOfNumber, departmentOf, isAgrSite } from './agrSites'
import { ffttSearchTerm, parseClubListXml, type FoundClub } from './clubSearch'
import { townFromClubName } from './clubTown'
import { matchFederationClub } from './federationClubMatch'
import { AGR_FEDERATION_ID, clubAffiliations, FFTT_FEDERATION_ID } from './federations'
import { parseClubDetailXml, type FfttClubDetail } from './ffttClub'
import { NO_ONE, parseEmails, peopleFor, splitPersonName, type InvitedPerson } from './invitedPeople'
import { personNameKey } from './namesakes'
import type { Club } from '../types'

export type PublishedSource = 'FFTT' | 'AGR'

/** What a federation publishes of a club, whichever it is. */
export interface PublishedRecord {
  source: PublishedSource
  number: string
  /** As the AGR prints it; the FFTT's, made readable. */
  name: string
  people: InvitedPerson[]
  /** The correspondent, whichever address is theirs. */
  contact: Pick<InvitedPerson, 'firstName' | 'lastName'>
  venue?: { label: string; street: string; postalCode: string; city: string }
}

/** Whom a record names, all that telling people apart takes. */
type NamingRecord = Pick<PublishedRecord, 'source' | 'people' | 'contact'>

export const recordOfFftt = (d: FfttClubDetail | null): PublishedRecord | null => d && {
  source: 'FFTT', number: d.affiliationNumber, name: d.displayName,
  contact: { firstName: d.correspondent?.firstName ?? '', lastName: d.correspondent?.lastName ?? '' },
  people: peopleFor(parseEmails(d.correspondent?.email ?? ''), d.correspondent ? [d.correspondent] : [], d.displayName),
  venue: { label: d.venueLabel, street: d.street, postalCode: d.postalCode, city: d.city },
}

export const recordOfAgr = (html: string): PublishedRecord | null => {
  const c = parseAgrClub(html)
  if (!c) return null
  const contact = splitPersonName(c.correspondent)
  return {
    source: 'AGR', number: c.number, name: c.name, contact,
    people: peopleFor(parseEmails(c.emails.join(', ')), [contact], c.name),
    ...(c.venue ? { venue: c.venue } : {}),
  }
}

export interface OtherFederationFetchers {
  agr: AgrDirectoryFetch
  ffttSearch: (term: string) => Promise<string | null>
  ffttClub: (affiliationNumber: string) => Promise<string | null>
}

type Known = Pick<FoundClub, 'clubName' | 'ffttNumber' | 'agrNumber' | 'agrName' | 'organizationId'>

/** A club of ours, as the lookup reads one. */
export function knownNumbers(club: Pick<Club, 'displayName' | 'affiliationNumber' | 'affiliations'>): Known {
  const agr = clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID)
  return {
    clubName: club.displayName, ffttNumber: club.affiliationNumber ?? '',
    agrNumber: agr?.affiliationNumber ?? '', agrName: agr?.name ?? '', organizationId: agr?.organizationId ?? '',
  }
}

/**
 * The club's record in the federation it has no number for here, or null: both
 * numbers known, a département the AGR is not in, no club — or more than one —
 * it could be, or a site that does not answer.
 */
export async function readOtherFederation(club: Known, fetchers: OtherFederationFetchers): Promise<PublishedRecord | null> {
  if (!!club.ffttNumber === !!club.agrNumber) return null
  if (club.ffttNumber) {
    const site = departmentOf(club.ffttNumber)
    if (!isAgrSite(site)) return null
    const list = await fetchers.agr({ page: 'clubs' }, site)
    const entry = list && agrDirectoryClubFor({
      id: '', displayName: club.agrName || club.clubName, affiliationNumber: club.ffttNumber, affiliations: [], isArchived: false,
    }, parseAgrClubs(list))
    const page = entry && await fetchers.agr({ page: 'club', club: entry.number }, site)
    return page ? recordOfAgr(page) : null
  }
  const name = club.agrName || club.clubName
  const site = agrSiteOf(club.organizationId) ?? agrSiteOfNumber(club.agrNumber)
  const term = ffttSearchTerm(townFromClubName(name) ?? name)
  const list = term && await fetchers.ffttSearch(term)
  if (!list) return null
  const found = matchFederationClub(name, parseClubListXml(list)
    .filter((c) => departmentOf(c.ffttNumber) === site)
    .map((c) => ({ id: c.ffttNumber, displayName: c.clubName, affiliations: [], isArchived: false })), AGR_FEDERATION_ID)
  const xml = found && await fetchers.ffttClub(found.id)
  return xml ? recordOfFftt(parseClubDetailXml(xml)) : null
}

type Someone = Partial<InvitedPerson>

const nameWords = (p: Someone) =>
  (p.firstName?.trim() && p.lastName?.trim() ? personNameKey(p.firstName, p.lastName).split(' ').sort().join(' ') : '')

/** Those of `people` the other federation names too: by their address, or by their name. */
export function namedByBoth<P extends Someone>(people: readonly P[], record: Pick<PublishedRecord, 'people' | 'contact'>): P[] {
  const theirs: Someone[] = [...record.people, record.contact]
  const emails = new Set(theirs.map((p) => p.email?.trim().toLowerCase()).filter(Boolean))
  const names = new Set(theirs.map(nameWords).filter(Boolean))
  return people.filter((p) => emails.has(p.email?.trim().toLowerCase()) || names.has(nameWords(p)))
}

/**
 * Whom to invite of a club known in both federations: the first's people, and
 * the second's beside them — unless they name somebody already there, whose
 * second address would only be a second link. The second's own correspondent is
 * never lost to that: an AGR page may list the FFTT's person beside its own (#907).
 */
export function peopleOfBoth(records: readonly NamingRecord[]): InvitedPerson[] {
  const people: InvitedPerson[] = []
  const known: Someone[] = []
  for (const r of records.filter((x) => x.people.length > 0)) {
    const already = { people: known as InvitedPerson[], contact: NO_ONE }
    people.push(...(namedByBoth(known, r).length === 0 ? r.people
      : r.people.filter((p) => nameWords(p) && nameWords(p) === nameWords(r.contact) && namedByBoth([p], already).length === 0)))
    known.push(...r.people, r.contact)
  }
  return people
}

/**
 * The federation that would be left out: one of the two has its people among
 * those invited, and this one has nobody. Null when neither has — whoever typed
 * somebody else instead meant it.
 */
export function leftOut(invited: readonly InvitedPerson[], records: readonly PublishedRecord[]): PublishedRecord | null {
  if (records.length < 2) return null
  const without = records.filter((r) => namedByBoth(invited, r).length === 0)
  const [r] = without
  if (without.length !== 1 || !(r.people.length > 0 || r.contact.lastName)) return null
  return namedByBoth<Someone>(records.filter((x) => x !== r).map((x) => x.contact), r).length > 0 ? null : r
}

/**
 * What a person of a club of both federations is invited to run (#877): the
 * federations that name them. Undefined when none does — somebody typed in,
 * who may be there for either.
 */
export function federationsNaming(person: Someone, records: readonly NamingRecord[]): string[] | undefined {
  const ids = records.filter((r) => namedByBoth([person], r).length > 0)
    .map((r) => (r.source === 'AGR' ? AGR_FEDERATION_ID : FFTT_FEDERATION_ID))
  return ids.length > 0 ? ids : undefined
}

/** The club of ours that already holds this record's number. */
export function holderOf<C extends Pick<Club, 'affiliationNumber' | 'affiliations'>>(
  record: Pick<PublishedRecord, 'source' | 'number'>, clubs: readonly C[],
): C | undefined {
  const federationId = record.source === 'AGR' ? AGR_FEDERATION_ID : FFTT_FEDERATION_ID
  return clubs.find((c) => clubAffiliations(c).some((a) => a.federationId === federationId && a.affiliationNumber === record.number))
}

/** The AGR organisation a record is of. */
export const organizationOf = (record: Pick<PublishedRecord, 'number'>): string => AGR_SITE_ORGANIZATIONS[agrSiteOfNumber(record.number)]
