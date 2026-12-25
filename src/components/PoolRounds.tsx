import { useMemo, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { PhaseSwitchButton } from '@/components/icons'
import { SheetSideList } from '@/components/PlayedLineup'
import type { PlayedGame, PlayedGameFetch } from '@/lib/ffttGameSheet'
import { formatMatchDayRange } from '@/lib/matchdays'
import { mayImportPoolResults, playedGameMessage, resultsSourceOf } from '@/lib/poolResults'
import { missingRoundGames, poolGameWhen, poolRounds, type PoolRoundGame } from '@/lib/poolRounds'
import { getTeamName } from '@/lib/teamName'
import type { Game } from '@/types'

/**
 * « Rencontres de la poule » (#865): every rencontre of the poule, one
 * journée at a time, the other clubs' included. A played one opens its match
 * sheet — who played, and each game — read on demand from the poule's source
 * (the FFTT, the AGR's Haut-Rhin); elsewhere the scores alone are listed.
 * Read-only: a line-up is taken from a sheet on the match's own screen.
 *
 * The app draws the same (mobile/components/PoolRounds.tsx), from the same
 * rule (`poolRounds`).
 */
export function PoolRounds({ groupId, clubId }: { groupId: string; clubId?: string }) {
  const { user } = useAuth()
  const { groups, divisions, competitions, matchDays, games, teams, clubs, fetchPlayedGame } = useAppData()
  const { rounds, active } = useMemo(
    () => poolRounds(groupId, { groups, matchDays, games, teams }),
    [groupId, groups, matchDays, games, teams],
  )
  const [chosen, setChosen] = useState<number | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  // Kept per game, so leafing back to a journée does not read a sheet twice.
  const [sheets, setSheets] = useState<Record<string, PlayedGameFetch | 'loading'>>({})
  const group = groups.find((g) => g.id === groupId)
  const index = Math.max(0, rounds.findIndex((r) => r.number === (chosen ?? active)))
  const round = rounds[index]
  if (!group || !round) return null

  const source = resultsSourceOf(group, { divisions, competitions })
  const missing = missingRoundGames(
    round.missing, mayImportPoolResults(user, group, { teams, divisions, competitions }))
  const teamOf = (id: string) => teams.find((t) => t.id === id)

  const toggle = async (game: Game) => {
    if (open === game.id) return setOpen(null)
    setOpen(game.id)
    const known = sheets[game.id]
    // Anything but a sheet is asked again: it may be there by now.
    if (!source || known === 'loading' || known?.state === 'found') return
    setSheets((s) => ({ ...s, [game.id]: 'loading' }))
    const fetched = await fetchPlayedGame(game, { groupId, source })
    setSheets((s) => ({ ...s, [game.id]: fetched }))
  }
  const go = (to: number) => {
    setChosen(rounds[to].number)
    setOpen(null)
  }

  const fixture = ({ game, score }: PoolRoundGame) => (
    <span className="min-w-0 flex-1 space-y-0.5">
      {([[game.homeTeamId, score?.home, score?.away], [game.awayTeamId, score?.away, score?.home]] as const)
        .map(([id, own, other]) => {
          const team = teamOf(id)
          const won = own !== undefined && other !== undefined && own > other
          return (
            <span key={id} className="flex items-baseline justify-between gap-3">
              <span className={`min-w-0 truncate ${won ? 'font-semibold' : ''} ${clubId && team?.clubId === clubId ? 'text-accent-600' : won ? 'text-slate-900' : 'text-slate-700'}`}>
                {team ? getTeamName(team, clubs) : '?'}
              </span>
              {own !== undefined && (
                <span className={`shrink-0 tabular-nums ${won ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>{own}</span>
              )}
            </span>
          )
        })}
    </span>
  )

  return (
    <section aria-label="Rencontres de la poule" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <h2 className="px-5 pt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Rencontres de la poule</h2>
      <div className="flex items-center justify-between px-3 py-1">
        <PhaseSwitchButton dir="prev" disabled={index <= 0} onClick={() => go(index - 1)} prevLabel="Journée précédente" />
        <p className="text-center" aria-live="polite">
          <span className="block font-display text-sm font-semibold text-slate-800">Journée {round.number}</span>
          <span className="block text-xs text-slate-500">{formatMatchDayRange(round.startDate, round.endDate)}</span>
        </p>
        <PhaseSwitchButton dir="next" disabled={index >= rounds.length - 1} onClick={() => go(index + 1)} nextLabel="Journée suivante" />
      </div>
      <ul className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
        {round.games.map((entry) => {
          const { game, score, schedule, played } = entry
          const when = score ? null : played ? 'Résultat à venir' : poolGameWhen(schedule)
          const whenNode = when && <span className="shrink-0 text-xs text-slate-500">{when}</span>
          if (!source || !played) {
            return (
              <li key={game.id} className="flex items-center gap-3 px-5 py-2.5">{fixture(entry)}{whenNode}</li>
            )
          }
          const expanded = open === game.id
          const fetched = sheets[game.id]
          return (
            <li key={game.id}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => void toggle(game)}
                className="flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-slate-50"
              >
                {fixture(entry)}
                {whenNode}
                <span aria-hidden="true" className={`shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-90' : ''}`}>›</span>
              </button>
              {expanded && fetched && (
                <div className="px-5 pb-4">
                  {fetched === 'loading' ? (
                    <p role="status" className="text-slate-500">Lecture de la feuille…</p>
                  ) : fetched.state !== 'found' ? (
                    <p role="status" className="text-slate-600">{playedGameMessage(fetched, source)}</p>
                  ) : (
                    <Sheet played={fetched.played} />
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {round.games.length === 0 && !missing && <p className="px-5 py-3 text-sm text-slate-500">Aucune rencontre.</p>}
      {missing && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">{missing}</p>}
    </section>
  )
}

function Sheet({ played }: { played: PlayedGame }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <SheetSideList side={played.home} label="Recevant" />
        <SheetSideList side={played.away} label="Visiteur" />
      </div>
      {played.parties.length > 0 && (
        <>
          <h3 className="mt-3 text-xs font-semibold text-slate-500">Parties</h3>
          <ol aria-label="Parties" className="mt-1 max-w-xl divide-y divide-slate-100 text-xs">
            {played.parties.map((p, i) => (
              <li key={i} className="grid grid-cols-2 gap-3 py-1.5">
                {(['home', 'away'] as const).map((side) => (
                  <span
                    key={side}
                    className={`min-w-0 break-words ${side === 'away' ? 'text-right' : ''} ${p.winner === side ? 'font-semibold text-slate-900' : 'text-slate-500'}`}
                  >
                    {p[side].join(' / ') || '—'}
                    {p.winner === side && <span className="sr-only"> (gagné)</span>}
                  </span>
                ))}
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  )
}
