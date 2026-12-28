import { useMemo, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { STANDINGS_RECORD_MIN_WIDTH } from '@/constants/layout'
import { fonts } from '@/constants/typography'
import { getTeamName } from '@/utils/roles'
import { todayIso } from '@/utils/weeks'
import { RESULTS_FETCHERS } from '@/utils/poolResultsFetchers'
import {
  RESULTS_SOURCE_ARTICLE, RESULTS_SOURCE_NAME, fetchPoolSheetLineups, fetchPublishedPoolResults, mayImportPoolResults, missingGameLines,
  poolResultLines, resultsSourceOf, resultsSourceSubject, resultsToConfirm, type PoolResultLine,
} from '@shared/lib/poolResults'
import { formatScore, gameScoreTotal } from '@shared/lib/gameScore'
import { firstLegOf, poolStandings, standingsFederationOf, standingsNote } from '@shared/lib/poolStandings'
import { poolTitle } from '@shared/lib/poolLabel'
import { isWholeSheet, sheetLineupsToConfirm, type SheetLineupLine } from '@shared/lib/ffttGameSheet'
import { mayManageTeam } from '@shared/lib/teamAuthority'
import { viewerInPhase } from '@shared/lib/adminScope'
import {
  SQUAD_CANDIDATES_NOTE, SQUAD_CANDIDATES_TITLE, addPlayersLabel, playersAddedSentence, regularKeys,
  squadCandidateLabel, squadCandidates, squadRowKey, squadsToSave, type SquadCandidate,
} from '@shared/lib/squadSuggestions'
import type { Game } from '@shared/types'

type Import =
  | { state: 'idle' | 'unreachable' }
  | { state: 'loading'; step: 'results' | 'sheets' }
  | {
    state: 'done'
    written: number
    /** Rencontres added to the calendar (#840); null when their write failed. */
    created: number | null
    /** Scores entered otherwise than the source's, shown until replaced. */
    differs: PoolResultLine<Game>[]
    replaced: number
    /** Empty line-ups filled from the sheets — the FFTT's (#844), the AGR's (#846). */
    lineupsFilled: number
    /** Line-ups that name others than the sheet, shown until replaced. */
    lineupDiffers: SheetLineupLine[]
    lineupsReplaced: number
    /** Who played and is in no team (#852), shown until added. */
    candidates: SquadCandidate[]
    joined: number
    /** Names on the sheets read that no member of the club answers to. */
    unknownNames: number
    /** Sheets dafunker did not answer for. */
    sheetsUnreachable: number
  }

/**
 * A poule's standings (#806), computed from the scores we hold — the web's
 * `PoolStandings`, from the same rule (`poolStandings`). Rank, team, points,
 * played and parties; the team on screen stands out, and the poule's
 * federation counts (#831). V / N / D join them once the card is wide enough
 * (`STANDINGS_RECORD_MIN_WIDTH`) — a phone turned sideways, a tablet. Says how many played fixtures still lack a score,
 * and offers to fetch them from their source — the FFTT, the AGR's
 * — to whoever runs a team of the poule (`mayImportPoolResults`).
 *
 * A blank fills; a score entered otherwise is shown — ours struck through,
 * the source's beside it — and replaced only when asked (#812), the web
 * review's rule: one « Les remplacer par le score de la FFTT » for them all.
 *
 * A rencontre the source publishes and we do not hold — a calendar imported
 * for one team (#287) — is added with its score (#840), and said.
 *
 * And who played: the sheet (FFTT #844, AGR #846) of each played rencontre of a team
 * the viewer runs fills its line-up when empty; a line-up naming others is
 * shown, and replaced only when asked — the scores' rule again.
 *
 * Whoever played and is in no team of the phase is offered to the one they
 * played for (#852), ticked from three matches on; added only on the button.
 */
export function PoolStandings({ groupId, highlightTeamId, heading, style }: {
  groupId: string
  highlightTeamId?: string
  /** Replaces « Classement · Poule N » — Journées names the team the poule is listed for. */
  heading?: string
  style?: StyleProp<ViewStyle>
}) {
  const { user } = useAuth()
  const {
    groups, divisions, competitions, phases, matchDays, games, teams, clubs, players, gameSelections,
    setGameScore, createPublishedGames, setGameSelection, updateTeam,
  } = useAppData()
  const [fetch, setFetch] = useState<Import>({ state: 'idle' })
  const [join, setJoin] = useState<ReadonlySet<string>>(new Set())
  const [width, setWidth] = useState(0)
  const showRecord = width >= STANDINGS_RECORD_MIN_WIDTH
  const group = groups.find((g) => g.id === groupId)
  const federation = standingsFederationOf(group, { divisions, competitions })
  // A return leg goes on from phase 1 (#852).
  const firstLeg = useMemo(
    () => firstLegOf(groupId, { groups, divisions, competitions, phases, teams }),
    [groupId, groups, divisions, competitions, phases, teams],
  )
  const standings = useMemo(
    () => poolStandings(groupId, { groups, matchDays, games }, todayIso(), federation ?? undefined, firstLeg),
    [groupId, groups, matchDays, games, federation, firstLeg],
  )
  if (!group || !federation || standings.rows.length === 0) return null

  const source = resultsSourceOf(group, { divisions, competitions })
  const mayImport = !!source && mayImportPoolResults(user, group, { teams, divisions, competitions })
  // Its phase-1 results too, which these standings count.
  const firstGroup = groups.find((g) => g.id === firstLeg?.groupId)
  const importIds = [
    ...(firstGroup && mayImportPoolResults(user, firstGroup, { teams, divisions, competitions }) ? [firstGroup.id] : []), groupId,
  ]
  const who = source ? RESULTS_SOURCE_ARTICLE[source] : ''
  // Only where there is one: a column of zeros on every other poule says nothing.
  const showForfeits = standings.rows.some((row) => row.forfeits > 0)
  const nameOf = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : '?'
  }

  const importResults = async () => {
    setFetch({ state: 'loading', step: 'results' })
    const published = await fetchPublishedPoolResults(
      importIds, { groups, divisions, competitions, matchDays, games, teams, clubs }, RESULTS_FETCHERS)
    if (!published) return setFetch({ state: 'unreachable' })
    const lines = poolResultLines(published.results, games, (g) => gameScoreTotal(g, { matchDays, groups, divisions }))
    const fresh = lines.filter((l) => l.status === 'new')
    // What the source confirms is written again too: imported, it is locked (#866).
    for (const line of [...fresh, ...resultsToConfirm(lines)]) void setGameScore(line.game.id, line.score, true)
    const missing = missingGameLines(published.missing, { matchDays, groups, divisions })
    const created = missing.length ? await createPublishedGames(missing) : 0
    // Only the viewer's own club's teams: a line-up across the table is that club's.
    const manages = (teamId: string) => {
      const team = teams.find((t) => t.id === teamId)
      return !!user && !!team && !team.isArchived && team.clubId === user.clubId && mayManageTeam(viewerInPhase(user, team.phaseId, phases), team)
    }
    if (published.ffttFixtures.length || published.agrFixtures.length) setFetch({ state: 'loading', step: 'sheets' })
    const sheets = await fetchPoolSheetLineups(
      published, { groups, divisions, matchDays, games, teams, clubs, players, gameSelections }, manages, RESULTS_FETCHERS)
    const filled = sheets.lines.filter((l) => l.status === 'new')
    for (const line of [...filled, ...sheetLineupsToConfirm(sheets.lines)]) {
      void setGameSelection(line.teamId, line.gameId, line.playedIds, isWholeSheet(line), line.letters)
    }
    const candidates = squadCandidates(sheets.lines, teams)
    setJoin(regularKeys(candidates))
    setFetch({
      state: 'done', written: fresh.length, created,
      differs: lines.filter((l) => l.status === 'differs'), replaced: 0,
      lineupsFilled: filled.length,
      lineupDiffers: sheets.lines.filter((l) => l.status === 'differs'),
      lineupsReplaced: 0,
      candidates, joined: 0,
      unknownNames: sheets.lines.filter((l) => l.status !== 'same').reduce((n, l) => n + l.unknown.length, 0),
      sheetsUnreachable: sheets.unreachable,
    })
  }

  const replaceDifferingLineups = () => {
    if (fetch.state !== 'done') return
    for (const line of fetch.lineupDiffers) {
      void setGameSelection(line.teamId, line.gameId, line.playedIds, isWholeSheet(line), line.letters)
    }
    setFetch({ ...fetch, lineupDiffers: [], lineupsReplaced: fetch.lineupsReplaced + fetch.lineupDiffers.length })
  }

  const joining = fetch.state === 'done' ? fetch.candidates.filter((c) => join.has(squadRowKey(c))) : []
  const addToSquads = () => {
    if (fetch.state !== 'done') return
    for (const squad of squadsToSave(joining, teams)) updateTeam(squad.teamId, { playerIds: squad.playerIds })
    setFetch({
      ...fetch,
      candidates: fetch.candidates.filter((c) => !joining.includes(c)),
      joined: fetch.joined + joining.length,
    })
    setJoin(new Set())
  }
  const toggleJoin = (key: string) => setJoin((prev) => {
    const next = new Set(prev)
    if (!next.delete(key)) next.add(key)
    return next
  })

  const playerName = (id: string) => {
    const p = players.find((x) => x.id === id)
    return p ? `${p.firstName} ${p.lastName}` : '?'
  }
  const lineupFixture = (line: SheetLineupLine) => {
    const game = games.find((g) => g.id === line.gameId)
    const round = matchDays.find((m) => m.id === game?.matchDayId)?.number
    return `${round !== undefined ? `J${round} · ` : ''}${game ? fixtureOf(game) : '?'}`
  }

  const replaceDiffering = () => {
    if (fetch.state !== 'done') return
    for (const line of fetch.differs) void setGameScore(line.game.id, line.score, true)
    setFetch({ ...fetch, differs: [], replaced: fetch.replaced + fetch.differs.length })
  }

  const fixtureOf = (game: Game) => `${nameOf(game.homeTeamId)} – ${nameOf(game.awayTeamId)}`

  const note = standingsNote(standings.missing, federation, firstLeg)

  const importStatus = fetch.state === 'unreachable'
    ? `${source ? resultsSourceSubject(source) : ''} ne répond pas. Réessayez plus tard.`
    : fetch.state === 'done'
      ? [
        ...(fetch.written > 0 || (!fetch.created && !fetch.lineupsFilled)
          ? [fetch.written === 0 ? 'Aucun nouveau résultat.'
            : fetch.written === 1 ? '1 résultat importé.' : `${fetch.written} résultats importés.`]
          : []),
        ...(fetch.created === null
          ? ['Les rencontres absentes du calendrier n’ont pas pu être ajoutées.']
          : fetch.created > 0
            ? [fetch.created === 1
              ? '1 rencontre absente du calendrier ajoutée.'
              : `${fetch.created} rencontres absentes du calendrier ajoutées.`]
            : []),
        ...(fetch.replaced > 0
          ? [fetch.replaced === 1 ? `1 résultat remplacé par celui de ${who}.` : `${fetch.replaced} résultats remplacés par ceux de ${who}.`]
          : []),
        ...(fetch.lineupsFilled > 0
          ? [fetch.lineupsFilled === 1
            ? '1 composition remplie d’après la feuille de match.'
            : `${fetch.lineupsFilled} compositions remplies d’après les feuilles de match.`]
          : []),
        ...(fetch.lineupsReplaced > 0
          ? [fetch.lineupsReplaced === 1
            ? '1 composition remplacée par la feuille de match.'
            : `${fetch.lineupsReplaced} compositions remplacées par les feuilles de match.`]
          : []),
        ...(fetch.joined > 0 ? [playersAddedSentence(fetch.joined)] : []),
        ...(fetch.unknownNames > 0
          ? [fetch.unknownNames === 1
            ? '1 nom des feuilles n’est pas reconnu au club : à compléter sur l’écran du match.'
            : `${fetch.unknownNames} noms des feuilles ne sont pas reconnus au club : à compléter sur l’écran du match.`]
          : []),
        ...(fetch.sheetsUnreachable > 0
          ? [fetch.sheetsUnreachable === 1
            ? '1 feuille de match n’a pas pu être lue.'
            : `${fetch.sheetsUnreachable} feuilles de match n’ont pas pu être lues.`]
          : []),
      ].join(' ')
      : null

  return (
    <View
      style={[styles.card, style]}
      testID="pool-standings"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <Text style={styles.title}>{heading ?? `Classement · ${poolTitle(group, { divisions, competitions })}`}</Text>
      <View style={[styles.row, styles.head]}>
        <Text style={[styles.rank, styles.headTxt]}>Rg</Text>
        <Text style={[styles.team, styles.headTxt]}>Équipe</Text>
        <Text style={[styles.num, styles.headTxt]}>Pts</Text>
        <Text style={[styles.num, styles.headTxt]}>J</Text>
        {showRecord ? (
          <>
            <Text style={[styles.num, styles.headTxt]} testID="pool-standings-head-won">V</Text>
            <Text style={[styles.num, styles.headTxt]}>N</Text>
            <Text style={[styles.num, styles.headTxt]}>D</Text>
            {showForfeits ? <Text style={[styles.num, styles.headTxt]} testID="pool-standings-head-forfeits">F/P</Text> : null}
          </>
        ) : null}
        <Text style={[styles.parties, styles.headTxt]}>Parties</Text>
      </View>
      {standings.rows.map((row, i) => {
        const own = row.teamId === highlightTeamId
        const shared = standings.rows[i - 1]?.rank === row.rank
        return (
          <View
            key={row.teamId}
            style={[styles.row, own && styles.ownRow]}
            testID={`standing-${row.teamId}`}
            accessibilityLabel={[
              `${row.rank === 1 ? '1er' : `${row.rank}e`}, ${nameOf(row.teamId)}`,
              count(row.points, 'point'), count(row.played, 'joué'),
              count(row.won, 'victoire'), count(row.drawn, 'nul'), count(row.lost, 'défaite'),
              ...(row.forfeits > 0 ? [`dont ${row.forfeits} par forfait ou pénalité`] : []),
            ].join(', ')}
          >
            <Text style={[styles.rank, styles.cell]}>{shared ? '' : row.rank}</Text>
            <Text style={[styles.team, styles.cell, own && styles.ownTxt]} numberOfLines={1}>{nameOf(row.teamId)}</Text>
            <Text style={[styles.num, styles.cell, styles.points]}>{row.points}</Text>
            <Text style={[styles.num, styles.cell]}>{row.played}</Text>
            {showRecord ? (
              <>
                <Text style={[styles.num, styles.cell]}>{row.won}</Text>
                <Text style={[styles.num, styles.cell]}>{row.drawn}</Text>
                <Text style={[styles.num, styles.cell]}>{row.lost}</Text>
                {showForfeits ? <Text style={[styles.num, styles.cell]}>{row.forfeits}</Text> : null}
              </>
            ) : null}
            <Text style={[styles.parties, styles.cell]}>{row.partiesFor}–{row.partiesAgainst}</Text>
          </View>
        )
      })}
      <Text style={styles.note} testID="pool-standings-note">{note}</Text>
      {mayImport ? (
        <View style={styles.import}>
          <TouchableOpacity
            style={styles.importBtn}
            onPress={() => void importResults()}
            disabled={fetch.state === 'loading'}
            accessibilityRole="button"
            testID="pool-standings-import"
          >
            <Ionicons name="cloud-download-outline" size={18} color={colors.accent} />
            <Text style={styles.importTxt}>
              {fetch.state === 'loading'
                ? fetch.step === 'results' ? 'Lecture des résultats…' : 'Lecture des feuilles de match…'
                : `Récupérer les résultats ${source ? RESULTS_SOURCE_NAME[source] : ''}`}
            </Text>
          </TouchableOpacity>
          {importStatus ? (
            <Text style={styles.importStatus} testID="pool-standings-import-status">{importStatus}</Text>
          ) : null}
          {fetch.state === 'done' && fetch.differs.length > 0 ? (
            <View style={styles.differs} testID="pool-standings-differs">
              <Text style={styles.differsTitle}>
                {fetch.differs.length === 1
                  ? `1 résultat saisi autrement que ${who}`
                  : `${fetch.differs.length} résultats saisis autrement que ${who}`}
              </Text>
              {fetch.differs.map((line) => (
                <View
                  key={line.game.id}
                  style={styles.differsRow}
                  testID={`pool-standings-differs-${line.game.id}`}
                  accessible
                  accessibilityLabel={`${fixtureOf(line.game)} : ${line.stored ? formatScore(line.stored) : '—'} enregistré, ${formatScore(line.score)} à ${who}`}
                >
                  <Text style={styles.differsFixture} numberOfLines={2}>{fixtureOf(line.game)}</Text>
                  {line.stored ? <Text style={styles.differsStored}>{formatScore(line.stored)}</Text> : null}
                  <Text style={styles.differsScore}>{formatScore(line.score)}</Text>
                </View>
              ))}
              <TouchableOpacity
                style={styles.importBtn}
                onPress={replaceDiffering}
                accessibilityRole="button"
                testID="pool-standings-replace"
              >
                <Ionicons name="swap-horizontal-outline" size={18} color={colors.accent} />
                <Text style={styles.importTxt}>Les remplacer par le score de {who}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {fetch.state === 'done' && fetch.lineupDiffers.length > 0 ? (
            <View style={styles.differs} testID="pool-standings-lineup-differs">
              <Text style={styles.differsTitle}>
                {fetch.lineupDiffers.length === 1
                  ? '1 composition différente de la feuille de match'
                  : `${fetch.lineupDiffers.length} compositions différentes des feuilles de match`}
              </Text>
              {fetch.lineupDiffers.map((line) => (
                <View
                  key={`${line.gameId}:${line.teamId}`}
                  style={styles.lineupRow}
                  testID={`pool-standings-lineup-differs-${line.gameId}`}
                  accessible
                  accessibilityLabel={`${lineupFixture(line)} : composition ${line.current.map(playerName).join(', ')}, feuille ${line.playedIds.map(playerName).join(', ')}`}
                >
                  <Text style={styles.lineupFixture}>{lineupFixture(line)}</Text>
                  <Text style={styles.lineupStored}>{line.current.map(playerName).join(', ')}</Text>
                  <Text style={styles.lineupPlayed}>{line.playedIds.map(playerName).join(', ')}</Text>
                </View>
              ))}
              <TouchableOpacity
                style={styles.importBtn}
                onPress={replaceDifferingLineups}
                accessibilityRole="button"
                testID="pool-standings-replace-lineups"
              >
                <Ionicons name="swap-horizontal-outline" size={18} color={colors.accent} />
                <Text style={styles.importTxt}>Les remplacer par les feuilles de match</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {fetch.state === 'done' && fetch.candidates.length > 0 ? (
            <View style={styles.differs} testID="pool-standings-candidates">
              <Text style={styles.differsTitle}>{SQUAD_CANDIDATES_TITLE}</Text>
              <Text style={styles.candidateNote}>{SQUAD_CANDIDATES_NOTE}</Text>
              {fetch.candidates.map((c) => {
                const key = squadRowKey(c)
                const ticked = join.has(key)
                return (
                  <TouchableOpacity
                    key={key}
                    style={styles.candidateRow}
                    onPress={() => toggleJoin(key)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: ticked }}
                    accessibilityLabel={`${playerName(c.playerId)}, ${squadCandidateLabel(c, teams)}`}
                    testID={`pool-standings-candidate-${c.playerId}`}
                  >
                    <View style={styles.team}>
                      <Text style={styles.lineupPlayed} numberOfLines={1}>{playerName(c.playerId)}</Text>
                      <Text style={styles.candidateNote}>{squadCandidateLabel(c, teams)}</Text>
                    </View>
                    <Ionicons name={ticked ? 'checkbox' : 'square-outline'} size={22} color={colors.accent} />
                  </TouchableOpacity>
                )
              })}
              {joining.length > 0 ? (
                <TouchableOpacity
                  style={styles.importBtn}
                  onPress={addToSquads}
                  accessibilityRole="button"
                  testID="pool-standings-add-players"
                >
                  <Ionicons name="person-add-outline" size={18} color={colors.accent} />
                  <Text style={styles.importTxt}>{addPlayersLabel(joining.length)}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

/** « 0 point », « 1 point », « 2 points » — French counts 0 and 1 as singular. */
function count(n: number, word: string): string {
  return `${n} ${word}${n >= 2 ? 's' : ''}`
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card, marginHorizontal: 16, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, paddingVertical: 14,
  },
  title: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5, paddingHorizontal: 16, marginBottom: 6,
  },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 7, gap: 6 },
  head: { borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 4 },
  headTxt: { fontSize: 11, color: colors.textSecondary, fontFamily: fonts.medium },
  ownRow: { backgroundColor: colors.accentSoft },
  cell: { fontSize: 14, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  ownTxt: { fontFamily: fonts.semiBold },
  rank: { width: 22, textAlign: 'right', color: colors.textSecondary },
  team: { flex: 1, minWidth: 0 },
  num: { width: 28, textAlign: 'right' },
  points: { fontFamily: fonts.semiBold },
  parties: { width: 52, textAlign: 'right' },
  note: { fontSize: 12, color: colors.textSecondary, paddingHorizontal: 16, paddingTop: 8 },
  import: { paddingHorizontal: 16, paddingTop: 4, gap: 4 },
  importBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 44 },
  importTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.accent },
  importStatus: { fontSize: 13, color: colors.textPrimary },
  differs: { gap: 4, paddingTop: 6 },
  differsTitle: { fontSize: 13, fontFamily: fonts.semiBold, color: colors.textPrimary },
  differsRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  differsFixture: { flex: 1, minWidth: 0, fontSize: 13, color: colors.textPrimary },
  differsStored: {
    fontSize: 13, color: colors.textSecondary, textDecorationLine: 'line-through', fontVariant: ['tabular-nums'],
  },
  differsScore: { fontSize: 13, fontFamily: fonts.semiBold, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  lineupRow: { gap: 2, paddingVertical: 2 },
  lineupFixture: { fontSize: 13, color: colors.textPrimary },
  lineupStored: { fontSize: 13, color: colors.textSecondary, textDecorationLine: 'line-through' },
  candidateNote: { fontSize: 13, color: colors.textSecondary },
  candidateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  lineupPlayed: { fontSize: 13, fontFamily: fonts.semiBold, color: colors.textPrimary },
})
