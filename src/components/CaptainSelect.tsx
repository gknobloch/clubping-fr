import { useTeamRecruits } from '@/lib/useTeamRecruits'

/**
 * The captain of a team an import is about to create (#852).
 *
 * The captain is on the roster, so this offers whom the team's form would let
 * be added to it (`useTeamRecruits`) — and not already named captain of another
 * row.
 */
export function CaptainSelect({ clubId, phaseId, divisionId, competitionId, value, taken, onChange, label, disabled, className }: {
  clubId: string
  /** The team's phase and division, when they exist here already. */
  phaseId?: string
  divisionId?: string
  /** The competition of a division still to create. */
  competitionId?: string
  value: string
  /** Captains named on the import's other teams. */
  taken: readonly string[]
  onChange: (playerId: string) => void
  label: string
  disabled?: boolean
  className: string
}) {
  const choices = useTeamRecruits({ clubId, phaseId, divisionId, competitionId })

  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled} className={className}>
      <option value="">À désigner plus tard</option>
      {choices.filter((p) => p.id === value || !taken.includes(p.id)).map((p) => (
        <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>
      ))}
    </select>
  )
}
