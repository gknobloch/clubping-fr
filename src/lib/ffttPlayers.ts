// FFTT player import (#384), browser-side like every other FFTT/dafunker read
// (#229/#231/#247): FFTT and dafunker block Cloudflare's egress IPs, so the
// fetch runs in the user's browser and the parsed payload is handed to the
// app's own player-creation flow.
//
// One source, two scopes:
//
//   GET https://fftt.dafunker.com/v1/proxy/xml_licence_b.php?licence=<licence>
//   GET https://fftt.dafunker.com/v1/proxy/xml_licence_b.php?club=<numclub>
//     <liste><licence><idlicence/><licence>425881</licence><nom>CANAQUE</nom>
//       <prenom>Gregory</prenom><numclub>06680011</numclub>
//       <nomclub>RIXHEIM PPA</nomclub><point>1731</point><cat>V40</cat>
//       <pointm>1731</pointm><apointm>1752.34</apointm><initm>1763</initm>…
//     </licence>…</liste>
//     Same record either way — one for a licence, the club's whole list for a
//     club number — so one parser serves both. Note the two `licence` names:
//     the <licence> ELEMENT inside each record is the licence number, while
//     <idlicence> is FFTT's internal row id, which is not what anyone means by
//     "numéro de licence".
//
// There is a friendlier-looking JSON endpoint for a single licence,
// /v1/joueur/<licence>, and this first used it — but it answers without an
// `Access-Control-Allow-Origin` header, so the browser blocks the response and
// the import can only fail. The /v1/proxy/ endpoints send `*`. The same trap
// caught the games import (see ffttGamesXml.ts, where /v1/club/<n>/equipes had
// to give way to its /v1/proxy/ twin): on dafunker, only /v1/proxy/ is
// reachable from a page.
//
// Points come from `point` — the official ranking. `pointm` is the monthly
// figure, `apointm` the running average, `initm` the season's starting value;
// none of them is what the app shows.
//
// `cat` is the age category (#482), and it mixes two nomenclatures in one
// column: a letter for the young and the seniors, a five-year band for the
// veterans. It is stored exactly as sent and normalized on read — see
// src/lib/playerCategories.ts.

import type { Club, Player, PlayerPhasePoints, PlayerSeasonCategory, User } from '../types'
import { normalizeFfttName } from './ffttNames'
import { categoryFor } from './seasonCategories'
import { clubFederationIds, FFTT_FEDERATION_ID } from './federations'
import { licenceOf, licencesOf } from './licences'
import { transferEffect, type TransferEffect } from './licenceTransfer'
import { rankingLabel } from './ranking'
import { personNameKey } from './namesakes'

/**
 * The federation an import speaks for, when it is not the FFTT (#648): an
 * AGR player list. Its licence is that federation's (`federation_licences`),
 * its « points » are its classement, and it never renames a person who exists —
 * the FFTT and the AGR spell names differently, and each import would undo the
 * other's (#655).
 */
export interface ImportFederation {
  id: string
  shortName: string
}

const otherFederation = (federation?: ImportFederation) =>
  federation && federation.id !== FFTT_FEDERATION_ID ? federation : undefined

const LICENCES_URL = 'https://fftt.dafunker.com/v1/proxy/xml_licence_b.php'
const TIMEOUT_MS = 15000

/** One licence as FFTT states it, normalized for our own storage. */
export interface FfttLicence {
  /** Licence number — the identity we match on. */
  licence: string
  /** Family name, normalized ("DE COATPONT" → "De Coatpont"). */
  lastName: string
  firstName: string
  /** Club affiliation number the licence belongs to. */
  clubNumber: string
  /** Club name as FFTT writes it, for the "wrong club" message. */
  clubName: string
  /** Official points (`point`), as text; empty when FFTT states none. */
  points: string
  /**
   * Age category as FFTT writes it — "S", "V45", sometimes "B2" (#482). Kept
   * verbatim: normalizing on the way in would throw away the only sign that
   * their export has changed. Empty when FFTT states none.
   */
  category: string
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

/**
 * Particles that stay lowercase inside a name ("De Coatpont" is the family
 * name; "de" in "Bertrand de Coatpont" is not). Only applied away from the
 * first segment — a name that *starts* with the particle keeps its capital,
 * which is the French convention for "Le Guen", "Du Pont", "De Coatpont".
 */
const PARTICLES = new Set([
  'de', 'du', 'des', 'le', 'la', 'les', 'da', 'di', 'dos', 'del', 'della',
  'van', 'von', 'der', 'den', 'ter', 'ten', 'y',
])

const lower = (s: string) => s.toLocaleLowerCase('fr-FR')
const upperFirst = (s: string) =>
  s.charAt(0).toLocaleUpperCase('fr-FR') + lower(s.slice(1))

/**
 * A person's name as it should be stored: FFTT sends family names in caps
 * ("DE COATPONT"), which is a display convention, not a spelling.
 *
 * Deliberately NOT `normalizeFfttName` from ffttClub.ts: that one leaves
 * tokens of four letters or fewer untouched because they are club-type
 * abbreviations (TT, PPA, CSS), which would give "DE Coatpont" here. Compound
 * names keep their separators ("JEAN-PIERRE" → "Jean-Pierre", "D'ANGELO" →
 * "D'Angelo").
 */
export function normalizePersonName(raw: string): string {
  const words = raw.trim().split(/\s+/).filter(Boolean)
  return words
    .map((word, wordIndex) => {
      if (wordIndex > 0 && PARTICLES.has(lower(word))) return lower(word)
      // Split on hyphens and apostrophes, keeping them: each piece after one
      // starts a new word ("Jean-Pierre", "D'Angelo").
      return word
        .split(/([-'’])/)
        .map((piece) => (/^[-'’]$/.test(piece) ? piece : upperFirst(piece)))
        .join('')
    })
    .join(' ')
}

/**
 * Points as text: FFTT sends them as a JSON number (803.0) or as XML text
 * ("1731"). An integral value loses its decimal part — nobody writes "803.0"
 * points — and anything else is kept verbatim.
 */
export function formatPoints(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  const stated = String(raw).trim()
  if (!stated) return ''
  const n = Number(stated)
  if (!Number.isFinite(n)) return ''
  // Integral values lose the decimal part JSON gives them (803.0 → "803");
  // anything else keeps every digit FFTT stated rather than being rounded.
  return Number.isInteger(n) ? String(n) : stated
}

/** Two club affiliation numbers, compared the way FFTT writes them. */
export function sameClubNumber(a: string | undefined, b: string | undefined): boolean {
  const clean = (s: string | undefined) => (s ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()
  const ca = clean(a)
  return ca !== '' && ca === clean(b)
}

// ---------------------------------------------------------------------------
// Fetching and parsing
// ---------------------------------------------------------------------------

const digits = (s: string) => s.replace(/[^0-9A-Za-z]/g, '')

/** The dafunker URL for one licence. */
export function dafunkerLicenceUrl(licence: string): string {
  return `${LICENCES_URL}?licence=${encodeURIComponent(digits(licence))}`
}

/** The dafunker URL listing every licence of a club. */
export function dafunkerClubLicencesUrl(clubNumber: string): string {
  return `${LICENCES_URL}?club=${encodeURIComponent(digits(clubNumber))}`
}

// ---------------------------------------------------------------------------
// Reading the XML without a DOM (#555)
// ---------------------------------------------------------------------------
//
// This used `DOMParser`, which the app does not have: React Native has no DOM
// at all, and the import is the same import on both — one FFTT answer, one way
// of reading it. (The same wall the API ran into, from the other side: see the
// note that sent `clubIdFromAffiliation` to entityIds.ts in #285.)
//
// A scanner rather than a regular expression, for one reason that is the whole
// difficulty of this particular document: a record is a `<licence>` element
// holding a `<licence>` child, so the name alone does not say which of the two
// a tag opens. Depth does, and only a scanner has it.

/** The handful of entities FFTT's own export actually emits. */
function decodeEntities(raw: string): string {
  return raw.replace(/&(#x?[0-9A-Fa-f]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    const named: Record<string, string> = {
      amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
    }
    return named[body.toLowerCase()] ?? whole
  })
}

const TAG = /<[!?]?\/?([A-Za-z_][\w.:-]*)([^>]*)>/g

/**
 * Every `<recordTag>` element sitting one level under the root, as a flat map
 * of its leaf children.
 *
 * Flat on purpose: an FFTT licence record is a row, and nothing in it nests.
 * A repeated child keeps the FIRST value, which is what `querySelector` did.
 */
export function parseFlatXmlRecords(
  xml: string,
  recordTag: string,
): Array<Record<string, string>> {
  const wanted = recordTag.toLowerCase()
  const records: Array<Record<string, string>> = []
  /** Open element names, outermost first. */
  const stack: string[] = []
  /** The record being filled, and the depth it sits at. */
  let record: Record<string, string> | null = null
  let recordDepth = -1
  /** The leaf being read, and where its text starts in `xml`. */
  let leaf: string | null = null
  let leafFrom = 0

  TAG.lastIndex = 0
  for (let m = TAG.exec(xml); m; m = TAG.exec(xml)) {
    const [whole, rawName, attrs] = m
    // Declarations, processing instructions and comments say nothing here.
    if (whole.startsWith('<!') || whole.startsWith('<?')) continue
    const name = rawName.toLowerCase()
    const closing = whole[1] === '/'
    const selfClosing = !closing && attrs.trimEnd().endsWith('/')

    if (closing) {
      // Drop back to whichever ancestor this closes — a stray close tag that
      // matches nothing leaves the stack alone rather than unwinding it.
      const at = stack.lastIndexOf(name)
      if (at === -1) continue
      if (leaf !== null && record && at === stack.length - 1 && name === leaf) {
        if (!(name in record)) record[name] = decodeEntities(xml.slice(leafFrom, m.index)).trim()
        leaf = null
      }
      if (record && at === recordDepth) {
        records.push(record)
        record = null
        recordDepth = -1
        leaf = null
      }
      stack.length = at
      continue
    }

    if (selfClosing) continue

    // Depth 1 is a child of the root: `<liste>` holds the records.
    if (record === null && stack.length === 1 && name === wanted) {
      record = {}
      recordDepth = 1
    } else if (record !== null && stack.length === recordDepth + 1) {
      leaf = name
      leafFrom = m.index + whole.length
    }
    stack.push(name)
  }
  return records
}

/** Parse an XML licence list — one record or a club's worth of them. */
export function parseClubLicencesXml(xml: string): FfttLicence[] {
  return parseFlatXmlRecords(xml, 'licence').flatMap((r) => {
    // Two fields are called "licence" here: the `<licence>` CHILD of the record
    // is the licence number, while `<idlicence>` is FFTT's internal row id,
    // which is not what anyone means by "numéro de licence".
    const licence = r.licence ?? ''
    const lastName = r.nom ?? ''
    if (!licence || !lastName) return []
    return [{
      licence,
      lastName: normalizePersonName(lastName),
      firstName: normalizePersonName(r.prenom ?? ''),
      clubNumber: r.numclub ?? '',
      clubName: normalizeFfttName(r.nomclub ?? ''),
      points: formatPoints(r.point ?? ''),
      category: (r.cat ?? '').toUpperCase(),
    }]
  })
}

async function fetchText(url: string): Promise<string | null> {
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

/** One licence from the browser: the player, 'not_found', or null when unreachable. */
export async function fetchFfttPlayerFromBrowser(
  licence: string,
): Promise<FfttLicence | 'not_found' | null> {
  const xml = await fetchText(dafunkerLicenceUrl(licence))
  if (xml === null) return null
  // An unknown licence answers with an empty <liste/>, not an error.
  return parseClubLicencesXml(xml)[0] ?? 'not_found'
}

/** Every licence of a club from the browser; null when unreachable. */
export async function fetchClubLicencesFromBrowser(
  clubNumber: string,
): Promise<FfttLicence[] | null> {
  const xml = await fetchText(dafunkerClubLicencesUrl(clubNumber))
  if (xml === null) return null
  return parseClubLicencesXml(xml)
}

// ---------------------------------------------------------------------------
// Import preview (what would change)
// ---------------------------------------------------------------------------

export type PlayerSyncFieldKey = 'lastName' | 'firstName' | 'licenseNumber' | 'points' | 'category'

/** One reviewable field of a player import — same shape as the club one (#280). */
export interface PlayerSyncField {
  key: PlayerSyncFieldKey
  label: string
  /** What we hold today; null for a player being created. */
  current: string | null
  /** What FFTT offers; null when it states nothing. */
  incoming: string | null
  unchanged: boolean
  unavailable: boolean
}

/** What the app already knows about a player, for the before/after. */
export interface CurrentPlayerValues {
  lastName: string
  firstName: string
  licenseNumber: string
  /** Points recorded for the target phase, if any. */
  points?: string
  /** Category held today, as stored — the raw FFTT code (#482). */
  category?: string
}

const FIELD_LABELS: Record<PlayerSyncFieldKey, string> = {
  lastName: 'Nom',
  firstName: 'Prénom',
  licenseNumber: 'N° licence',
  points: 'Points',
  category: 'Catégorie',
}

/** Strip diacritics: "Hervé" → "Herve". */
const foldAccents = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '')

/**
 * Whether FFTT's spelling of a name is genuinely different from ours.
 *
 * FFTT stores names unaccented on both endpoints — "Herve", "Gregory",
 * "Clement" — which is a limitation of their export, not a spelling. Taking it
 * would strip the accents off half a French club at every import, so a name
 * that differs from ours by accents alone counts as unchanged. Everything else
 * still comes through: "DE COATPONT" → "De Coatpont" survives this test,
 * because it differs by case, not by accents.
 */
const nameChanged = (current: string, incoming: string) =>
  foldAccents(current) !== foldAccents(incoming)

function field(
  key: PlayerSyncFieldKey, incoming: string, current: string | null, federation?: ImportFederation,
): PlayerSyncField {
  const isName = key === 'lastName' || key === 'firstName'
  const same = current !== null
    && (isName ? !nameChanged(current, incoming) : current === incoming)
  const other = otherFederation(federation)
  const label = other && key === 'licenseNumber' ? `N° licence ${other.shortName}`
    : other && key === 'points' ? rankingLabel(other.id)
      : FIELD_LABELS[key]
  return {
    key,
    label,
    current,
    incoming: incoming || null,
    // A person who exists keeps their name against another federation's list.
    unchanged: same || (!!other && isName && current !== null),
    unavailable: !incoming,
  }
}

/**
 * The field-by-field review of one licence. Omit `current` for a player being
 * created, which leaves every `current` null — the same convention as
 * `clubSyncFields` (#280).
 */
export function playerSyncFields(
  incoming: FfttLicence,
  current?: CurrentPlayerValues,
  federation?: ImportFederation,
): PlayerSyncField[] {
  return [
    field('lastName', incoming.lastName, current?.lastName ?? null, federation),
    field('firstName', incoming.firstName, current?.firstName ?? null, federation),
    field('licenseNumber', incoming.licence, current?.licenseNumber ?? null, federation),
    field('points', incoming.points, current ? current.points ?? null : null, federation),
    field('category', incoming.category, current ? current.category ?? null : null, federation),
  ]
}

export type PlayerImportStatus = 'new' | 'changed' | 'unchanged'

/** One line of the import preview. */
export interface PlayerImportRow {
  licence: FfttLicence
  /** Local player this licence matches, when there is one. */
  playerId?: string
  status: PlayerImportStatus
  fields: PlayerSyncField[]
  /**
   * A member the club already holds who is probably this licensee, found on
   * something short of a licence number (#474). The row still reads as `new`
   * until it is linked: by the admin, or from the start when `presumed`.
   */
  link?: {
    /** A member of the club — or, `on: 'person'`, a person of another club (#731). */
    id: string
    on: 'name' | 'person'
    name: string
    /** Where that person already plays, for `on: 'person'`. */
    clubNames?: string[]
    /**
     * Taken to be them unless the admin says no: this federation knows them
     * under no licence, here (#877) or in another club (#852).
     */
    presumed?: boolean
    /**
     * The licence that member carries today, when they carry one at all
     * (#566). Its presence is the difference between the two cases, and the
     * screens word them differently: a member with no licence is somebody we
     * are about to give one to, while a member with a *different* one is a
     * number that is wrong and about to be corrected.
     */
    heldLicence?: string
    /** Whether that member is archived — said, because it explains the absence. */
    archived?: boolean
  }
  /**
   * A person of another club the admin said this licensee is (#731): the row
   * creates this club's profile ON that person — their name, address and
   * phone, copied server side — instead of a person nobody can sign in as.
   */
  join?: {
    personId?: string
    sourceId: string
    name: string
    clubNames: string[]
    /** Absent when the match is a name's: this very licence, held in another club (#852). */
    transfer?: {
      /** What their profile there becomes; absent when it is archived already. */
      effect?: TransferEffect
      /** Their own profile in this club, taken up again rather than doubled. */
      profileId?: string
    }
  }
}

/** Key identifying one field of one licence in a preview's selection set. */
export const fieldKey = (licence: string, key: PlayerSyncFieldKey) => `${licence}:${key}`

/** The fields this row would actually write: something to say, and different. */
export function writableFields(fields: PlayerSyncField[]): PlayerSyncField[] {
  return fields.filter((f) => !f.unchanged && !f.unavailable)
}

/**
 * Turn FFTT licences into reviewable rows against what we hold.
 *
 * Matching is on the licence number, the only identity both sides share: a
 * name can be spelled differently on each side, which is half of what this
 * import is for.
 */
/**
 * A member the club already has who is probably this licensee, matched on
 * something less certain than a licence number (#474).
 *
 * The case that forced this: an approved club admin is a `users` row with no
 * licence and, when they hold none, `is_player = 0` — so they are not in
 * `players` at all and the licence match below cannot see them. Importing the
 * club's licensees then created the same person a second time.
 *
 * The name is all there is to go on. FFTT's licence record carries no address —
 * it has `nom`, `prenom`, `licence`, `club` and points, and nothing else — so
 * matching on e-mail is not available here however much one might want it.
 *
 * A name is not proof: two people in one club can share one. So a name match
 * is a question put to a human — but for a member this federation has no licence
 * for, whom its list is the likeliest to be naming: taken to be them, and
 * undone in one click (`presumedLinks`).
 */
export interface ImportCandidate {
  id: string
  firstName?: string
  lastName?: string
  email?: string
  licenseNumber?: string
  /** Whose profile it is (#655), to recognise them behind another club's. */
  personId?: string
  /** Archived members count (#566) — see `importCandidates`. */
  archived?: boolean
}

/**
 * The club's members, as candidates for a name match (#566).
 *
 * Every member, not just the non-playing ones: this used to be documented as
 * "club members outside `players`" and was fed `[]` by both screens, so it
 * never ran at all. `DataState.users` carries the whole table — players,
 * non-playing admins, archived rows alike — and all three can be the person
 * FFTT is naming.
 *
 * Archived members are in, and that is not an oversight. A namesake in the
 * archive is still a namesake, and skipping them is precisely how a club ends
 * up holding the same licensee twice: once archived under a wrong licence, once
 * created fresh beside them.
 */
export function importCandidates(users: User[], clubId: string, federation?: ImportFederation): ImportCandidate[] {
  const other = otherFederation(federation)
  return users
    .filter((u) => u.clubId === clubId)
    .map((u) => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
      personId: u.personId,
      // The licence of the federation being imported (#648).
      licenseNumber: other ? licenceOf(u, other.id) : u.licenseNumber,
      archived: u.status === 'archived',
    }))
}

/**
 * Someone another club already holds (#731), as a candidate for a licence of
 * another federation's list: Enzo Lotz plays the FFTT at Rixheim, and the AGR
 * list of Landser names him. Without this the import made a second person,
 * with no address, whom Enzo could never open.
 */
export interface PersonCandidate {
  personId: string
  /** A player profile of theirs, the one the new profile is copied from (`POST /players/:id/profiles`). */
  sourceId: string
  firstName?: string
  lastName?: string
  clubNames: string[]
  /**
   * They hold another federation's licence and none of this one: playing both
   * is the ordinary reason for one name in two clubs, so they are taken to be
   * this licensee unless the admin says otherwise (#852).
   */
  presumed: boolean
}

/**
 * The people of every other club. For the FFTT's list, only those it does not
 * already know: an FFTT licence is one person in one club, and the same name
 * under another number is a namesake. A person who already has a profile in
 * this club is the club's own candidate (`importCandidates`), and one with no
 * active player profile has nothing to copy from.
 */
export function personCandidates(
  users: readonly User[], clubs: ReadonlyArray<{ id: string; displayName: string }>, clubId: string,
  federation?: ImportFederation,
): PersonCandidate[] {
  const federationId = otherFederation(federation)?.id ?? FFTT_FEDERATION_ID
  const byPerson = new Map<string, User[]>()
  for (const u of users) if (u.personId) byPerson.set(u.personId, [...(byPerson.get(u.personId) ?? []), u])
  return [...byPerson.entries()].flatMap(([personId, profiles]) => {
    if (profiles.some((u) => u.clubId === clubId)) return []
    const source = profiles.find((u) => u.isPlayer && u.status !== 'archived' && u.clubId)
    if (!source) return []
    const held = profiles.flatMap(licencesOf)
    const presumed = held.length > 0 && held.every((l) => l.federationId !== federationId)
    if (!presumed && federationId === FFTT_FEDERATION_ID) return []
    const clubNames = [...new Set(profiles.map((u) => clubs.find((c) => c.id === u.clubId)?.displayName).filter((n): n is string => !!n))]
    return [{ personId, sourceId: source.id, firstName: source.firstName, lastName: source.lastName, clubNames, presumed }]
  })
}

/**
 * Who, among the club's members, this licence might already be — when the
 * licence number itself matched nobody.
 *
 * Two cases, and #474 only ever covered the first. A member holding **no**
 * licence is the approved club admin who gave none when they asked. A member
 * holding a **different** one is a number that is simply wrong — a typo, or a
 * licence that has since been reissued — and that is the case that produced a
 * real duplicate: 681243 sitting beside FFTT's 6810333 for the same person
 * (#566). Refusing to offer them, on the grounds that "whoever they are, they
 * are not this licensee", assumed the number we hold is right; the whole reason
 * to run this import is that it sometimes is not.
 *
 * `claimed` is what keeps that widening safe: a member another line of the same
 * import matched on their licence is spoken for, and offering them here would
 * invite the admin to fuse two people who are both in front of them.
 *
 * One namesake is a suggestion; several is a question this cannot answer, so it
 * asks none of them rather than guessing. Accents, case and hyphens aside: the
 * FFTT and the AGR do not write them alike.
 */
export function findImportCandidate(
  licence: Pick<FfttLicence, 'firstName' | 'lastName'>,
  candidates: ImportCandidate[],
  /** Member ids another licence of this same import already matched exactly. */
  claimed: ReadonlySet<string> = new Set(),
): ImportCandidate | null {
  const wanted = personNameKey(licence.firstName, licence.lastName)
  if (!wanted) return null
  const sameName = candidates.filter(
    (c) => !claimed.has(c.id) && personNameKey(c.firstName, c.lastName) === wanted,
  )
  return sameName.length === 1 ? sameName[0] : null
}

export function buildImportRows(
  licences: FfttLicence[],
  players: Player[],
  phasePoints: PlayerPhasePoints[],
  phaseId: string,
  /** The club's members, for the name match — see `importCandidates` (#566). */
  candidates: ImportCandidate[] = [],
  /** A category is stated per season (#482), so it is read for `phaseId`'s. */
  seasonCategories: PlayerSeasonCategory[] = [],
  seasonId?: string,
  /**
   * Suggestions the admin has confirmed: licence number → member id (#566).
   *
   * A confirmed row is built exactly like one matched on its licence, against
   * that member — so the licence field states the correction it is there to
   * make (681243 → 6810333) and the row writes through `updates` instead of
   * `creates`, with no second rule in `playerImportWrites` to keep in step.
   */
  confirmed: ReadonlyMap<string, string> = new Map(),
  /** Another federation's list (#648): its licence is matched, its classement filed. */
  federation?: ImportFederation,
  /**
   * People of other clubs (#731) — see `personCandidates`. Offered after the
   * club's own namesakes; a confirmation in `confirmed` names the person.
   */
  persons: PersonCandidate[] = [],
  /**
   * The club importing, and everybody (#852): a licence is matched among its
   * own members, and one another club still holds is somebody who changed club.
   */
  home?: {
    clubId: string
    clubs: ReadonlyArray<Pick<Club, 'id' | 'displayName' | 'affiliationNumber' | 'affiliations'>>
    users: readonly User[]
  },
): PlayerImportRow[] {
  const other = otherFederation(federation)
  const federationId = other?.id ?? FFTT_FEDERATION_ID
  const licenceOfPlayer = (p: Pick<User, 'licenseNumber' | 'licences'>) => licenceOf(p, federationId).trim()
  const byLicence = new Map(
    players.filter((p) => licenceOfPlayer(p) && (!home || p.clubId === home.clubId)).map((p) => [licenceOfPlayer(p), p]),
  )
  // Whoever holds a licence in another club: the active profile, when there is one.
  const away = new Map<string, User>()
  for (const u of home?.users ?? []) {
    const number = licenceOfPlayer(u)
    if (!number || !u.clubId || u.clubId === home!.clubId || !u.isPlayer) continue
    if (!away.has(number) || away.get(number)!.status === 'archived') away.set(number, u)
  }
  const byId = new Map(candidates.map((c) => [c.id, c]))
  const byPerson = new Map(persons.map((p) => [p.personId, p]))
  // Whoever a licence of this very import has already taken is spoken for, and
  // must not also be offered as somebody else's namesake — matched on their
  // licence, or claimed by a confirmation the admin has already given. Two
  // licensees genuinely sharing a name would otherwise both be offered the one
  // member, and confirming both would write two corrections onto one person,
  // last one winning, with the other licence silently never created.
  const claimed = new Set([
    ...licences.map((l) => byLicence.get(l.licence.trim())?.id).filter((id): id is string => !!id),
    ...confirmed.values(),
  ])

  /** The row for a licence we are writing onto a member we already hold. */
  const against = (
    licence: FfttLicence,
    member: { id: string; firstName?: string; lastName?: string; licenseNumber?: string; licences?: Player['licences'] },
  ): PlayerImportRow => {
    const fields = playerSyncFields(licence, {
      lastName: member.lastName ?? '',
      firstName: member.firstName ?? '',
      // A candidate already carries the federation's licence (`importCandidates`).
      licenseNumber: other && 'licences' in member ? licenceOf(member, other.id) : member.licenseNumber ?? '',
      points: phasePoints.find((p) => p.phaseId === phaseId && p.playerId === member.id)?.points,
      category: categoryFor(seasonCategories, seasonId, member.id),
    }, federation)
    return {
      licence,
      playerId: member.id,
      status: writableFields(fields).length ? ('changed' as const) : ('unchanged' as const),
      fields,
    }
  }

  /** Somebody another club holds under this very licence: they join this one, and leave that one. */
  const transferred = (licence: FfttLicence, source: User, own: { id: string } | undefined): PlayerImportRow => {
    const club = home!.clubs.find((c) => c.id === source.clubId)
    return {
      licence,
      status: 'new',
      // Their name is the person's, which one club's list does not rewrite (#655).
      fields: playerSyncFields(licence, { lastName: source.lastName ?? '', firstName: source.firstName ?? '', licenseNumber: '' }, federation)
        .map((f) => (f.key === 'licenseNumber' ? { ...f, current: null }
          : f.key === 'lastName' || f.key === 'firstName' ? { ...f, unchanged: true } : f)),
      join: {
        personId: source.personId, sourceId: source.id, name: personName(source), clubNames: club ? [club.displayName] : [],
        transfer: {
          ...(source.status === 'archived' ? {} : { effect: transferEffect(source, club ? clubFederationIds(club) : [], federationId) }),
          ...(own ? { profileId: own.id } : {}),
        },
      },
    }
  }

  return licences.map((licence) => {
    const player = byLicence.get(licence.licence.trim())
    const source = away.get(licence.licence.trim())
    // Archived here and active there: they are coming back.
    if (player && !(player.status === 'archived' && source && source.status !== 'archived')) return against(licence, player)
    if (source) {
      return transferred(licence, source, player
        ?? candidates.find((c) => source.personId && c.personId === source.personId))
    }

    // No licence match. Before creating a person, see whether the club already
    // holds them — under no licence at all (#474), or under one that is wrong
    // (#566).
    const accepted = byId.get(confirmed.get(licence.licence.trim()) ?? '')
    if (accepted) return against(licence, accepted)

    const person = byPerson.get(confirmed.get(licence.licence.trim()) ?? '')
    if (person) {
      // A new profile, on a person who keeps their name: only the licence and
      // the classement are this list's to write.
      const fields = playerSyncFields(licence, {
        lastName: person.lastName ?? '', firstName: person.firstName ?? '', licenseNumber: '',
      }, federation).map((f) => (f.key === 'licenseNumber' ? { ...f, current: null } : f))
      return {
        licence, status: 'new' as const, fields,
        join: { personId: person.personId, sourceId: person.sourceId, name: personName(person), clubNames: person.clubNames },
      }
    }

    const suggestion = findImportCandidate(licence, candidates, claimed)
    if (suggestion) {
      const held = (suggestion.licenseNumber ?? '').trim()
      return {
        licence,
        status: 'new' as const,
        fields: playerSyncFields(licence, undefined, federation),
        link: {
          id: suggestion.id,
          on: 'name' as const,
          name: `${suggestion.firstName ?? ''} ${suggestion.lastName ?? ''}`.trim(),
          ...(held ? { heldLicence: held } : {}),
          ...(suggestion.archived ? { archived: true } : {}),
          // A member this federation has no licence for: the AGR's list came
          // first, or the FFTT's, and this one names the same people (#877).
          ...(!held && !suggestion.archived ? { presumed: true } : {}),
        },
      }
    }
    // Nobody in the club: perhaps somebody of another club (#731). One
    // namesake is a question; several, none.
    const wanted = personNameKey(licence.firstName, licence.lastName)
    const elsewhere = persons.filter((p) => !claimed.has(p.personId) && personNameKey(p.firstName, p.lastName) === wanted)
    if (wanted && elsewhere.length === 1) {
      const [p] = elsewhere
      return {
        licence,
        status: 'new' as const,
        fields: playerSyncFields(licence, undefined, federation),
        link: {
          id: p.personId, on: 'person' as const, name: personName(p), clubNames: p.clubNames,
          ...(p.presumed ? { presumed: true } : {}),
        },
      }
    }
    return { licence, status: 'new' as const, fields: playerSyncFields(licence, undefined, federation) }
  })
}

/**
 * What a fresh review starts with already answered: the members of the club
 * this federation did not know (#877), and the licensees of another club it did
 * not know either (#852) — one whom two lines of the list name stays a question.
 */
export function presumedLinks(rows: readonly PlayerImportRow[]): Map<string, string> {
  const offered = rows.flatMap((r) => (r.link?.presumed ? [[r.licence.licence.trim(), r.link.id] as const] : []))
  return new Map(offered.filter(([, id]) => offered.filter(([, o]) => o === id).length === 1))
}

const personName = (p: { firstName?: string; lastName?: string }) => `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim()

/**
 * Licensees we hold for this club that the FFTT list does not mention — a
 * departure, or a licence not renewed. Reported, never deleted: the club
 * decides what happens to someone's history, not an import. Somebody who only
 * plays another federation was never on this list (#877).
 */
export function playersMissingFromFftt(licences: FfttLicence[], clubPlayers: Player[]): Player[] {
  const known = new Set(licences.map((l) => l.licence.trim()))
  return clubPlayers.filter((p) => {
    const number = (p.licenseNumber ?? '').trim()
    return number ? !known.has(number) : licencesOf(p).length === 0
  })
}

// ---------------------------------------------------------------------------
// What a reviewed import would write (#555)
// ---------------------------------------------------------------------------
//
// This lived inline in ImportPlayersModal until the app grew the same import
// (#555). It is the same question on both — "given these rows and these ticks,
// what lands in the database?" — and it has to be answered once, or the two
// screens will eventually write different things from the same review.
//
// It answers in rows, not in calls: nothing here knows about an API, a context
// or a fetch. Both platforms apply the result their own way, because the web
// writes optimistically through its DataContext and the app waits for the
// writes and reports on them.

/** A licensee the import would create — FFTT's name and licence, nothing else. */
export interface PlayerImportCreate {
  /** Minted by the caller, so points and a category can be filed under it. */
  id: string
  firstName: string
  lastName: string
  licenseNumber: string
  /** The club importing. A licensee is created in one, never in the abstract. */
  clubId: string
  /** Another federation's licence (#648) — `licenseNumber` then stays empty: it is the FFTT's. */
  licences?: Array<{ federationId: string; number: string }>
}

/**
 * A licensee of another club joining this one (#731): a profile on their
 * person, written by `POST /players/:sourceId/profiles` — which copies name,
 * address and phone server side — under the id minted here, so points and a
 * category can be filed under it.
 */
export interface PlayerImportProfile {
  id: string
  sourceId: string
  clubId: string
  licenseNumber?: string
  licences?: Array<{ federationId: string; number: string }>
  /** The federation whose licence left the source's club for this one (#852): the API sees to both ends. */
  transfer?: string
}

/** A licensee the import would correct, with only the ticked fields in it. */
export interface PlayerImportUpdate {
  id: string
  patch: { firstName?: string; lastName?: string; licenseNumber?: string; licences?: Array<{ federationId: string; number: string }> }
}

/** Everything one reviewed import writes, and what it amounts to. */
export interface PlayerImportWrites {
  creates: PlayerImportCreate[]
  /** Profiles on a person of another club (#731, #852). */
  profiles: PlayerImportProfile[]
  updates: PlayerImportUpdate[]
  points: PlayerPhasePoints[]
  categories: PlayerSeasonCategory[]
  /** How many licensees this creates, people nobody held. */
  created: number
  /** How many come from another club: `profiles`. */
  joined: number
  /** How many it corrects. A player only gaining points counts here too. */
  updated: number
}

export interface PlayerImportTarget {
  /** The club being imported into. */
  clubId: string
  /** Phase the points are filed under. */
  phaseId: string
  /** Season the category is filed under — a category belongs to one (#482). */
  seasonId?: string
  /** Mints the id of a licensee being created. */
  newId: () => string
  /** Another federation's list (#648): its licence goes to `licences`, never to the FFTT's number. */
  federationId?: string
}

/**
 * The writes a review amounts to: the ticked fields of each row, and nothing
 * else.
 *
 * A row with no tick left on it is skipped outright — that is what "ignore
 * this licensee" means, and it is also what an untouched `unchanged` row
 * already was.
 */
export function playerImportWrites(
  rows: PlayerImportRow[],
  /** Ticked `licence:field` keys — see `fieldKey`. */
  selected: Set<string>,
  { clubId, phaseId, seasonId, newId, federationId }: PlayerImportTarget,
): PlayerImportWrites {
  const other = federationId && federationId !== FFTT_FEDERATION_ID ? federationId : undefined
  const licencesFor = (number: string) => [{ federationId: other!, number }]
  const writes: PlayerImportWrites = {
    creates: [], profiles: [], updates: [], points: [], categories: [], created: 0, joined: 0, updated: 0,
  }

  for (const row of rows) {
    const picked = writableFields(row.fields)
      .filter((f) => selected.has(fieldKey(row.licence.licence, f.key)))
    if (picked.length === 0) continue
    const has = (key: PlayerSyncFieldKey) => picked.some((f) => f.key === key)

    let playerId = row.playerId
    if (!playerId && row.join) {
      const { transfer } = row.join
      playerId = transfer?.profileId ?? newId()
      // A transfer IS the licence: taking anything of the row takes it.
      const licence = transfer || has('licenseNumber') ? row.licence.licence : ''
      writes.profiles.push({
        id: playerId, sourceId: row.join.sourceId, clubId,
        ...(licence ? (other ? { licences: licencesFor(licence) } : { licenseNumber: licence }) : {}),
        ...(transfer ? { transfer: other ?? FFTT_FEDERATION_ID } : {}),
      })
      writes.joined += 1
    } else if (!playerId) {
      // A new licensee: name and licence come from FFTT, and everything else is
      // ours to fill in later — FFTT states no e-mail and no phone.
      playerId = newId()
      writes.creates.push({
        id: playerId,
        firstName: row.licence.firstName,
        lastName: row.licence.lastName,
        licenseNumber: other ? '' : row.licence.licence,
        clubId,
        ...(other ? { licences: licencesFor(row.licence.licence) } : {}),
      })
      writes.created += 1
    } else {
      const patch: PlayerImportUpdate['patch'] = {}
      if (has('lastName')) patch.lastName = row.licence.lastName
      if (has('firstName')) patch.firstName = row.licence.firstName
      // Only ever writable on a confirmed name match (#566): a row matched on
      // its licence holds that number already, so the field reads as unchanged
      // and never reaches this. Here it is the correction itself — the wrong
      // number, 681243, giving way to FFTT's 6810333.
      if (has('licenseNumber')) {
        if (other) patch.licences = licencesFor(row.licence.licence)
        else patch.licenseNumber = row.licence.licence
      }
      if (Object.keys(patch).length) writes.updates.push({ id: playerId, patch })
      // Points and a category are corrections too: a player whose name we
      // already had right but whose ranking moved is one this import updated.
      if (Object.keys(patch).length || has('points') || has('category')) writes.updated += 1
    }
    if (has('points') && row.licence.points) {
      writes.points.push({ phaseId, playerId, points: row.licence.points })
    }
    // The category comes with the licence and is filed under the season it was
    // issued for, never over last season's (#482).
    if (has('category') && row.licence.category && seasonId) {
      writes.categories.push({ seasonId, playerId, category: row.licence.category })
    }
  }

  return writes
}

/**
 * The club's members a club-wide listing holds, once `writes` has landed: who
 * has a validated licence this season (#488).
 *
 * The listing is read before the review, when a new club's licensees do not
 * exist yet. Recorded only then, the set named the one member who did, and
 * everybody the import went on to create read « Sans licence » (#852).
 */
export function listedMemberIds(
  listing: ReadonlyArray<Pick<FfttLicence, 'licence'>>,
  clubPlayers: ReadonlyArray<{ id: string; licenseNumber?: string }>,
  writes?: Pick<PlayerImportWrites, 'creates' | 'updates'> & Partial<Pick<PlayerImportWrites, 'profiles'>>,
): string[] {
  const listed = new Set(listing.map((l) => l.licence.trim()))
  const corrected = new Map(writes?.updates.flatMap((u) => (
    u.patch.licenseNumber === undefined ? [] : [[u.id, u.patch.licenseNumber] as const])))
  return [
    ...clubPlayers.map((p) => ({ id: p.id, licenseNumber: corrected.get(p.id) ?? p.licenseNumber })),
    ...(writes?.creates ?? []),
    ...(writes?.profiles ?? []),
  ].filter((p) => listed.has((p.licenseNumber ?? '').trim())).map((p) => p.id)
}

/**
 * Everything a fresh review starts ticked: exactly what is writable.
 *
 * Importing an identical value is a no-op, and there is nothing to decide about
 * a field FFTT left empty — so neither is offered, on either platform.
 */
export function defaultImportSelection(rows: PlayerImportRow[]): Set<string> {
  return new Set(
    rows.flatMap((r) => writableFields(r.fields).map((f) => fieldKey(r.licence.licence, f.key))),
  )
}

// ---------------------------------------------------------------------------
// What an import amounts to, before it is made (#852)
// ---------------------------------------------------------------------------

export interface PlayerImportSummaryLine {
  key: 'created' | 'joined' | 'moved' | 'updated' | 'unchanged' | 'ignored'
  text: string
  detail?: string
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** « Paul Martin (Rixheim PPA) ». */
const withClubs = (join: NonNullable<PlayerImportRow['join']>) =>
  join.clubNames.length ? `${join.name} (${join.clubNames.join(', ')})` : join.name

/** What becomes of a licensee's profile in the club they left, as the review says it. */
export function transferText(join: NonNullable<PlayerImportRow['join']>, federationName: string): string {
  const club = join.clubNames.join(', ') || 'un autre club'
  return join.transfer?.effect === 'archived' ? `Vient de ${club}, où son profil sera archivé.`
    : join.transfer?.effect === 'licence' ? `Vient de ${club}, où son profil reste, sans sa licence ${federationName}.`
      : `Vient de ${club}, où son profil est déjà archivé.`
}

/**
 * The review in a few lines, for the ticks as they are: who is new, who comes
 * from another club and what becomes of them there, what changes on those the
 * club has. Said before the import, on both platforms.
 */
export function playerImportSummary(
  rows: readonly PlayerImportRow[], selected: ReadonlySet<string>, federationName = 'FFTT',
): PlayerImportSummaryLine[] {
  const picked = (r: PlayerImportRow) =>
    writableFields(r.fields).filter((f) => selected.has(fieldKey(r.licence.licence, f.key)))
  const writable = rows.filter((r) => writableFields(r.fields).length > 0)
  const taken = writable.filter((r) => picked(r).length > 0)
  const created = taken.filter((r) => !r.playerId && !r.join)
  const moved = taken.flatMap((r) => (r.join?.transfer ? [r.join] : []))
  const joined = taken.flatMap((r) => (r.join && !r.join.transfer ? [r.join] : []))
  const updated = taken.filter((r) => r.playerId)

  const changes = new Map<string, number>()
  for (const f of updated.flatMap(picked)) changes.set(f.label, (changes.get(f.label) ?? 0) + 1)
  const leaving = (effect: TransferEffect) => moved.filter((j) => j.transfer?.effect === effect).map(withClubs).join(', ')
  const archived = leaving('archived'), kept = leaving('licence')

  const lines: Array<PlayerImportSummaryLine | false> = [
    created.length > 0 && { key: 'created', text: plural(created.length, 'nouveau joueur', 'nouveaux joueurs') },
    moved.length > 0 && {
      key: 'moved',
      text: `${plural(moved.length, 'joueur vient', 'joueurs viennent')} d’un autre club ${federationName}`,
      detail: [
        archived && `Profil archivé là-bas : ${archived}.`,
        kept && `Profil gardé là-bas, sans la licence ${federationName} : ${kept}.`,
      ].filter(Boolean).join(' ') || undefined,
    },
    joined.length > 0 && {
      key: 'joined',
      text: `${plural(joined.length, 'joueur joue', 'joueurs jouent')} aussi dans un autre club`,
      detail: `Un profil ici, pour la même personne : ${joined.map(withClubs).join(', ')}.`,
    },
    updated.length > 0 && {
      key: 'updated',
      text: plural(updated.length, 'joueur mis à jour', 'joueurs mis à jour'),
      detail: `${[...changes].map(([label, n]) => `${label} : ${n}`).join(' · ')}.`,
    },
    rows.length > writable.length && { key: 'unchanged', text: `${rows.length - writable.length} déjà à jour` },
    writable.length > taken.length && {
      key: 'ignored', text: plural(writable.length - taken.length, 'joueur ignoré', 'joueurs ignorés'),
    },
  ]
  return lines.filter((l): l is PlayerImportSummaryLine => !!l)
}

/** « 12 joueurs créés · 2 venus d’un autre club · 5 mis à jour. » — once it is done. */
export function playerImportDone({ created, joined, updated }: Pick<PlayerImportWrites, 'created' | 'joined' | 'updated'>): string {
  return [
    plural(created, 'joueur créé', 'joueurs créés'),
    ...(joined ? [plural(joined, 'venu d’un autre club', 'venus d’un autre club')] : []),
    `${updated} mis à jour`,
  ].join(' · ') + '.'
}
