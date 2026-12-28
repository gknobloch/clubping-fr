// Which of our competitions a federation's calendar may go in (#852).
//
// Shared domain logic — the review (web) and the API ask the same question.
// Keep it free of any browser/RN/Node deps.
//
// The AGR plays four championships: the Haut-Rhin's and the Bas-Rhin's, each
// with the adults' and the youth's. A club numbers its teams in each, and a
// division is found inside one, so a calendar filed under the wrong one mixes
// two championships' divisions and teams. The review used to fall back on the
// first competition of the list when the right one had not been created: an
// invited Bas-Rhin club then built its division in the Haut-Rhin's.
import type { ClubAffiliation, Competition, Division, Organization } from '../types'
import { AGR_SITE_ORGANIZATIONS, agrSectorOf, agrSiteOfNumber, matchAgrDivision } from './agrSites'
import { AGR_FEDERATION_ID } from './federations'
import { sameCompetition } from './teamCompetition'

const key = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

type NamedCompetition = Pick<Competition, 'id' | 'displayName'>
type NamedOrganization = Pick<Organization, 'id' | 'name'>
type FiledDivision = Pick<Division, 'competitionId' | 'organizationId'>
type PlacedDivision = Pick<Division, 'displayName' | 'competitionId' | 'organizationId' | 'sector'>

export const isYouthChampionship = (name: string): boolean => key(name).includes('jeune')

/**
 * The organisation a competition is run by: the one its name says —
 * « Championnat du Bas-Rhin » —, else the only one its divisions are filed
 * under. Null when neither tells: a competition nobody has used yet, or one
 * that was given both.
 */
export function organizationOfCompetition(
  competition: NamedCompetition, organizations: readonly NamedOrganization[], divisions: readonly FiledDivision[],
): string | null {
  const name = key(competition.displayName)
  const named = organizations.filter((o) => key(o.name) && name.includes(key(o.name)))
  if (named.length === 1) return named[0].id
  const filed = new Set(divisions.flatMap((d) => (d.competitionId === competition.id && d.organizationId ? [d.organizationId] : [])))
  return filed.size === 1 ? [...filed][0] : null
}

export interface CalendarPlace {
  /** The organisation the poule is played in; empty when nobody has said. */
  organizationId?: string | null
  /** « Championnat Jeunes », as the calendar prints it; undefined when it is not known. */
  championship?: string
}

/** The competitions a calendar may go in, its own organisation's first: never another's, nor the youth's among the adults' (#855). */
export function competitionsForCalendar<C extends NamedCompetition>(
  place: CalendarPlace, competitions: readonly C[], organizations: readonly NamedOrganization[], divisions: readonly FiledDivision[],
): C[] {
  const { organizationId, championship } = place
  const own: C[] = [], open: C[] = []
  for (const c of competitions) {
    if (championship !== undefined && isYouthChampionship(championship) !== isYouthChampionship(c.displayName)) continue
    const runBy = organizationOfCompetition(c, organizations, divisions)
    if (organizationId && runBy === organizationId) own.push(c)
    else if (!organizationId || !runBy) open.push(c)
  }
  return [...own, ...open]
}

/** What to create when there is none: « Championnat Jeunes du Bas-Rhin ». */
export const championshipNameFor = (place: CalendarPlace, organizations: readonly NamedOrganization[]): string => {
  const organization = organizations.find((o) => o.id === place.organizationId)?.name
  return `Championnat${isYouthChampionship(place.championship ?? '') ? ' Jeunes' : ''}${organization ? ` du ${organization}` : ''}`
}

/** Whether a calendar of this place may go in a division: its competition, its organisation and its sector, or not known yet. */
export function divisionAdmits(
  division: PlacedDivision, place: { competitionId: string; organizationId?: string | null; sector?: string | null },
): boolean {
  const sector = agrSectorOf(division)
  return sameCompetition(division.competitionId, place.competitionId)
    && !(place.organizationId && division.organizationId && division.organizationId !== place.organizationId)
    && !(place.sector && sector && sector !== place.sector)
}

/**
 * The very division a calendar means — same name, organisation and sector —
 * that somebody filed under another organisation's championship. Creating a
 * second one beside it would double its teams: it is to be filed right first.
 */
export function misfiledDivision<D extends PlacedDivision>(
  name: string, place: { competitionId: string; organizationId?: string | null; sector?: string | null },
  divisions: readonly D[], competitions: readonly NamedCompetition[], organizations: readonly NamedOrganization[],
): D | undefined {
  const { organizationId, competitionId } = place
  if (!organizationId) return undefined
  return matchAgrDivision(name, place, divisions.filter((d) => {
    if (d.organizationId !== organizationId || sameCompetition(d.competitionId, competitionId)) return false
    const competition = competitions.find((c) => c.id === d.competitionId)
    const runBy = competition && organizationOfCompetition(competition, organizations, [])
    return !!runBy && runBy !== organizationId
  }))
}

export const misfiledMessage = (division: string, competition: string): string =>
  `La division « ${division} » de ce calendrier est rangée dans « ${competition} », le championnat d’une autre organisation : `
  + 'l’administrateur général change d’abord sa compétition (Divisions).'

/** The organisation of a club in the AGR: the one written down, else the one its number is of; null when neither is known. */
export function knownAgrOrganization(
  a: Pick<ClubAffiliation, 'federationId' | 'affiliationNumber' | 'organizationId'> | undefined,
): string | null {
  if (!a || a.federationId !== AGR_FEDERATION_ID) return null
  return a.organizationId || (/^6[78]\d{4}$/.test(a.affiliationNumber) ? AGR_SITE_ORGANIZATIONS[agrSiteOfNumber(a.affiliationNumber)] : null)
}
