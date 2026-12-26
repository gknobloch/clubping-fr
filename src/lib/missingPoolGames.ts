// Rencontres a poule's source publishes that we do not hold (#840).
//
// A poule's calendar is often imported for one team only (#287): its club's
// fixtures land, the poule's other rencontres do not. Its standings (#806) are
// computed from the scores we hold, so they then count one rencontre per
// opponent — the one against that team — and read as a table of a poule where
// nobody else has played. The results import used to lay scores on the games
// we had and drop the rest in silence.
//
// So a results import (#804, #831) also creates what is missing: a rencontre
// the source publishes, PLAYED (it has a score), whose two sides are teams of
// the poule, and which we hold neither way round on that journée. It is
// created with its score, and its journée if the poule has none of that
// number — only with a date to give it, which the AGR's pages do not carry. A score the division's total cannot hold (#801) — an FFTT
// forfeit, usually — is not written: the rencontre is created without it, and its
// standings then say one played fixture still lacks a result.
//
// Never a team: a side that is not one of the poule's teams is skipped. That
// is the calendar import's business, and a results page is no place to guess
// which club an unknown name is.
//
// Shared by the web, the app and the API (`POST /groups/:id/published-games`),
// which derive the same ids — the web writes optimistically.

import type { Game, Group, MatchDay, Team } from '../types'
import { gameIdFor } from './entityIds'
import type { GameScore } from './gameScore'

/** A played rencontre the source publishes and we do not hold. */
export interface MissingPoolGame {
  groupId: string
  /** The journée's number in the poule. */
  round: number
  homeTeamId: string
  awayTeamId: string
  /** ISO date when the source gives one (the FFTT), else null (the AGR). */
  date: string | null
  /** The source's own id for the rencontre: the FFTT `renc_id`. */
  sourceGameId: string | null
  /** The source's, home first. */
  score: GameScore
}

/**
 * The poule's teams: its composition (`groups.teamIds`, #422) and every team
 * filed in it (`teams.groupId`, #577) — the API reads both, too.
 */
export function poolTeamIds(
  groupId: string,
  data: {
    groups: (Pick<Group, 'id'> & { teamIds?: string[] })[]
    teams: Pick<Team, 'id' | 'groupId'>[]
  },
): Set<string> {
  const group = data.groups.find((g) => g.id === groupId)
  return new Set([
    ...(group?.teamIds ?? []),
    ...data.teams.filter((t) => t.groupId === groupId).map((t) => t.id),
  ])
}

/** The id of a journée a results import creates: one per (poule, number). */
export function publishedMatchDayId(groupId: string, round: number): string {
  return `md-${groupId}-r${round}`
}

/**
 * Where a missing rencontre goes: the poule's journée of that number, or one
 * to create; and the game's id, derived as every import derives it (#282).
 */
export function placeMissingGame(
  game: Pick<MissingPoolGame, 'groupId' | 'round' | 'homeTeamId' | 'awayTeamId'>,
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[],
): { matchDayId: string; createsMatchDay: boolean; gameId: string } {
  const existing = matchDays.find((m) => m.groupId === game.groupId && m.number === game.round)
  const matchDayId = existing?.id ?? publishedMatchDayId(game.groupId, game.round)
  return { matchDayId, createsMatchDay: !existing, gameId: gameIdFor(matchDayId, game.homeTeamId, game.awayTeamId) }
}

/**
 * Whether we already hold the pairing on the poule's journée of that number,
 * either way round — or, failing a journée, anywhere in the poule under the
 * source's own id.
 */
export function holdsPublishedGame(
  game: Pick<MissingPoolGame, 'groupId' | 'round' | 'homeTeamId' | 'awayTeamId' | 'sourceGameId'>,
  data: {
    matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
    games: (Pick<Game, 'matchDayId' | 'homeTeamId' | 'awayTeamId'> & { gameId?: string | null })[]
  },
): boolean {
  const poolMatchDays = data.matchDays.filter((m) => m.groupId === game.groupId)
  const ids = new Set(poolMatchDays.map((m) => m.id))
  const md = poolMatchDays.find((m) => m.number === game.round)
  return data.games.some((g) => ids.has(g.matchDayId) && (
    (!!game.sourceGameId && g.gameId === game.sourceGameId)
    || (g.matchDayId === md?.id && (
      (g.homeTeamId === game.homeTeamId && g.awayTeamId === game.awayTeamId)
      || (g.homeTeamId === game.awayTeamId && g.awayTeamId === game.homeTeamId)))))
}

/**
 * The source's played rencontres we do not hold, from fixtures whose sides
 * are already resolved to our teams (null where none is). One per pairing
 * and journée; a team never meets itself.
 */
export function missingPoolGames(
  fixtures: {
    round: number
    homeTeamId: string | null
    awayTeamId: string | null
    date?: string | null
    sourceGameId?: string | null
    score: GameScore | null
  }[],
  ctx: {
    groupId: string
    poolTeamIds: Set<string>
    matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
    games: (Pick<Game, 'matchDayId' | 'homeTeamId' | 'awayTeamId'> & { gameId?: string | null })[]
  },
): MissingPoolGame[] {
  const seen = new Set<string>()
  return fixtures.flatMap((f) => {
    const { homeTeamId, awayTeamId, score } = f
    if (!score || !homeTeamId || !awayTeamId || homeTeamId === awayTeamId) return []
    if (!ctx.poolTeamIds.has(homeTeamId) || !ctx.poolTeamIds.has(awayTeamId)) return []
    const missing: MissingPoolGame = {
      groupId: ctx.groupId, round: f.round, homeTeamId, awayTeamId,
      date: f.date ?? null, sourceGameId: f.sourceGameId ?? null, score,
    }
    if (holdsPublishedGame(missing, ctx)) return []
    // A journée is created with a date, which the AGR's pages do not give:
    // without one, a rencontre is only placed on a journée the poule has.
    if (!missing.date && !ctx.matchDays.some((m) => m.groupId === ctx.groupId && m.number === f.round)) return []
    const key = `${f.round}|${[homeTeamId, awayTeamId].sort().join('|')}`
    if (seen.has(key)) return []
    seen.add(key)
    return [missing]
  })
}
