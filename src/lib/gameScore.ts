// Shared domain logic — the result of a match (#793). Imported by the web app
// (@/lib/gameScore), the mobile app (@shared/lib/gameScore) and the API, so
// keep it free of any browser/RN/Node deps.
import type { Division, Game, Group, MatchDay } from '../types'
import { mayManageTeam, type AuthorityTeam, type AuthorityViewer } from './teamAuthority'
import { agrSiteOf } from './agrSites'
import { AGR_FEDERATION_ID, FFTT_FEDERATION_ID } from './federations'

/** A result, home first like the fixture. */
export interface GameScore {
  home: number
  away: number
  /**
   * The side that forfeited, or lost by penalty (#858). Its score is 0, the
   * other's the whole match: a forfeit is a result, which only the standings
   * count otherwise.
   */
  forfeit?: 'home' | 'away'
  /** That side lost by penalty: counted the same, but written « P », not « F ». */
  penalty?: boolean
}

/** The side at fault and how, as a score or a game carries it: neither key when the match was played. */
export function faultFields(of: { forfeit?: string | null; penalty?: unknown }): Pick<GameScore, 'forfeit' | 'penalty'> {
  return of.forfeit === 'home' || of.forfeit === 'away'
    ? { forfeit: of.forfeit, ...(of.penalty ? { penalty: true } : {}) } : {}
}

/** « Forfait » or « Pénalité »; null for a match played. */
export function faultLabel(score: Pick<GameScore, 'forfeit' | 'penalty'>): string | null {
  return score.forfeit ? (score.penalty ? 'Pénalité' : 'Forfait') : null
}

/** One side's points as they are written: a number, or « F » / « P » for the side at fault. */
export function sideScore(score: GameScore, side: 'home' | 'away'): string {
  return score.forfeit === side ? (score.penalty ? 'P' : 'F') : String(score[side])
}

/** A result as the API's body takes it, both null for none. */
export function scoreBody(score: GameScore | null) {
  return { homeScore: score?.home ?? null, awayScore: score?.away ?? null, ...(score ? faultFields(score) : {}) }
}

/** The score as the other side writes it: a fixture held the other way round. */
export function flipScore(score: GameScore): GameScore {
  return {
    home: score.away, away: score.home,
    ...(score.forfeit ? faultFields({ ...score, forfeit: score.forfeit === 'home' ? 'away' : 'home' }) : {}),
  }
}

/** The same result — a 14–0 played is not a 14–0 by forfeit, nor by penalty. */
export function sameScore(a: GameScore, b: GameScore): boolean {
  return a.home === b.home && a.away === b.away && a.forfeit === b.forfeit && !a.penalty === !b.penalty
}

/** The side a score may be a forfeit of: the one with nothing, when the other has something. */
export function forfeitSideOf(score: { home: number | null; away: number | null } | null): 'home' | 'away' | null {
  if (!score || score.home === null || score.away === null) return null
  return score.home === 0 && score.away > 0 ? 'home' : score.away === 0 && score.home > 0 ? 'away' : null
}

/** `value` as a forfeit this score can carry: null for none, undefined when it cannot be one. */
export function forfeitOf(value: unknown, score: { home: number; away: number }): 'home' | 'away' | null | undefined {
  if (value === undefined || value === null) return null
  return (value === 'home' || value === 'away') && forfeitSideOf(score) === value ? value : undefined
}

/** Victoire, nul, défaite — from one side's point of view. */
export type GameOutcome = 'V' | 'N' | 'D'

/**
 * The highest score a side can enter. A team match is at most a few dozen
 * points in every format a club plays (14 games at most in GE, 18 in some
 * federations); this only stops a slipped key (« 100 ») from posting.
 */
export const MAX_SCORE = 99

/** Whether `n` is a score a side can have: an integer from 0 to MAX_SCORE. */
export function isScoreValue(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_SCORE
}

/** The game's result, when both sides' points are known. */
export function gameScore(game: Pick<Game, 'homeScore' | 'awayScore' | 'forfeit' | 'penalty'>): GameScore | null {
  return isScoreValue(game.homeScore) && isScoreValue(game.awayScore)
    ? { home: game.homeScore, away: game.awayScore, ...faultFields(game) }
    : null
}

/** V, N or D for the team on `side`. */
export function outcomeFor(score: GameScore, side: 'home' | 'away'): GameOutcome {
  const [own, other] = side === 'home' ? [score.home, score.away] : [score.away, score.home]
  return own > other ? 'V' : own < other ? 'D' : 'N'
}

/** « 7 – 7 », home first. The dash is an en dash, as on the flyer. A forfeit is « 14 – F », a penalty « 14 – P ». */
export function formatScore(score: GameScore): string {
  return `${sideScore(score, 'home')} – ${sideScore(score, 'away')}`
}

/** The score as it is read out: « 14 – 0, par forfait », where an F alone says nothing. */
export function spokenScore(score: GameScore): string {
  const fault = faultLabel(score)
  return `${score.home} – ${score.away}${fault ? `, par ${fault.toLowerCase()}` : ''}`
}

/**
 * One side's points as typed into a field: digits only, within MAX_SCORE.
 * `null` for anything else — empty included, which the form reads as "not
 * entered yet" rather than as zero.
 */
export function parseScoreField(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,2}$/.test(t)) return null
  const n = Number(t)
  return isScoreValue(n) ? n : null
}

/**
 * Who may enter or clear a result: whoever runs either side of the fixture —
 * its captain, its club's administrator, or a general admin. The line-up rule
 * (`mayManageTeam`), applied to both teams: the result is one row both clubs
 * see, and either captain is at the table when it is known.
 */
export function mayEnterScore(viewer: AuthorityViewer, teams: AuthorityTeam[]): boolean {
  return teams.some((team) => mayManageTeam(viewer, team))
}

/**
 * Whether a poule's results are published, from its division's federation and
 * organisation alone — two columns, which is how the API asks it
 * (`POST /games/:id/score`). Every FFTT poule, as #806 has it; the AGR's on
 * either of its sites (#831, #858). The screens ask `resultsSourceOf` (poolResults.ts),
 * which says the same of a poule and names the source.
 */
export function publishesPoolResults(federationId: string, organizationId: string | null | undefined): boolean {
  return federationId === FFTT_FEDERATION_ID
    || (federationId === AGR_FEDERATION_ID && agrSiteOf(organizationId) !== null)
}

/**
 * Who may write the result of a poule's OTHER fixtures (#806) — two clubs
 * the viewer does not run: whoever runs a team of the same poule, and only
 * where its results are published. A poule's standings are computed from the
 * scores we hold, so they need every fixture of it; the FFTT publishes them
 * all, so does the AGR (#831, #858), and it is a captain of the poule
 * who imports them (« Résultats FFTT », « Résultats AGR »). Elsewhere a result
 * is still its own clubs' to type. `teams` are the poule's (`teams.groupId`,
 * #577); `published` whether a source publishes its results
 * (`publishesPoolResults`).
 */
export function mayEnterPoolScore(
  viewer: AuthorityViewer,
  fixture: AuthorityTeam[],
  pool: { teams: AuthorityTeam[]; published: boolean },
): boolean {
  return mayEnterScore(viewer, fixture) || (pool.published && mayEnterScore(viewer, pool.teams))
}

/**
 * How many games a match of `playersPerGame` a side is played in (#801): three
 * players play 10, four play 14, six play 20. A result whose two halves do not
 * add up to it was mistyped. `null` for any other count, which is checked by
 * nothing rather than guessed — a division that plays a format we do not know
 * must still be able to record its result.
 */
export const SCORE_TOTALS: Readonly<Record<number, number>> = { 3: 10, 4: 14, 6: 20 }

/**
 * The parties a match is played in: what the division says itself, else what
 * its players give. Four a side are 14 parties — but 18 in a Promotion Honneur
 * of the Bas-Rhin (#858), so the division has the last word.
 */
export function scoreTotalFor(playersPerGame: number | null | undefined, scoreTotal?: number | null): number | null {
  return scoreTotal ?? (playersPerGame != null ? SCORE_TOTALS[playersPerGame] ?? null : null)
}

/** The total `game` is played in, read on its division through its journée and poule. */
export function gameScoreTotal(
  game: Pick<Game, 'matchDayId'>,
  data: {
    matchDays: Pick<MatchDay, 'id' | 'groupId'>[]
    groups: Pick<Group, 'id' | 'divisionId'>[]
    divisions: Pick<Division, 'id' | 'playersPerGame' | 'scoreTotal'>[]
  },
): number | null {
  const md = data.matchDays.find((m) => m.id === game.matchDayId)
  const group = md ? data.groups.find((g) => g.id === md.groupId) : undefined
  const division = group ? data.divisions.find((d) => d.id === group.divisionId) : undefined
  return scoreTotalFor(division?.playersPerGame, division?.scoreTotal)
}

/** Whether `score` adds up to `total` — always, when no total is known. */
export function scoreFitsTotal(score: GameScore, total: number | null): boolean {
  return total === null || score.home + score.away === total
}

/**
 * The other side's points, deduced from one side's as the form leaves its
 * field: 3 of 14 is 11. `null` when there is nothing to deduce — no total, or
 * a value the total cannot hold.
 */
export function otherSideScore(value: number | null, total: number | null): number | null {
  return value !== null && total !== null && value <= total ? total - value : null
}

/** `game` with `score` as its result — or with none, for `null`; `imported` when it is the federation's (#866). */
export function withScore<G extends Pick<Game, 'homeScore' | 'awayScore' | 'forfeit' | 'penalty' | 'scoreImported'>>(
  game: G, score: GameScore | null, imported = false,
): G {
  const next = { ...game }
  delete next.homeScore
  delete next.awayScore
  delete next.forfeit
  delete next.penalty
  delete next.scoreImported
  return score
    ? {
        ...next, homeScore: score.home, awayScore: score.away,
        ...faultFields(score), ...(imported ? { scoreImported: true } : {}),
      }
    : next
}

/**
 * A fixture with its two sides swapped, or re-pointed at another team: the
 * result follows its teams (#793), forfeit included, as the API writes them.
 */
export function withSides<G extends Pick<Game, 'homeTeamId' | 'awayTeamId' | 'homeScore' | 'awayScore' | 'forfeit' | 'penalty' | 'scoreImported'>>(
  game: G,
  homeTeamId: string,
  awayTeamId: string,
): G {
  const swapped = game.homeTeamId === awayTeamId && game.awayTeamId === homeTeamId
  const score = gameScore(game)
  const moved = { ...game, homeTeamId, awayTeamId }
  return swapped && score ? withScore(moved, flipScore(score), !!game.scoreImported) : moved
}
