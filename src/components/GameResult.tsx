import { useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { BASE_BUTTON_CLASS, NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { formatScore, gameScore, mayEnterScore, outcomeFor, parseScoreField, type GameOutcome } from '@/lib/gameScore'
import { getTeamName } from '@/lib/teamName'
import { todayIso } from '@/lib/weeks'
import type { Game } from '@/types'

const OUTCOME_STYLE: Record<GameOutcome, { className: string; label: string }> = {
  V: { className: 'bg-green-700 text-white', label: 'Victoire' },
  N: { className: 'bg-amber-700 text-white', label: 'Match nul' },
  D: { className: 'bg-red-700 text-white', label: 'Défaite' },
}

/** The V / N / D disc, as the results flyer draws it (#793). */
export function OutcomeBadge({ outcome, size = 'md', className = '' }: {
  outcome: GameOutcome
  /** `sm` for the Journées matrix header, where a line is one row of xs text. */
  size?: 'sm' | 'md'
  className?: string
}) {
  const { className: tone, label } = OUTCOME_STYLE[outcome]
  const box = size === 'sm' ? 'h-5 w-5 text-[10px]' : 'h-7 w-7 text-xs'
  return (
    <span
      className={`inline-flex ${box} shrink-0 items-center justify-center rounded-full font-bold ${tone} ${className}`}
      title={label}
      aria-label={label}
    >
      {outcome}
    </span>
  )
}

const FIELD_CLASS =
  'h-11 w-16 rounded-lg border border-slate-300 text-center font-display text-xl font-semibold text-slate-900 ' +
  'focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20'

/**
 * A match's result (#793), from `teamId`'s side: the score with V / N / D for
 * everyone, and the form to enter, change or clear it for whoever runs either
 * team (`mayEnterScore`).
 *
 * Nothing at all before the day of the match unless a score is already there:
 * a form for a match not yet played is a question nobody can answer.
 *
 * `inDialog` is the Journées matrix's dialog (`GameResultCell`): no card of its
 * own, the form open straight away, and `onDone` once saved, cleared or
 * cancelled — the dialog was opened to do exactly one of those.
 */
export function GameResult({ game, teamId, date, inDialog = false, onDone }: {
  game: Game
  teamId: string
  date: string
  inDialog?: boolean
  onDone?: () => void
}) {
  const { user } = useAuth()
  const { teams, clubs, setGameScore } = useAppData()
  const score = gameScore(game)
  const homeTeam = teams.find((t) => t.id === game.homeTeamId)
  const awayTeam = teams.find((t) => t.id === game.awayTeamId)
  const fixture = [homeTeam, awayTeam].filter((t): t is NonNullable<typeof t> => !!t)
  const canEdit = !!user && mayEnterScore(user, fixture)
  // Civil dates on both sides (#561): toISOString() would read the first
  // hours of match day, east of Greenwich, as the day before.
  const played = date <= todayIso()

  const [editing, setEditing] = useState(inDialog && !!score)
  const [home, setHome] = useState(inDialog && score ? String(score.home) : '')
  const [away, setAway] = useState(inDialog && score ? String(score.away) : '')

  if (!score && !(canEdit && played)) return null

  const side = game.homeTeamId === teamId ? 'home' : 'away'
  const homeName = homeTeam ? getTeamName(homeTeam, clubs) : '?'
  const awayName = awayTeam ? getTeamName(awayTeam, clubs) : '?'
  const showForm = canEdit && (editing || !score)
  const parsedHome = parseScoreField(home)
  const parsedAway = parseScoreField(away)
  const valid = parsedHome !== null && parsedAway !== null

  const startEditing = () => {
    setHome(score ? String(score.home) : '')
    setAway(score ? String(score.away) : '')
    setEditing(true)
  }

  const save = () => {
    if (!valid) return
    setGameScore(game.id, { home: parsedHome, away: parsedAway })
    setEditing(false)
    onDone?.()
  }

  return (
    <section aria-label="Résultat" className={inDialog ? '' : 'rounded-xl border border-slate-200 bg-white p-4'}>
      {!inDialog && <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Résultat</h2>}
      {showForm ? (
        <form
          className={inDialog ? '' : 'mt-3'}
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <div className="grid grid-cols-[1fr_auto_auto_auto_1fr] items-center gap-2">
            <label htmlFor={`score-home-${game.id}`} className="truncate text-right text-sm text-slate-700">
              {homeName}
            </label>
            <input
              id={`score-home-${game.id}`}
              className={FIELD_CLASS}
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              value={home}
              onChange={(e) => setHome(e.target.value.replace(/\D/g, ''))}
            />
            <span className="text-slate-400" aria-hidden>–</span>
            <input
              id={`score-away-${game.id}`}
              className={FIELD_CLASS}
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              value={away}
              onChange={(e) => setAway(e.target.value.replace(/\D/g, ''))}
            />
            <label htmlFor={`score-away-${game.id}`} className="truncate text-sm text-slate-700">
              {awayName}
            </label>
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {score && (
              <button
                type="button"
                className={`${BASE_BUTTON_CLASS} text-red-700 hover:bg-red-50`}
                onClick={() => {
                  setGameScore(game.id, null)
                  setHome('')
                  setAway('')
                  setEditing(false)
                  onDone?.()
                }}
              >
                Effacer le résultat
              </button>
            )}
            {(editing || inDialog) && (
              <button
                type="button"
                className={NEUTRAL_BUTTON_CLASS}
                onClick={() => {
                  setEditing(false)
                  onDone?.()
                }}
              >
                Annuler
              </button>
            )}
            <button type="submit" className={PRIMARY_BUTTON_CLASS} disabled={!valid}>
              Enregistrer
            </button>
          </div>
        </form>
      ) : score ? (
        <div className="mt-2 flex items-center gap-3">
          <p className="flex min-w-0 flex-1 items-center justify-center gap-3 text-sm">
            <span className={`truncate text-right ${side === 'home' ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
              {homeName}
            </span>
            <span className="shrink-0 font-display text-2xl font-bold text-slate-900">{formatScore(score)}</span>
            <span className={`truncate ${side === 'away' ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
              {awayName}
            </span>
          </p>
          <OutcomeBadge outcome={outcomeFor(score, side)} />
          {canEdit && (
            <button type="button" className={`${BASE_BUTTON_CLASS} text-accent-700 hover:bg-accent-50`} onClick={startEditing}>
              Modifier
            </button>
          )}
        </div>
      ) : null}
    </section>
  )
}
