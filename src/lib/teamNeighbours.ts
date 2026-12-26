// Shared domain logic — the mobile team screen's pager (#868). Free of any
// browser/RN/Node deps, like the rest of this folder.
import type { Competition, Division, Team } from '../types'
import { compareTeamsByCompetition } from './teamCompetition'

export interface TeamNeighbours {
  /** 0-based position of the team on screen. */
  index: number
  /** How many teams the club fields in this phase, this one included. */
  total: number
  previousId?: string
  nextId?: string
}

/**
 * The club's teams either side of this one, in its phase and in the order the
 * Équipes list prints them. A phase belongs to one federation (#645), so an
 * FFTT team never leads to an AGR one.
 *
 * `null` when the club fields this team alone, as `gameNeighbours` does: a
 * control that cannot move is not shown.
 */
export function teamNeighbours(
  teamId: string | undefined,
  data: {
    teams: Team[]
    divisions: ReadonlyArray<Pick<Division, 'id' | 'competitionId'>>
    competitions: Competition[]
  },
): TeamNeighbours | null {
  const team = data.teams.find((t) => t.id === teamId)
  if (!team) return null
  const row = data.teams
    .filter((t) => t.clubId === team.clubId && t.phaseId === team.phaseId)
    .sort(compareTeamsByCompetition(data.divisions, data.competitions))
  if (row.length < 2) return null
  const index = row.findIndex((t) => t.id === team.id)
  return { index, total: row.length, previousId: row[index - 1]?.id, nextId: row[index + 1]?.id }
}
