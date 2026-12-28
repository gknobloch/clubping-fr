import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { ModalShell } from '@/components/ModalShell'
import { BASE_BUTTON_CLASS, NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { AwayIcon, DownloadIcon, EditIcon, HomeIcon, LockIcon, PlusIcon } from '@/components/icons'
import {
  faultFields, faultLabel, forfeitSideOf, formatScore, gameScore, gameScoreTotal, mayEnterScore, otherSideScore, outcomeFor, parseScoreField,
  sameScore, scoreFitsTotal, spokenScore, type GameOutcome, type GameScore,
} from '@/lib/gameScore'
import { SCORE_LOCKED_NOTE, isLineupLocked, isScoreLocked, typedScoreWarning } from '@/lib/importedResults'
import { sheetSquadRows, squadRowKey, squadRowLabel, squadsToSave, unknownRowLabel } from '@/lib/squadSuggestions'
import { isWholeSheet, type SheetLineupLine } from '@/lib/ffttGameSheet'
import {
  REPLACE_LINEUP_LABEL, RESULTS_SOURCE_ARTICLE, SHEET_UNREACHABLE_NOTE, fetchGameImport, fetchScoreLabel, lineupReplaceable,
  lineupsToSave, mayImportLineup, replacesByDefault, resultsFetchMessage, resultsGroupOf, sheetLineupMessage,
  type GameImport, type ResultsFetch,
} from '@/lib/poolResults'
import { OUTCOME_COLORS, OUTCOME_GLYPHS, OUTCOME_LABELS } from '@/lib/outcomeGlyphs'
import { getTeamName } from '@/lib/teamName'
import { todayIso } from '@/lib/weeks'
import { viewerInPhase } from '@/lib/adminScope'
import type { Game, Team } from '@/types'

// A match's result (#793, laid out again in #801): one line under the
// fixture's title — the outcome's icon, then the score in the title's order
// (home first), no word and no names — and a dialog to enter it. The app has
// the same pieces (mobile/components/GameResult.tsx), drawn from the same
// glyphs and the same rules.

/** 💪 🤝 😕 as line glyphs on a tinted disc (`OUTCOME_GLYPHS`, shared with the app). */
export function OutcomeIcon({ outcome, size = 'md' }: { outcome: GameOutcome; size?: 'sm' | 'md' | 'lg' }) {
  const { color, tint } = OUTCOME_COLORS[outcome]
  const box = { sm: 'h-5 w-5', md: 'h-6 w-6', lg: 'h-8 w-8' }[size]
  const glyph = { sm: 'h-3 w-3', md: 'h-3.5 w-3.5', lg: 'h-5 w-5' }[size]
  return (
    <span
      role="img"
      aria-label={OUTCOME_LABELS[outcome]}
      title={OUTCOME_LABELS[outcome]}
      className={`inline-flex ${box} shrink-0 items-center justify-center rounded-full`}
      style={{ backgroundColor: tint, color }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={glyph} aria-hidden="true">
        {OUTCOME_GLYPHS[outcome].map((d) => <path key={d} d={d} />)}
      </svg>
    </span>
  )
}

/**
 * The score line. `large` is a match's header: a tinted strip, which opens
 * the dialog for whoever may change the result (`onEdit`).
 */
export function ScoreLine({ score, side, large = false, locked = false, onEdit }: {
  score: GameScore
  side: 'home' | 'away'
  large?: boolean
  /** Imported (#866): said by a lock where the pencil would be. */
  locked?: boolean
  onEdit?: () => void
}) {
  const outcome = outcomeFor(score, side)
  if (!large) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <OutcomeIcon outcome={outcome} size="sm" />
        <span className="font-semibold tabular-nums text-slate-800">
          <span className="sr-only">Résultat </span>
          {formatScore(score)}
          {score.forfeit && <span className="sr-only"> ({faultLabel(score)!.toLowerCase()})</span>}
        </span>
      </span>
    )
  }
  const { soft, tint } = OUTCOME_COLORS[outcome]
  const body = (
    <>
      <OutcomeIcon outcome={outcome} size="lg" />
      <span className="flex-1 text-left font-display text-2xl font-bold tabular-nums text-slate-900">
        <span className="sr-only">Résultat </span>
        {formatScore(score)}
      </span>
      {score.forfeit && <span className="text-sm text-slate-600">{faultLabel(score)}</span>}
      {onEdit && <EditIcon className="h-4 w-4 text-slate-500" />}
      {locked && (
        <span title={SCORE_LOCKED_NOTE} data-testid="score-locked">
          <LockIcon className="h-4 w-4 text-slate-500" />
          <span className="sr-only">{SCORE_LOCKED_NOTE}</span>
        </span>
      )}
    </>
  )
  const className = 'flex min-h-[52px] w-full items-center gap-3 rounded-xl border pl-2.5 pr-3'
  return onEdit ? (
    <button
      type="button"
      className={`${className} hover:brightness-[0.98]`}
      style={{ backgroundColor: soft, borderColor: tint }}
      onClick={onEdit}
      aria-label={`${OUTCOME_LABELS[outcome]}, ${spokenScore(score)} — modifier le résultat`}
    >
      {body}
    </button>
  ) : (
    <div className={className} style={{ backgroundColor: soft, borderColor: tint }}>{body}</div>
  )
}

/**
 * Everything a match shows of its result, from `teamId`'s side: the score
 * once there is one; once the match is played and there is none, a button to
 * enter it for whoever runs either team (`mayEnterScore`) and « Résultat à
 * venir » for everyone else; nothing before the day of the match.
 */
export function GameResult({ game, teamId, date, large = false, dialogZ = 30 }: {
  game: Game
  teamId: string
  date: string
  large?: boolean
  /** The dialog's stacking level: 50 above the match window. */
  dialogZ?: 30 | 40 | 50
}) {
  const { user } = useAuth()
  const { teams, matchDays, groups, divisions, competitions, gameSelections, phases } = useAppData()
  const [entering, setEntering] = useState<false | 'type' | 'fetch'>(false)
  const score = gameScore(game)
  const side = game.homeTeamId === teamId ? 'home' : 'away'
  const fixture = teams.filter((t) => t.id === game.homeTeamId || t.id === game.awayTeamId)
  const runs = !!user && mayEnterScore(viewerInPhase(user, fixture[0]?.phaseId, phases), fixture)
  // An imported result is the federation's: only another import changes it (#866).
  const canEdit = runs && !isScoreLocked(game)
  // Civil dates on both sides (#561): toISOString() would read the first
  // hours of match day, east of Greenwich, as the day before.
  const played = date <= todayIso()

  if (!score && !played) return null

  const dialog = entering ? (
    <GameScoreDialog
      game={game} teamId={teamId} z={dialogZ} fetchOnOpen={entering === 'fetch'}
      onClose={() => setEntering(false)}
    />
  ) : null

  // The published result and its sheet, one press from the header (#869) —
  // until both are imported, when there is nothing left to bring.
  const published = large && runs && played ? resultsGroupOf(game, { matchDays, groups, divisions, competitions }) : null
  const settled = isScoreLocked(game) && isLineupLocked(gameSelections, game.id, teamId)
  const fetchButton = published && !settled ? (
    <button
      type="button"
      className={`${BASE_BUTTON_CLASS} mt-1 w-full gap-2 text-accent-600 hover:bg-accent-50`}
      onClick={() => setEntering('fetch')}
    >
      <DownloadIcon className="h-4 w-4" />
      {fetchScoreLabel(published.source)}
    </button>
  ) : null

  if (score) {
    return (
      <>
        <ScoreLine score={score} side={side} large={large} onEdit={large && canEdit ? () => setEntering('type') : undefined} locked={runs && !canEdit} />
        {fetchButton}
        {dialog}
      </>
    )
  }
  if (!canEdit) return <p className="text-sm italic text-slate-500">Résultat à venir</p>
  return (
    <>
      <button
        type="button"
        onClick={() => setEntering('type')}
        className={large
          ? 'flex min-h-[52px] w-full items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-accent-500 bg-accent-50 font-semibold text-accent-600 hover:bg-accent-100'
          : `${BASE_BUTTON_CLASS} border-[1.5px] border-accent-500 text-accent-600 hover:bg-accent-50`}
      >
        <PlusIcon className="h-4 w-4" />
        {large ? 'Saisir le résultat' : 'Saisir le score'}
      </button>
      {fetchButton}
      {dialog}
    </>
  )
}

const FIELD_CLASS =
  'h-14 w-[72px] shrink-0 rounded-xl border-[1.5px] border-slate-300 text-center font-display text-3xl font-bold text-slate-900 ' +
  'focus:border-accent-500 focus:outline-none focus:ring-4 focus:ring-accent-500/20'

/**
 * Everyone the sheet names, one row each (#869): in the squad, a renfort and
 * their own team, or in no team — then a box to join this one.
 */
function SheetPlayers({ line, teams, nameOf, join, onToggle }: {
  line: SheetLineupLine
  teams: Team[]
  nameOf: (playerId: string) => string
  join: ReadonlySet<string>
  onToggle: (key: string) => void
}) {
  if (!line.playedIds.length && !line.unknown.length) return null
  const row = 'flex min-h-[44px] items-center justify-between gap-3 px-3 text-sm md:min-h-[36px]'
  return (
    <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200" aria-label="Joueurs de la feuille">
      {sheetSquadRows(line, teams).map((r) => {
        const key = squadRowKey(r)
        const label = squadRowLabel(r, teams)
        return (
          <li key={key}>
            {r.place === 'none' ? (
              <label className={`${row} cursor-pointer`}>
                <span className="min-w-0 truncate text-slate-800">{nameOf(r.playerId)}</span>
                <span className="flex shrink-0 items-center gap-2 font-medium text-accent-600">
                  {label}
                  <input
                    type="checkbox"
                    aria-label={`${nameOf(r.playerId)} : ${label}`}
                    checked={join.has(key)}
                    onChange={() => onToggle(key)}
                  />
                </span>
              </label>
            ) : (
              <div className={row}>
                <span className="min-w-0 truncate text-slate-800">{nameOf(r.playerId)}</span>
                <span className="shrink-0 text-slate-500">{label}</span>
              </div>
            )}
          </li>
        )
      })}
      {line.unknown.map((m) => (
        <li key={m.name} className={row}>
          <span className="min-w-0 truncate text-slate-800">{m.name}</span>
          <span className="shrink-0 text-amber-700">{unknownRowLabel(m)}</span>
        </li>
      ))}
    </ul>
  )
}

/** A set with `id` in it if it was not, and out of it if it was. */
function toggled(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

/**
 * Entering a result: one row per club, its points at the end. The total is
 * the division's (#801) — 10, 14 or 20 games for three, four or six players —
 * so leaving one field fills in the other (3 → 11), whichever was typed last,
 * and saving straight from a field does the same. A score the total cannot
 * hold is refused, and said. Nothing for one side may be a forfeit (#858):
 * the dialog then asks, since the standings give it no point.
 *
 * Where a poule's results are published, « Récupérer depuis la FFTT » (#804)
 * or « … depuis l'AGR » (#831) fills both fields with the published score;
 * nothing is saved until « Enregistrer », so an imported result is checked
 * like a typed one. The match sheet comes with it: an empty line-up is filled
 * by the same « Enregistrer », a different one said and replaced unless its
 * box is unticked, and whoever played without being in any team is offered to
 * the squad, one box each (#869). `fetchOnOpen` is the match header's
 * « Récupérer depuis… »: the same dialog, already reading.
 */
export function GameScoreDialog({ game, teamId, z = 30, fetchOnOpen = false, onClose }: {
  game: Game
  teamId: string
  z?: 30 | 40 | 50
  fetchOnOpen?: boolean
  onClose: () => void
}) {
  const { user } = useAuth()
  const {
    teams, clubs, phases, matchDays, groups, divisions, competitions, players, setGameScore, setGameSelection, updateTeam,
    fetchPublishedPoolResults, fetchPoolSheetLineups,
  } = useAppData()
  const titleId = useId()
  const score = gameScore(game)
  const total = gameScoreTotal(game, { matchDays, groups, divisions })
  const [home, setHome] = useState(score ? String(score.home) : '')
  const [away, setAway] = useState(score ? String(score.away) : '')
  const [lastEdited, setLastEdited] = useState<'home' | 'away' | null>(null)
  const [forfeited, setForfeited] = useState(!!score?.forfeit)
  /** A penalty is only ever the federation's: read, never typed. */
  const [penalty, setPenalty] = useState(!!score?.penalty)
  const [refused, setRefused] = useState(false)
  const published = resultsGroupOf(game, { matchDays, groups, divisions, competitions })
  // Opened to complete a line-up under an imported result: read, not typed.
  const locked = isScoreLocked(game)
  const [fetched, setFetched] = useState<ResultsFetch>({ state: 'idle' })
  const [warning, setWarning] = useState<string | null>(null)
  const [sheet, setSheet] = useState<Pick<GameImport, 'lineups' | 'sheetUnreachable'>>({ lineups: [], sheetUnreachable: false })
  const [replace, setReplace] = useState<ReadonlySet<string>>(new Set())
  // Who played and is in no team (#869): one box each, unticked — `squadRowKey`s.
  const [join, setJoin] = useState<ReadonlySet<string>>(new Set())
  const h = parseScoreField(home)
  const a = parseScoreField(away)

  const nameOf = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : '?'
  }
  const playerName = (id: string) => {
    const p = players.find((x) => x.id === id)
    return p ? `${p.firstName} ${p.lastName}` : '?'
  }

  /** The pair the total leaves when `from` is the side that was typed. */
  const deduced = (from: 'home' | 'away'): GameScore | null => {
    const value = from === 'home' ? h : a
    const other = otherSideScore(value, total)
    if (value === null || other === null) return null
    return from === 'home' ? { home: value, away: other } : { home: other, away: value }
  }

  // Only from the side just typed in: passing through a field must not make a
  // published 6–3 add up to the total.
  const deduce = (from: 'home' | 'away') => {
    if (lastEdited !== from) return
    const pair = deduced(from)
    if (!pair) return
    setHome(String(pair.home))
    setAway(String(pair.away))
  }

  const fetchPublished = async () => {
    if (!published) return
    setFetched({ state: 'loading' })
    setWarning(null)
    setRefused(false)
    const { result, lineups, sheetUnreachable } = await fetchGameImport(
      game, published.groupId, fetchPublishedPoolResults,
      (found) => fetchPoolSheetLineups(found, (id) => {
        const team = teams.find((t) => t.id === id)
        return !!user && mayImportLineup(viewerInPhase(user, team?.phaseId, phases), team, teamId)
      }),
    )
    if (result.state === 'found') {
      // What was entered by hand, before the fields take the published score (#866).
      const entered = typed ? { ...typed, ...fault } : score
      if (!locked) setWarning(typedScoreWarning(entered, result.score, RESULTS_SOURCE_ARTICLE[published.source]))
      setHome(String(result.score.home))
      setAway(String(result.score.away))
      setLastEdited(null)
      setForfeited(!!result.score.forfeit)
      setPenalty(!!result.score.penalty)
    }
    setSheet({ lineups, sheetUnreachable })
    setReplace(new Set(lineups.filter(replacesByDefault).map((l) => l.teamId)))
    setJoin(new Set())
    setFetched(result)
  }

  const typed = h !== null && a !== null ? { home: h, away: a } : null
  // What the federation published stands, its total short of the division's included.
  const official = !!typed && [fetched.state === 'found' ? fetched.score : null, locked ? score : null]
    .some((s) => s?.home === typed.home && s.away === typed.away)
  const pair = typed && (official || scoreFitsTotal(typed, total)) ? typed : lastEdited ? deduced(lastEdited) : null
  const forfeitSide = forfeitSideOf(pair)
  const fault = faultFields({ forfeit: forfeited ? forfeitSide : null, penalty })

  const fetchedOnOpen = useRef(false)
  useEffect(() => {
    if (!fetchOnOpen || fetchedOnOpen.current) return
    fetchedOnOpen.current = true
    void fetchPublished()
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = () => {
    const joining = sheet.lineups.flatMap((l) => sheetSquadRows(l, teams)).filter((r) => join.has(squadRowKey(r)))
    if (!pair) {
      setRefused(true)
      return
    }
    const result = { ...pair, ...fault }
    // Saved as published, it is imported (#866); changed since, it is typed.
    const imported = fetched.state === 'found' && sameScore(fetched.score, result)
    // An imported result only gives way to another import.
    if (imported || !locked) setGameScore(game.id, result, imported)
    for (const line of lineupsToSave(sheet.lineups, replace)) {
      setGameSelection(game.id, line.teamId, line.playedIds, isWholeSheet(line), line.letters)
    }
    for (const squad of squadsToSave(joining, teams)) {
      updateTeam(squad.teamId, { playerIds: squad.playerIds })
    }
    onClose()
  }

  const md = matchDays.find((m) => m.id === game.matchDayId)
  const rows = [
    { side: 'home' as const, id: game.homeTeamId, value: home, set: setHome },
    { side: 'away' as const, id: game.awayTeamId, value: away, set: setAway },
  ]

  return (
    <ModalShell onClose={onClose} closeOnBackdrop labelledBy={titleId} z={z}>
      <form
        className="w-full max-w-sm rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <h2 id={titleId} className="font-display text-lg font-semibold text-slate-900">Résultat du match</h2>
        {md && <p className="text-sm text-slate-500">Journée {md.number}</p>}

        <div className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
          {rows.map((row) => {
            const name = nameOf(row.id)
            const fieldId = `${titleId}-${row.side}`
            return (
              <div key={row.side} className="flex items-center gap-3 py-2.5 pl-3.5 pr-2.5">
                <span className="text-slate-500">
                  {row.side === 'home' ? <HomeIcon className="h-4 w-4" /> : <AwayIcon className="h-4 w-4" />}
                </span>
                <label htmlFor={fieldId} className="min-w-0 flex-1">
                  <span className={`block text-base text-slate-800 ${row.id === teamId ? 'font-bold' : 'font-semibold'}`}>{name}</span>
                  <span className="block text-xs text-slate-500">{row.side === 'home' ? 'Recevant' : 'Visiteur'}</span>
                </label>
                <input
                  id={fieldId}
                  className={FIELD_CLASS}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={2}
                  autoFocus={row.side === 'home' && !fetchOnOpen}
                  readOnly={locked}
                  value={row.value}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    row.set(e.target.value.replace(/\D/g, ''))
                    setLastEdited(row.side)
                    setForfeited(false)
                    setPenalty(false)
                    setRefused(false)
                  }}
                  onBlur={() => deduce(row.side)}
                  aria-label={`Points de ${name}`}
                />
              </div>
            )
          })}
        </div>

        {forfeitSide && (
          <label className="mt-2 flex min-h-11 items-center gap-2.5 text-sm text-slate-700">
            <input
              type="checkbox" checked={forfeited} disabled={locked} onChange={(e) => setForfeited(e.target.checked)}
              className="h-5 w-5 rounded border-slate-300 text-accent-600 focus:ring-accent-500"
            />
            {penalty ? 'Pénalité' : 'Forfait'} de {nameOf(forfeitSide === 'home' ? game.homeTeamId : game.awayTeamId)}
          </label>
        )}

        {published && (
          <div className="mt-3">
            <button
              type="button"
              className={`${BASE_BUTTON_CLASS} -ml-2 text-accent-600 hover:bg-accent-50`}
              onClick={fetchPublished}
              disabled={fetched.state === 'loading'}
            >
              <DownloadIcon className="h-4 w-4" />
              {fetched.state === 'loading' ? 'Recherche du résultat…' : fetchScoreLabel(published.source)}
            </button>
            {warning && (
              <p role="alert" className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{warning}</p>
            )}
            {fetched.state !== 'idle' && fetched.state !== 'loading' && (
              <p role="status" className="mt-1 text-sm text-slate-600">{resultsFetchMessage(fetched, published.source)}</p>
            )}
            {sheet.sheetUnreachable && <p className="mt-1 text-sm text-slate-600">{SHEET_UNREACHABLE_NOTE}</p>}
            {sheet.lineups.map((line) => (
              <Fragment key={line.teamId}>
              <div
                role={line.status === 'differs' ? 'alert' : undefined}
                className={line.status === 'differs'
                  ? 'mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900'
                  : 'mt-1 text-sm text-slate-600'}
              >
                {sheet.lineups.length > 1 && <p className="font-semibold">{nameOf(line.teamId)}</p>}
                <p>{sheetLineupMessage(line, playerName)}</p>
                {lineupReplaceable(line) && (
                  <label className="mt-1 flex min-h-[44px] items-center gap-2 font-medium md:min-h-0">
                    <input
                      type="checkbox"
                      checked={replace.has(line.teamId)}
                      onChange={() => setReplace((prev) => toggled(prev, line.teamId))}
                    />
                    {REPLACE_LINEUP_LABEL}
                  </label>
                )}
              </div>
              <SheetPlayers line={line} teams={teams} nameOf={playerName} join={join} onToggle={(key) => setJoin((prev) => toggled(prev, key))} />
              </Fragment>
            ))}
          </div>
        )}

        {refused && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {total !== null
              ? `Une rencontre de cette division se joue en ${total} parties : un score va de 0 à ${total}.`
              : 'Saisissez les points des deux équipes.'}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {score && !locked && (
            <button
              type="button"
              className={`${BASE_BUTTON_CLASS} mr-auto text-red-700 hover:bg-red-50`}
              onClick={() => {
                setGameScore(game.id, null)
                onClose()
              }}
            >
              Effacer le résultat
            </button>
          )}
          <button type="button" className={NEUTRAL_BUTTON_CLASS} onClick={onClose}>Annuler</button>
          <button type="submit" className={PRIMARY_BUTTON_CLASS} disabled={h === null && a === null}>
            Enregistrer
          </button>
        </div>
      </form>
    </ModalShell>
  )
}

