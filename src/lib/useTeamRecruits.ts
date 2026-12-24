import { useMemo } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { competitionGroupOf, competitionOfDivision, eligiblePlayers } from '@/lib/competitionEligibility'
import { activeSeasonId } from '@/lib/season'
import { withSeasonCategory } from '@/lib/seasonCategories'
import { sortByName } from '@/lib/sortByName'
import type { Player } from '@/types'

/**
 * Whom a team an import is about to create may take (#852, #857): what the
 * team's form would let be added to it — the club's players in no other team of
 * the phase, admitted by the competition. `competitionId` is the one chosen in
 * the import, for a division it has still to create.
 */
export function useTeamRecruits({ clubId, phaseId, divisionId, competitionId }: {
  clubId: string
  phaseId?: string
  divisionId?: string
  competitionId?: string
}): Player[] {
  const {
    players, teams, divisions, competitions, competitionGroups, memberGroups, seasons, playerSeasonCategories,
  } = useAppData()
  return useMemo(() => {
    const engaged = new Set(teams
      .filter((t) => t.phaseId === phaseId && !t.isArchived).flatMap((t) => t.playerIds ?? []))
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
  }, [players, teams, phaseId, divisionId, competitionId, divisions, competitions, competitionGroups, memberGroups, seasons, playerSeasonCategories, clubId])
}
