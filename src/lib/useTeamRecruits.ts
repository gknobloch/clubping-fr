import { useCallback } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { competitionGroupOf, competitionOfDivision, eligiblePlayers } from '@/lib/competitionEligibility'
import { activeSeasonId } from '@/lib/season'
import { withSeasonCategory } from '@/lib/seasonCategories'
import { sortByName } from '@/lib/sortByName'
import type { Player } from '@/types'

/** A team an import is about to create, or to complete. */
export interface RecruitingTeam {
  clubId: string
  /** The phases it is made in: whoever plays elsewhere in one of them is not offered. */
  phaseIds: readonly string[]
  divisionId?: string
  /** The one chosen in the import, for a division it has still to create. */
  competitionId?: string
}

/**
 * Whom a team an import is about to create may take (#852, #857): what the
 * team's form would let be added to it — the club's players in no other team of
 * the phase, admitted by the competition.
 */
export function useTeamRecruits(): (team: RecruitingTeam) => Player[] {
  const {
    players, teams, divisions, competitions, competitionGroups, memberGroups, seasons, playerSeasonCategories,
  } = useAppData()
  return useCallback(({ clubId, phaseIds, divisionId, competitionId }) => {
    const engaged = new Set(teams
      .filter((t) => phaseIds.includes(t.phaseId) && !t.isArchived).flatMap((t) => t.playerIds ?? []))
    const competition = competitionOfDivision(divisionId ?? '', divisions, competitions)
      ?? competitions.find((c) => c.id === competitionId)
    return sortByName(eligiblePlayers(
      withSeasonCategory(
        players.filter((p) => p.clubId === clubId && p.status === 'active' && !engaged.has(p.id)),
        playerSeasonCategories, activeSeasonId(seasons),
      ),
      competition,
      competition && competitionGroupOf(clubId, competition.id, competitionGroups, memberGroups),
    ))
  }, [players, teams, divisions, competitions, competitionGroups, memberGroups, seasons, playerSeasonCategories])
}
