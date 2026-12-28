import { useMemo, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { PhaseSwitchButton } from '@/components/icons'
import { PartiesList, SheetSideList } from '@/components/GameSheet'
import type { PlayedGame, PlayedGameFetch } from '@/lib/ffttGameSheet'
import { faultLabel, sideScore } from '@/lib/gameScore'
import { formatMatchDayRange } from '@/lib/matchdays'
import { mayImportPoolResults, playedGameMessage, resultsSourceOf, sheetScoreFill } from '@/lib/poolResults'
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
  const { groups, divisions, competitions, matchDays, games, teams, clubs, fetchPlayedGame, fillGameScore } = useAppData()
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

  // A sheet read for a game with no result brings its score along (#865).
  const fill = (game: Game, fetched: PlayedGameFetch) => {
    const found = sheetScoreFill(game, fetched, user, { matchDays, groups, divisions, competitions, teams })
    if (found) fillGameScore(game.id, found.score, found.save)
  }
  const toggle = async (game: Game) => {
    if (open === game.id) return setOpen(null)
    setOpen(game.id)
    const known = sheets[game.id]
    // Anything but a sheet is asked again: it may be there by now.
    if (!source || known === 'loading') return
    if (known?.state === 'found') return fill(game, known)
    setSheets((s) => ({ ...s, [game.id]: 'loading' }))
    const fetched = await fetchPlayedGame(game, { groupId, source })
    setSheets((s) => ({ ...s, [game.id]: fetched }))
    fill(game, fetched)
  }
  const go = (to: number) => {
    setChosen(rounds[to].number)
    setOpen(null)
  }

  const fixture = (entry: PoolRoundGame) => {
    const { game, score } = entry
    return (
      <span className="min-w-0 flex-1 space-y-0.5">
        {([[game.homeTeamId, 'home', 'away'], [game.awayTeamId, 'away', 'home']] as const)
          .map(([id, side, across]) => {
            const team = teamOf(id)
            const won = !!score && score[side] > score[across]
            return (
              <span key={id} className="flex items-baseline justify-between gap-3">
                <span className={`min-w-0 truncate ${won ? 'font-semibold' : ''} ${clubId && team?.clubId === clubId ? 'text-accent-600' : won ? 'text-slate-900' : 'text-slate-700'}`}>
                  {team ? getTeamName(team, clubs) : '?'}
                </span>
                {score && (
                  <span className={`shrink-0 tabular-nums ${won ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
                    {score.forfeit === side ? <abbr title={faultLabel(score)!}>{sideScore(score, side)}</abbr> : sideScore(score, side)}
                  </span>
                )}
              </span>
            )
          })}
        <span className="block text-xs text-slate-500">{poolGameWhen(entry.schedule)}</span>
      </span>
    )
  }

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
          const { game, played } = entry
          if (!source || !played) {
            return (
              <li key={game.id} className="flex items-center gap-3 px-5 py-2.5">{fixture(entry)}</li>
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
      <PartiesList parties={played.parties} />
    </>
  )
}
