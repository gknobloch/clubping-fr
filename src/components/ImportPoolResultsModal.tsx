import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { ModalShell } from '@/components/ModalShell'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import {
  RESULTS_SOURCE_ARTICLE, RESULTS_SOURCE_NAME, mayImportPoolResults, missingGameLines, poolResultLines,
  resultsSourceSubject, resultsToConfirm, type MissingGameLine, type PoolResultLine, type PublishedPoolResults, type ResultsSource,
} from '@/lib/poolResults'
import { formatScore, mayEnterPoolScore } from '@/lib/gameScore'
import { getTeamName } from '@/lib/teamName'
import { isWholeSheet, sheetLineupsToConfirm, sheetLineupsToWrite, type SheetLineupLine } from '@/lib/ffttGameSheet'
import { mayManageTeam } from '@/lib/teamAuthority'
import { viewerIn } from '@/lib/adminScope'
import {
  SQUAD_CANDIDATES_NOTE, SQUAD_CANDIDATES_TITLE, addPlayersLabel, playersAddedSentence, regularKeys,
  squadCandidateLabel, squadCandidates, squadRowKey, squadsToSave, type SquadCandidate,
} from '@/lib/squadSuggestions'
import type { Game } from '@/types'

interface Review {
  lines: PoolResultLine<Game>[]
  missing: MissingGameLine[]
  /** The line-ups the sheets say (#844, #846), for the teams the viewer runs. */
  lineups: SheetLineupLine[]
  /** Who played and is in no team (#852). */
  candidates: SquadCandidate[]
  /** What could not be read (#883), asked again by « Réessayer » and nothing else: poules, then games whose sheet it is. */
  unreadPools: string[]
  unreadSheets: string[]
  /** The rencontres matched so far, for reading their sheets again. */
  fixtures: Pick<PublishedPoolResults, 'ffttFixtures' | 'agrFixtures'>
}

type State =
  | { phase: 'loading'; step: 'results' | 'sheets' }
  | { phase: 'unreachable' }
  | ({ phase: 'review' | 'saving' } & Review)
  | { phase: 'done'; written: number; created: number; lineups: number; joined: number }
  | { phase: 'failed'; written: number; lineups: number; joined: number }

/**
 * « Résultats FFTT » (#804) or « Résultats AGR » (#831), on Journées and under
 * a poule's standings: every result the source publishes for the given
 * poules, reviewed before anything is written — beside the score typed by
 * hand, never instead of it. A blank is filled; a score typed otherwise is
 * listed, and replaced only when asked (the dates' rule, #289); one imported
 * and corrected since is brought up to date. What is published is taken as it
 * is, whatever the division's total (#801).
 *
 * Every fixture of the poule, the other clubs' included (#806): its standings
 * are computed from the scores we hold, so they need all of them, and a
 * captain of a poule whose results are published may write them
 * (`mayEnterPoolScore`). Each result is written by `setGameScore`, i.e.
 * `POST /games/:id/score`, which checks the rule again.
 *
 * And the rencontres it publishes that we do not hold (#840): a calendar
 * imported for one team (#287) leaves the poule's others out, and its
 * standings count nothing of them. They are listed apart, and created with
 * their score (`POST /groups/:id/published-games`).
 *
 * And who played: the sheet of each played rencontre of a team the viewer
 * runs — the FFTT's (#844) or the AGR's (#846) — against its line-up. The
 * results' rule again: an empty line-up is filled, a different one listed and
 * replaced only when asked, and a name no member of the club answers to is
 * said.
 *
 * Whoever played and is in no team of the phase is offered to the one they
 * played for (#852), a box each, ticked from three matches on
 * (`squadCandidates`).
 *
 * What is imported is locked (#866) — what the source merely confirms too,
 * which is why results and line-ups already right are written again.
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
  const {
    games, teams, clubs, matchDays, groups, divisions, competitions, players,
    fetchPublishedPoolResults, fetchPoolSheetLineups, setGameScore, createPublishedGames, setGameSelection, updateTeam,
  } = useAppData()
  const titleId = useId()
  const [state, setState] = useState<State>({ phase: 'loading', step: 'results' })
  const [replace, setReplace] = useState(false)
  const [replaceLineups, setReplaceLineups] = useState(false)
  const [join, setJoin] = useState<ReadonlySet<string>>(new Set())

  // The reading under way: closing the dialog ends it.
  const reading = useRef(0)
  /** Everything, or only what `kept` is still missing. */
  const load = async (kept: Review | null) => {
    const turn = ++reading.current
    setState({ phase: 'loading', step: 'results' })
    const asked = kept ? kept.unreadPools : groupIds
    const published = asked.length > 0 ? await fetchPublishedPoolResults(asked) : null
    if (reading.current !== turn) return
    if (!published && !kept) return setState({ phase: 'unreachable' })
    let lines = kept?.lines ?? []
    let missing = kept?.missing ?? []
    if (published) {
      const groupOf = new Map(matchDays.map((m) => [m.id, m.groupId]))
      const scorable = games.filter((g) => {
        const groupId = groupOf.get(g.matchDayId)
        return !!user && !!groupId && groupIds.includes(groupId) && mayEnterPoolScore(
          viewerIn(user, source),
          teams.filter((t) => t.id === g.homeTeamId || t.id === g.awayTeamId),
          // The poules handed here are published ones (`resultsSourceOf`).
          { teams: teams.filter((t) => t.groupId === groupId), published: true },
        )
      })
      lines = sortLines([...lines, ...poolResultLines(published.results, scorable)], matchDays)
      // Created under the rule of the import itself: a poule whose results are
      // published, and one of whose teams the viewer runs.
      const importable = new Set(groupIds.filter((id) =>
        mayImportPoolResults(user, groups.find((g) => g.id === id), { teams, divisions, competitions })))
      missing = [...missing, ...missingGameLines(published.missing.filter((m) => importable.has(m.groupId)), matchDays)]
        .sort((a, b) => a.missing.round - b.missing.round)
    }
    // Only the viewer's own club's teams: a general admin runs every team,
    // and a line-up across the table is that club's to write.
    const manages = (teamId: string) => {
      const team = teams.find((t) => t.id === teamId)
      return !!user && !!team && !team.isArchived && team.clubId === user.clubId && mayManageTeam(viewerIn(user, source), team)
    }
    setState({ phase: 'loading', step: 'sheets' })
    const again = new Set(kept?.unreadSheets)
    const sheets = await fetchPoolSheetLineups({
      ffttFixtures: [...(kept?.fixtures.ffttFixtures ?? []).filter((f) => again.has(f.gameId)), ...published?.ffttFixtures ?? []],
      agrFixtures: [...(kept?.fixtures.agrFixtures ?? []).filter((f) => again.has(f.gameId)), ...published?.agrFixtures ?? []],
    }, manages)
    if (reading.current !== turn) return
    const lineups = [...kept?.lineups ?? [], ...sheets.lines]
    const candidates = squadCandidates(lineups, teams)
    setJoin(regularKeys(candidates))
    setState({
      phase: 'review', lines, missing, candidates,
      lineups: sortByRound(lineups, (l) => l.gameId, games, matchDays),
      unreadPools: published ? published.unread : asked,
      unreadSheets: sheets.unread,
      fixtures: {
        ffttFixtures: [...kept?.fixtures.ffttFixtures ?? [], ...published?.ffttFixtures ?? []],
        agrFixtures: [...kept?.fixtures.agrFixtures ?? [], ...published?.agrFixtures ?? []],
      },
    })
  }

  // Fetched once, when the dialog opens: a review must not change under the
  // admin's eyes because a score they just wrote re-rendered the page.
  useEffect(() => {
    void load(null)
    return () => { reading.current++ }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, [])

  const reviewing = state.phase === 'review' || state.phase === 'saving'
  const missing = reviewing ? state.missing : []
  const candidates = reviewing ? state.candidates : []
  const joining = candidates.filter((c) => join.has(squadRowKey(c)))
  const lineups = useMemo(() => {
    const all = state.phase === 'review' || state.phase === 'saving' ? state.lineups : []
    return {
      new: all.filter((l) => l.status === 'new'),
      differs: all.filter((l) => l.status === 'differs'),
      same: all.filter((l) => l.status === 'same'),
      unmatched: all.filter((l) => l.status === 'unmatched'),
      toWrite: sheetLineupsToWrite(all, replaceLineups),
      toConfirm: sheetLineupsToConfirm(all),
    }
  }, [state, replaceLineups])
  const of = useMemo(() => {
    const lines = state.phase === 'review' || state.phase === 'saving' ? state.lines : []
    return {
      new: lines.filter((l) => l.status === 'new'),
      differs: lines.filter((l) => l.status === 'differs'),
      same: lines.filter((l) => l.status === 'same'),
      updated: lines.filter((l) => l.status === 'updated'),
      toConfirm: resultsToConfirm(lines),
    }
  }, [state])
  const toWrite = [...of.new, ...of.updated, ...(replace ? of.differs : [])]
  const toImport = toWrite.length + missing.length
  const importLabel = (() => {
    const results = toImport === 1 ? '1 résultat' : `${toImport} résultats`
    const n = lineups.toWrite.length
    const compositions = n === 1 ? '1 composition' : `${n} compositions`
    if (toImport + n === 0 && joining.length > 0) return addPlayersLabel(joining.length)
    if (toImport + n === 0) return 'Confirmer les données déjà conformes'
    return n === 0 ? `Importer ${results}` : toImport === 0 ? `Importer ${compositions}` : `Importer ${results} et ${compositions}`
  })()
  const toConfirm = of.toConfirm.length + lineups.toConfirm.length
  const toLock = toImport + lineups.toWrite.length + toConfirm
  const toApply = toLock + joining.length

  const nameOf = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : '?'
  }
  /** What was not read, in words: a poule by the club's teams in it. */
  const unreadLines = state.phase !== 'review' ? [] : [
    ...(state.unreadPools.length > 0 ? [`Résultats non lus : ${state.unreadPools.map((id) => {
      const ours = teams.filter((t) => t.groupId === id && t.clubId === user?.clubId).map((t) => nameOf(t.id))
      return ours.length > 0 ? ours.join(', ') : `poule ${groups.find((g) => g.id === id)?.number ?? '?'}`
    }).join(', ')}.`] : []),
    ...(state.unreadSheets.length > 0 ? [state.unreadSheets.length === 1
      ? '1 feuille de match n’a pas pu être lue.'
      : `${state.unreadSheets.length} feuilles de match n’ont pas pu être lues.`] : []),
  ]
  const roundOf = (game: Game) => matchDays.find((m) => m.id === game.matchDayId)?.number
  const playerName = (id: string) => {
    const p = players.find((x) => x.id === id)
    return p ? `${p.firstName} ${p.lastName}` : '?'
  }
  const fixture = (game: Game) => {
    const n = roundOf(game)
    return `${n !== undefined ? `J${n} · ` : ''}${nameOf(game.homeTeamId)} - ${nameOf(game.awayTeamId)}`
  }

  /** « J1 · Etival 1 - Rixheim PPA 1 », the team whose line-up it is named when both are ours. */
  const gameLabel = (line: SheetLineupLine) => {
    const game = games.find((g) => g.id === line.gameId)
    if (!game) return '?'
    const both = (state.phase === 'review' || state.phase === 'saving')
      && state.lineups.filter((l) => l.gameId === line.gameId).length > 1
    return both ? `${fixture(game)} · ${nameOf(line.teamId)}` : fixture(game)
  }

  const name = RESULTS_SOURCE_NAME[source]
  const who = RESULTS_SOURCE_ARTICLE[source]

  const missingFixture = (line: MissingGameLine) =>
    `J${line.missing.round} · ${nameOf(line.missing.homeTeamId)} - ${nameOf(line.missing.awayTeamId)}`

  const apply = async () => {
    if (state.phase !== 'review') return
    for (const line of [...toWrite, ...of.toConfirm]) setGameScore(line.game.id, line.score, true)
    for (const line of [...lineups.toWrite, ...lineups.toConfirm]) {
      setGameSelection(line.gameId, line.teamId, line.playedIds, isWholeSheet(line), line.letters)
    }
    for (const squad of squadsToSave(joining, teams)) updateTeam(squad.teamId, { playerIds: squad.playerIds })
    const joined = joining.length
    const written = toWrite.length
    const lineupsWritten = lineups.toWrite.length
    if (missing.length === 0) return setState({ phase: 'done', written, created: 0, lineups: lineupsWritten, joined })
    setState({ ...state, phase: 'saving' })
    const created = await createPublishedGames(missing)
    setState(created === null
      ? { phase: 'failed', written, lineups: lineupsWritten, joined }
      : { phase: 'done', written, created, lineups: lineupsWritten, joined })
  }

  return (
    <ModalShell onClose={onClose} labelledBy={titleId}>
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
        <h2 id={titleId} className="font-display text-lg font-semibold text-slate-900">Résultats {name}</h2>
        <p className="text-sm text-slate-500">{context}</p>

        <div className="mt-4 space-y-4 text-sm text-slate-700">
          {state.phase === 'loading' && (
            <p>{state.step === 'results' ? `Lecture des résultats publiés par ${who}…` : 'Lecture des feuilles de match…'}</p>
          )}
          {state.phase === 'unreachable' && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-800">
              {resultsSourceSubject(source)} ne répond pas.
            </p>
          )}
          {state.phase === 'done' && (
            <p role="status">
              {[
                ...(state.written > 0 || (state.created === 0 && state.lineups === 0 && state.joined === 0)
                  ? [state.written === 1 ? '1 résultat importé.' : `${state.written} résultats importés.`]
                  : []),
                ...(state.created > 0
                  ? [state.created === 1
                    ? '1 rencontre ajoutée au calendrier.'
                    : `${state.created} rencontres ajoutées au calendrier.`]
                  : []),
                ...(state.lineups > 0 ? [lineupsWrittenSentence(state.lineups)] : []),
                ...(state.joined > 0 ? [playersAddedSentence(state.joined)] : []),
              ].join(' ')}
            </p>
          )}
          {state.phase === 'failed' && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-800">
              Les rencontres absentes du calendrier n'ont pas pu être ajoutées. Réessayez plus tard.
              {state.lineups > 0 && ` ${lineupsWrittenSentence(state.lineups)}`}
              {state.joined > 0 && ` ${playersAddedSentence(state.joined)}`}
            </p>
          )}

          {reviewing && (
            <>
              {of.new.length === 0 && of.updated.length === 0 && of.differs.length === 0 && missing.length === 0
                && lineups.new.length === 0 && lineups.differs.length === 0 && unreadLines.length === 0 && (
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

              {missing.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900">
                    {missing.length === 1
                      ? '1 rencontre absente du calendrier'
                      : `${missing.length} rencontres absentes du calendrier`}
                  </h3>
                  <p className="text-slate-500">
                    Publiées par {who}, mais pas dans le calendrier de la poule : elles seront ajoutées avec leur résultat.
                  </p>
                  <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {missing.map((line) => (
                      <li key={line.gameId} className="flex items-baseline justify-between gap-3 px-3 py-2">
                        <span className="min-w-0">{missingFixture(line)}</span>
                        <span className="shrink-0 text-right tabular-nums">
                          <span className="font-semibold text-slate-900">{formatScore(line.missing.score)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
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

              {of.updated.length > 0 && (
                <section>
                  <h3 className="font-semibold text-slate-900">
                    {of.updated.length === 1 ? '1 résultat importé à mettre à jour' : `${of.updated.length} résultats importés à mettre à jour`}
                  </h3>
                  <ResultList lines={of.updated} fixture={fixture} showStored />
                </section>
              )}

              {of.same.length > 0 && (
                <p className="text-slate-500">
                  {of.same.length === 1 ? '1 résultat déjà à jour.' : `${of.same.length} résultats déjà à jour.`}
                </p>
              )}

              {lineups.new.length > 0 && (
                <section aria-label="Compositions à remplir">
                  <h3 className="font-semibold text-slate-900">
                    {lineups.new.length === 1
                      ? '1 composition à remplir d’après la feuille de match'
                      : `${lineups.new.length} compositions à remplir d’après les feuilles de match`}
                  </h3>
                  <LineupList lines={lineups.new} gameLabel={gameLabel} playerName={playerName} />
                </section>
              )}

              {lineups.differs.length > 0 && (
                <section aria-label="Compositions différentes">
                  <h3 className="font-semibold text-slate-900">
                    {lineups.differs.length === 1
                      ? '1 composition différente de la feuille de match'
                      : `${lineups.differs.length} compositions différentes des feuilles de match`}
                  </h3>
                  <LineupList lines={lineups.differs} gameLabel={gameLabel} playerName={playerName} showCurrent />
                  <label className="mt-2 flex items-center gap-2">
                    <input type="checkbox" checked={replaceLineups} onChange={(e) => setReplaceLineups(e.target.checked)} />
                    Les remplacer par la feuille de match
                  </label>
                </section>
              )}

              {lineups.unmatched.length > 0 && (
                <section aria-label="Feuilles sans joueur du club">
                  <h3 className="font-semibold text-slate-900">Feuilles sans joueur du club</h3>
                  <p className="text-slate-500">Aucun nom de la feuille n’est celui d’un membre du club : à composer à la main.</p>
                  <LineupList lines={lineups.unmatched} gameLabel={gameLabel} playerName={playerName} />
                </section>
              )}

              {lineups.same.length > 0 && (
                <p className="text-slate-500">
                  {lineups.same.length === 1
                    ? '1 composition déjà conforme à la feuille.'
                    : `${lineups.same.length} compositions déjà conformes aux feuilles.`}
                </p>
              )}

              {candidates.length > 0 && (
                <section aria-label={SQUAD_CANDIDATES_TITLE}>
                  <h3 className="font-semibold text-slate-900">{SQUAD_CANDIDATES_TITLE}</h3>
                  <p className="text-slate-500">{SQUAD_CANDIDATES_NOTE}</p>
                  <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {candidates.map((c) => {
                      const key = squadRowKey(c)
                      return (
                        <li key={key}>
                          <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 md:min-h-[36px]">
                            <span className="flex min-w-0 flex-1 flex-col py-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                              <span className="font-semibold text-slate-900">{playerName(c.playerId)}</span>
                              <span className="text-slate-500 sm:shrink-0">{squadCandidateLabel(c, teams)}</span>
                            </span>
                            <input
                              type="checkbox"
                              className="shrink-0"
                              aria-label={`${playerName(c.playerId)} : ${squadCandidateLabel(c, teams)}`}
                              checked={join.has(key)}
                              disabled={state.phase === 'saving'}
                              onChange={() => setJoin((prev) => toggled(prev, key))}
                            />
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )}

              {toLock > 0 && (
                <p className="text-slate-500">
                  Une fois importés ou confirmés par {who}, un résultat et une composition ne se modifient plus à la main.
                </p>
              )}

              {state.phase === 'review' && unreadLines.length > 0 && (
                <div role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                  <p>{resultsSourceSubject(source)} n’a pas répondu à tout. {unreadLines.join(' ')}</p>
                  <button
                    type="button"
                    className={`font-semibold underline ${TEXT_TARGET_CLASS}`}
                    onClick={() => state.phase === 'review' && void load(state)}
                  >
                    Réessayer
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className={NEUTRAL_BUTTON_CLASS} onClick={onClose}>
            {reviewing && toApply > 0 ? 'Annuler' : 'Fermer'}
          </button>
          {state.phase === 'unreachable' && (
            <button type="button" className={PRIMARY_BUTTON_CLASS} onClick={() => void load(null)}>Réessayer</button>
          )}
          {reviewing && toApply > 0 && (
            <button
              type="button"
              className={PRIMARY_BUTTON_CLASS}
              onClick={() => void apply()}
              disabled={state.phase === 'saving'}
            >
              {state.phase === 'saving'
                ? 'Import…'
                : importLabel}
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

function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set)
  if (!next.delete(key)) next.add(key)
  return next
}

/** By journée, then in the order the source listed them. */
function sortLines(lines: PoolResultLine<Game>[], matchDays: { id: string; number: number }[]) {
  const round = (g: Game) => matchDays.find((m) => m.id === g.matchDayId)?.number ?? 0
  return lines.map((l, i) => ({ l, i }))
    .sort((a, b) => round(a.l.game) - round(b.l.game) || a.i - b.i)
    .map(({ l }) => l)
}

function lineupsWrittenSentence(n: number) {
  return n === 1
    ? '1 composition remplie d’après la feuille de match.'
    : `${n} compositions remplies d’après les feuilles de match.`
}

function LineupList({ lines, gameLabel, playerName, showCurrent = false }: {
  lines: SheetLineupLine[]
  gameLabel: (line: SheetLineupLine) => string
  playerName: (id: string) => string
  showCurrent?: boolean
}) {
  return (
    <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
      {lines.map((line) => (
        <li key={`${line.gameId}:${line.teamId}`} className="px-3 py-2">
          <div>{gameLabel(line)}</div>
          {showCurrent && (
            <div className="text-slate-400 line-through">{line.current.map(playerName).join(', ')}</div>
          )}
          {line.playedIds.length > 0 && (
            <div className="font-semibold text-slate-900">{line.playedIds.map(playerName).join(', ')}</div>
          )}
          {line.unknown.length > 0 && (
            <div className="text-slate-500">
              {line.unknown.map((u) => u.name).join(', ')}
              {line.unknown.every((u) => u.ambiguous)
                ? ' — plusieurs membres de ce nom, à choisir à la main'
                : line.unknown.some((u) => u.ambiguous)
                  ? ' — introuvables ou en double au club, à compléter à la main'
                  : ' — personne au club sous ce nom, à ajouter à la main'}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

/** By journée, keeping the given order within one. */
function sortByRound<T>(items: T[], gameIdOf: (item: T) => string, games: Game[], matchDays: { id: string; number: number }[]) {
  const round = (item: T) => {
    const game = games.find((g) => g.id === gameIdOf(item))
    return matchDays.find((m) => m.id === game?.matchDayId)?.number ?? 0
  }
  return items.map((item, i) => ({ item, i }))
    .sort((a, b) => round(a.item) - round(b.item) || a.i - b.i)
    .map(({ item }) => item)
}
