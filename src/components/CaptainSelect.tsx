import { useMemo } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { competitionGroupOf, competitionOfDivision, eligiblePlayers } from '@/lib/competitionEligibility'
import { activeSeasonId } from '@/lib/season'
import { withSeasonCategory } from '@/lib/seasonCategories'
import { sortByName } from '@/lib/sortByName'

/**
 * The captain of a team an import is about to create (#852).
 *
 * The captain is on the roster, so this offers whom the team's form would let
 * be added to it: the club's players in no other team of the phase, admitted by
 * the competition — and not already named captain of another row.
 */
export function CaptainSelect({ clubId, phaseId, divisionId, value, taken, onChange, label, disabled, className }: {
  clubId: string
  /** The team's phase and division, when they exist here already. */
  phaseId?: string
  divisionId?: string
  value: string
  /** Captains named on the import's other teams. */
  taken: readonly string[]
  onChange: (playerId: string) => void
  label: string
  disabled?: boolean
  className: string
}) {
  const {
    players, teams, divisions, competitions, competitionGroups, memberGroups, seasons, playerSeasonCategories,
  } = useAppData()
  const choices = useMemo(() => {
    const engaged = new Set(teams
      .filter((t) => t.phaseId === phaseId && !t.isArchived).flatMap((t) => t.playerIds ?? []))
    const competition = competitionOfDivision(divisionId ?? '', divisions, competitions)
    return sortByName(eligiblePlayers(
      withSeasonCategory(
        players.filter((p) => p.clubId === clubId && p.status === 'active' && !engaged.has(p.id)),
        playerSeasonCategories, activeSeasonId(seasons),
      ),
      competition,
      competition && competitionGroupOf(clubId, competition.id, competitionGroups, memberGroups),
    ))
  }, [players, teams, phaseId, divisionId, divisions, competitions, competitionGroups, memberGroups, seasons, playerSeasonCategories, clubId])

  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled} className={className}>
      <option value="">À désigner plus tard</option>
      {choices.filter((p) => p.id === value || !taken.includes(p.id)).map((p) => (
        <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>
      ))}
    </select>
  )
}
