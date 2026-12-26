// A poule's published results, whoever publishes them (#804, #831): the FFTT
// (ffttResults.ts, dafunker) or the AGR's Haut-Rhin (agrResults.ts, its
// results pages). What does not depend on the source lives here: which source
// a poule has, who may import from it, what an import would do with each
// result, and the score sheet's « Récupérer depuis… ». Shared by the web, the
// app and the API; no DOM.
//
// The rules are the FFTT's of #804, for both: a fetched score only fills a
// blank; a stored score the source contradicts is shown, and replaced only
// when asked; a score the division's total cannot hold (#801) is never
// written. Writes go through `POST /games/:id/score`, one game at a time.

import type { Club, Competition, Division, Game, Group, MatchDay, Team } from '../types'
import { mayManageTeam, type AuthorityTeam, type AuthorityViewer } from './teamAuthority'
import { fetchFfttPublished, isFfttResultsGroup, type FfttFixtureMatch } from './ffttResults'
import { fetchAgrPublished, isAgrResultsGroup, type AgrFetchPage } from './agrResults'
import type { AgrSheetFetch } from './agrGameSheet'
import { fetchAgrPlayedGame, fetchAgrSheetLineups, type AgrSheetFixture, type AgrSheetRefData } from './agrSheetLineups'
import {
  fetchPlayedGame as fetchFfttPlayedGame, fetchSheetLineups, isWholeSheet,
  type PlayedGameFetch, type SheetLineupData, type SheetLineupLine, type SheetPlayer,
} from './ffttGameSheet'
import { formatRanking } from './ranking'
import { AGR_FEDERATION_ID } from './federations'
import { placeMissingGame, type MissingPoolGame } from './missingPoolGames'
import { isScoreLocked } from './importedResults'
import { formatScore, gameScore, gameScoreTotal, scoreFitsTotal, scoreTotalFor, type GameScore } from './gameScore'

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

/** Where a poule's results can be read, or null: an FFTT poule, or a Haut-Rhin one of the AGR. */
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
  viewer: AuthorityViewer | null | undefined,
  group: Pick<Group, 'id' | 'divisionId'> | undefined,
  data: { teams: (AuthorityTeam & Pick<Team, 'groupId' | 'isArchived'>)[] } & SourceData,
): boolean {
  return !!viewer && !!group && resultsSourceOf(group, data) !== null
    && data.teams.some((t) => t.groupId === group.id && !t.isArchived && mayManageTeam(viewer, t))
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
  divisions: Pick<Division, 'id' | 'competitionId' | 'organizationId' | 'phaseId' | 'displayName'>[]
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
  }
}

/**
 * The sheets of the published rencontres with a side the viewer manages,
 * against our line-ups — each from its own source: the FFTT's (#844) and
 * the AGR's (#846). `unreachable` counts the sheets neither answered for.
 */
export async function fetchPoolSheetLineups(
  published: Pick<PublishedPoolResults, 'ffttFixtures' | 'agrFixtures'>,
  data: SheetLineupData & Pick<PoolResultsData, 'groups' | 'divisions' | 'matchDays' | 'clubs'> & {
    games: PoolResultsData['games']
    teams: (SheetLineupData['teams'][number] & PoolResultsData['teams'][number])[]
  },
  manages: (teamId: string) => boolean,
  fetchers: Pick<ResultsFetchers, 'fftt' | 'agrSheet'>,
): Promise<{ lines: SheetLineupLine[]; unreachable: number }> {
  const [fftt, agr] = await Promise.all([
    fetchSheetLineups(published.ffttFixtures, data, manages, fetchers.fftt),
    fetchAgrSheetLineups(published.agrFixtures, data, manages, fetchers.agrSheet),
  ])
  return { lines: [...fftt.lines, ...agr.lines], unreachable: fftt.unreachable + agr.unreachable }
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

/** « Voir la feuille de la FFTT », « Voir la feuille de l'AGR ». */
export function playedSheetLabel(source: ResultsSource): string {
  return `Voir la feuille de ${RESULTS_SOURCE_ARTICLE[source]}`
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
 * replaced, and one the division's total cannot hold (#801), a forfeit
 * usually, is left to be typed — the import's own rules.
 */
export function sheetScoreFill(
  game: Pick<Game, 'matchDayId' | 'homeScore' | 'awayScore'>,
  fetch: PlayedGameFetch,
  viewer: AuthorityViewer | null | undefined,
  data: {
    matchDays: Pick<MatchDay, 'id' | 'groupId'>[]
    groups: Pick<Group, 'id' | 'divisionId'>[]
    divisions: Pick<Division, 'id' | 'competitionId' | 'organizationId' | 'playersPerGame'>[]
    competitions: SourceData['competitions']
    teams: (AuthorityTeam & Pick<Team, 'groupId' | 'isArchived'>)[]
  },
): { score: GameScore; save: boolean } | null {
  if (fetch.state !== 'found' || gameScore(game)) return null
  const { home: { score: home }, away: { score: away } } = fetch.played
  if (home === null || away === null) return null
  const score = { home, away }
  if (!scoreFitsTotal(score, gameScoreTotal(game, data))) return null
  const groupId = data.matchDays.find((m) => m.id === game.matchDayId)?.groupId
  return { score, save: mayImportPoolResults(viewer, data.groups.find((g) => g.id === groupId), data) }
}

/**
 * A sheet's score against the different one already entered (#866): both, for
 * the screen to warn and offer the sheet's — or null when they agree, either
 * is missing, or the division's total cannot hold the sheet's (#801).
 */
export function sheetScoreConflict(
  game: Pick<Game, 'matchDayId' | 'homeScore' | 'awayScore'>,
  fetch: PlayedGameFetch,
  data: Parameters<typeof gameScoreTotal>[1],
): { stored: GameScore; sheet: GameScore } | null {
  const stored = gameScore(game)
  if (fetch.state !== 'found' || !stored) return null
  const { home: { score: home }, away: { score: away } } = fetch.played
  if (home === null || away === null || (home === stored.home && away === stored.away)) return null
  const sheet = { home, away }
  return scoreFitsTotal(sheet, gameScoreTotal(game, data)) ? { stored, sheet } : null
}

// ---------------------------------------------------------------------------
// What an import would do
// ---------------------------------------------------------------------------

/**
 * - `new`: we have no result, the source has one — written by the import.
 * - `same`: we already have exactly the source's.
 * - `differs`: we have another one — kept unless the import is asked to
 *   replace it.
 * - `misfit`: the source's does not add up to the division's total (#801) —
 *   a forfeit, usually; never written, the API would refuse it.
 */
export type PoolResultStatus = 'new' | 'same' | 'differs' | 'misfit'

export interface PoolResultLine<G extends Pick<Game, 'id' | 'homeScore' | 'awayScore'>> {
  game: G
  /** The source's, in the game's order. */
  score: GameScore
  /** Ours, if any. */
  stored: GameScore | null
  status: PoolResultStatus
}

/**
 * A rencontre a results import creates (#840): where it goes, and whether its
 * score is written — not when the division's total cannot hold it (#801), a
 * forfeit usually: the rencontre is created without it, to be typed by hand.
 */
export interface MissingGameLine {
  missing: MissingPoolGame
  matchDayId: string
  createsMatchDay: boolean
  gameId: string
  /** The score written with it, or null when it does not fit the division's total. */
  score: GameScore | null
}

export function missingGameLines(
  missing: MissingPoolGame[],
  data: {
    matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
    groups: Pick<Group, 'id' | 'divisionId'>[]
    divisions: Pick<Division, 'id' | 'playersPerGame'>[]
  },
): MissingGameLine[] {
  return missing.map((m) => {
    const group = data.groups.find((g) => g.id === m.groupId)
    const total = scoreTotalFor(data.divisions.find((d) => d.id === group?.divisionId)?.playersPerGame)
    return { missing: m, ...placeMissingGame(m, data.matchDays), score: scoreFitsTotal(m.score, total) ? m.score : null }
  })
}

/**
 * The results typed by hand that the source confirms (#866): an import writes
 * them again as they are, which marks them imported — no longer typed over.
 */
export function resultsToConfirm<G extends Pick<Game, 'id' | 'homeScore' | 'awayScore' | 'scoreImported'>>(
  lines: PoolResultLine<G>[],
): PoolResultLine<G>[] {
  return lines.filter((l) => l.status === 'same' && !isScoreLocked(l.game))
}

export function poolResultLines<G extends Pick<Game, 'id' | 'homeScore' | 'awayScore'>>(
  results: PoolGameResult[],
  games: G[],
  totalOf: (game: G) => number | null,
): PoolResultLine<G>[] {
  return results.flatMap((r) => {
    const game = games.find((g) => g.id === r.gameId)
    if (!game) return []
    const stored = gameScore(game)
    const status: PoolResultStatus = !scoreFitsTotal(r.score, totalOf(game))
      ? 'misfit'
      : !stored ? 'new'
        : stored.home === r.score.home && stored.away === r.score.away ? 'same' : 'differs'
    return [{ game, score: r.score, stored, status }]
  })
}

// ---------------------------------------------------------------------------
// « Récupérer depuis la FFTT / l'AGR », in a score sheet
// ---------------------------------------------------------------------------

/** Where « Récupérer depuis… » stands, in the web dialog and the app sheet. */
export type ResultsFetch =
  | { state: 'idle' | 'loading' | 'none' | 'unreachable' }
  | { state: 'found' | 'misfit'; score: GameScore }

/**
 * Fetch one game's published score. A score the division cannot hold —
 * usually a forfeit — is `misfit`: said, not typed into fields that
 * « Enregistrer » would then refuse.
 */
export async function fetchGameScore(
  game: Pick<Game, 'id'>,
  groupId: string,
  total: number | null,
  fetchResults: (groupIds: string[]) => Promise<PoolGameResult[] | null>,
): Promise<ResultsFetch> {
  const results = await fetchResults([groupId])
  if (!results) return { state: 'unreachable' }
  const found = results.find((r) => r.gameId === game.id)
  if (!found) return { state: 'none' }
  return { state: scoreFitsTotal(found.score, total) ? 'found' : 'misfit', score: found.score }
}

/** « Récupérer depuis la FFTT », « Récupérer depuis l'AGR ». */
export function fetchScoreLabel(source: ResultsSource): string {
  return `Récupérer depuis ${RESULTS_SOURCE_ARTICLE[source]}`
}

export function resultsFetchMessage(fetch: ResultsFetch, total: number | null, source: ResultsSource): string {
  const who = RESULTS_SOURCE_ARTICLE[source]
  switch (fetch.state) {
    case 'found': return `Score publié par ${who} : ${formatScore(fetch.score)}. Une fois enregistré, il ne se modifiera plus à la main.`
    case 'misfit':
      return `${resultsSourceSubject(source)} publie ${formatScore(fetch.score)}, qui ne fait pas les ${total} parties de la division `
        + '(un forfait ?) : à saisir à la main.'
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
 * typed in (`none`, `misfit`), and a sheet that fails never costs the score.
 */
export async function fetchGameImport(
  game: Pick<Game, 'id'>,
  groupId: string,
  total: number | null,
  fetchPublished: (groupIds: string[]) => Promise<PublishedPoolResults | null>,
  fetchSheets: (published: PublishedPoolResults) => Promise<{ lines: SheetLineupLine[]; unreachable: number }>,
): Promise<GameImport> {
  const published = await fetchPublished([groupId])
  const result = await fetchGameScore(game, groupId, total, async () => published?.results ?? null)
  if (!published || result.state !== 'found') return { result, lineups: [], sheetUnreachable: false }
  try {
    const { lines, unreachable } = await fetchSheets({
      ...published,
      ffttFixtures: published.ffttFixtures.filter((f) => f.gameId === game.id),
      agrFixtures: published.agrFixtures.filter((f) => f.gameId === game.id),
    })
    return { result, lineups: lines, sheetUnreachable: unreachable > 0 }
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
    || (l.status === 'same' && !l.imported && isWholeSheet(l)))
}

/** What the sheet says of one line-up, in sentences — the web and the app say the same. */
export function sheetLineupMessage(line: SheetLineupLine, nameOf: (playerId: string) => string): string {
  const names = (ids: string[]) => ids.map(nameOf).join(', ')
  const said: string[] = []
  switch (line.status) {
    case 'new':
      said.push(`Composition remplie d'après la feuille : ${names(line.playedIds)}.`)
      break
    case 'same':
      said.push('La composition correspond à la feuille de match.')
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
  if (line.unknown.length && line.status !== 'unmatched') {
    said.push(`Non reconnu au club : ${line.unknown.map((m) => m.name).join(', ')} — à ajouter à la main.`)
  }
  return said.join(' ')
}

export const REPLACE_LINEUP_LABEL = 'Remplacer par la composition de la feuille'
