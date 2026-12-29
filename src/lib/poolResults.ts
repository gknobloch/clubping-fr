// A poule's published results, whoever publishes them (#804, #831): the FFTT
// (ffttResults.ts, dafunker) or the AGR (agrResults.ts, its sites'
// results pages). What does not depend on the source lives here: which source
// a poule has, who may import from it, what an import would do with each
// result, and the score sheet's « Récupérer depuis… ». Shared by the web, the
// app and the API; no DOM.
//
// The rules are the FFTT's of #804, for both: a fetched score fills a blank; a
// score typed otherwise is shown, and replaced only when asked; one imported
// before and corrected since by the source is simply brought up to date. What
// a source publishes is official, so it is taken whole: a 6–3 of ten parties
// is imported as it is, the division's total (#801) checking what is typed
// only. Writes go through `POST /games/:id/score`, one game at a time.

import type { Club, Competition, Division, Game, Group, MatchDay, Team } from '../types'
import { viewerIn } from './adminScope'
import { mayManageTeam, type AskingViewer, type AuthorityTeam, type AuthorityViewer } from './teamAuthority'
import { fetchFfttPublished, isFfttResultsGroup, type FfttFixtureMatch } from './ffttResults'
import { fetchAgrPublished, isAgrResultsGroup, type AgrFetchPage } from './agrResults'
import type { AgrSheetFetch } from './agrGameSheet'
import { fetchAgrPlayedGame, fetchAgrSheetLineups, type AgrSheetFixture, type AgrSheetRefData } from './agrSheetLineups'
import {
  fetchPlayedGame as fetchFfttPlayedGame, confirmsLineup, fetchSheetLineups, isWholeSheet,
  type PlayedGameFetch, type SheetLineupData, type SheetLineupLine, type SheetPlayer,
} from './ffttGameSheet'
import { formatRanking } from './ranking'
import { AGR_FEDERATION_ID } from './federations'
import { placeMissingGame, type MissingPoolGame } from './missingPoolGames'
import { isScoreLocked } from './importedResults'
import {
  faultFields, forfeitSideOf, formatScore, gameScore, sameScore, type GameScore,
} from './gameScore'

/** Who publishes a poule's results. */
export type ResultsSource = 'fftt' | 'agr'

/** The source's name, as a label: « Résultats FFTT », « Résultats AGR ». */
export const RESULTS_SOURCE_NAME: Readonly<Record<ResultsSource, string>> = { fftt: 'FFTT', agr: 'AGR' }

/** The source in a sentence: « depuis la FFTT », « publié par l'AGR ». */
export const RESULTS_SOURCE_ARTICLE: Readonly<Record<ResultsSource, string>> = { fftt: 'la FFTT', agr: "l'AGR" }

/** The same, opening a sentence: « La FFTT ne répond pas. » */
export function resultsSourceSubject(source: ResultsSource): string {
  const s = RESULTS_SOURCE_ARTICLE[source]
  return s.charAt(0).toUpperCase() + s.slice(1)
}

type SourceData = {
  divisions: Pick<Division, 'id' | 'competitionId' | 'organizationId'>[]
  competitions: ReadonlyArray<Pick<Competition, 'id' | 'federationId'>>
}

/** Where a poule's results can be read, or null: an FFTT poule, or one of the AGR's. */
export function resultsSourceOf(group: Pick<Group, 'divisionId'> | undefined, data: SourceData): ResultsSource | null {
  if (!group) return null
  if (isFfttResultsGroup(group, data)) return 'fftt'
  if (isAgrResultsGroup(group, data)) return 'agr'
  return null
}

/** The poule of `game` and its source, when its results are published. */
export function resultsGroupOf(
  game: Pick<Game, 'matchDayId'>,
  data: SourceData & { matchDays: Pick<MatchDay, 'id' | 'groupId'>[]; groups: Pick<Group, 'id' | 'divisionId'>[] },
): { groupId: string; source: ResultsSource } | null {
  const md = data.matchDays.find((m) => m.id === game.matchDayId)
  const group = md ? data.groups.find((g) => g.id === md.groupId) : undefined
  const source = resultsSourceOf(group, data)
  return group && source ? { groupId: group.id, source } : null
}

/**
 * Whether the viewer may import a poule's results: it has a source, and they
 * run one of its teams. All its fixtures, then — the other clubs' included,
 * which its standings need (#806, `mayEnterPoolScore`).
 */
export function mayImportPoolResults(
  viewer: AskingViewer | null | undefined,
  group: Pick<Group, 'id' | 'divisionId'> | undefined,
  data: { teams: (AuthorityTeam & Pick<Team, 'groupId' | 'isArchived'>)[] } & SourceData,
): boolean {
  const source = group && resultsSourceOf(group, data)
  // The source is the poule's federation (#877).
  const judged = viewer && source ? viewerIn(viewer, source) : null
  return !!judged && data.teams.some((t) => t.groupId === group?.id && !t.isArchived && mayManageTeam(judged, t))
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/** A source's score for one of our games, in that game's own order (home first). */
export interface PoolGameResult {
  gameId: string
  score: GameScore
}

/**
 * How each source's pages are fetched: the FFTT by URL, the AGR by form —
 * its results pages (`agr`), and its match sheets (`agrSheet`, #846).
 */
export interface ResultsFetchers {
  fftt: (url: string) => Promise<string | null>
  agr: AgrFetchPage
  agrSheet: AgrSheetFetch
}

export type PoolResultsData = SourceData & {
  groups: Group[]
  divisions: Pick<Division, 'id' | 'competitionId' | 'organizationId' | 'sector' | 'phaseId' | 'displayName'>[]
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
  games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId' | 'gameId'>[]
  teams: Pick<Team, 'id' | 'clubId' | 'number' | 'phaseId' | 'groupId'>[]
  clubs: Pick<Club, 'id' | 'affiliationNumber' | 'displayName' | 'affiliations' | 'isArchived'>[]
}

/**
 * The published results of the given poules, laid on our games, each poule
 * asked of its own source. `null` when no source asked answered at all.
 */
export async function fetchPoolResults(
  groupIds: string[],
  data: PoolResultsData,
  fetchers: ResultsFetchers,
): Promise<PoolGameResult[] | null> {
  return (await fetchPublishedPoolResults(groupIds, data, fetchers))?.results ?? null
}

/** What the sources publish for some poules: scores for our games, and the rencontres we lack (#840). */
export interface PublishedPoolResults {
  results: PoolGameResult[]
  missing: MissingPoolGame[]
  /**
   * Each source's rencontres matched to our games, whose sheets say who
   * played (`fetchPoolSheetLineups`, #844, #846).
   */
  ffttFixtures: FfttFixtureMatch[]
  agrFixtures: AgrSheetFixture[]
  /** The poules that could not be read (#883): no answer is not « no result ». */
  unread: string[]
}

/**
 * `fetchPoolResults`, plus the played rencontres the sources publish that we
 * do not hold (`missingPoolGames`) — what a results import creates. `null`
 * when no source asked answered at all.
 */
export async function fetchPublishedPoolResults(
  groupIds: string[],
  data: PoolResultsData,
  fetchers: ResultsFetchers,
): Promise<PublishedPoolResults | null> {
  const bySource = (source: ResultsSource) =>
    groupIds.filter((id) => resultsSourceOf(data.groups.find((g) => g.id === id), data) === source)
  const fftt = bySource('fftt')
  const agr = bySource('agr')
  const [fromFftt, fromAgr] = await Promise.all([
    fftt.length ? fetchFfttPublished(fftt, data, fetchers.fftt) : Promise.resolve(undefined),
    agr.length ? fetchAgrPublished(agr, data, fetchers.agr) : Promise.resolve(undefined),
  ])
  if (!fromFftt && !fromAgr) return null
  return {
    results: [...fromFftt?.results ?? [], ...fromAgr?.results ?? []],
    missing: [...fromFftt?.missing ?? [], ...fromAgr?.missing ?? []],
    ffttFixtures: fromFftt?.fixtures ?? [],
    agrFixtures: fromAgr?.fixtures ?? [],
    unread: [...fromFftt?.unread ?? fftt, ...fromAgr?.unread ?? agr],
  }
}

/**
 * The sheets of the published rencontres with a side the viewer manages,
 * against our line-ups — each from its own source: the FFTT's (#844) and
 * the AGR's (#846). `unread` names the games whose sheet could not be read.
 */
export async function fetchPoolSheetLineups(
  published: Pick<PublishedPoolResults, 'ffttFixtures' | 'agrFixtures'>,
  data: SheetLineupData & Pick<PoolResultsData, 'groups' | 'divisions' | 'matchDays' | 'clubs'> & {
    games: PoolResultsData['games']
    teams: (SheetLineupData['teams'][number] & PoolResultsData['teams'][number])[]
  },
  manages: (teamId: string) => boolean,
  fetchers: Pick<ResultsFetchers, 'fftt' | 'agrSheet'>,
): Promise<{ lines: SheetLineupLine[]; unread: string[] }> {
  const [fftt, agr] = await Promise.all([
    fetchSheetLineups(published.ffttFixtures, data, manages, fetchers.fftt),
    fetchAgrSheetLineups(published.agrFixtures, data, manages, fetchers.agrSheet),
  ])
  return { lines: [...fftt.lines, ...agr.lines], unread: [...fftt.unread, ...agr.unread] }
}

// ---------------------------------------------------------------------------
// One game's sheet: « Qui a joué » (#807, #848)
// ---------------------------------------------------------------------------

/** What the match screen holds to find one game's sheet, at either source. */
export type PlayedGameData = Parameters<typeof fetchFfttPlayedGame>[2] & AgrSheetRefData & {
  divisions: (Parameters<typeof fetchFfttPlayedGame>[2]['divisions'][number] & AgrSheetRefData['divisions'][number])[]
  clubs: (Parameters<typeof fetchFfttPlayedGame>[2]['clubs'][number] & AgrSheetRefData['clubs'][number])[]
}

/** The sheet of one of our games, from its poule's source (`resultsGroupOf`). */
export function fetchPlayedGameFrom(
  game: Pick<Game, 'id' | 'matchDayId'>,
  where: { groupId: string; source: ResultsSource },
  data: PlayedGameData,
  fetchers: Pick<ResultsFetchers, 'fftt' | 'agrSheet'>,
): Promise<PlayedGameFetch> {
  return where.source === 'agr'
    ? fetchAgrPlayedGame(game, where.groupId, data, fetchers.agrSheet)
    : fetchFfttPlayedGame(game, where.groupId, data, fetchers.fftt)
}

/**
 * The licences a source's sheet prints, to match its players by: the AGR's
 * (#846). The FFTT's sheet prints none.
 */
export function sheetLicenceFederation(source: ResultsSource): string | undefined {
  return source === 'agr' ? AGR_FEDERATION_ID : undefined
}

/**
 * What a sheet prints beside a player's name: the FFTT's points
 * (« 1731 pts »), the AGR's classement (« Classement 45 », #646). Null when
 * it prints neither.
 */
export function sheetPlayerRanking(player: Pick<SheetPlayer, 'points' | 'ranking'>): string | null {
  if (player.points !== null) return `${player.points} pts`
  return player.ranking?.trim() ? formatRanking(player.ranking, AGR_FEDERATION_ID) : null
}

/** What the sheet's fetch came to, in words — the web and the app say the same. */
export function playedGameMessage(fetch: PlayedGameFetch, source: ResultsSource): string {
  const who = resultsSourceSubject(source)
  switch (fetch.state) {
    case 'unreachable': return `${who} ne répond pas. Réessayez plus tard.`
    case 'not_found': return `${who} ne connaît pas cette rencontre.`
    case 'not_played': return `${who} n'a pas encore publié la feuille de cette rencontre.`
    default: return ''
  }
}

/**
 * The score a sheet just read brings to a game that has none (#865), and
 * whether the viewer saves it for everyone: whoever may import the poule's
 * results (`mayImportPoolResults`) — anyone else sees it on their own screen
 * only. Null when there is nothing to fill: a result we already hold is never
 * replaced. An FFTT sheet tells a forfeit — nobody on that side — and a
 * penalty — its players, but no points (ffttFaults.ts). An AGR sheet does not
 * say that its 14–0 is one or the other (#858): the results page does.
 */
export function sheetScoreFill(
  game: Pick<Game, 'matchDayId' | 'homeScore' | 'awayScore'>,
  fetch: PlayedGameFetch,
  viewer: AskingViewer | null | undefined,
  data: {
    matchDays: Pick<MatchDay, 'id' | 'groupId'>[]
    groups: Pick<Group, 'id' | 'divisionId'>[]
    divisions: Pick<Division, 'id' | 'competitionId' | 'organizationId'>[]
    competitions: SourceData['competitions']
    teams: (AuthorityTeam & Pick<Team, 'groupId' | 'isArchived'>)[]
  },
): { score: GameScore; save: boolean } | null {
  if (fetch.state !== 'found' || gameScore(game)) return null
  const { home, away } = fetch.played
  if (!home.score && !away.score) return null
  const pair = { home: home.score ?? 0, away: away.score ?? 0 }
  const loser = forfeitSideOf(pair)
  const groupId = data.matchDays.find((m) => m.id === game.matchDayId)?.groupId
  const group = data.groups.find((g) => g.id === groupId)
  if (loser && resultsSourceOf(group, data) === 'agr') return null
  const came = !!loser && fetch.played[loser].players.length > 0
  const penalty = came && fetch.played[loser].score === null
  const score = { ...pair, ...faultFields({ forfeit: came && !penalty ? null : loser, penalty }) }
  return { score, save: mayImportPoolResults(viewer, group, data) }
}

// ---------------------------------------------------------------------------
// What an import would do
// ---------------------------------------------------------------------------

/**
 * - `new`: we have no result, the source has one — written by the import.
 * - `same`: we already have exactly the source's.
 * - `updated`: we imported another one, which the source has corrected since —
 *   or we read a forfeit as a defeat, before we could tell. Nobody typed it, so
 *   nobody is asked.
 * - `differs`: one typed by hand says otherwise — kept unless the import is
 *   asked to replace it.
 */
export type PoolResultStatus = 'new' | 'same' | 'updated' | 'differs'

type ScoredGame = Pick<Game, 'id' | 'homeScore' | 'awayScore' | 'forfeit' | 'penalty' | 'scoreImported'>

export interface PoolResultLine<G extends ScoredGame> {
  game: G
  /** The source's, in the game's order. */
  score: GameScore
  /** Ours, if any. */
  stored: GameScore | null
  status: PoolResultStatus
}

/** A rencontre a results import creates (#840), with its score: where it goes. */
export interface MissingGameLine {
  missing: MissingPoolGame
  matchDayId: string
  createsMatchDay: boolean
  gameId: string
}

export function missingGameLines(
  missing: MissingPoolGame[],
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[],
): MissingGameLine[] {
  return missing.map((m) => ({ missing: m, ...placeMissingGame(m, matchDays) }))
}

/**
 * The results typed by hand that the source confirms (#866): an import writes
 * them again as they are, which marks them imported — no longer typed over.
 */
export function resultsToConfirm<G extends ScoredGame>(
  lines: PoolResultLine<G>[],
): PoolResultLine<G>[] {
  return lines.filter((l) => l.status === 'same' && !isScoreLocked(l.game))
}

export function poolResultLines<G extends ScoredGame>(results: PoolGameResult[], games: G[]): PoolResultLine<G>[] {
  return results.flatMap((r) => {
    const game = games.find((g) => g.id === r.gameId)
    if (!game) return []
    const stored = gameScore(game)
    const status: PoolResultStatus = !stored ? 'new'
      : sameScore(stored, r.score) ? 'same'
        : isScoreLocked(game) ? 'updated' : 'differs'
    return [{ game, score: r.score, stored, status }]
  })
}

// ---------------------------------------------------------------------------
// « Récupérer depuis la FFTT / l'AGR », in a score sheet
// ---------------------------------------------------------------------------

/** Where « Récupérer depuis… » stands, in the web dialog and the app sheet. */
export type ResultsFetch =
  | { state: 'idle' | 'loading' | 'none' | 'unreachable' }
  | { state: 'found'; score: GameScore }

/** Fetch one game's published score. */
export async function fetchGameScore(
  game: Pick<Game, 'id'>,
  groupId: string,
  fetchResults: (groupIds: string[]) => Promise<PoolGameResult[] | null>,
): Promise<ResultsFetch> {
  const results = await fetchResults([groupId])
  if (!results) return { state: 'unreachable' }
  const found = results.find((r) => r.gameId === game.id)
  return found ? { state: 'found', score: found.score } : { state: 'none' }
}

/** « Récupérer depuis la FFTT », « Récupérer depuis l'AGR ». */
export function fetchScoreLabel(source: ResultsSource): string {
  return `Récupérer depuis ${RESULTS_SOURCE_ARTICLE[source]}`
}

export function resultsFetchMessage(fetch: ResultsFetch, source: ResultsSource): string {
  const who = RESULTS_SOURCE_ARTICLE[source]
  switch (fetch.state) {
    case 'found': return `Score publié par ${who} : ${formatScore(fetch.score)}. Une fois enregistré, il ne se modifiera plus à la main.`
    case 'none': return `${resultsSourceSubject(source)} n'a pas encore publié ce résultat.`
    case 'unreachable': return `${resultsSourceSubject(source)} ne répond pas. Réessayez plus tard, ou saisissez le score.`
    default: return ''
  }
}

// ---------------------------------------------------------------------------
// … and who played, with the score
// ---------------------------------------------------------------------------

/**
 * The sides whose line-up a score import may also write: the viewer's own
 * club's, as in a whole import (#844), and the team on screen — « Qui a joué »
 * offers a general admin the same one. Never the club's across the table.
 */
export function mayImportLineup(
  viewer: (AuthorityViewer & { clubId?: string }) | null | undefined,
  team: (AuthorityTeam & Pick<Team, 'id' | 'isArchived'>) | undefined,
  onScreenId: string,
): boolean {
  return !!viewer && !!team && !team.isArchived && mayManageTeam(viewer, team)
    && (team.id === onScreenId || team.clubId === viewer.clubId)
}

/** What one game's import found: its score, and its sheet against our line-ups. */
export interface GameImport {
  result: ResultsFetch
  lineups: SheetLineupLine[]
  /** The score is published, but its sheet could not be read. */
  sheetUnreachable: boolean
}

/**
 * « Récupérer depuis… » for one game: the score (`fetchGameScore`), then the
 * match sheet of that rencontre. No sheet is read for a score that is not
 * published, and a sheet that fails never costs the score.
 */
export async function fetchGameImport(
  game: Pick<Game, 'id'>,
  groupId: string,
  fetchPublished: (groupIds: string[]) => Promise<PublishedPoolResults | null>,
  fetchSheets: (published: PublishedPoolResults) => Promise<{ lines: SheetLineupLine[]; unread: string[] }>,
): Promise<GameImport> {
  const published = await fetchPublished([groupId])
  const result = await fetchGameScore(game, groupId, async () => published?.results ?? null)
  if (!published || result.state !== 'found') return { result, lineups: [], sheetUnreachable: false }
  try {
    const { lines, unread } = await fetchSheets({
      ...published,
      ffttFixtures: published.ffttFixtures.filter((f) => f.gameId === game.id),
      agrFixtures: published.agrFixtures.filter((f) => f.gameId === game.id),
    })
    return { result, lineups: lines, sheetUnreachable: unread.length > 0 }
  } catch {
    return { result, lineups: [], sheetUnreachable: true }
  }
}

export const SHEET_UNREACHABLE_NOTE = "La feuille de match n'a pas pu être lue : la composition ne change pas."

/**
 * Whether a different line-up may be replaced by the sheet: not one already
 * imported by a sheet that no longer names everybody, which the API holds.
 */
export function lineupReplaceable(line: SheetLineupLine): boolean {
  return line.status === 'differs' && (isWholeSheet(line) || !line.imported)
}

/**
 * Whether replacing is proposed ticked. A wrong line-up is what the import is
 * asked to put right — but not from a sheet with a name nobody answers to:
 * the player it would drop may be that very name.
 */
export function replacesByDefault(line: SheetLineupLine): boolean {
  return lineupReplaceable(line) && isWholeSheet(line)
}

/** The line-ups « Enregistrer » writes with the score; `replace` holds the teams whose box is ticked. */
export function lineupsToSave(lines: SheetLineupLine[], replace: ReadonlySet<string>): SheetLineupLine[] {
  return lines.filter((l) =>
    l.status === 'new'
    || (lineupReplaceable(l) && replace.has(l.teamId))
    // Written again as it is: the sheet confirms it, hence imported (#866).
    || confirmsLineup(l))
}

/** What the sheet says of one line-up, in sentences — the web and the app say the same. */
export function sheetLineupMessage(line: SheetLineupLine, nameOf: (playerId: string) => string): string {
  const names = (ids: string[]) => ids.map(nameOf).join(', ')
  const said: string[] = []
  switch (line.status) {
    case 'new':
      said.push("Composition remplie d'après la feuille.")
      break
    case 'same':
      said.push('La composition correspond à la feuille de match.')
      if (line.reorders) said.push('Les joueurs seront rangés dans son ordre.')
      break
    case 'unmatched':
      said.push('Aucun joueur de la feuille reconnu au club : la composition ne change pas.')
      break
    case 'differs': {
      const missing = line.playedIds.filter((id) => !line.current.includes(id))
      const extra = line.current.filter((id) => !line.playedIds.includes(id))
      said.push(`Attention : la composition ${line.imported ? 'déjà importée' : 'saisie à la main'} diffère de la feuille de match.`)
      if (missing.length) said.push(`A joué sans y être : ${names(missing)}.`)
      if (extra.length) said.push(`Y figure sans avoir joué : ${names(extra)}.`)
    }
  }
  return said.join(' ')
}

export const REPLACE_LINEUP_LABEL = 'Remplacer par la composition de la feuille'
