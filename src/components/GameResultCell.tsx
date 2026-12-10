import { useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { ModalShell } from '@/components/ModalShell'
import { GameResult, OutcomeBadge } from '@/components/GameResult'
import { formatScore, gameScore, mayEnterScore, outcomeFor } from '@/lib/gameScore'
import { gameDate } from '@/lib/matchdays'
import { getTeamName } from '@/lib/teamName'
import { todayIso } from '@/lib/weeks'
import type { Game, MatchDay } from '@/types'

/**
 * A match's result in the Journées matrix header (#793): the score and its
 * V / N / D from `teamId`'s side, and for whoever may enter it a button that
 * opens the result form. On a computer the matrix is where a captain reads a
 * journée, and none of its cells led to a match screen.
 *
 * Same rule as `GameResult`: nothing before the day of the match unless a
 * score is already there.
 */
export function GameResultCell({ game, matchDay, teamId }: { game: Game; matchDay: MatchDay; teamId: string }) {
  const { user } = useAuth()
  const { teams, clubs } = useAppData()
  const [open, setOpen] = useState(false)

  const score = gameScore(game)
  const homeTeam = teams.find((t) => t.id === game.homeTeamId)
  const awayTeam = teams.find((t) => t.id === game.awayTeamId)
  const fixture = [homeTeam, awayTeam].filter((t): t is NonNullable<typeof t> => !!t)
  const canEdit = !!user && mayEnterScore(user, fixture)
  const date = gameDate(game, matchDay)
  const played = date <= todayIso()

  if (!score && !(canEdit && played)) return null

  const side = game.homeTeamId === teamId ? 'home' : 'away'
  const content = score ? (
    <>
      <span className="font-semibold text-slate-800">{formatScore(score)}</span>
      <OutcomeBadge outcome={outcomeFor(score, side)} size="sm" />
    </>
  ) : (
    <span>Résultat</span>
  )
  const matchup = `${homeTeam ? getTeamName(homeTeam, clubs) : '?'} – ${awayTeam ? getTeamName(awayTeam, clubs) : '?'}`

  return (
    <>
      {canEdit ? (
        <button
          type="button"
          onClick={(e) => {
            // The header cell is itself a button for an admin: it opens the
            // slot editor (#426), which this must not open too.
            e.stopPropagation()
            e.preventDefault()
            setOpen(true)
          }}
          onKeyDown={(e) => e.stopPropagation()}
          title={score ? 'Modifier le résultat' : 'Saisir le résultat'}
          aria-label={score ? `Modifier le résultat, ${formatScore(score)}` : 'Saisir le résultat'}
          className={`mx-auto mt-1 flex items-center justify-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-normal transition-colors hover:bg-accent-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
            score ? '' : 'text-accent-700 underline decoration-dotted underline-offset-2'
          }`}
        >
          {content}
        </button>
      ) : (
        <span className="mt-1 flex items-center justify-center gap-1.5 text-xs font-normal" aria-label={`Résultat ${formatScore(score!)}`}>
          {content}
        </span>
      )}
      {open && (
        // React events climb the component tree, not the DOM: without this a
        // click inside the dialog would still reach the matrix cell around it.
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <ModalShell onClose={() => setOpen(false)} labelledBy={`result-title-${game.id}`}>
            <div className="w-full max-w-md rounded-xl bg-white p-6 text-left font-normal shadow-lg">
              <h2 id={`result-title-${game.id}`} className="font-display text-lg font-semibold text-slate-800">
                Résultat · J{matchDay.number}
              </h2>
              <p className="mt-1 mb-4 text-sm text-slate-600">{matchup}</p>
              <GameResult game={game} teamId={teamId} date={date} inDialog onDone={() => setOpen(false)} />
            </div>
          </ModalShell>
        </div>
      )}
    </>
  )
}
