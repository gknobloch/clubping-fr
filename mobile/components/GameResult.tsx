import { Fragment, useEffect, useRef, useState } from 'react'
import { ScrollView, View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Svg, { Path } from 'react-native-svg'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { Sheet } from '@/components/Sheet'
import { SelectionActions, selection } from '@/components/Selection'
import { getTeamName } from '@/utils/roles'
import { todayIso } from '@/utils/weeks'
import {
  faultFields, faultLabel, forfeitSideOf, formatScore, gameScore, gameScoreTotal, mayEnterScore, otherSideScore, outcomeFor, parseScoreField,
  sameScore, scoreFitsTotal, spokenScore, type GameOutcome, type GameScore,
} from '@shared/lib/gameScore'
import { OUTCOME_COLORS, OUTCOME_GLYPHS, OUTCOME_LABELS } from '@shared/lib/outcomeGlyphs'
import { SCORE_LOCKED_NOTE, isLineupLocked, isScoreLocked, typedScoreWarning } from '@shared/lib/importedResults'
import { sheetSquadRows, squadRowKey, squadRowLabel, squadsToSave, unknownRowLabel } from '@shared/lib/squadSuggestions'
import { isWholeSheet, type SheetLineupLine } from '@shared/lib/ffttGameSheet'
import { viewerInPhase } from '@shared/lib/adminScope'
import {
  REPLACE_LINEUP_LABEL, RESULTS_SOURCE_ARTICLE, SHEET_UNREACHABLE_NOTE, fetchGameImport, fetchPoolSheetLineups,
  fetchPublishedPoolResults, fetchScoreLabel, lineupReplaceable, lineupsToSave, mayImportLineup, replacesByDefault,
  resultsFetchMessage, resultsGroupOf, sheetLineupMessage, type GameImport, type ResultsFetch,
} from '@shared/lib/poolResults'
import { RESULTS_FETCHERS } from '@/utils/poolResultsFetchers'
import type { Game, Team } from '@shared/types'

// ---------------------------------------------------------------------------
// A match's result (#793, laid out again in #801): one line under the
// fixture's title wherever the match is shown — the match screen's header, a
// Journées card, a team's list of matches — and a sheet to enter it.
//
// The line is the outcome's icon, then the score in the title's order (home
// first). No word and no names: the title just above already says who played,
// in the same order.
// ---------------------------------------------------------------------------

/**
 * The icons of the shared results text (#799) — 💪 🤝 😕 — drawn as line
 * glyphs like home / away, on a tinted disc: `OUTCOME_GLYPHS`, the web's too.
 */
export function OutcomeIcon({ outcome, size = 26 }: { outcome: GameOutcome; size?: number }) {
  const { color, tint } = OUTCOME_COLORS[outcome]
  const glyph = Math.round(size * 0.6)
  return (
    <View
      style={[styles.disc, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={OUTCOME_LABELS[outcome]}
      testID={`outcome-${outcome}`}
    >
      <Svg width={glyph} height={glyph} viewBox="0 0 24 24" fill="none" stroke={color}
        strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {OUTCOME_GLYPHS[outcome].map((d) => <Path key={d} d={d} />)}
      </Svg>
    </View>
  )
}

/**
 * The score line. `large` is the match screen's header, a tinted strip that
 * opens the sheet for whoever may change it (`onEdit`).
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
  const label = `${OUTCOME_LABELS[outcome]}, ${spokenScore(score)}`
  if (!large) {
    return (
      <View style={styles.line} accessible accessibilityLabel={label} testID="game-score">
        <OutcomeIcon outcome={outcome} size={24} />
        <Text style={styles.score}>{formatScore(score)}</Text>
      </View>
    )
  }
  const o = OUTCOME_COLORS[outcome]
  const body = (
    <>
      <OutcomeIcon outcome={outcome} size={34} />
      <Text style={styles.scoreLarge}>{formatScore(score)}</Text>
      {score.forfeit ? <Text style={styles.forfeitTag}>{faultLabel(score)}</Text> : null}
      {onEdit ? <Ionicons name="pencil-outline" size={18} color={colors.textSecondary} style={styles.pencil} /> : null}
      {locked ? (
        <View testID="score-locked">
          <Ionicons name="lock-closed-outline" size={18} color={colors.textSecondary} style={styles.pencil} />
        </View>
      ) : null}
    </>
  )
  return onEdit ? (
    <TouchableOpacity
      style={[styles.strip, { backgroundColor: o.soft, borderColor: o.tint }]}
      onPress={onEdit}
      accessibilityRole="button"
      accessibilityLabel={`${label} — modifier le résultat`}
      testID="game-score"
    >
      {body}
    </TouchableOpacity>
  ) : (
    <View
      style={[styles.strip, { backgroundColor: o.soft, borderColor: o.tint }]}
      accessible
      accessibilityLabel={locked ? `${label}. ${SCORE_LOCKED_NOTE}` : label}
      testID="game-score"
    >
      {body}
    </View>
  )
}

/**
 * Everything a match shows of its result, from `teamId`'s side: the score
 * once there is one; once the match is played and there is none, a button to
 * enter it for whoever runs either team (`mayEnterScore`) and « Résultat à
 * venir » for everyone else; nothing before the day of the match.
 *
 * The sheet lives here, so a card and the match screen open the same one.
 */
export function GameResult({ game, teamId, date, large = false }: {
  game: Game
  teamId: string
  /** The match's own date — the result is a question from that day on. */
  date: string
  large?: boolean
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
  // Civil dates on both sides (#561).
  const played = date <= todayIso()

  if (!score && !played) return null

  const sheet = entering ? (
    <GameScoreSheet
      game={game} teamId={teamId} fetchOnOpen={entering === 'fetch'} onClose={() => setEntering(false)}
    />
  ) : null

  // The published result and its sheet, one press from the header (#869) —
  // until both are imported, when there is nothing left to bring.
  const published = large && runs && played ? resultsGroupOf(game, { matchDays, groups, divisions, competitions }) : null
  const settled = isScoreLocked(game) && isLineupLocked(gameSelections, game.id, teamId)
  const fetchButton = published && !settled ? (
    <TouchableOpacity
      style={styles.fetchLarge}
      onPress={() => setEntering('fetch')}
      accessibilityRole="button"
      testID="header-fetch"
    >
      <Ionicons name="cloud-download-outline" size={18} color={colors.accent} />
      <Text style={styles.ffttTxt}>{fetchScoreLabel(published.source)}</Text>
    </TouchableOpacity>
  ) : null

  if (score) {
    return (
      <>
        <ScoreLine score={score} side={side} large={large} onEdit={large && canEdit ? () => setEntering('type') : undefined} locked={runs && !canEdit} />
        {fetchButton}
        {sheet}
      </>
    )
  }
  if (!canEdit) {
    return <Text style={styles.pending} testID="game-result-pending">Résultat à venir</Text>
  }
  return (
    <>
      <TouchableOpacity
        style={large ? styles.enterLarge : styles.enter}
        onPress={() => setEntering('type')}
        accessibilityRole="button"
        testID="enter-score"
      >
        <Ionicons name="add" size={large ? 20 : 17} color={colors.accent} />
        <Text style={large ? styles.enterLargeTxt : styles.enterTxt}>
          {large ? 'Saisir le résultat' : 'Saisir le score'}
        </Text>
      </TouchableOpacity>
      {fetchButton}
      {sheet}
    </>
  )
}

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
  return (
    <View style={styles.players} testID={`score-players-${line.teamId}`}>
      {sheetSquadRows(line, teams).map((r, i) => {
        const key = squadRowKey(r)
        const label = squadRowLabel(r, teams)
        const name = nameOf(r.playerId)
        const style = [styles.playerRow, i > 0 && styles.rowDivider]
        if (r.place !== 'none') {
          return (
            <View key={key} style={style} accessible accessibilityLabel={`${name}, ${label}`}>
              <Text style={styles.playerName} numberOfLines={1}>{name}</Text>
              <Text style={styles.playerPlace}>{label}</Text>
            </View>
          )
        }
        const ticked = join.has(key)
        return (
          <TouchableOpacity
            key={key}
            style={style}
            onPress={() => onToggle(key)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: ticked }}
            accessibilityLabel={`${name}, ${label}`}
            testID={`score-squad-${r.playerId}`}
          >
            <Text style={styles.playerName} numberOfLines={1}>{name}</Text>
            <Text style={styles.playerJoin}>{label}</Text>
            <Ionicons name={ticked ? 'checkbox' : 'square-outline'} size={22} color={colors.accent} />
          </TouchableOpacity>
        )
      })}
      {line.unknown.map((m, i) => (
        <View key={m.name} style={[styles.playerRow, line.playedIds.length + i > 0 && styles.rowDivider]}>
          <Text style={styles.playerName} numberOfLines={1}>{m.name}</Text>
          <Text style={styles.playerUnknown}>{unknownRowLabel(m)}</Text>
        </View>
      ))}
    </View>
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
 * so leaving one field fills in the other (3 → 11), whichever was typed last;
 * a total that still does not add up is said, and not saved. Nothing for one
 * side may be a forfeit (#858): the sheet then asks, since the standings give
 * it no point.
 *
 * Where a poule's results are published, « Récupérer depuis la FFTT » (#804)
 * or « … depuis l'AGR » (#831) fills both fields with the published score,
 * fetched from the phone; nothing is saved until « Enregistrer ». The match
 * sheet comes with it: an empty line-up is filled by the same press, a
 * different one said and replaced unless its box is unticked, and whoever
 * played without being in any team is offered to the squad, one box each
 * (#869). `fetchOnOpen` is the match header's « Récupérer depuis… »: the same
 * sheet, already reading.
 * (The `score-fftt` test ids predate the AGR, and name the control.)
 */
export function GameScoreSheet({ game, teamId, fetchOnOpen = false, onClose }: {
  game: Game
  teamId: string
  fetchOnOpen?: boolean
  onClose: () => void
}) {
  const { user } = useAuth()
  const {
    teams, clubs, phases, matchDays, groups, divisions, competitions, games, players, gameSelections, setGameScore, setGameSelection,
    updateTeam,
  } = useAppData()
  const score = gameScore(game)
  const total = gameScoreTotal(game, { matchDays, groups, divisions })
  const published = resultsGroupOf(game, { matchDays, groups, divisions, competitions })
  // Opened to complete a line-up under an imported result: read, not typed.
  const locked = isScoreLocked(game)
  const [fetched, setFetched] = useState<ResultsFetch>({ state: 'idle' })
  const [warning, setWarning] = useState<string | null>(null)
  const [sheet, setSheet] = useState<Pick<GameImport, 'lineups' | 'sheetUnreachable'>>({ lineups: [], sheetUnreachable: false })
  const [replace, setReplace] = useState<ReadonlySet<string>>(new Set())
  // Who played and is in no team (#869): one box each, unticked — `squadRowKey`s.
  const [join, setJoin] = useState<ReadonlySet<string>>(new Set())
  const [home, setHome] = useState(score ? String(score.home) : '')
  const [away, setAway] = useState(score ? String(score.away) : '')
  // Typed `null | TextInput`: the source tests split files on the JSX tag.
  const awayRef = useRef<null | TextInput>(null)

  const nameOf = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : '?'
  }
  const playerName = (id: string) => {
    const p = players.find((x) => x.id === id)
    return p ? `${p.firstName} ${p.lastName}` : '?'
  }
  const [lastEdited, setLastEdited] = useState<'home' | 'away' | null>(null)
  const [forfeited, setForfeited] = useState(!!score?.forfeit)
  /** A penalty is only ever the federation's: read, never typed. */
  const [penalty, setPenalty] = useState(!!score?.penalty)
  const [refused, setRefused] = useState(false)
  // The field that has just been entered keeps its whole value selected until
  // a key is typed, so a digit replaces the score rather than joining it.
  // `selectTextOnFocus` alone is not enough on iOS: it selects late, and the
  // other field is rewritten by the deduction right as one moves into it,
  // which leaves the cursor in the middle of « 11 ».
  const [selecting, setSelecting] = useState<'home' | 'away' | null>(null)
  const h = parseScoreField(home)
  const a = parseScoreField(away)

  /** The pair the total leaves when `from` is the side that was typed. */
  const deduced = (from: 'home' | 'away'): GameScore | null => {
    const value = from === 'home' ? h : a
    const other = otherSideScore(value, total)
    if (value === null || other === null) return null
    return from === 'home' ? { home: value, away: other } : { home: other, away: value }
  }

  /**
   * On leaving the field just typed in, the other is what the total leaves.
   * Only that one: passing through a field without typing must not undo what
   * was typed in the other.
   */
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
      game, published.groupId,
      (ids) => fetchPublishedPoolResults(ids, { groups, divisions, competitions, matchDays, games, teams, clubs }, RESULTS_FETCHERS),
      (found) => fetchPoolSheetLineups(
        found, { groups, divisions, matchDays, games, teams, clubs, players, gameSelections },
        (id) => {
        const team = teams.find((t) => t.id === id)
        return !!user && mayImportLineup(viewerInPhase(user, team?.phaseId, phases), team, teamId)
      }, RESULTS_FETCHERS),
    )
    if (result.state === 'found') {
      // What was entered by hand, before the fields take the published score (#866).
      const entered = typed ? { ...typed, ...fault } : score
      if (!locked) setWarning(typedScoreWarning(entered, result.score, RESULTS_SOURCE_ARTICLE[published.source]))
      setHome(String(result.score.home))
      setAway(String(result.score.away))
      setLastEdited(null)
      setSelecting(null)
      setForfeited(!!result.score.forfeit)
      setPenalty(!!result.score.penalty)
    }
    setSheet({ lineups, sheetUnreachable })
    setReplace(new Set(lineups.filter(replacesByDefault).map((l) => l.teamId)))
    setJoin(new Set())
    setFetched(result)
  }

  const fetchedOnOpen = useRef(false)
  useEffect(() => {
    if (!fetchOnOpen || fetchedOnOpen.current) return
    fetchedOnOpen.current = true
    void fetchPublished()
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pressing « Enregistrer » straight from a field leaves it too, without the
  // field hearing of it: the side typed last decides, as on leaving it.
  const typed = h !== null && a !== null ? { home: h, away: a } : null
  // What the federation published stands, its total short of the division's included.
  const official = !!typed && [fetched.state === 'found' ? fetched.score : null, locked ? score : null]
    .some((s) => s?.home === typed.home && s.away === typed.away)
  const pair = typed && (official || scoreFitsTotal(typed, total)) ? typed : lastEdited ? deduced(lastEdited) : null
  const forfeitSide = forfeitSideOf(pair)
  const fault = faultFields({ forfeit: forfeited ? forfeitSide : null, penalty })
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
    if (imported || !locked) void setGameScore(game.id, result, imported)
    for (const line of lineupsToSave(sheet.lineups, replace)) {
      // The app's setter takes the team first.
      void setGameSelection(line.teamId, game.id, line.playedIds, isWholeSheet(line), line.letters)
    }
    for (const squad of squadsToSave(joining, teams)) {
      updateTeam(squad.teamId, { playerIds: squad.playerIds })
    }
    onClose()
  }

  const md = matchDays.find((m) => m.id === game.matchDayId)
  const rows: { side: 'home' | 'away'; value: string; set: (v: string) => void }[] = [
    { side: 'home', value: home, set: setHome },
    { side: 'away', value: away, set: setAway },
  ]

  return (
    <Sheet onClose={onClose} testID="score-sheet">
      <Text style={selection.title}>Résultat du match</Text>
      {md ? <Text style={styles.subtitle}>Journée {md.number}</Text> : null}

      {/* flexShrink: with the sheet's line-ups the content outgrows the capped
          panel, and « Enregistrer » must stay in it. */}
      <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <View style={styles.rows}>
        {rows.map((row, i) => {
          const id = row.side === 'home' ? game.homeTeamId : game.awayTeamId
          const name = nameOf(id)
          const mine = id === teamId
          return (
            <View key={row.side} style={[styles.row, i > 0 && styles.rowDivider]}>
              <Ionicons
                name={row.side === 'home' ? 'home' : 'paper-plane-outline'}
                size={16}
                color={colors.textSecondary}
              />
              <View style={styles.rowName}>
                <Text style={[styles.club, mine && styles.clubMine]} numberOfLines={2}>{name}</Text>
                <Text style={styles.role}>{row.side === 'home' ? 'Recevant' : 'Visiteur'}</Text>
              </View>
              <TextInput
                ref={row.side === 'away' ? awayRef : undefined}
                style={styles.field}
                value={row.value}
                onChangeText={(t) => {
                  row.set(t.replace(/\D/g, ''))
                  setLastEdited(row.side)
                  setForfeited(false)
                  setPenalty(false)
                  setRefused(false)
                  setSelecting(null)
                }}
                onFocus={() => setSelecting(row.side)}
                onBlur={() => setSelecting((s) => (s === row.side ? null : s))}
                selection={selecting === row.side ? { start: 0, end: row.value.length } : undefined}
                onEndEditing={() => deduce(row.side)}
                onSubmitEditing={() => row.side === 'home' && awayRef.current?.focus()}
                keyboardType="number-pad"
                returnKeyType={row.side === 'home' ? 'next' : 'done'}
                maxLength={2}
                selectTextOnFocus
                autoFocus={row.side === 'home' && !score && !fetchOnOpen}
                editable={!locked}
                accessibilityLabel={`Points de ${name}`}
                testID={`score-${row.side}`}
              />
            </View>
          )
        })}
      </View>

      {forfeitSide ? (
        <TouchableOpacity
          style={styles.forfeit}
          disabled={locked}
          onPress={() => setForfeited((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: forfeited, disabled: locked }}
          testID="score-forfeit"
        >
          <Ionicons
            name={forfeited ? 'checkbox' : 'square-outline'} size={22}
            color={forfeited ? colors.accent : colors.textSecondary}
          />
          <Text style={styles.forfeitTxt}>
            {penalty ? 'Pénalité' : 'Forfait'} de {nameOf(forfeitSide === 'home' ? game.homeTeamId : game.awayTeamId)}
          </Text>
        </TouchableOpacity>
      ) : null}

      {published ? (
        <View style={styles.fftt}>
          <TouchableOpacity
            style={styles.ffttBtn}
            onPress={() => void fetchPublished()}
            disabled={fetched.state === 'loading'}
            accessibilityRole="button"
            testID="score-fftt"
          >
            <Ionicons name="cloud-download-outline" size={18} color={colors.accent} />
            <Text style={styles.ffttTxt}>
              {fetched.state === 'loading' ? 'Recherche du résultat…' : fetchScoreLabel(published.source)}
            </Text>
          </TouchableOpacity>
          {warning ? (
            <View style={styles.warning} accessibilityRole="alert" testID="score-differs">
              <Ionicons name="warning-outline" size={18} color={colors.warningText} />
              <Text style={styles.warningTxt}>{warning}</Text>
            </View>
          ) : null}
          {fetched.state !== 'idle' && fetched.state !== 'loading' ? (
            <Text style={styles.ffttStatus} testID="score-fftt-status">{resultsFetchMessage(fetched, published.source)}</Text>
          ) : null}
          {sheet.sheetUnreachable ? <Text style={styles.ffttStatus}>{SHEET_UNREACHABLE_NOTE}</Text> : null}
          {sheet.lineups.map((line) => {
            const differs = line.status === 'differs'
            const ticked = replace.has(line.teamId)
            return (
              <Fragment key={line.teamId}>
              <View
                style={differs ? styles.lineupDiffers : styles.lineup}
                accessibilityRole={differs ? 'alert' : undefined}
                testID={`score-lineup-${line.teamId}`}
              >
                {sheet.lineups.length > 1 ? <Text style={styles.lineupTeam}>{nameOf(line.teamId)}</Text> : null}
                <Text style={differs ? styles.lineupWarningTxt : styles.ffttStatus}>{sheetLineupMessage(line, playerName)}</Text>
                {lineupReplaceable(line) ? (
                  <TouchableOpacity
                    style={styles.replace}
                    onPress={() => setReplace((prev) => toggled(prev, line.teamId))}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: ticked }}
                    testID={`score-lineup-replace-${line.teamId}`}
                  >
                    <Ionicons name={ticked ? 'checkbox' : 'square-outline'} size={22} color={colors.warningText} />
                    <Text style={styles.replaceTxt}>{REPLACE_LINEUP_LABEL}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <SheetPlayers line={line} teams={teams} nameOf={playerName} join={join} onToggle={(key) => setJoin((prev) => toggled(prev, key))} />
              </Fragment>
            )
          })}
        </View>
      ) : null}

      {refused ? (
        <View style={styles.error} accessibilityRole="alert" testID="score-total-error">
          <Ionicons name="warning-outline" size={18} color="#b91c1c" />
          <Text style={styles.errorTxt}>
            {total !== null
              ? `Une rencontre de cette division se joue en ${total} parties : un score va de 0 à ${total}.`
              : 'Saisissez les points des deux équipes.'}
          </Text>
        </View>
      ) : null}

      {score && !locked ? (
        <TouchableOpacity
          style={styles.clear}
          onPress={() => {
            void setGameScore(game.id, null)
            onClose()
          }}
          accessibilityRole="button"
          testID="score-clear"
        >
          <Text style={styles.clearTxt}>Effacer le résultat</Text>
        </TouchableOpacity>
      ) : null}

      </ScrollView>

      <SelectionActions onCancel={onClose} onSave={save} saveDisabled={h === null && a === null} saveTestID="score-save" />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  disc: { alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  score: {
    fontSize: 17, fontFamily: fonts.bold, color: colors.primary,
    fontVariant: ['tabular-nums'],
  },
  strip: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderWidth: 1, borderRadius: 12, minHeight: 52, paddingLeft: 10, paddingRight: 6,
  },
  scoreLarge: {
    flex: 1, fontSize: 24, fontFamily: fonts.bold, color: colors.primary,
    fontVariant: ['tabular-nums'],
  },
  forfeitTag: { fontSize: 13, color: colors.textSecondary },
  forfeit: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginTop: -6, marginBottom: 6 },
  forfeitTxt: { flex: 1, fontSize: 15, color: colors.textPrimary },
  pencil: { padding: 12 },
  warning: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#FEF3C7', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 6,
  },
  warningTxt: { flex: 1, fontSize: 14, color: colors.warningText },
  pending: { fontSize: 13, fontStyle: 'italic', color: colors.textSecondary },
  enter: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    minHeight: 44, paddingHorizontal: 14, borderRadius: 10,
    borderWidth: 1.5, borderColor: colors.accent, backgroundColor: colors.card,
  },
  enterTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.accent },
  enterLarge: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 52, borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed',
    borderColor: colors.accent, backgroundColor: colors.accentSoft,
  },
  enterLargeTxt: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.accent },
  subtitle: { fontSize: 13, color: colors.textSecondary, marginTop: -4, marginBottom: 12 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  rows: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 14, paddingRight: 10 },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowName: { flex: 1, minWidth: 0 },
  club: { fontSize: 16, fontFamily: fonts.semiBold, color: colors.textPrimary },
  clubMine: { fontFamily: fonts.bold },
  role: { fontSize: 12, color: colors.textSecondary },
  field: {
    width: 72, height: 56, borderRadius: 12, borderWidth: 1.5, borderColor: '#cbd5e1',
    textAlign: 'center', fontSize: 28, fontFamily: fonts.bold, color: colors.primary,
    backgroundColor: colors.card,
    // iOS invents a letter-spacing otherwise (#118).
    letterSpacing: 0,
  },
  error: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#fef2f2', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 12,
  },
  errorTxt: { flex: 1, fontSize: 14, color: '#991b1b' },
  fftt: { marginTop: -4, marginBottom: 12 },
  ffttBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 44 },
  ffttTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.accent },
  ffttStatus: { fontSize: 13, color: colors.textSecondary },
  lineup: { marginTop: 6 },
  lineupDiffers: { backgroundColor: '#FEF3C7', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, marginTop: 8 },
  lineupTeam: { fontSize: 13, fontFamily: fonts.semiBold, color: colors.textPrimary },
  lineupWarningTxt: { fontSize: 14, color: colors.warningText },
  replace: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  replaceTxt: { flex: 1, fontSize: 14, fontFamily: fonts.semiBold, color: colors.warningText },
  players: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, marginTop: 8 },
  playerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12 },
  playerName: { flex: 1, fontSize: 14, color: colors.textPrimary },
  playerPlace: { fontSize: 13, color: colors.textSecondary },
  playerJoin: { fontSize: 13, fontFamily: fonts.semiBold, color: colors.accent },
  playerUnknown: { fontSize: 13, color: colors.warningText },
  fetchLarge: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, marginTop: 4,
  },
  clear: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, marginBottom: 4 },
  clearTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.danger },
})
