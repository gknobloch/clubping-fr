// FFTT's public "smartping" REST endpoints (#853), shared by the API and the
// web UI. No DOM, no network: URL builders and parsers only — the browser
// (ffttClient.ts) and the API each bring their own transport.
//
// FFTT closed its GraphQL API in December 2026: `POST /api/graphql` and
// `GET /api/organizations/all` now answer 401 "JWT Token not found". What its
// own public pages (malicence.fftt.com) read still answers, with no token, no
// Origin and `access-control-allow-origin: *`:
//
//   GET https://apiv2.fftt.com/api/public/smartping/organizations
//     {"items":[{"id":72,"identifier":"D68","name":"HAUT RHIN"}, …]}   (131: F, Z, L, D)
//   GET …/contests?organization=14&type=E
//     {"items":[{"id":18368,"name":"FED_Championnat de France par Equipes Masculin","formula":"H"}, …]}
//   GET …/divisions?organization=14&contest=18368&type=E
//     {"items":[{"id":234020,"name":"GE 3 Phase 1 (Phase 1)"}, …]}       (both phases, no parent)
//   GET …/team/pools?division=234142
//     {"items":[{"id":1502289,"name":"Poule 1"}, …]}                    (ids = dafunker's cx_poule)
//
// Every response carries `Current-Season: 27`, exposed to the browser — that
// is the current season, which GraphQL's `seasons(current: true)` used to give.
//
// What GraphQL had and this does not, and where each loss is absorbed:
//   - a contest's `identifier` ("1") — competitions are matched per season on
//     the contest id instead, then on the name (competition_fftt_contests);
//   - a division's `identifier` ("GE3P1") and `parent` — division order is
//     read from the name (`divisionLevelKey`), the parent is the admin's (#694);
//   - any season but the current one.
// Team ids and club numbers come from dafunker (ffttGamesXml.ts), which
// `team/matches` here does not carry.

import { divisionDisplayName, type FfttDivision } from './ffttDivisions'

export const SMARTPING_BASE_URL = 'https://apiv2.fftt.com/api/public/smartping'

/** The team-championship contests ("E" — par équipes) of an organisation. */
export function smartpingContestsUrl(organizationId: number | string): string {
  return `${SMARTPING_BASE_URL}/contests?organization=${digits(organizationId)}&type=E`
}

/** Every division of a contest in an organisation, both phases together. */
export function smartpingDivisionsUrl(organizationId: number | string, contestId: number | string): string {
  return `${SMARTPING_BASE_URL}/divisions?organization=${digits(organizationId)}&contest=${digits(contestId)}&type=E`
}

/** The pools of a division. */
export function smartpingPoolsUrl(divisionId: number | string): string {
  return `${SMARTPING_BASE_URL}/team/pools?division=${digits(divisionId)}`
}

/** Every FFTT organisation, from the federation down to the committees. */
export const SMARTPING_ORGANIZATIONS_URL = `${SMARTPING_BASE_URL}/organizations`

/** The response header naming the current season ("27"). */
export const CURRENT_SEASON_HEADER = 'Current-Season'

function digits(value: number | string): string {
  return String(value).replace(/\D/g, '') || '0'
}

/** The `items` array of a smartping body, or null when the body is not one. */
function itemsOf(body: unknown): Array<Record<string, unknown>> | null {
  if (!body || typeof body !== 'object') return null
  const items = (body as { items?: unknown }).items
  return Array.isArray(items)
    ? items.filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
    : null
}

const idOf = (raw: unknown): string | null =>
  (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) || (typeof raw === 'string' && /^\d{1,10}$/.test(raw))
    ? String(raw)
    : null

const nameOf = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '')

// ---------------------------------------------------------------------------
// Season
// ---------------------------------------------------------------------------

/**
 * The current season from the `Current-Season` header: "27" → season 27,
 * "2026/2027" (an FFTT season id is its end year minus 2000, #217). Null when
 * the header is absent or not a season.
 */
export function seasonFromCurrentSeasonHeader(
  value: string | null | undefined,
): { id: string; displayName: string } | null {
  const n = Number((value ?? '').trim())
  if (!Number.isInteger(n) || n < 1 || n > 99) return null
  return { id: String(n), displayName: `${2000 + n - 1}/${2000 + n}` }
}

// ---------------------------------------------------------------------------
// Organisations
// ---------------------------------------------------------------------------

/** An FFTT organisation, typed as the organisations table has always stored it. */
export interface SmartpingOrganization {
  id: string
  /** 'Federation' | 'Zone' | 'League' | 'Committee' — read on `identifier`. */
  type: string
  /** "F", "Z05", "L06", "D68". */
  identifier: string
  name: string
}

/**
 * The type GraphQL used to send as `@type`, read on the identifier's first
 * letter: smartping sends none. A letter we do not know is dropped rather
 * than filed under a guess — the import dialogs group by type.
 */
const ORGANIZATION_TYPES: Record<string, string> = {
  F: 'Federation', Z: 'Zone', L: 'League', D: 'Committee',
}

export function parseSmartpingOrganizations(body: unknown): SmartpingOrganization[] | null {
  const items = itemsOf(body)
  if (!items) return null
  return items.flatMap((o) => {
    const id = idOf(o.id)
    const identifier = nameOf(o.identifier)
    const type = ORGANIZATION_TYPES[identifier.charAt(0).toUpperCase()]
    const name = nameOf(o.name)
    return id && type && name ? [{ id, type, identifier, name }] : []
  })
}

// ---------------------------------------------------------------------------
// Contests
// ---------------------------------------------------------------------------

/** An FFTT contest (a championship) for the current season. */
export interface SmartpingContest {
  /** FFTT's id — the same in every organisation, but fresh every season. */
  id: string
  /** Trimmed: FFTT leaves trailing spaces on several names. */
  name: string
}

export function parseSmartpingContests(body: unknown): SmartpingContest[] | null {
  const items = itemsOf(body)
  if (!items) return null
  return items.flatMap((c) => {
    const id = idOf(c.id)
    const name = nameOf(c.name)
    return id && name ? [{ id, name }] : []
  })
}

/**
 * The contest the divisions and teams imports default to: the men's team
 * championship, which is all they could read before #482. Named by its FFTT
 * name, because its id changes every season and smartping carries no
 * `identifier` ("1") any more.
 */
export const FFTT_CHAMPIONSHIP_CONTEST_NAME = 'FED_Championnat de France par Equipes Masculin'

// ---------------------------------------------------------------------------
// Divisions
// ---------------------------------------------------------------------------

const PHASE_SUFFIX_RE = /\(\s*phase\s*([1-9])\s*\)\s*$/i

/**
 * The divisions of one phase. Smartping lists both phases together, each name
 * ending in "(Phase N)"; a name without that marker belongs to no phase we can
 * tell, and is dropped rather than imported into the wrong one.
 *
 * Returned in the shape of the old GraphQL nodes so the import keeps one
 * type: no identifier, no parent — neither is published any more.
 */
export function parseSmartpingDivisions(body: unknown, phase: number): FfttDivision[] | null {
  const items = itemsOf(body)
  if (!items) return null
  return items.flatMap((d) => {
    const id = idOf(d.id)
    const raw = nameOf(d.name)
    const m = raw.match(PHASE_SUFFIX_RE)
    if (!id || !m || Number(m[1]) !== phase) return []
    return [{ id, identifier: '', name: raw.replace(PHASE_SUFFIX_RE, '').trim(), parentId: null }]
  })
}

/**
 * Where a division sits in the ladder, read on its name — the parent chain
 * that used to order them is no longer published. Lower is higher up:
 *   Pro → Nationale → Pré-nationale → Régionale (GE Elite, GE 1…, R1…)
 *   → Pré-régionale → Départementale (Super D1, D1…) → anything else.
 * Then the division's number ("Elite" and "Super" before 1), then a letter
 * ("1A" before "1B"). A guess, and only a starting order: the admin reorders
 * on /divisions, and nothing locks it without a parent.
 */
export function divisionLevelKey(name: string): [number, number, string] {
  const n = divisionDisplayName(name)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/^[A-Z]{1,3}\d{0,3}_/, '')   // "L08_", "D14_", "FED_"
    .toLowerCase()
  const tier =
    /\bpro\b/.test(n) ? 0
    : /pre[\s-]?nat|\bpn\b/.test(n) ? 2
    : /nationale|\bn\d/.test(n) ? 1
    : /pre[\s-]?reg|\bpr\b/.test(n) ? 4
    : /regionale|\br\d|\bge\b/.test(n) ? 3
    : /departementale|\bd\d|super\s*d/.test(n) ? 5
    : 6
  const top = /\belite\b|\bsuper\b/.test(n)
  const level = n.match(/(?:^|[^a-z0-9])[a-z]?(\d{1,2})([a-z]?)\b/)
  return [tier, top ? 0 : level ? Number(level[1]) : 99, level?.[2] ?? '']
}

/** Divisions top to bottom by `divisionLevelKey`, then by name. */
export function orderDivisionsByLevel<T extends { name: string }>(divisions: T[]): T[] {
  return [...divisions].sort((a, b) => {
    const [ta, la, xa] = divisionLevelKey(a.name)
    const [tb, lb, xb] = divisionLevelKey(b.name)
    return ta - tb || la - lb || xa.localeCompare(xb) || a.name.localeCompare(b.name, 'fr', { numeric: true })
  })
}

// ---------------------------------------------------------------------------
// Pools
// ---------------------------------------------------------------------------

/** A division's pool: its FFTT id (dafunker's `cx_poule`) and its number. */
export interface SmartpingPool {
  id: string
  /** "Poule 3" → 3; null when the name carries no number. */
  poolNumber: number | null
}

/**
 * A division's pools, by number. Smartping lists them in text order
 * ("Poule 1", "Poule 10" … "Poule 9"), which reads as pools missing from the
 * middle of a long division.
 */
export function parseSmartpingPools(body: unknown): SmartpingPool[] | null {
  const items = itemsOf(body)
  if (!items) return null
  const pools = items.flatMap((p) => {
    const id = idOf(p.id)
    if (!id) return []
    const m = nameOf(p.name).match(/(\d+)/)
    return [{ id, poolNumber: m ? Number(m[1]) : null }]
  })
  return pools.sort((a, b) => (a.poolNumber ?? Infinity) - (b.poolNumber ?? Infinity))
}

/**
 * The smallest listing there is, read only for its `Current-Season` header:
 * the federation's own contests.
 */
export const SMARTPING_CONTESTS_URL_FOR_SEASON = smartpingContestsUrl(1)
