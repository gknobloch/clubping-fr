// FFTT club detail import (#247), browser-side like the other FFTT imports
// (#229/#231): FFTT/dafunker block Cloudflare's egress IPs, so this is fetched
// from the browser and handed to the app's own club-creation flow (`addClub`)
// — a single club has no cross-entity linking to validate server-side, unlike
// divisions/teams/games, so there's no dedicated preview/import API endpoint.
//
// Source: GET https://fftt.dafunker.com/v1/proxy/xml_club_detail.php?club=<affiliationNumber>
//   <liste><club><numero/><nom/><nomsalle/><adressesalle1/><adressesalle2/>
//   <adressesalle3/><codepsalle/><villesalle/>
//   <nomcor/><prenomcor/><mailcor/><telcor/>...</club></liste>
// The `*cor` fields are the club's official correspondent (#474) — one per
// club, since they are scalar rather than a repeating element.
// An unknown club number returns a <liste> with no <club> child.

import { UNNAMED_HALL } from './address'
import { normalizeFfttName } from './ffttNames'

// Moved to ffttNames.ts so the mobile app can share it; re-exported for the
// callers that already import it from here.
export { normalizeFfttName }

const FFTT_CLUB_DETAIL_URL = 'https://fftt.dafunker.com/v1/proxy/xml_club_detail.php'
/** Its parameter is called « ville »; it searches the club's name (#852). */
const FFTT_CLUB_SEARCH_URL = 'https://fftt.dafunker.com/v1/proxy/xml_club_b.php'
const TIMEOUT_MS = 15000

/**
 * The official contact FFTT publishes for a club (#474).
 *
 * The schema holds exactly one — `nomcor`/`prenomcor`/`mailcor`/`telcor` are
 * scalar fields, not a repeating element — so a club has a correspondent or it
 * has none. Any of the four may be empty even when the others are filled.
 *
 * This is evidence, not a credential. It says who the federation lists as the
 * club's contact, which is what a general admin weighs a request against; the
 * application never writes to this address (#474).
 */
export interface FfttCorrespondent {
  /** Family name, normalized ("COLLE" → "Colle"); empty when FFTT states none. */
  lastName: string
  firstName: string
  /** As FFTT publishes it, case included — it is compared, not sent to. */
  email: string
  phone: string
}

/** A parsed club detail: identity, its single game venue, and its contact. */
export interface FfttClubDetail {
  affiliationNumber: string
  displayName: string
  venueLabel: string
  street: string
  postalCode: string
  city: string
  /** Absent when FFTT publishes no contact at all for this club (#474). */
  correspondent?: FfttCorrespondent
}

function text(node: ParentNode, tag: string): string {
  return node.querySelector(tag)?.textContent?.trim() ?? ''
}

// ---------------------------------------------------------------------------
// Import preview (#280)
// ---------------------------------------------------------------------------

/** One reviewable field of an FFTT club import. */
export interface ClubSyncField {
  key: 'displayName' | 'venue'
  label: string
  /** What the club has today; null when it has nothing (e.g. a new club, or no venue yet). */
  current: string | null
  /** What the FFTT payload would set; null when FFTT has nothing to offer. */
  incoming: string | null
  /** Same on both sides — there is nothing to decide, so it is not selectable. */
  unchanged: boolean
  /** Nothing usable coming from FFTT, so this field cannot be imported at all. */
  unavailable: boolean
}

/** One line of address, as shown in the preview and stored on the club. */
export interface ClubVenue {
  label: string
  street: string
  postalCode: string
  city: string
}

/** Human-readable single line for a venue, or null when it is entirely empty. */
export function formatVenue(v: ClubVenue | null | undefined): string | null {
  if (!v) return null
  const street = [v.street, [v.postalCode, v.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const line = [v.label, street].filter(Boolean).join(' · ')
  return line || null
}

/**
 * Build the reviewable field list for an FFTT club import (#280).
 *
 * `current` is the club as it stands — omit it for a club being created, which
 * simply leaves every `current` null. A field is only selectable when FFTT has
 * something to offer AND it differs from what is already there: importing a
 * value identical to the current one is a no-op, and importing nothing would
 * erase data the FFTT payload never had.
 */
export function clubSyncFields(
  incoming: Pick<FfttClubDetail, 'displayName' | 'venueLabel' | 'street' | 'postalCode' | 'city'>,
  current?: { displayName: string; venue: ClubVenue | null },
): ClubSyncField[] {
  const incomingVenue: ClubVenue = {
    label: incoming.venueLabel || UNNAMED_HALL,
    street: incoming.street,
    postalCode: incoming.postalCode,
    city: incoming.city,
  }
  // The label alone is a default we invented, not information from FFTT.
  const hasVenue = hasVenueInfo(incoming)

  const name: ClubSyncField = {
    key: 'displayName',
    label: 'Nom du club',
    current: current?.displayName ?? null,
    incoming: incoming.displayName || null,
    unchanged: !!current && current.displayName === incoming.displayName,
    unavailable: !incoming.displayName,
  }

  const currentVenueLine = formatVenue(current?.venue)
  const incomingVenueLine = hasVenue ? formatVenue(incomingVenue) : null
  const venue: ClubSyncField = {
    key: 'venue',
    label: 'Lieu de jeu',
    current: currentVenueLine,
    incoming: incomingVenueLine,
    unchanged: !!currentVenueLine && currentVenueLine === incomingVenueLine,
    unavailable: !incomingVenueLine,
  }

  return [name, venue]
}

/** The fields a preview should start with ticked: everything actually importable. */
export function defaultSelectedFields(fields: ClubSyncField[]): Set<ClubSyncField['key']> {
  return new Set(fields.filter((f) => !f.unchanged && !f.unavailable).map((f) => f.key))
}

// clubIdFromAffiliation used to live here. It moved to entityIds.ts in #285 so
// the API can derive a club id without this module's DOMParser following it
// into a worker. Its rationale (#275) travelled with it.

/** Whether a club detail carries any usable game-venue information at all. */
export function hasVenueInfo(d: Pick<FfttClubDetail, 'street' | 'postalCode' | 'city'>): boolean {
  return Boolean(d.street || d.postalCode || d.city)
}

/**
 * Parse an xml_club_detail.php response. Returns null when the XML is
 * malformed or carries no `<club>` (unknown affiliation number). `venueLabel`
 * is returned raw (possibly empty) — callers decide whether to default it
 * ("Salle") or skip the address entirely when there's no venue info at all.
 */
export function parseClubDetailXml(xml: string): FfttClubDetail | null {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) return null
  const club = doc.querySelector('club')
  if (!club) return null

  const affiliationNumber = text(club, 'numero')
  const rawName = text(club, 'nom')
  if (!affiliationNumber || !rawName) return null

  const street = [text(club, 'adressesalle1'), text(club, 'adressesalle2'), text(club, 'adressesalle3')]
    .filter(Boolean)
    .join(', ')

  const correspondent = parseCorrespondent(club)

  return {
    affiliationNumber,
    displayName: normalizeFfttName(rawName),
    venueLabel: text(club, 'nomsalle'),
    street,
    postalCode: text(club, 'codepsalle'),
    city: normalizeFfttName(text(club, 'villesalle')),
    ...(correspondent ? { correspondent } : {}),
  }
}

/**
 * The contact, or null when FFTT publishes nothing usable.
 *
 * "Nothing usable" is all four fields empty: a club with only a phone still has
 * a contact worth showing, while a record of four blanks is not a person. The
 * family name is title-cased like every other FFTT name; the address is left
 * exactly as published, because it is matched against what a requester typed.
 */
function parseCorrespondent(club: ParentNode): FfttCorrespondent | null {
  const lastName = text(club, 'nomcor')
  const firstName = text(club, 'prenomcor')
  const email = text(club, 'mailcor')
  const phone = text(club, 'telcor')
  if (!lastName && !firstName && !email && !phone) return null
  return {
    lastName: lastName ? normalizeFfttName(lastName) : '',
    firstName: firstName ? normalizeFfttName(firstName) : '',
    email,
    phone,
  }
}

/** "Prénom Nom" for a correspondent, or empty when FFTT names nobody. */
export function correspondentName(c: FfttCorrespondent | null | undefined): string {
  if (!c) return ''
  return [c.firstName, c.lastName].filter(Boolean).join(' ').trim()
}

/** Fetch a club's detail XML from the browser; null when unreachable. */
export function fetchClubDetailXmlFromBrowser(affiliationNumber: string): Promise<string | null> {
  return fetchXml(`${FFTT_CLUB_DETAIL_URL}?club=${affiliationNumber.replace(/[^0-9A-Za-z]/g, '')}`)
}

/** Fetch the clubs whose name holds `term` (`ffttSearchTerm`); null when unreachable. */
export function fetchClubSearchXmlFromBrowser(term: string): Promise<string | null> {
  return fetchXml(`${FFTT_CLUB_SEARCH_URL}?ville=${encodeURIComponent(term)}`)
}

async function fetchXml(url: string): Promise<string | null> {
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
