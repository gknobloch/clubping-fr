// FFTT results (#804): the score of a rencontre as the FFTT publishes it,
// read from the same dafunker endpoint as the calendar import (#231) and laid
// on the games we already hold. Shared by the web (@/lib/ffttResults) and the
// app (@shared/lib/ffttResults), so it has no DOM: xml_result_equ.php is read
// with the flat scanner of the licence import (#555), not with DOMParser.
//
// The calendar import never imported scores — there was nowhere to put them
// before #793. Now there is, and a result is entered two ways: typed by a
// captain at the table, or fetched from the FFTT once the sheet is in. Neither
// replaces the other silently:
//   - a fetched score only fills a blank;
//   - a stored score the FFTT contradicts is shown, and replaced only when
//     someone asks (`differs`) — the same rule as a calendar's dates (#289);
//   - a score the division's total cannot hold (#801) is never written: the
//     API would refuse it anyway, and a forfeit can be published that way.
//
// Writes go through `POST /games/:id/score`, one game at a time: who may
// enter a result (`mayEnterScore`, or `mayEnterPoolScore` for a poule's other
// fixtures, #806) and the total are checked there, exactly as for a score
// typed by hand. Nothing here writes.

import type { Club, Division, Game, Group, MatchDay, Team } from '../types'
import { teamNumberFromName, type FfttMatchTeam } from './ffttGames'
import { dafunkerClubTeamsUrl, dafunkerResultsUrl } from './ffttGamesXml'
import { parseFlatXmlRecords } from './ffttPlayers'
import { clubIdFromAffiliation } from './entityIds'
import { mayManageTeam, type AuthorityTeam, type AuthorityViewer } from './teamAuthority'
import { FFTT_FEDERATION_ID, federationOfDivision } from './federations'
import { formatScore, gameScore, isScoreValue, scoreFitsTotal, type GameScore } from './gameScore'

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** One rencontre of a poule as dafunker publishes it, with its score once played. */
export interface FfttResultFixture {
  /** FFTT match id (`renc_id`) — `Game.gameId` for an imported game. */
  rencId: string
  poolNumber: number
  round: number
  home: FfttMatchTeam
  away: FfttMatchTeam
  /** Home first (`scorea` is équipe A, the receiving side); null until published. */
  score: GameScore | null
}

/**
 * Turn `<![CDATA[...]]>` into escaped text the scanner reads as a leaf: the
 * scanner does not know CDATA, and a `lien` is nothing but one.
 */
function unwrapCdata(xml: string): string {
  return xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) =>
    inner.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  )
}

const LIBELLE_RE = /Poule\s+(\d+)\s*-\s*tour\s*n[°o]\s*(\d+)/i
const POULE_NUMBER_RE = /Poule\s+(\d+)/i

/** One side's points as dafunker writes them: digits only, else nothing. */
function points(raw: string | null | undefined): number | null {
  const t = (raw ?? '').trim()
  if (!/^\d{1,2}$/.test(t)) return null
  const n = Number(t)
  return isScoreValue(n) ? n : null
}

/**
 * A rencontre's score: `scorea` / `scoreb`, or `res_1` / `res_2` from its
 * link when those are blank. Both or neither — half a result is not one, and
 * a forfeit written as « F » is not a number we can store.
 */
function parseScore(record: Record<string, string>, params: URLSearchParams): GameScore | null {
  const fromTags = { home: points(record.scorea), away: points(record.scoreb) }
  if (fromTags.home !== null && fromTags.away !== null) return { home: fromTags.home, away: fromTags.away }
  const fromLink = { home: points(params.get('res_1')), away: points(params.get('res_2')) }
  if (fromLink.home !== null && fromLink.away !== null) return { home: fromLink.home, away: fromLink.away }
  return null
}

function parseSide(side: '1' | '2', params: URLSearchParams): FfttMatchTeam | null {
  const teamId = params.get(`equip_id${side}`)
  const rawName = params.get(`equip_${side}`)
  if (!teamId || !rawName) return null
  const teamName = rawName.replace(/\s+/g, ' ').trim()
  return {
    teamId,
    teamName,
    teamNumber: teamNumberFromName(teamName),
    clubIdentifier: params.get(`clubnum_${side}`) ?? '',
    clubName: '',
  }
}

/** Parse an xml_result_equ.php response into its rencontres and their scores. */
export function parseDafunkerResultFixtures(xml: string): FfttResultFixture[] {
  return parseFlatXmlRecords(unwrapCdata(xml), 'tour').flatMap((record) => {
    const lm = (record.libelle ?? '').match(LIBELLE_RE)
    if (!lm) return []
    const params = new URLSearchParams((record.lien ?? '').trim())
    const rencId = params.get('renc_id')
    const home = parseSide('1', params)
    const away = parseSide('2', params)
    if (!rencId || !home || !away) return []
    return [{ rencId, poolNumber: Number(lm[1]), round: Number(lm[2]), home, away, score: parseScore(record, params) }]
  })
}

/** One of a club's teams' poule, from xml_equipe.php: (D1, cx_poule, poule number). */
export interface DafunkerTeamPool {
  divisionId: string
  cxPoule: string
  poolNumber: number | null
}

/** Parse an xml_equipe.php response — the DOM-free twin of `parseDafunkerClubTeamsXml`. */
export function parseDafunkerTeamPools(xml: string): DafunkerTeamPool[] {
  return parseFlatXmlRecords(unwrapCdata(xml), 'equipe').flatMap((record) => {
    const params = new URLSearchParams((record.liendivision ?? '').trim())
    const divisionId = params.get('D1')
    const cxPoule = params.get('cx_poule')
    if (!divisionId || !cxPoule) return []
    const n = (record.libdivision ?? '').match(POULE_NUMBER_RE)
    return [{ divisionId, cxPoule, poolNumber: n ? Number(n[1]) : null }]
  })
}

// ---------------------------------------------------------------------------
// Which poules have FFTT results
// ---------------------------------------------------------------------------

type ResultData = {
  matchDays: Pick<MatchDay, 'id' | 'groupId'>[]
  groups: Pick<Group, 'id' | 'divisionId'>[]
  divisions: Pick<Division, 'id' | 'competitionId'>[]
  competitions: ReadonlyArray<{ id: string; federationId?: string }>
}

/**
 * Whether a poule's results can be asked of the FFTT: its division is the
 * FFTT's, and its id is the FFTT division id (`D1`) — a division created by
 * hand or read off a PDF has a local id dafunker does not know.
 */
export function isFfttResultsGroup(group: Pick<Group, 'divisionId'>, data: Pick<ResultData, 'divisions' | 'competitions'>): boolean {
  const division = data.divisions.find((d) => d.id === group.divisionId)
  return !!division
    && /^\d+$/.test(division.id)
    && federationOfDivision(division, data.competitions) === FFTT_FEDERATION_ID
}

/**
 * Whether the viewer may import a poule's results from the FFTT: an FFTT
 * poule where they run a team. All its fixtures, then — the other clubs'
 * included, which its standings need (#806, `mayEnterPoolScore`).
 */
export function mayImportPoolResults(
  viewer: AuthorityViewer | null | undefined,
  group: Pick<Group, 'id' | 'divisionId'> | undefined,
  data: { teams: (AuthorityTeam & Pick<Team, 'groupId' | 'isArchived'>)[] } & Pick<ResultData, 'divisions' | 'competitions'>,
): boolean {
  return !!viewer && !!group && isFfttResultsGroup(group, data)
    && data.teams.some((t) => t.groupId === group.id && !t.isArchived && mayManageTeam(viewer, t))
}

/** The poule of `game` when the FFTT publishes its results, else null. */
export function ffttResultsGroupOf(game: Pick<Game, 'matchDayId'>, data: ResultData): string | null {
  const md = data.matchDays.find((m) => m.id === game.matchDayId)
  const group = md ? data.groups.find((g) => g.id === md.groupId) : undefined
  return group && isFfttResultsGroup(group, data) ? group.id : null
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/** What it takes to find a poule on dafunker. */
export interface FfttResultsTarget {
  groupId: string
  /** FFTT division id (`D1`). */
  divisionId: string
  /** Poule number, matched against xml_equipe.php's « Poule N ». */
  number: number
  /** The poule's own FFTT pool id (#278), when it came from FFTT. */
  ffttPoolId?: string
  /** Affiliation numbers of the poule's clubs, to look its cx_poule up. */
  affiliationNumbers: string[]
}

/** Each poule's dafunker lookup data, from the app's state. */
export function ffttResultsTargets(
  groupIds: string[],
  data: { groups: Group[]; teams: Pick<Team, 'groupId' | 'clubId'>[]; clubs: Pick<Club, 'id' | 'affiliationNumber'>[] },
): FfttResultsTarget[] {
  return groupIds.flatMap((id) => {
    const group = data.groups.find((g) => g.id === id)
    if (!group) return []
    const affiliationNumbers = [...new Set(data.teams
      .filter((t) => t.groupId === id)
      .map((t) => data.clubs.find((c) => c.id === t.clubId)?.affiliationNumber)
      .filter((n): n is string => !!n))]
    return [{
      groupId: id, divisionId: group.divisionId, number: group.number,
      ...(group.groupId ? { ffttPoolId: group.groupId } : {}), affiliationNumbers,
    }]
  })
}

/**
 * Each poule's rencontres, fetched from dafunker the way the calendar import
 * finds a poule (#231): its cx_poule looked up from one of its clubs' teams
 * (xml_equipe.php), else its own FFTT pool id. The apiv2 fallback of that
 * import is not used: its query carries no scores.
 *
 * A poule found nowhere maps to an empty list. `null` when nothing answered
 * at all — the FFTT is down, or the device has no network — which is not the
 * same as "no result yet", and is said differently.
 */
export async function fetchFfttResultFixtures(
  targets: FfttResultsTarget[],
  fetchText: (url: string) => Promise<string | null>,
): Promise<Map<string, FfttResultFixture[]> | null> {
  let answered = false
  const affiliations = [...new Set(targets.flatMap((t) => t.affiliationNumbers))]
  const teamPools = (await Promise.all(affiliations.map(async (aff) => {
    const xml = await fetchText(dafunkerClubTeamsUrl(aff))
    if (xml === null) return []
    answered = true
    return parseDafunkerTeamPools(xml)
  }))).flat()

  const fetchPool = async (divisionId: string, cxPoule: string): Promise<FfttResultFixture[]> => {
    const xml = await fetchText(dafunkerResultsUrl(divisionId, cxPoule))
    if (xml === null) return []
    answered = true
    return parseDafunkerResultFixtures(xml)
  }

  const byGroup = new Map<string, FfttResultFixture[]>()
  await Promise.all(targets.map(async (target) => {
    const candidates = [
      ...teamPools
        .filter((p) => p.divisionId === target.divisionId && p.poolNumber === target.number)
        .map((p) => p.cxPoule),
      ...(target.ffttPoolId ? [target.ffttPoolId] : []),
    ]
    for (const cxPoule of [...new Set(candidates)]) {
      // dafunker checks cx_poule against D1: a wrong guess comes back empty,
      // never as another poule's rencontres.
      const fixtures = await fetchPool(target.divisionId, cxPoule)
      if (fixtures.length > 0) {
        byGroup.set(target.groupId, fixtures)
        return
      }
    }
    byGroup.set(target.groupId, [])
  }))
  return answered ? byGroup : null
}

// ---------------------------------------------------------------------------
// Matching onto our games
// ---------------------------------------------------------------------------

/** The FFTT's score for one of our games, in that game's own order (home first). */
export interface FfttGameResult {
  gameId: string
  score: GameScore
}

/** Which FFTT rencontre one of our games is, and whether we hold it the other way round. */
export interface FfttFixtureMatch {
  gameId: string
  fixture: FfttResultFixture
  /** Our home side is the FFTT's away side — a « miroir » flipped at import (#793). */
  flipped: boolean
}

type MatchContext = {
  groupId: string
  phaseId: string
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
  games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId' | 'gameId'>[]
  teams: Pick<Team, 'id' | 'clubId' | 'number' | 'phaseId'>[]
  clubs: Pick<Club, 'id' | 'affiliationNumber'>[]
}

/**
 * Find our game for each FFTT rencontre of a poule, the calendar import's way
 * (#289): by FFTT match id, else by the pairing on the same journée. The FFTT
 * side is our team when the ids line up (an FFTT-imported team), else by club
 * and team number in the phase — the import's own fallback (#275).
 */
export function matchFfttFixtures(fixtures: FfttResultFixture[], ctx: MatchContext): FfttFixtureMatch[] {
  const groupMatchDays = ctx.matchDays.filter((m) => m.groupId === ctx.groupId)
  const mdIds = new Set(groupMatchDays.map((m) => m.id))
  const groupGames = ctx.games.filter((g) => mdIds.has(g.matchDayId))

  const resolve = (side: FfttMatchTeam): string | null => {
    const byId = ctx.teams.find((t) => t.id === side.teamId && t.phaseId === ctx.phaseId)
    if (byId) return byId.id
    if (!side.clubIdentifier || side.teamNumber === null) return null
    const clubId = ctx.clubs.find((c) => c.affiliationNumber === side.clubIdentifier)?.id
      ?? clubIdFromAffiliation(side.clubIdentifier)
    const team = clubId
      ? ctx.teams.find((t) => t.clubId === clubId && t.number === side.teamNumber && t.phaseId === ctx.phaseId)
      : undefined
    return team?.id ?? null
  }

  const seen = new Set<string>()
  return fixtures.flatMap((f) => {
    const homeId = resolve(f.home)
    const awayId = resolve(f.away)
    const md = groupMatchDays.find((m) => m.number === f.round)
    const game = groupGames.find((g) => g.gameId === f.rencId)
      ?? (md && homeId && awayId
        ? groupGames.find((g) => g.matchDayId === md.id && (
          (g.homeTeamId === homeId && g.awayTeamId === awayId)
          || (g.homeTeamId === awayId && g.awayTeamId === homeId)))
        : undefined)
    if (!game || seen.has(game.id)) return []
    seen.add(game.id)
    const flipped = !!homeId && !!awayId && game.homeTeamId === awayId && game.awayTeamId === homeId
    return [{ gameId: game.id, fixture: f, flipped }]
  })
}

/**
 * Lay a poule's FFTT scores on our games (`matchFfttFixtures`). A game we hold
 * the other way round gets the score flipped with it: our home side gets its
 * own points.
 */
export function matchFfttResults(fixtures: FfttResultFixture[], ctx: MatchContext): FfttGameResult[] {
  return matchFfttFixtures(fixtures, ctx).flatMap(({ gameId, fixture, flipped }) => {
    const score = fixture.score
    if (!score) return []
    return [{ gameId, score: flipped ? { home: score.away, away: score.home } : score }]
  })
}

/**
 * The FFTT's results for the given poules, laid on our games: fetch, then
 * match, for the web's DataContext and the app's score sheet alike. `null`
 * when the FFTT did not answer.
 */
export async function fetchFfttResults(
  groupIds: string[],
  data: {
    groups: Group[]
    divisions: Pick<Division, 'id' | 'phaseId'>[]
    matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
    games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId' | 'gameId'>[]
    teams: Pick<Team, 'id' | 'clubId' | 'number' | 'phaseId' | 'groupId'>[]
    clubs: Pick<Club, 'id' | 'affiliationNumber'>[]
  },
  fetchText: (url: string) => Promise<string | null>,
): Promise<FfttGameResult[] | null> {
  const targets = ffttResultsTargets(groupIds, data)
  const byGroup = await fetchFfttResultFixtures(targets, fetchText)
  if (!byGroup) return null
  return targets.flatMap((target) => {
    const group = data.groups.find((g) => g.id === target.groupId)
    const phaseId = data.divisions.find((d) => d.id === group?.divisionId)?.phaseId
    if (!phaseId) return []
    return matchFfttResults(byGroup.get(target.groupId) ?? [], { ...data, groupId: target.groupId, phaseId })
  })
}

// ---------------------------------------------------------------------------
// What an import would do
// ---------------------------------------------------------------------------

/**
 * - `new`: we have no result, the FFTT has one — written by the import.
 * - `same`: we already have exactly the FFTT's.
 * - `differs`: we have another one — kept unless the import is asked to
 *   replace it.
 * - `misfit`: the FFTT's does not add up to the division's total (#801) —
 *   a forfeit, usually; never written, the API would refuse it.
 */
export type FfttResultStatus = 'new' | 'same' | 'differs' | 'misfit'

export interface FfttResultLine<G extends Pick<Game, 'id' | 'homeScore' | 'awayScore'>> {
  game: G
  /** The FFTT's, in the game's order. */
  score: GameScore
  /** Ours, if any. */
  stored: GameScore | null
  status: FfttResultStatus
}

export function ffttResultLines<G extends Pick<Game, 'id' | 'homeScore' | 'awayScore'>>(
  results: FfttGameResult[],
  games: G[],
  totalOf: (game: G) => number | null,
): FfttResultLine<G>[] {
  return results.flatMap((r) => {
    const game = games.find((g) => g.id === r.gameId)
    if (!game) return []
    const stored = gameScore(game)
    const status: FfttResultStatus = !scoreFitsTotal(r.score, totalOf(game))
      ? 'misfit'
      : !stored ? 'new'
        : stored.home === r.score.home && stored.away === r.score.away ? 'same' : 'differs'
    return [{ game, score: r.score, stored, status }]
  })
}

// ---------------------------------------------------------------------------
// « Récupérer depuis la FFTT », in a score sheet
// ---------------------------------------------------------------------------

/** Where « Récupérer depuis la FFTT » stands, in the web dialog and the app sheet. */
export type FfttFetch =
  | { state: 'idle' | 'loading' | 'none' | 'unreachable' }
  | { state: 'found' | 'misfit'; score: GameScore }

/**
 * Fetch one game's published score. A score the division cannot hold —
 * usually a forfeit — is `misfit`: said, not typed into fields that
 * « Enregistrer » would then refuse.
 */
export async function fetchFfttGameScore(
  game: Pick<Game, 'id'>,
  groupId: string,
  total: number | null,
  fetchResults: (groupIds: string[]) => Promise<FfttGameResult[] | null>,
): Promise<FfttFetch> {
  const results = await fetchResults([groupId])
  if (!results) return { state: 'unreachable' }
  const found = results.find((r) => r.gameId === game.id)
  if (!found) return { state: 'none' }
  return { state: scoreFitsTotal(found.score, total) ? 'found' : 'misfit', score: found.score }
}

export function ffttFetchMessage(fetch: FfttFetch, total: number | null): string {
  switch (fetch.state) {
    case 'found': return `Score publié par la FFTT : ${formatScore(fetch.score)}. Vérifiez puis enregistrez.`
    case 'misfit':
      return `La FFTT publie ${formatScore(fetch.score)}, qui ne fait pas les ${total} parties de la division `
        + '(un forfait ?) : à saisir à la main.'
    case 'none': return "La FFTT n'a pas encore publié ce résultat."
    case 'unreachable': return 'La FFTT ne répond pas. Réessayez plus tard, ou saisissez le score.'
    default: return ''
  }
}
