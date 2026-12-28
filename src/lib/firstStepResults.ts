// The optional step of a club's first ones (#852): the results its teams
// already have. Apart from `firstSteps`, whose steps are what a club needs
// before it can play — this one is never counted in what is left.
import type { Competition, Division, Game, GameSelection, Group, MatchDay, Phase, Team } from '@/types'
import { gameScore } from './gameScore'
import { gameDate } from './matchdays'
import { mayImportPoolResults, resultsSourceOf, type ResultsSource } from './poolResults'
import type { AskingViewer } from './teamAuthority'

export interface FirstStepResults {
  /** The club's matches played, and those of them without a result or a line-up. */
  played: number
  missing: number
  /** What to import from where: a club may play in both federations. */
  sources: { source: ResultsSource; groupIds: string[] }[]
}

/**
 * What the club's teams have played this season, every phase of it — a club
 * that comes in for phase 2 has a phase 1 behind it. Null when there is
 * nothing to import: no match before today, or none whose results are
 * published. A step nobody can do yet is not shown as one left to do.
 */
export function firstStepResults(viewer: AskingViewer, today: string, data: {
  teams: Team[]
  phases: ReadonlyArray<Pick<Phase, 'id' | 'seasonId' | 'status'>>
  games: readonly Game[]
  matchDays: readonly MatchDay[]
  groups: Group[]
  divisions: Division[]
  competitions: Competition[]
  gameSelections: ReadonlyArray<Pick<GameSelection, 'gameId' | 'teamId' | 'playerIds'>>
}): FirstStepResults | null {
  const seasons = new Set(data.phases.filter((p) => p.status === 'active').map((p) => p.seasonId))
  const phaseIds = new Set(data.phases.filter((p) => seasons.has(p.seasonId)).map((p) => p.id))
  const own = new Set(data.teams.filter((t) => t.clubId === viewer.clubId && !t.isArchived && phaseIds.has(t.phaseId)).map((t) => t.id))
  const matchDays = new Map(data.matchDays.map((m) => [m.id, m]))
  const composed = new Set(data.gameSelections.filter((s) => s.playerIds.length > 0).map((s) => `${s.gameId}|${s.teamId}`))
  const sources = new Map<ResultsSource, Set<string>>()
  let played = 0, missing = 0
  for (const game of data.games) {
    const sides = [game.homeTeamId, game.awayTeamId].filter((id) => own.has(id))
    const matchDay = matchDays.get(game.matchDayId)
    const date = sides.length > 0 && matchDay ? gameDate(game, matchDay) : null
    if (!matchDay || !date || date >= today) continue
    const group = data.groups.find((g) => g.id === matchDay.groupId)
    const source = resultsSourceOf(group, data)
    if (!group || !source || !mayImportPoolResults(viewer, group, data)) continue
    played++
    const score = gameScore(game)
    // Nobody played a forfeit: its result is all there is to import.
    const unplayed = !!score?.forfeit && !score.penalty
    if (!score || (!unplayed && sides.some((id) => !composed.has(`${game.id}|${id}`)))) missing++
    sources.set(source, (sources.get(source) ?? new Set()).add(group.id))
  }
  return played === 0 ? null : { played, missing, sources: [...sources].map(([source, ids]) => ({ source, groupIds: [...ids] })) }
}
