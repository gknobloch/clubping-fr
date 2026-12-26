// Shared domain logic — who, among the players an imported match sheet names,
// could join the squad they played for (#869). Imported by the web app
// (@/lib/squadSuggestions) and the mobile app (@shared/lib/squadSuggestions):
// keep it free of any browser/RN/Node deps.
//
// Offered one by one, never done by the import itself: playing once for a
// team does not put somebody in it.
import type { PlayerSeasonCategory, Season, Team } from '../types'
import { teamEligibility, type TeamEligibilityContext } from './competitionEligibility'
import type { SheetLineupLine } from './ffttGameSheet'
import { activeSeasonId } from './season'
import { categoryFor } from './seasonCategories'

export interface SquadSuggestion {
  teamId: string
  playerId: string
}

/**
 * In no team of the club this phase — a renfort from another one stays where
 * they are —, and admitted by the team's competition (#482, #604), the roster
 * picker's own rule for whoever is added.
 */
export function squadSuggestions(
  lines: Pick<SheetLineupLine, 'teamId' | 'playedIds'>[],
  data: TeamEligibilityContext & {
    teams: Pick<Team, 'id' | 'clubId' | 'phaseId' | 'divisionId' | 'playerIds'>[]
    seasons: Pick<Season, 'id' | 'status'>[]
    playerSeasonCategories: PlayerSeasonCategory[]
  },
): SquadSuggestion[] {
  const seasonId = activeSeasonId(data.seasons)
  const eligibility = teamEligibility(data.teams, data)
  return lines.flatMap(({ teamId, playedIds }) => {
    const team = data.teams.find((t) => t.id === teamId)
    if (!team) return []
    const placed = new Set(data.teams
      .filter((t) => t.clubId === team.clubId && t.phaseId === team.phaseId)
      .flatMap((t) => t.playerIds ?? []))
    return playedIds
      .filter((id) => !placed.has(id)
        && eligibility.admits(teamId, { id, category: categoryFor(data.playerSeasonCategories, seasonId, id) }))
      .map((playerId) => ({ teamId, playerId }))
  })
}

/** The squads to write: each team once, with everyone ticked for it. */
export function squadsToSave(
  accepted: SquadSuggestion[],
  teams: Pick<Team, 'id' | 'playerIds'>[],
): { teamId: string; playerIds: string[] }[] {
  return [...new Set(accepted.map((s) => s.teamId))].flatMap((teamId) => {
    const team = teams.find((t) => t.id === teamId)
    if (!team) return []
    const added = accepted.filter((s) => s.teamId === teamId).map((s) => s.playerId)
    return [{ teamId, playerIds: [...new Set([...(team.playerIds ?? []), ...added])] }]
  })
}

export const SQUAD_SUGGESTION_TITLE = 'Dans aucune équipe cette phase'

export function squadSuggestionLabel(playerName: string, teamNumber: number | undefined): string {
  return `Ajouter ${playerName} à l'équipe ${teamNumber ?? '?'}`
}
