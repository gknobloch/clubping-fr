import { useEffect, useId, useMemo, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { ModalShell } from '@/components/ModalShell'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import {
  RESULTS_SOURCE_ARTICLE, RESULTS_SOURCE_NAME, poolResultLines, resultsSourceSubject,
  type PoolResultLine, type ResultsSource,
} from '@/lib/poolResults'
import { formatScore, gameScoreTotal, mayEnterPoolScore } from '@/lib/gameScore'
import { getTeamName } from '@/lib/teamName'
import type { Game } from '@/types'

type State =
  | { phase: 'loading' }
  | { phase: 'unreachable' }
  | { phase: 'review'; lines: PoolResultLine<Game>[] }
  | { phase: 'done'; written: number }

/**
 * « Résultats FFTT » (#804) or « Résultats AGR » (#831), on Journées and under
 * a poule's standings: every result the source publishes for the given
 * poules, reviewed before anything is written — beside the score typed by
 * hand, never instead of it. A blank is filled; a score already entered that
 * the source contradicts is listed, and replaced only when asked (the dates'
 * rule, #289); a score the division's total cannot hold (#801) is listed and
 * never written.
 *
 * Every fixture of the poule, the other clubs' included (#806): its standings
 * are computed from the scores we hold, so they need all of them, and a
 * captain of a poule whose results are published may write them
 * (`mayEnterPoolScore`). Each result is written by `setGameScore`, i.e.
 * `POST /games/:id/score`, which checks the rule and the total again.
 */
export function ImportPoolResultsModal({ source, groupIds, context, onClose }: {
  /** Who publishes these poules' results — one source for all of them. */
  source: ResultsSource
  groupIds: string[]
  /** What the dialog covers, e.g. « 2026/2027 — Phase 1 ». */
  context: string
  onClose: () => void
}) {
  const { user } = useAuth()
  const { games, teams, clubs, matchDays, groups, divisions, fetchPoolResults, setGameScore } = useAppData()
  const titleId = useId()
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [replace, setReplace] = useState(false)

  // Fetched once, when the dialog opens: a review must not change under the
  // admin's eyes because a score they just wrote re-rendered the page.
  useEffect(() => {
    let cancelled = false
    fetchPoolResults(groupIds).then((results) => {
      if (cancelled) return
      if (!results) return setState({ phase: 'unreachable' })
      const groupOf = new Map(matchDays.map((m) => [m.id, m.groupId]))
      const scorable = games.filter((g) => {
        const groupId = groupOf.get(g.matchDayId)
        return !!user && !!groupId && groupIds.includes(groupId) && mayEnterPoolScore(
          user,
          teams.filter((t) => t.id === g.homeTeamId || t.id === g.awayTeamId),
          // The poules handed here are published ones (`resultsSourceOf`).
          { teams: teams.filter((t) => t.groupId === groupId), published: true },
        )
      })
      const lines = poolResultLines(results, scorable, (g) => gameScoreTotal(g, { matchDays, groups, divisions }))
      setState({ phase: 'review', lines: sortLines(lines, matchDays) })
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, [])

  const of = useMemo(() => {
    const lines = state.phase === 'review' ? state.lines : []
    return {
      new: lines.filter((l) => l.status === 'new'),
      differs: lines.filter((l) => l.status === 'differs'),
      same: lines.filter((l) => l.status === 'same'),
      misfit: lines.filter((l) => l.status === 'misfit'),
    }
  }, [state])
  const toWrite = [...of.new, ...(replace ? of.differs : [])]

  const nameOf = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : '?'
  }
  const roundOf = (game: Game) => matchDays.find((m) => m.id === game.matchDayId)?.number
  const fixture = (game: Game) => {
    const n = roundOf(game)
    return `${n !== undefined ? `J${n} · ` : ''}${nameOf(game.homeTeamId)} - ${nameOf(game.awayTeamId)}`
  }

  const name = RESULTS_SOURCE_NAME[source]
  const who = RESULTS_SOURCE_ARTICLE[source]

  const apply = () => {
    for (const line of toWrite) setGameScore(line.game.id, line.score)
    setState({ phase: 'done', written: toWrite.length })
  }

  return (
    <ModalShell onClose={onClose} labelledBy={titleId}>
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
        <h2 id={titleId} className="font-display text-lg font-semibold text-slate-900">Résultats {name}</h2>
        <p className="text-sm text-slate-500">{context}</p>

        <div className="mt-4 space-y-4 text-sm text-slate-700">
          {state.phase === 'loading' && <p>Lecture des résultats publiés par {who}…</p>}
          {state.phase === 'unreachable' && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-800">
              {resultsSourceSubject(source)} ne répond pas. Réessayez plus tard.
            </p>
          )}
          {state.phase === 'done' && (
            <p role="status">
              {state.written === 1 ? '1 résultat importé.' : `${state.written} résultats importés.`}
            </p>
          )}

          {state.phase === 'review' && (
            <>
              {of.new.length === 0 && of.differs.length === 0 && (
                <p role="status">Aucun nouveau résultat publié par {who} pour ces poules.</p>
              )}

              {of.new.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900">
                    {of.new.length === 1 ? '1 résultat à ajouter' : `${of.new.length} résultats à ajouter`}
                  </h3>
                  <ResultList lines={of.new} fixture={fixture} />
                </section>
              )}

              {of.differs.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900">
                    {of.differs.length === 1
                      ? `1 résultat saisi autrement que ${who}`
                      : `${of.differs.length} résultats saisis autrement que ${who}`}
                  </h3>
                  <ResultList lines={of.differs} fixture={fixture} showStored />
                  <label className="mt-2 flex items-center gap-2">
                    <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                    Les remplacer par le score de {who}
                  </label>
                </section>
              )}

              {of.misfit.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900">À saisir à la main</h3>
                  <p className="text-slate-500">
                    Publiés par {who} sans faire le total de parties de la division — un forfait, souvent.
                  </p>
                  <ResultList lines={of.misfit} fixture={fixture} />
                </section>
              )}

              {of.same.length > 0 && (
                <p className="text-slate-500">
                  {of.same.length === 1 ? '1 résultat déjà à jour.' : `${of.same.length} résultats déjà à jour.`}
                </p>
              )}
            </>
          )}
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className={NEUTRAL_BUTTON_CLASS} onClick={onClose}>
            {state.phase === 'review' && toWrite.length > 0 ? 'Annuler' : 'Fermer'}
          </button>
          {state.phase === 'review' && toWrite.length > 0 && (
            <button type="button" className={PRIMARY_BUTTON_CLASS} onClick={apply}>
              {toWrite.length === 1 ? 'Importer 1 résultat' : `Importer ${toWrite.length} résultats`}
            </button>
          )}
        </div>
      </div>
    </ModalShell>
  )
}

function ResultList({ lines, fixture, showStored = false }: {
  lines: PoolResultLine<Game>[]
  fixture: (game: Game) => string
  showStored?: boolean
}) {
  return (
    <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
      {lines.map((line) => (
        <li key={line.game.id} className="flex items-baseline justify-between gap-3 px-3 py-2">
          <span className="min-w-0">{fixture(line.game)}</span>
          <span className="shrink-0 text-right tabular-nums">
            {showStored && line.stored && (
              <span className="mr-2 text-slate-400 line-through">{formatScore(line.stored)}</span>
            )}
            <span className="font-semibold text-slate-900">{formatScore(line.score)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** By journée, then in the order the source listed them. */
function sortLines(lines: PoolResultLine<Game>[], matchDays: { id: string; number: number }[]) {
  const round = (g: Game) => matchDays.find((m) => m.id === g.matchDayId)?.number ?? 0
  return lines.map((l, i) => ({ l, i }))
    .sort((a, b) => round(a.l.game) - round(b.l.game) || a.i - b.i)
    .map(({ l }) => l)
}
