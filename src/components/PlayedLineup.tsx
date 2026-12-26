import { useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { BASE_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { DownloadIcon } from '@/components/icons'
import {
  checkLineup, isWholeSheet, matchSheetPlayers, type PlayedGameFetch, type PlayedPartie, type PlayedSide, type SheetPlayerMatch,
} from '@/lib/ffttGameSheet'
import {
  playedGameMessage, playedSheetLabel, resultsGroupOf, sheetLicenceFederation, sheetPlayerRanking, sheetScoreConflict, sheetScoreFill,
  RESULTS_SOURCE_ARTICLE, mayImportPoolResults,
} from '@/lib/poolResults'
import { formatScore } from '@/lib/gameScore'
import { typedScoreWarning } from '@/lib/importedResults'
import { mayManageTeam } from '@/lib/teamAuthority'
import { todayIso } from '@/lib/weeks'
import type { Game, Team } from '@/types'

/**
 * « Qui a joué » (#807): a played rencontre's sheet, fetched on demand from
 * its poule's source — the FFTT's, or the AGR's Haut-Rhin (#848) —
 * each side's players, their points and their singles — and, for the team
 * on screen, the sheet against its line-up. Whoever runs the team
 * (`mayManageTeam`) can take the sheet as the line-up: the brûlage counts
 * line-ups (#651), so one that does not say who played skews the journées
 * after it. Nothing is rewritten without that press.
 *
 * The app draws the same (mobile/components/PlayedLineup.tsx), from the same
 * rules (`@/lib/ffttGameSheet`, `@/lib/poolResults`).
 */
export function PlayedLineup({ game, team, date }: { game: Game; team: Team; date: string }) {
  const { user } = useAuth()
  const {
    divisions, competitions, matchDays, groups, players, gameSelections, setGameSelection, fetchPlayedGame,
    teams, fillGameScore, setGameScore,
  } = useAppData()
  const [fetch, setFetch] = useState<PlayedGameFetch | 'idle' | 'loading'>('idle')
  const [updated, setUpdated] = useState(false)

  const where = resultsGroupOf(game, { matchDays, groups, divisions, competitions })
  // A civil date against a civil date (#561).
  if (!where || date > todayIso()) return null

  // A sheet read for a game with no result brings its score along (#865).
  const fill = (fetched: PlayedGameFetch) => {
    const found = sheetScoreFill(game, fetched, user, { matchDays, groups, divisions, competitions, teams })
    if (found) fillGameScore(game.id, found.score, found.save)
  }
  const open = async () => {
    setFetch('loading')
    const fetched = await fetchPlayedGame(game, where)
    setFetch(fetched)
    fill(fetched)
  }

  const selection = gameSelections.find((s) => s.gameId === game.id && s.teamId === team.id)?.playerIds ?? []
  const nameOf = (id: string) => {
    const p = players.find((x) => x.id === id)
    return p ? `${p.firstName} ${p.lastName}` : '?'
  }

  return (
    <section aria-label="Qui a joué" className="mt-5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Qui a joué</h3>
      {fetch === 'idle' || fetch === 'loading' ? (
        <button
          type="button"
          className={`${BASE_BUTTON_CLASS} -ml-2 mt-1 text-accent-600 hover:bg-accent-50`}
          onClick={open}
          disabled={fetch === 'loading'}
        >
          <DownloadIcon className="h-4 w-4" />
          {fetch === 'loading' ? 'Lecture de la feuille…' : playedSheetLabel(where.source)}
        </button>
      ) : fetch.state !== 'found' ? (
        <p role="status" className="mt-1 text-sm text-slate-600">{playedGameMessage(fetch, where.source)}</p>
      ) : (() => {
        const ours = game.homeTeamId === team.id ? 'home' : 'away'
        const ourSide = fetch.played[ours]
        const members = players.filter((p) => p.clubId === team.clubId)
        const matches = matchSheetPlayers(
          ourSide, members, new Set([...selection, ...team.playerIds]), sheetLicenceFederation(where.source),
        )
        const check = checkLineup(matches, selection)
        const mayManage = !!user && mayManageTeam(user, team)
        const conflict = sheetScoreConflict(game, fetch, { matchDays, groups, divisions })
        const mayReplaceScore = mayImportPoolResults(
          user, groups.find((g) => g.id === where.groupId), { teams, divisions, competitions })
        return (
          <>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <SheetSideList side={fetch.played.home} label="Recevant" matches={ours === 'home' ? matches : undefined} />
              <SheetSideList side={fetch.played.away} label="Visiteur" matches={ours === 'away' ? matches : undefined} />
            </div>

            {/* A score entered otherwise is said, and replaced on request (#866). */}
            {conflict && (
              <div role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <p>
                  {game.scoreImported
                    ? `La feuille publie maintenant ${formatScore(conflict.sheet)}.`
                    : typedScoreWarning(conflict.stored, conflict.sheet, RESULTS_SOURCE_ARTICLE[where.source])}
                </p>
                {mayReplaceScore && (
                  <button
                    type="button"
                    className={`${PRIMARY_BUTTON_CLASS} mt-2`}
                    onClick={() => setGameScore(game.id, conflict.sheet, true)}
                  >
                    Prendre le score de la feuille
                  </button>
                )}
              </div>
            )}

            <div role="status" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
              {updated ? (
                'Composition mise à jour d’après la feuille.'
              ) : check.agrees ? (
                'La composition correspond à la feuille.'
              ) : (
                <>
                  {selection.length === 0 && <p>Aucune composition n’avait été faite.</p>}
                  {check.missing.length > 0 && (
                    <p>A joué sans être dans la composition : {check.missing.map(nameOf).join(', ')}.</p>
                  )}
                  {check.extra.length > 0 && selection.length > 0 && (
                    <p>Dans la composition sans avoir joué : {check.extra.map(nameOf).join(', ')}.</p>
                  )}
                  {check.unknown.some((m) => !m.ambiguous) && (
                    <p>
                      Personne au club sous ce nom : {check.unknown.filter((m) => !m.ambiguous).map((m) => m.name).join(', ')}
                      {' '}— à ajouter à la main.
                    </p>
                  )}
                  {check.unknown.some((m) => m.ambiguous) && (
                    <p>
                      Plusieurs membres du club portent ce nom : {check.unknown.filter((m) => m.ambiguous).map((m) => m.name).join(', ')}
                      {' '}— à choisir à la main.
                    </p>
                  )}
                  {mayManage && check.playedIds.length > 0 && (
                    <button
                      type="button"
                      className={`${PRIMARY_BUTTON_CLASS} mt-2`}
                      onClick={() => {
                        setGameSelection(game.id, team.id, check.playedIds, isWholeSheet(check))
                        setUpdated(true)
                      }}
                    >
                      Mettre la composition à jour
                    </button>
                  )}
                </>
              )}
            </div>
            <PartiesList parties={fetch.played.parties} />
          </>
        )
      })()}
    </section>
  )
}

/** One side of a match sheet. Also the poule's rencontres' (#865, PoolRounds). */
export function SheetSideList({ side, label, matches }: {
  side: PlayedSide
  label: string
  /** For the team on screen: each player as a club member, or a question. */
  matches?: SheetPlayerMatch[]
}) {
  return (
    <div className="rounded-lg border border-slate-200">
      <p className="flex items-baseline justify-between gap-2 border-b border-slate-100 px-3 py-2">
        <span className="min-w-0 truncate text-sm font-semibold text-slate-800">{side.teamName}</span>
        <span className="shrink-0 text-xs text-slate-500">{label}{side.score !== null ? ` · ${side.score}` : ''}</span>
      </p>
      <ul className="divide-y divide-slate-100">
        {side.players.map((p, i) => {
          const unknown = matches && !matches[i]?.playerId
          const ranking = sheetPlayerRanking(p)
          return (
            <li key={`${p.name}-${i}`} className="flex items-baseline justify-between gap-2 px-3 py-1.5 text-sm">
              <span className={`min-w-0 truncate ${unknown ? 'italic text-amber-700' : 'text-slate-800'}`}>{p.name}</span>
              <span className="shrink-0 tabular-nums text-slate-500">
                {ranking ? `${ranking} · ` : ''}
                <span title="Simples gagnés / joués">{p.wins}/{p.singles}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * Who won against whom: each game of the sheet, home side first, the winner
 * ticked as well as bold — weight alone is easy to miss. The two names meet
 * in the middle, the tick outside, so a pairing reads at any width. Also the
 * poule's rencontres' (#865, PoolRounds). Nothing when the sheet prints no
 * game.
 */
export function PartiesList({ parties }: { parties: PlayedPartie[] }) {
  if (parties.length === 0) return null
  return (
    <div className="mt-3">
      <h4 className="text-center text-xs font-semibold text-slate-500">Parties</h4>
      <ol aria-label="Parties" className="mx-auto mt-1 max-w-xl divide-y divide-slate-100 text-xs">
        {parties.map((p, i) => (
          <li key={i} className="grid grid-cols-2 gap-6 py-1.5">
            {(['home', 'away'] as const).map((side) => {
              const won = p.winner === side
              return (
                <span
                  key={side}
                  className={`flex min-w-0 items-baseline gap-1.5 ${side === 'home' ? 'flex-row-reverse text-right' : ''} ${won ? 'font-semibold text-slate-900' : 'text-slate-500'}`}
                >
                  <span className="min-w-0 break-words">{p[side].join(' / ') || '—'}</span>
                  {won && (
                    <>
                      <span className="sr-only"> (gagné)</span>
                      <span aria-hidden="true" className="shrink-0 text-emerald-700">✓</span>
                    </>
                  )}
                </span>
              )
            })}
          </li>
        ))}
      </ol>
    </div>
  )
}
