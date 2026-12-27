// The AGR's two sites, and what differs between them (#858).
//
// Shared domain logic — the web (@/lib/agrSites), the app (@shared/lib/agrSites)
// and the API. Keep it free of any browser/RN/Node deps.
//
// The Haut-Rhin and the Bas-Rhin run the same PHP application at two
// addresses, `agrtt68` and `agrtt67`: same pages, same forms, same tables. Two
// things are not the same:
//
// - SECTORS. The Haut-Rhin has one, « Départemental ». The Bas-Rhin's top
//   divisions are départementales too, but below them each of its four sectors
//   plays its own Promotion Honneur, Division 1 and Division 2, with its own
//   poules A, B… So « Division 1, poule A » names nothing there until the
//   sector is said, which a division therefore keeps (`Division.sector`, the
//   site's own code).
// - FORMATS. A division's name does not say how many play it: Division 1 is
//   three a side in the Haut-Rhin and in two sectors of the Bas-Rhin, four in
//   the other two (`agrFormatOf`).
import type { ClubAffiliation, Division } from '../types'
import { divisionNameKey } from './divisionNames'
import { AGR_67_ORGANIZATION_ID, AGR_68_ORGANIZATION_ID, AGR_FEDERATION_ID } from './federations'
import { isAgrDepartmentalDivision } from './matchdays'

/** A site, by its département's number — what a relayed request names. */
export type AgrSite = '68' | '67'

export const AGR_SITES: readonly AgrSite[] = ['68', '67']

export const AGR_SITE_NAMES: Readonly<Record<AgrSite, string>> = { 68: 'Haut-Rhin', 67: 'Bas-Rhin' }

export const AGR_SITE_ORGANIZATIONS: Readonly<Record<AgrSite, string>> = {
  68: AGR_68_ORGANIZATION_ID, 67: AGR_67_ORGANIZATION_ID,
}

export const isAgrSite = (value: unknown): value is AgrSite => value === '68' || value === '67'

/** The address of a page of a site. */
export const agrSiteUrl = (site: AgrSite, path: string): string => `https://agr-tt.fr/agrtt${site}/AGR/${path}`

/** The site an organisation publishes on (#692), or null for any other. */
export function agrSiteOf(organizationId: string | null | undefined): AgrSite | null {
  return AGR_SITES.find((s) => AGR_SITE_ORGANIZATIONS[s] === organizationId) ?? null
}

/** The site an AGR number is of: 670012 is the Bas-Rhin's. The Haut-Rhin's for no number at all. */
export const agrSiteOfNumber = (number: string | null | undefined): AgrSite => (/^67/.test(number ?? '') ? '67' : '68')

/** 06670058 is a club of the Bas-Rhin: the league, the département, the club. */
export const departmentOf = (ffttNumber: string): string => ffttNumber.slice(2, 4)

/** The site a club is on: by its organisation in the AGR, else by its number. Null outside the AGR. */
export function agrSiteOfAffiliation(
  a: Pick<ClubAffiliation, 'federationId' | 'affiliationNumber' | 'organizationId'> | undefined,
): AgrSite | null {
  if (!a || a.federationId !== AGR_FEDERATION_ID) return null
  return a.organizationId ? agrSiteOf(a.organizationId) : agrSiteOfNumber(a.affiliationNumber)
}

// ---------------------------------------------------------------------------
// Sectors
// ---------------------------------------------------------------------------

/** « Départemental »: the whole département, on both sites. */
export const DEPARTMENTAL_SECTOR = '99'

/** The Bas-Rhin's geographic sectors, by the site's code. */
export const AGR_67_SECTORS: Readonly<Record<string, string>> = {
  1: 'Erstein - Sélestat', 2: 'Strasbourg', 3: 'Molsheim - Saverne', 4: 'Haguenau - Wissembourg',
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()

/** The code of a sector as a calendar prints it: « Secteur ERSTEIN - SELESTAT » is 1. */
export function agrSectorCode(name: string): string | undefined {
  const k = plain(name).replace(/^secteur /, '')
  if (k === 'departemental') return DEPARTMENTAL_SECTOR
  return Object.keys(AGR_67_SECTORS).find((code) => plain(AGR_67_SECTORS[code]) === k)
}

/** A geographic sector's name; empty for the whole département, which nobody needs told. */
export const agrSectorName = (code: string | null | undefined): string => (code ? AGR_67_SECTORS[code] ?? '' : '')

/**
 * The sector a division plays in: the one it keeps, else the one that needs no
 * keeping — the Haut-Rhin has one, and the Bas-Rhin's Excellence, Promotion
 * Excellence and Honneur are départementales. Undefined when it is not known,
 * which a division imported before #858 may be.
 */
export function agrSectorOf(division: Pick<Division, 'displayName' | 'organizationId' | 'sector'>): string | undefined {
  if (division.sector) return division.sector
  const site = agrSiteOf(division.organizationId)
  if (site === '68') return DEPARTMENTAL_SECTOR
  return site === '67' && isAgrDepartmentalDivision(division.displayName) ? DEPARTMENTAL_SECTOR : undefined
}

/** A division where several of one name are listed: « Division 1 · Strasbourg ». */
export function divisionTitle(division: Pick<Division, 'displayName' | 'sector'>): string {
  const sector = agrSectorName(division.sector)
  return sector ? `${division.displayName} · ${sector}` : division.displayName
}

/**
 * The division a calendar means, by its name, its organisation and its sector.
 * One of another organisation never is it — both play an Excellence. The
 * sector's own first; one whose sector nobody knows, only when `fits` says so:
 * it may well be another sector's. A calendar that names no sector goes by the
 * name alone.
 */
export function matchAgrDivision<D extends Pick<Division, 'displayName' | 'organizationId' | 'sector'>>(
  name: string, where: { organizationId?: string | null; sector?: string | null }, divisions: readonly D[],
  fits: (division: D) => boolean = () => false,
): D | undefined {
  const { organizationId, sector } = where
  const wanted = divisionNameKey(name)
  const named = wanted ? divisions.filter((d) => divisionNameKey(d.displayName) === wanted
    && !(organizationId && d.organizationId && d.organizationId !== organizationId)) : []
  if (!sector) return named[0]
  return named.find((d) => agrSectorOf(d) === sector) ?? named.find((d) => !agrSectorOf(d) && fits(d))
}

// ---------------------------------------------------------------------------
// Formats
// ---------------------------------------------------------------------------

/** How a division is played: players a side, and the parties of a match where those do not say it. */
export interface MatchFormat { playersPerGame: number; scoreTotal?: number }

/**
 * How the AGR plays a division, read off both sites in December 2026 (scores
 * and match sheets of every poule). A proposal: the review shows it, and
 * whoever imports can change it.
 */
export function agrFormatOf(site: AgrSite | null, sector: string | undefined, championship: string, division: string): MatchFormat {
  if (/jeune/i.test(championship)) return { playersPerGame: 3 }
  const key = divisionNameKey(division)
  if (/^division 2\b/.test(key)) return { playersPerGame: 3 }
  if (site === '68' && /^division\b/.test(key)) return { playersPerGame: 3 }
  if (site !== '67') return { playersPerGame: 4 }
  if (isAgrDepartmentalDivision(division)) return { playersPerGame: 6 }
  if (key === 'division 1' && (sector === '2' || sector === '4')) return { playersPerGame: 3 }
  if (key === 'promotion honneur' && sector === '4') return { playersPerGame: 4, scoreTotal: 18 }
  return { playersPerGame: 4 }
}
