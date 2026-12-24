// AGR results (#831): the scores of a Haut-Rhin poule as the AGR publishes
// them, laid on the games we already hold — the AGR's twin of ffttResults.ts.
// Shared by the web (@/lib/agrResults), the app (@shared/lib/agrResults) and
// the API (which only validates the form it relays), so it has no DOM: the
// pages are read with regular expressions over their table cells.
//
// The AGR has no API, but its Haut-Rhin site publishes each poule's page —
// standings, every rencontre of the phase with its score, ties explained — at
// one PHP address, chosen by a POSTed form (`secteur`, `phase`, `championnat`,
// `division`, `poule`). The same address without a form is its menu: one
// link per poule, each carrying the form it posts. So a poule is FOUND in the
// menu, never guessed: the menu says which `secteur` and `championnat` a
// division is in, and whether a phase is published yet.
//
// The site sends no CORS header: a browser cannot read it, so the web asks
// our API to relay the page (`POST /agr-results`); the app reads it directly,
// as it reads the FFTT. Either way, a page is fetched by `fetchPage`, given
// the poule's form — or nothing, for the menu.
//
// Haut-Rhin only (`agr-68`): the Bas-Rhin publishes elsewhere, otherwise.
// Nothing here writes; see ffttResults.ts for the rules an import follows.

import type { Club, Competition, Division, Game, Group, MatchDay, Team } from '../types'
import { AGR_68_ORGANIZATION_ID, AGR_FEDERATION_ID, federationOfDivision } from './federations'
import { divisionNameKey } from './divisionNames'
import { poolLetterOf } from './agrScheduleDocument'
import { matchFederationClub } from './federationClubMatch'
import { isScoreValue, type GameScore } from './gameScore'
import { missingPoolGames, poolTeamIds, type MissingPoolGame } from './missingPoolGames'

export { AGR_68_ORGANIZATION_ID }

export const AGR_68_RESULTS_URL = 'https://agr-tt.fr/agrtt68/AGR/RESULTATS/RESULTATS-Championnat_Classement.php'

// ---------------------------------------------------------------------------
// Which poules
// ---------------------------------------------------------------------------

/**
 * Whether a poule's results can be read from the AGR: its division is the
 * AGR's, in the Haut-Rhin.
 */
export function isAgrResultsGroup(
  group: Pick<Group, 'divisionId'>,
  data: {
    divisions: Pick<Division, 'id' | 'competitionId' | 'organizationId'>[]
    competitions: ReadonlyArray<Pick<Competition, 'id' | 'federationId'>>
  },
): boolean {
  const division = data.divisions.find((d) => d.id === group.divisionId)
  return !!division
    && division.organizationId === AGR_68_ORGANIZATION_ID
    && federationOfDivision(division, data.competitions) === AGR_FEDERATION_ID
}

/** A phase's number, from its id: « phase-agr-27-1 » is phase 1. */
export function phaseNumberOf(phaseId: string): number | null {
  const m = phaseId.match(/-(\d+)$/)
  return m ? Number(m[1]) : null
}

// ---------------------------------------------------------------------------
// The menu
// ---------------------------------------------------------------------------

/** A poule's page, as the site's form posts it. */
export interface AgrPoolRef {
  secteur: string
  /** « 1 », « 2 » — or « 999 », both phases together. */
  phase: string
  championnat: string
  division: string
  /** « A », « B »… — or « 999 », every poule of the division. */
  poule: string
}

export const FORM_FIELDS = ['secteur', 'phase', 'championnat', 'division', 'poule'] as const

/** Every poule's page the menu links to, in its order. */
export function parseAgrResultsMenu(html: string): AgrPoolRef[] {
  const out: AgrPoolRef[] = []
  for (const m of html.matchAll(/onClick="([^"]*form_selection\.submit[^"]*)"/gi)) {
    const values: Partial<Record<string, string>> = {}
    for (const v of m[1].matchAll(/form_selection\.(\w+)\.value='([^']*)'/g)) values[v[1]] = decodeEntities(v[2])
    if (FORM_FIELDS.every((f) => values[f])) {
      out.push({
        secteur: values.secteur!, phase: values.phase!, championnat: values.championnat!,
        division: values.division!, poule: values.poule!,
      })
    }
  }
  return out
}

// What a relayed form may carry. The API sends nothing else to the AGR:
// digits, a capitalised name, a letter. Accents are spelled out by the site
// itself (« PROMOTION EXCELLENCE »), and a quote has no business in a form.
export const FIELD_PATTERNS: Record<keyof AgrPoolRef, RegExp> = {
  secteur: /^\d{1,3}$/,
  phase: /^\d{1,3}$/,
  championnat: /^[A-Z][A-Z ]{0,29}$/,
  division: /^[A-Z0-9][A-Z0-9 ]{0,39}$/,
  poule: /^(?:[A-Z]|999)$/,
}

/** Whether `value` is a form our API may relay to the AGR. */
export function isAgrPoolRef(value: unknown): value is AgrPoolRef {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return FORM_FIELDS.every((f) => typeof v[f] === 'string' && FIELD_PATTERNS[f].test(v[f] as string))
    && Object.keys(v).every((k) => (FORM_FIELDS as readonly string[]).includes(k))
}

/** The POST body of a poule's page. */
export function agrResultsFormBody(ref: AgrPoolRef): string {
  const body = new URLSearchParams()
  for (const f of FORM_FIELDS) body.set(f, ref[f])
  body.set('soumettre', 'OUI')
  return body.toString()
}

/**
 * The menu's page for one of our poules: same division (by its key, so
 * « Prom. HONNEUR » is « PROMOTION HONNEUR »), same poule letter, same phase.
 * A phase the menu does not list on its own is looked for in « 999 », both
 * phases together, whose rencontres say which phase they are. Ambiguous only
 * if two championships name a division alike; the men's comes first.
 */
export function agrPoolRefFor(
  division: Pick<Division, 'displayName' | 'phaseId'>,
  group: Pick<Group, 'number'>,
  menu: AgrPoolRef[],
): AgrPoolRef | null {
  const key = divisionNameKey(division.displayName)
  const letter = poolLetterOf(group.number)
  // The site's calendars number phase 2 « 3 » (#857); its results will too, or not.
  const phase = phaseNumberOf(division.phaseId)
  const phaseValues = phase === null ? [] : phase === 2 ? ['2', '3'] : [String(phase)]
  const candidates = menu
    .filter((r) => r.poule === letter && divisionNameKey(r.division) === key)
    .sort((a, b) => Number(b.championnat === 'MESSIEURS') - Number(a.championnat === 'MESSIEURS'))
  return candidates.find((r) => phaseValues.includes(r.phase))
    ?? candidates.find((r) => r.phase === '999')
    ?? null
}

// ---------------------------------------------------------------------------
// A poule's page
// ---------------------------------------------------------------------------

/** A team as the page names it: « LANDSER  ASL 2 », « Landser asl 1 ». */
export interface AgrTeamName {
  /** The name, spaces collapsed. */
  name: string
  /** The club's part: the name without its number. */
  club: string
  number: number | null
}

export interface AgrResultFixture {
  phase: number
  round: number
  home: AgrTeamName
  away: AgrTeamName
  /** Home first; null until played (« --- »). */
  score: GameScore | null
}

/** The standings the AGR publishes — read for checking ours, never stored. */
export interface AgrPublishedRow {
  rank: number
  team: AgrTeamName
  points: number
  played: number
  won: number
  drawn: number
  lost: number
  partiesFor: number
  partiesAgainst: number
}

export interface AgrResultsPage {
  fixtures: AgrResultFixture[]
  standings: AgrPublishedRow[]
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à', acirc: 'â', auml: 'ä', ccedil: 'ç',
  icirc: 'î', iuml: 'ï', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', ucirc: 'û', uuml: 'ü',
  rsquo: '’', deg: '°', laquo: '«', raquo: '»',
}

/** HTML entities as text; a named one in a capital (« &Eacute; ») is the capital. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    const named = NAMED_ENTITIES[e.toLowerCase()]
    return named === undefined ? whole : /^[A-Z][a-z]/.test(e) ? named.toUpperCase() : named
  })
}

/** A cell's text: tags out, entities decoded, spaces collapsed. */
export function cellText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** A row's cells, as text. */
export function cells(rowHtml: string): string[] {
  return [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cellText(m[1]))
}

export function agrTeamName(raw: string): AgrTeamName {
  const name = raw.replace(/\s+/g, ' ').trim()
  const m = name.match(/^(.*\S)\s+(\d{1,2})$/)
  return m ? { name, club: m[1], number: Number(m[2]) } : { name, club: name, number: null }
}

function agrScore(raw: string): GameScore | null {
  const m = raw.match(/^(\d{1,2})\s*-\s*(\d{1,2})$/)
  if (!m) return null
  const home = Number(m[1])
  const away = Number(m[2])
  return isScoreValue(home) && isScoreValue(away) ? { home, away } : null
}

const ROUND_RE = /(\d+)\s*(?:ère|ere|ème|eme|e)\s+phase\s*-\s*journée\s*(\d+)/i

/** Read a poule's page: its rencontres, by phase and journée, and its published standings. */
export function parseAgrResultsPage(html: string): AgrResultsPage {
  const fixtures: AgrResultFixture[] = []
  const standings: AgrPublishedRow[] = []
  let round: { phase: number; round: number } | null = null
  // In document order: a journée's heading, then its rencontres.
  const re = /<td\b[^>]*id="cellule_titre_RESULTATS_Details"[^>]*>([\s\S]*?)<\/td>|<tr\b[^>]*id="cellule_donnees_RESULTATS_Details"[^>]*>([\s\S]*?)<\/tr>|<tr\b[^>]*id="cellule_donnees_equipe"[^>]*>([\s\S]*?)<\/tr>/gi
  for (const m of html.matchAll(re)) {
    if (m[1] !== undefined) {
      const r = cellText(m[1]).match(ROUND_RE)
      round = r ? { phase: Number(r[1]), round: Number(r[2]) } : null
    } else if (m[2] !== undefined) {
      const [home, away, score] = cells(m[2])
      if (!round || !home || !away || score === undefined) continue
      fixtures.push({ ...round, home: agrTeamName(home), away: agrTeamName(away), score: agrScore(score) })
    } else if (m[3] !== undefined) {
      const c = cells(m[3])
      const n = c.map((x) => Number(x))
      if (c.length < 9 || [0, 2, 3, 4, 5, 6, 7, 8].some((i) => !/^\d+$/.test(c[i]))) continue
      standings.push({
        rank: n[0], team: agrTeamName(c[1]), points: n[2], played: n[3], won: n[4], drawn: n[5], lost: n[6],
        partiesFor: n[7], partiesAgainst: n[8],
      })
    }
  }
  return { fixtures, standings }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/** A page of the site: a poule's for its form, the menu for `null`. Null when unreachable. */
export type AgrFetchPage = (ref: AgrPoolRef | null) => Promise<string | null>

type FetchData = {
  groups: Pick<Group, 'id' | 'number' | 'divisionId'>[]
  divisions: Pick<Division, 'id' | 'displayName' | 'phaseId'>[]
}

/**
 * Each poule's rencontres of its own phase, fetched through the menu. A poule
 * the menu does not list maps to an empty list; `null` when the site did not
 * answer at all — not the same as "no result yet".
 */
export async function fetchAgrResultFixtures(
  groupIds: string[],
  data: FetchData,
  fetchPage: AgrFetchPage,
): Promise<Map<string, AgrResultFixture[]> | null> {
  const menuHtml = await fetchPage(null)
  if (menuHtml === null) return null
  const menu = parseAgrResultsMenu(menuHtml)
  const byGroup = new Map<string, AgrResultFixture[]>()
  await Promise.all(groupIds.map(async (id) => {
    const group = data.groups.find((g) => g.id === id)
    const division = group ? data.divisions.find((d) => d.id === group.divisionId) : undefined
    const ref = group && division ? agrPoolRefFor(division, group, menu) : null
    const html = ref ? await fetchPage(ref) : null
    const phase = division ? phaseNumberOf(division.phaseId) : null
    byGroup.set(id, html === null ? [] : parseAgrResultsPage(html).fixtures
      .filter((f) => phase === null || f.phase === phase))
  }))
  return byGroup
}

// ---------------------------------------------------------------------------
// Matching onto our games
// ---------------------------------------------------------------------------

export interface AgrFixtureMatch {
  gameId: string
  fixture: AgrResultFixture
  /** Our home side is the AGR's away side. */
  flipped: boolean
}

type MatchContext = {
  groupId: string
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
  games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId'>[]
  teams: Pick<Team, 'id' | 'clubId' | 'number' | 'groupId'>[]
  clubs: Pick<Club, 'id' | 'displayName' | 'affiliations' | 'isArchived'>[]
}

/**
 * Find our game for each AGR rencontre of a poule. A side is one of the
 * poule's teams: its club by the name the AGR prints (`club_federations.name`,
 * remembered by the calendar import, #647 — or its display name), then its
 * number. A rencontre is then the pair, either way round: two teams of a
 * poule meet once in a phase. Its journée breaks a tie that should not exist.
 */
/**
 * Our team for an AGR side, among the poule's: its teams, those its
 * composition names, and those its games already hold.
 */
function agrSideResolver(ctx: MatchContext & { poolTeamIds?: Set<string> }) {
  const mdIds = new Set(ctx.matchDays.filter((m) => m.groupId === ctx.groupId).map((m) => m.id))
  const teamIds = new Set([
    ...ctx.teams.filter((t) => t.groupId === ctx.groupId).map((t) => t.id),
    ...(ctx.poolTeamIds ?? []),
    ...ctx.games.filter((g) => mdIds.has(g.matchDayId)).flatMap((g) => [g.homeTeamId, g.awayTeamId]),
  ])
  const poolTeams = ctx.teams.filter((t) => teamIds.has(t.id))
  const poolClubs = ctx.clubs.filter((c) => poolTeams.some((t) => t.clubId === c.id))
  return (side: AgrTeamName): string | null => {
    if (side.number === null) return null
    const club = matchFederationClub(side.club, poolClubs, AGR_FEDERATION_ID)
    return poolTeams.find((t) => t.clubId === club?.id && t.number === side.number)?.id ?? null
  }
}

export function matchAgrFixtures(fixtures: AgrResultFixture[], ctx: MatchContext): AgrFixtureMatch[] {
  const groupMatchDays = ctx.matchDays.filter((m) => m.groupId === ctx.groupId)
  const mdIds = new Set(groupMatchDays.map((m) => m.id))
  const groupGames = ctx.games.filter((g) => mdIds.has(g.matchDayId))
  const resolve = agrSideResolver(ctx)

  const seen = new Set<string>()
  return fixtures.flatMap((f) => {
    const homeId = resolve(f.home)
    const awayId = resolve(f.away)
    if (!homeId || !awayId) return []
    const pair = groupGames.filter((g) =>
      (g.homeTeamId === homeId && g.awayTeamId === awayId) || (g.homeTeamId === awayId && g.awayTeamId === homeId))
    const md = groupMatchDays.find((m) => m.number === f.round)
    const game = pair.length > 1 ? pair.find((g) => g.matchDayId === md?.id) ?? pair[0] : pair[0]
    if (!game || seen.has(game.id)) return []
    seen.add(game.id)
    return [{ gameId: game.id, fixture: f, flipped: game.homeTeamId === awayId }]
  })
}

/** The AGR's scores for a poule's games, each in the game's own order. */
export function matchAgrResults(fixtures: AgrResultFixture[], ctx: MatchContext): { gameId: string; score: GameScore }[] {
  return matchAgrFixtures(fixtures, ctx).flatMap(({ gameId, fixture, flipped }) => {
    const score = fixture.score
    if (!score) return []
    return [{ gameId, score: flipped ? { home: score.away, away: score.home } : score }]
  })
}

/**
 * A poule's played AGR rencontres that we do not hold (#840), both sides
 * teams of the poule (`missingPoolGames`). The AGR's pages carry no date: the
 * journée has one, or will.
 */
export function missingAgrGames(
  fixtures: AgrResultFixture[],
  ctx: MatchContext & { poolTeamIds: Set<string> },
): MissingPoolGame[] {
  const matched = new Set(matchAgrFixtures(fixtures, ctx).map((m) => m.fixture))
  const resolve = agrSideResolver(ctx)
  return missingPoolGames(
    fixtures.filter((f) => !matched.has(f)).map((f) => ({
      round: f.round, homeTeamId: resolve(f.home), awayTeamId: resolve(f.away), score: f.score,
    })),
    ctx,
  )
}

type AgrResultsData = FetchData & Omit<MatchContext, 'groupId'> & {
  groups: (FetchData['groups'][number] & { teamIds?: string[] })[]
}

/**
 * Fetch, then match, for the given poules — and the played rencontres we do
 * not hold (#840). `null` when the AGR did not answer.
 */
export async function fetchAgrPublished(
  groupIds: string[],
  data: AgrResultsData,
  fetchPage: AgrFetchPage,
): Promise<{
  results: { gameId: string; score: GameScore }[]
  missing: MissingPoolGame[]
  /** The rencontres matched to our games, by poule: whose sheets say who played (#846). */
  fixtures: (AgrFixtureMatch & { groupId: string })[]
} | null> {
  const byGroup = await fetchAgrResultFixtures(groupIds, data, fetchPage)
  if (!byGroup) return null
  return {
    results: groupIds.flatMap((groupId) => matchAgrResults(byGroup.get(groupId) ?? [], { ...data, groupId })),
    fixtures: groupIds.flatMap((groupId) =>
      matchAgrFixtures(byGroup.get(groupId) ?? [], { ...data, groupId }).map((m) => ({ ...m, groupId }))),
    missing: groupIds.flatMap((groupId) => missingAgrGames(byGroup.get(groupId) ?? [],
      { ...data, groupId, poolTeamIds: poolTeamIds(groupId, data) })),
  }
}

/** Fetch, then match, for the given poules. `null` when the AGR did not answer. */
export async function fetchAgrResults(
  groupIds: string[],
  data: AgrResultsData,
  fetchPage: AgrFetchPage,
): Promise<{ gameId: string; score: GameScore }[] | null> {
  return (await fetchAgrPublished(groupIds, data, fetchPage))?.results ?? null
}

/**
 * Fetch a page of the site directly — the app's way, and the API's when it
 * relays one for the web. Null when unreachable.
 */
export async function fetchAgrPageDirect(
  ref: AgrPoolRef | null,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15000,
): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(AGR_68_RESULTS_URL, ref
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: agrResultsFormBody(ref),
          signal: controller.signal,
        }
      : { signal: controller.signal })
    if (!res.ok) return null
    return await res.text()
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}
