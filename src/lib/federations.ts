// Federations, and which one a club, a competition or a division belongs to (#643).
//
// Shared domain logic — imported by the web app (@/lib/federations), the mobile
// app (@shared/lib/federations) and the API. Keep this module free of any
// browser/RN/Node deps.
//
// Federation → competition → division → poule. A competition names its
// federation; a division reaches it through its competition, and a division
// belonging to none is the FFTT's — which is what every such division has
// always been. A club is in the FFTT when it carries an FFTT number
// (`Club.affiliationNumber`), and in any other federation when it carries an
// affiliation to it (`Club.affiliations`): see migration 0061 for why the two
// are stored apart, and `clubAffiliations` for the one place they meet.
import type { Club, ClubAffiliation, Competition, Division, Federation, Phase } from '../types'
import { clubIdFromAffiliation } from './entityIds'

export const FFTT_FEDERATION_ID = 'fftt'
export const AGR_FEDERATION_ID = 'agr'
/** The AGR's two organisations (#692), each with its own site (#831, #858 — agrSites.ts). */
export const AGR_68_ORGANIZATION_ID = 'agr-68'
export const AGR_67_ORGANIZATION_ID = 'agr-67'

/** The federation that runs a competition; the FFTT for none, or for one predating #643. */
export function federationOfCompetition(competition: Pick<Competition, 'federationId'> | undefined): string {
  return competition?.federationId ?? FFTT_FEDERATION_ID
}

/**
 * « FFTT », « AGR » — the label beside a name that does not say whose it is: a
 * team's, a phase's, a championship's. Null while the app knows a single
 * federation, like the clubs' labels (#767): it would say the same everywhere.
 */
export function federationTag(
  federationId: string,
  federations: ReadonlyArray<Pick<Federation, 'id' | 'shortName'>>,
): string | null {
  if (federations.length < 2) return null
  return federations.find((f) => f.id === federationId)?.shortName ?? federationId.toUpperCase()
}

/**
 * The same beside a championship, where a list mixes the two: neither
 * « Championnat du Bas-Rhin » nor « … par Équipes Masculin » says whose it is.
 */
export function competitionFederationTag(
  competition: Pick<Competition, 'federationId'>,
  federations: ReadonlyArray<Pick<Federation, 'id' | 'shortName'>>,
): string | null {
  return federationTag(federationOfCompetition(competition), federations)
}

/** The federation a division plays in, through its competition. */
export function federationOfDivision(
  division: Pick<Division, 'competitionId'>,
  competitions: ReadonlyArray<Pick<Competition, 'id' | 'federationId'>>,
): string {
  const competition = division.competitionId
    ? competitions.find((c) => c.id === division.competitionId)
    : undefined
  return federationOfCompetition(competition)
}

/**
 * The federation a phase belongs to (#645) — the FFTT for one predating it.
 * A season is everybody's: 2026/2027 is the FFTT's and the AGR's alike; what
 * differs is the phases each federation plays in it, and when.
 */
export function federationOfPhase(phase: Pick<Phase, 'federationId'>): string {
  return phase.federationId ?? FFTT_FEDERATION_ID
}

/** One federation's phases: what a phase switcher pages through once the federation is chosen. */
export function phasesOfFederation<P extends Pick<Phase, 'federationId'>>(
  phases: ReadonlyArray<P>,
  federationId: string,
): P[] {
  return phases.filter((p) => federationOfPhase(p) === federationId)
}

/**
 * The active phase of one federation — the FFTT's unless said otherwise.
 * Since #645 each federation has its own, and `phases.find(active)` would
 * answer with whichever came first.
 */
export function activePhaseOf<P extends Pick<Phase, 'federationId' | 'status'>>(
  phases: ReadonlyArray<P>,
  federationId: string = FFTT_FEDERATION_ID,
): P | undefined {
  return phases.find((p) => p.status === 'active' && federationOfPhase(p) === federationId)
}

/**
 * The active phase of each of these federations — a member of Kembs plays in
 * the FFTT's and in the AGR's at the same time (#645).
 */
export function activePhaseIdsOf(
  phases: ReadonlyArray<Pick<Phase, 'id' | 'federationId' | 'status'>>,
  federationIds: readonly string[],
): string[] {
  return federationIds.flatMap((f) => activePhaseOf(phases, f)?.id ?? [])
}

/**
 * The divisions played in one federation — what a division picker offers once
 * the federation is chosen. A picker listing every federation's divisions at
 * once mixes "GE 3" with "Promotion Honneur", and offers a club a division of
 * a federation it does not belong to (#660).
 */
export function divisionsOfFederation<D extends Pick<Division, 'competitionId'>>(
  divisions: ReadonlyArray<D>,
  competitions: ReadonlyArray<Pick<Competition, 'id' | 'federationId'>>,
  federationId: string,
): D[] {
  return divisions.filter((d) => federationOfDivision(d, competitions) === federationId)
}

/**
 * Every federation a club is affiliated to, the FFTT first.
 *
 * The FFTT entry is derived from `affiliationNumber` and carries no `name`:
 * the club's FFTT name is its display name, kept in step by the imports.
 */
export function clubAffiliations(club: Pick<Club, 'affiliationNumber' | 'affiliations'>): ClubAffiliation[] {
  const fftt = club.affiliationNumber?.trim()
    ? [{ federationId: FFTT_FEDERATION_ID, affiliationNumber: club.affiliationNumber.trim() }]
    : []
  const others = (club.affiliations ?? []).filter((a) => a.federationId !== FFTT_FEDERATION_ID)
  return [...fftt, ...others]
}

/**
 * The club's number in one federation — what a match sheet of that
 * federation asks for (#650): Kembs is 06680140 at the FFTT and 680021 at the
 * AGR. '' when it has none there.
 */
export function affiliationNumberIn(
  club: Pick<Club, 'affiliationNumber' | 'affiliations'> | undefined, federationId: string | undefined,
): string {
  if (!club) return ''
  const fed = federationId ?? FFTT_FEDERATION_ID
  return clubAffiliations(club).find((a) => a.federationId === fed)?.affiliationNumber ?? ''
}

/** The ids of every federation a club belongs to, the FFTT first. */
export function clubFederationIds(club: Pick<Club, 'affiliationNumber' | 'affiliations'>): string[] {
  return clubAffiliations(club).map((a) => a.federationId)
}

/** Whether a club belongs to a federation. */
export function clubIsIn(club: Pick<Club, 'affiliationNumber' | 'affiliations'>, federationId: string): boolean {
  return clubAffiliations(club).some((a) => a.federationId === federationId)
}

/**
 * The federations a screen offers when a club is in view: the club's own, the
 * FFTT first — a Landser admin never picks the FFTT, a Kembs admin picks one
 * of two (#660). Every federation when no club narrows it, which is a general
 * admin's view, and also for a club carrying no number at all: offering
 * nothing would leave such a club unable to add anything. `own` narrows them to
 * the member's (#877, `ownFederations`): somebody who only plays in the FFTT for
 * a club of both is asked nothing.
 */
export function federationChoices<F extends Pick<Federation, 'id'>>(
  federations: ReadonlyArray<F>,
  club?: Pick<Club, 'affiliationNumber' | 'affiliations'>,
  own?: readonly string[],
): F[] {
  const ofClub = club ? clubFederationIds(club) : []
  if (ofClub.length === 0) return [...federations]
  const theirs = own ? ofClub.filter((id) => own.includes(id)) : []
  return (theirs.length ? theirs : ofClub).flatMap((id) => federations.filter((f) => f.id === id))
}

/**
 * The club's name in a federation's documents — its own name where that
 * federation does not print another.
 */
export function clubNameIn(
  club: Pick<Club, 'displayName' | 'affiliationNumber' | 'affiliations'>,
  federationId: string,
): string {
  const affiliation = clubAffiliations(club).find((a) => a.federationId === federationId)
  return affiliation?.name?.trim() || club.displayName
}

/**
 * The id a new club takes from its affiliation number, in the same id space the
 * imports use: `club-fftt-06680011` for the FFTT (#275), `club-agr-680036` for
 * a club outside it. Null when the number is not one — the caller generates an
 * id instead, as it always has.
 */
export function clubIdForAffiliation(federationId: string, affiliationNumber: string | undefined): string | null {
  if (federationId === FFTT_FEDERATION_ID) return clubIdFromAffiliation(affiliationNumber)
  const n = (affiliationNumber ?? '').trim()
  return /^[a-z]+$/.test(federationId) && /^\d+$/.test(n) ? `club-${federationId}-${n}` : null
}

/**
 * The line a club's identity card prints under its name: "N° 06680011" for a
 * club of the FFTT alone — what it has always printed — and every federation
 * named once there is more than one, or one that is not the FFTT
 * ("FFTT n° 06680140 · AGR n° 680021"). Empty when the club has no number.
 */
export function affiliationsLine(
  club: Pick<Club, 'affiliationNumber' | 'affiliations'>,
  shortNameOf: (federationId: string) => string,
): string {
  const all = clubAffiliations(club).filter((a) => a.affiliationNumber.trim())
  if (all.length === 1 && all[0].federationId === FFTT_FEDERATION_ID) return `N° ${all[0].affiliationNumber}`
  return all.map((a) => `${shortNameOf(a.federationId)} n° ${a.affiliationNumber}`).join(' · ')
}

/**
 * A federation as a picker offers it: "FFTT — Fédération française de tennis
 * de table", but "AGR Tennis de Table" — the short name is not repeated when
 * the full one already starts with it.
 */
export function federationOptionLabel(federation: Pick<Federation, 'shortName' | 'displayName'>): string {
  return federation.displayName.startsWith(federation.shortName)
    ? federation.displayName
    : `${federation.shortName} — ${federation.displayName}`
}
