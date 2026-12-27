// Whether a licensee's licence is validated for the season (#488).
//
// Shared domain logic — the web app and the mobile app both read it, so keep it
// free of any browser/RN/Node deps.
//
// The club import already knows this: it lists "Absents de la liste FFTT" in
// its own dialog and then forgets it. What that list means is that the
// federation does not (yet) hold a validated licence for those members this
// season — and a member without one may not be fielded. So it is recorded, and
// the screens say so where it matters: beside the name, and again when a
// captain puts them on a team sheet.
//
// The one subtlety is the absence of evidence. No row can equally mean "the
// club has never imported", and tagging a whole club "sans licence" because
// nobody has pressed a button would be worse than saying nothing. So the
// question is only ever answered for a club that has at least one licence on
// file for that season, which is what proves an import ran.

import { FFTT_FEDERATION_ID } from './federations'
import { licencesOf } from './licences'
import type { Player, PlayerSeasonLicence } from '../types'

/** A member as the question needs them: their licences outside the FFTT too. */
export type LicenceMember = Pick<Player, 'id'> & Partial<Pick<Player, 'licences'>>

/** Whether they hold a licence of another federation than the FFTT (#644). */
const heldElsewhere = (m: LicenceMember) =>
  licencesOf({ licenseNumber: '', licences: m.licences }).some((l) => l.federationId !== FFTT_FEDERATION_ID)

/** What we can say about one licensee for one season. */
export type LicenceStatus =
  /** The federation listed their licence. */
  | 'validated'
  /** It listed the club's licences, and not theirs. */
  | 'missing'
  /** Nothing has ever been imported for this club and season — no opinion. */
  | 'unknown'

export const LICENCE_MISSING_LABEL = 'Sans licence'

/**
 * The licence question for one club, answerable only once that club has
 * imported. Build it once per screen: a team sheet asks it per line.
 *
 * The listing is the FFTT's, so it is a team's federation that says what a
 * missing row means (`federationId`): everything under an FFTT team, nothing
 * under another's. A screen about the member rather than a team — the Joueurs
 * list, a fiche, « À faire » — names none, and then a member who holds another
 * federation's licence has one: « Sans licence » would be false (#852).
 */
export function clubLicences(
  rows: PlayerSeasonLicence[],
  seasonId: string | undefined,
  clubPlayers: readonly LicenceMember[],
  federationId?: string,
) {
  const ids = new Set(clubPlayers.map((p) => p.id))
  const elsewhere = new Set(federationId ? [] : clubPlayers.filter(heldElsewhere).map((p) => p.id))
  const held = new Set(
    rows.filter((r) => r.seasonId === seasonId && ids.has(r.playerId)).map((r) => r.playerId),
  )
  // One licence on file is what distinguishes "not listed" from "never asked".
  const imported = seasonId !== undefined && held.size > 0 && (federationId ?? FFTT_FEDERATION_ID) === FFTT_FEDERATION_ID
  return {
    imported,
    statusOf: (playerId: string): LicenceStatus =>
      !imported ? 'unknown' : held.has(playerId) ? 'validated' : elsewhere.has(playerId) ? 'unknown' : 'missing',
    /** Those the last import did not list, in the order given. */
    missing: (playerIds: readonly string[]): string[] =>
      imported ? playerIds.filter((id) => !held.has(id) && !elsewhere.has(id)) : [],
  }
}

/**
 * The club members the federation did not list, as a set — what a screen that
 * renders a list of names actually wants.
 *
 * Empty for a club that has never imported, which is the point: no row is not
 * the same as no licence.
 */
export function unlicensedIds(
  rows: PlayerSeasonLicence[],
  seasonId: string | undefined,
  clubPlayers: readonly LicenceMember[],
  /** The team's, when the screen is about one (`federationOfTeam`). */
  federationId?: string,
): Set<string> {
  const { missing } = clubLicences(rows, seasonId, clubPlayers, federationId)
  return new Set(missing(clubPlayers.map((p) => p.id)))
}
