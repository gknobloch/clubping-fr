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
//     someone asks (`differs`) — the same rule as a calendar's dates (#289).
// What the FFTT publishes is taken as it is, a 6–3 of ten parties included:
// the division's total (#801) checks what is typed, not what is official.
//
// Writes go through `POST /games/:id/score`, one game at a time: who may
// enter a result (`mayEnterScore`, or `mayEnterPoolScore` for a poule's other
// fixtures, #806) is checked there, exactly as for a score typed by hand. Nothing here writes. What does not depend on the FFTT — who
// may import, what an import would do, the score sheet's « Récupérer
// depuis… » — is in poolResults.ts, shared with the AGR's results (#831).

import type { Club, Division, Game, Group, MatchDay, Team } from '../types'
import { teamNumberFromName, type FfttMatchTeam } from './ffttGames'
import { dafunkerClubTeamsUrl, dafunkerResultsUrl } from './ffttGamesXml'
import { parseFlatXmlRecords } from './ffttPlayers'
import { clubIdFromAffiliation } from './entityIds'
import { FFTT_FEDERATION_ID, federationOfDivision } from './federations'
import { settleFfttFaults } from './ffttFaults'
import { flipScore, isScoreValue, type GameScore } from './gameScore'
import { missingPoolGames, poolTeamIds, type MissingPoolGame } from './missingPoolGames'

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
  /** ISO date — `datereelle`, else `dateprevue` — when published (#840). */
  date?: string | null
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
 * link where those are blank. One side blank beside the other's points is the
 * side at fault (ffttFaults.ts); 0–0 is a bye, never a match.
 */
function parseScore(record: Record<string, string>, params: URLSearchParams): GameScore | null {
  const home = points(record.scorea) ?? points(params.get('res_1'))
  const away = points(record.scoreb) ?? points(params.get('res_2'))
  if (!home && !away) return null
  return {
    home: home ?? 0, away: away ?? 0,
    ...(home === null ? { forfeit: 'home' as const } : away === null ? { forfeit: 'away' as const } : {}),
  }
}

/** dd/mm/yyyy → yyyy-mm-dd, else null. */
function isoDate(raw: string | undefined): string | null {
  const m = (raw ?? '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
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
    return [{
      rencId, poolNumber: Number(lm[1]), round: Number(lm[2]), home, away, score: parseScore(record, params),
      date: isoDate(record.datereelle) ?? isoDate(record.dateprevue),
    }]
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
 * Each poule's rencontres, read on dafunker by the poule's own FFTT id
 * (`cx_poule`). A poule without one, or whose id finds nothing, is looked up in
 * its clubs' teams (xml_equipe.php), one club at a time — asking all of them
 * first was 22 requests to find four poules we already knew (#883).
 *
 * A poule published nowhere maps to an empty list. One that could not be read
 * is absent: that is not "no result yet", and is said differently. `null` when
 * none could be — the FFTT is down, or the device has no network.
 */
export async function fetchFfttResultFixtures(
  targets: FfttResultsTarget[],
  fetchText: (url: string) => Promise<string | null>,
  /** Also tell forfeits and penalties, which takes more requests (ffttFaults.ts). */
  { faults = false }: { faults?: boolean } = {},
): Promise<Map<string, FfttResultFixture[]> | null> {
  /** A page of dafunker's: an error served as a page is no answer either. */
  const read = async (url: string) => {
    const xml = await fetchText(url)
    return xml !== null && /<liste\b/i.test(xml) ? xml : null
  }
  // Poules share clubs: each is asked once.
  const clubs = new Map<string, Promise<DafunkerTeamPool[] | null>>()
  const poolsOfClub = (aff: string) => {
    const asked = clubs.get(aff) ?? read(dafunkerClubTeamsUrl(aff)).then((xml) => xml === null ? null : parseDafunkerTeamPools(xml))
    clubs.set(aff, asked)
    return asked
  }

  /** The poule's cx_poule and rencontres; null when it could not be read. */
  const readPool = async (target: FfttResultsTarget): Promise<{ cxPoule: string; fixtures: FfttResultFixture[] } | null> => {
    const fetchPool = async (cxPoule: string) => {
      const xml = await read(dafunkerResultsUrl(target.divisionId, cxPoule))
      return xml === null ? null : { cxPoule, fixtures: parseDafunkerResultFixtures(xml) }
    }
    // dafunker checks cx_poule against D1: a wrong one comes back empty, or as
    // another poule of the division, which its number tells.
    const own = target.ffttPoolId ? await fetchPool(target.ffttPoolId) : undefined
    if (own === null || own?.fixtures.some((f) => f.poolNumber === target.number)) return own
    let failed = 0
    for (const aff of target.affiliationNumbers) {
      const pools = await poolsOfClub(aff)
      // One club's page may fail alone; a second says the server is down.
      if (pools === null && ++failed === 2) return null
      const found = pools?.find((p) => p.divisionId === target.divisionId && p.poolNumber === target.number)
      // Every club of the poule names the same one.
      if (found) return found.cxPoule === own?.cxPoule ? own : fetchPool(found.cxPoule)
    }
    return own ?? (failed > 0 ? null : { cxPoule: '', fixtures: [] })
  }

  const byGroup = new Map<string, FfttResultFixture[]>()
  await Promise.all(targets.map(async (target) => {
    const pool = await readPool(target)
    if (!pool) return
    byGroup.set(target.groupId, faults && pool.fixtures.length > 0
      ? await settleFfttFaults(pool.fixtures, { divisionId: target.divisionId, cxPoule: pool.cxPoule }, fetchText)
      : pool.fixtures)
  }))
  return byGroup.size > 0 ? byGroup : null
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
  teams: (Pick<Team, 'id' | 'clubId' | 'number' | 'phaseId' | 'teamId'> & Partial<Pick<Team, 'groupId'>>)[]
  clubs: Pick<Club, 'id' | 'affiliationNumber'>[]
}

/**
 * Find our game for each FFTT rencontre of a poule, the calendar import's way
 * (#289): by FFTT match id, else by the pairing on the same journée. The FFTT
 * side is our team when the ids line up (an FFTT-imported team), else by club
 * and team number in the phase — the import's own fallback (#275).
 */
/**
 * Our team for an FFTT side: the ids line up (an FFTT-imported team), or the
 * FFTT team id it keeps (`teams.team_id`), else by club and team number in the
 * phase — the import's own fallback (#275).
 *
 * The stored id matters for an entente (#842): the results page names it by
 * one of its clubs, and the calendar import may have filed it under the other,
 * so club and number find nothing.
 */
function ffttSideResolver(ctx: Pick<MatchContext, 'groupId' | 'phaseId' | 'teams' | 'clubs'>) {
  return (side: FfttMatchTeam): string | null => {
    const byId = ctx.teams.find((t) => t.id === side.teamId && t.phaseId === ctx.phaseId)
      ?? ctx.teams.find((t) => !!t.teamId && t.teamId === side.teamId && t.phaseId === ctx.phaseId)
    if (byId) return byId.id
    if (!side.clubIdentifier || side.teamNumber === null) return null
    const clubId = ctx.clubs.find((c) => c.affiliationNumber === side.clubIdentifier)?.id
      ?? clubIdFromAffiliation(side.clubIdentifier)
    const candidates = clubId
      ? ctx.teams.filter((t) => t.clubId === clubId && t.number === side.teamNumber && t.phaseId === ctx.phaseId)
      : []
    // A club numbers its teams per championship (#855): with a youth team 1
    // beside the senior one, the side is the one in this poule.
    const team = candidates.length > 1
      ? candidates.find((t) => t.groupId === ctx.groupId) ?? candidates[0]
      : candidates[0]
    return team?.id ?? null
  }
}

/**
 * `ffttSideResolver`, plus what the poule's own games teach (#842): a
 * rencontre we hold under its FFTT id names both its teams, so a side that
 * resolves no other way is the team on its side of that game. One FFTT team
 * read as two of ours teaches nothing.
 */
function ffttPoolResolver(fixtures: FfttResultFixture[], ctx: MatchContext) {
  const resolve = ffttSideResolver(ctx)
  const groupMatchDays = new Set(ctx.matchDays.filter((m) => m.groupId === ctx.groupId).map((m) => m.id))
  const learned = new Map<string, string | null>()
  const learn = (ffttTeamId: string, teamId: string) => {
    const known = learned.get(ffttTeamId)
    learned.set(ffttTeamId, known === undefined || known === teamId ? teamId : null)
  }
  for (const f of fixtures) {
    const game = ctx.games.find((g) => g.gameId === f.rencId && groupMatchDays.has(g.matchDayId))
    if (!game) continue
    const homeId = resolve(f.home)
    const awayId = resolve(f.away)
    if (homeId && awayId) continue
    // Our game may be held the other way round; a resolved side says which.
    const flipped = homeId ? game.awayTeamId === homeId : awayId ? game.homeTeamId === awayId : false
    const [ourHome, ourAway] = flipped ? [game.awayTeamId, game.homeTeamId] : [game.homeTeamId, game.awayTeamId]
    if (homeId && homeId !== ourHome) continue
    if (awayId && awayId !== ourAway) continue
    if (!homeId) learn(f.home.teamId, ourHome)
    if (!awayId) learn(f.away.teamId, ourAway)
  }
  return (side: FfttMatchTeam): string | null => resolve(side) ?? learned.get(side.teamId) ?? null
}

export function matchFfttFixtures(fixtures: FfttResultFixture[], ctx: MatchContext): FfttFixtureMatch[] {
  const groupMatchDays = ctx.matchDays.filter((m) => m.groupId === ctx.groupId)
  const mdIds = new Set(groupMatchDays.map((m) => m.id))
  const groupGames = ctx.games.filter((g) => mdIds.has(g.matchDayId))
  const resolve = ffttPoolResolver(fixtures, ctx)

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
  return fixtureResults(matchFfttFixtures(fixtures, ctx))
}

function fixtureResults(matches: FfttFixtureMatch[]): FfttGameResult[] {
  return matches.flatMap(({ gameId, fixture, flipped }) => {
    const score = fixture.score
    if (!score) return []
    return [{ gameId, score: flipped ? flipScore(score) : score }]
  })
}

/**
 * A poule's played FFTT rencontres that we do not hold (#840), both sides
 * teams of the poule (`missingPoolGames`).
 */
export function missingFfttGames(
  fixtures: FfttResultFixture[],
  ctx: MatchContext & { poolTeamIds: Set<string> },
): MissingPoolGame[] {
  const matched = new Set(matchFfttFixtures(fixtures, ctx).map((m) => m.fixture))
  const resolve = ffttPoolResolver(fixtures, ctx)
  return missingPoolGames(
    fixtures.filter((f) => !matched.has(f)).map((f) => ({
      round: f.round, homeTeamId: resolve(f.home), awayTeamId: resolve(f.away),
      date: f.date ?? null, sourceGameId: f.rencId, score: f.score,
    })),
    ctx,
  )
}

type FfttResultsData = {
  groups: Group[]
  divisions: Pick<Division, 'id' | 'phaseId'>[]
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
  games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId' | 'gameId'>[]
  teams: Pick<Team, 'id' | 'clubId' | 'number' | 'phaseId' | 'groupId' | 'teamId'>[]
  clubs: Pick<Club, 'id' | 'affiliationNumber'>[]
}

/**
 * The FFTT's results for the given poules, laid on our games, and the played
 * rencontres we do not hold (#840) — with the rencontres matched to our games,
 * whose sheets say who played, and the poules that could not be read. `null`
 * when none could.
 */
export async function fetchFfttPublished(
  groupIds: string[],
  data: FfttResultsData,
  fetchText: (url: string) => Promise<string | null>,
): Promise<{ results: FfttGameResult[]; missing: MissingPoolGame[]; fixtures: FfttFixtureMatch[]; unread: string[] } | null> {
  const targets = ffttResultsTargets(groupIds, data)
  const byGroup = await fetchFfttResultFixtures(targets, fetchText, { faults: true })
  if (!byGroup) return null
  const results: FfttGameResult[] = []
  const missing: MissingPoolGame[] = []
  const matched: FfttFixtureMatch[] = []
  for (const target of targets) {
    const group = data.groups.find((g) => g.id === target.groupId)
    const phaseId = data.divisions.find((d) => d.id === group?.divisionId)?.phaseId
    if (!phaseId) continue
    const fixtures = byGroup.get(target.groupId) ?? []
    const ctx = { ...data, groupId: target.groupId, phaseId }
    const matches = matchFfttFixtures(fixtures, ctx)
    matched.push(...matches)
    results.push(...fixtureResults(matches))
    missing.push(...missingFfttGames(fixtures, { ...ctx, poolTeamIds: poolTeamIds(target.groupId, data) }))
  }
  return { results, missing, fixtures: matched, unread: targets.map((t) => t.groupId).filter((id) => !byGroup.has(id)) }
}

/**
 * The FFTT's results for the given poules, laid on our games: fetch, then
 * match, for the web's DataContext and the app's score sheet alike. `null`
 * when the FFTT did not answer.
 */
export async function fetchFfttResults(
  groupIds: string[],
  data: FfttResultsData,
  fetchText: (url: string) => Promise<string | null>,
): Promise<FfttGameResult[] | null> {
  return (await fetchFfttPublished(groupIds, data, fetchText))?.results ?? null
}
