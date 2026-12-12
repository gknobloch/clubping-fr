import { useId } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { ModalShell } from '@/components/ModalShell'
import { NEUTRAL_BUTTON_CLASS } from '@/components/Button'
import { PoolStandings } from '@/components/PoolStandings'
import { getTeamName } from '@/lib/teamName'
import type { Team } from '@/types'

/**
 * « Classement » from Journées (#806): the standings of each poule the club
 * plays in this phase, one per team, in the order of the team numbers — the
 * matrix's. Each poule's own section says what it is missing and offers its
 * import.
 */
export function PoolStandingsModal({ teams, context, onClose }: {
  /** The club's teams in the phase, each with its poule. */
  teams: Team[]
  context: string
  onClose: () => void
}) {
  const { clubs, divisions } = useAppData()
  const titleId = useId()
  const ordered = [...teams].filter((t) => t.groupId).sort((a, b) => a.number - b.number)

  return (
    <ModalShell onClose={onClose} labelledBy={titleId}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-slate-50 p-5 shadow-xl sm:rounded-2xl">
        <h2 id={titleId} className="font-display text-lg font-semibold text-slate-900">Classement</h2>
        <p className="text-sm text-slate-500">{context}</p>
        <div className="mt-4 space-y-4">
          {ordered.map((team) => {
            const division = divisions.find((d) => d.id === team.divisionId)
            return (
              <PoolStandings
                key={team.id}
                groupId={team.groupId!}
                highlightTeamId={team.id}
                clubId={team.clubId}
                heading={`${getTeamName(team, clubs)}${division ? ` · ${division.displayName}` : ''}`}
              />
            )
          })}
        </div>
        <div className="mt-5 flex justify-end">
          <button type="button" className={NEUTRAL_BUTTON_CLASS} onClick={onClose}>Fermer</button>
        </div>
      </div>
    </ModalShell>
  )
}
