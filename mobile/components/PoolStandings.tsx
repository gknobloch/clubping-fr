import { useMemo, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { getTeamName } from '@/utils/roles'
import { todayIso } from '@/utils/weeks'
import { fetchTextFromBrowser } from '@shared/lib/ffttClient'
import { fetchFfttResults, ffttResultLines, mayImportPoolResults, type FfttResultLine } from '@shared/lib/ffttResults'
import { formatScore, gameScoreTotal } from '@shared/lib/gameScore'
import { hasStandings, poolStandings } from '@shared/lib/poolStandings'
import { poolTitle } from '@shared/lib/poolLabel'
import type { Game } from '@shared/types'

type Import =
  | { state: 'idle' | 'loading' | 'unreachable' }
  | {
    state: 'done'
    written: number
    /** Scores entered otherwise than the FFTT's, shown until replaced. */
    differs: FfttResultLine<Game>[]
    replaced: number
  }

/**
 * A poule's standings (#806), computed from the scores we hold — the web's
 * `PoolStandings`, from the same rule (`poolStandings`). Rank, team, points,
 * played and parties; the team on screen stands out. Says how many played
 * fixtures still lack a score, and offers to fetch them from the FFTT to
 * whoever runs a team of the poule (`mayImportPoolResults`).
 *
 * A blank fills; a score entered otherwise is shown — ours struck through,
 * the FFTT's beside it — and replaced only when asked (#812), the web
 * review's rule: one « Les remplacer par le score de la FFTT » for them all.
 */
export function PoolStandings({ groupId, highlightTeamId, heading, style }: {
  groupId: string
  highlightTeamId?: string
  /** Replaces « Classement · Poule N » — Journées names the team the poule is listed for. */
  heading?: string
  style?: StyleProp<ViewStyle>
}) {
  const { user } = useAuth()
  const { groups, divisions, competitions, matchDays, games, teams, clubs, setGameScore } = useAppData()
  const [fetch, setFetch] = useState<Import>({ state: 'idle' })
  const group = groups.find((g) => g.id === groupId)
  const standings = useMemo(
    () => poolStandings(groupId, { groups, matchDays, games }, todayIso()),
    [groupId, groups, matchDays, games],
  )
  if (!group || !hasStandings(group, { divisions, competitions }) || standings.rows.length === 0) return null

  const mayImport = mayImportPoolResults(user, group, { teams, divisions, competitions })
  const nameOf = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : '?'
  }

  const importResults = async () => {
    setFetch({ state: 'loading' })
    const results = await fetchFfttResults([groupId], { groups, divisions, matchDays, games, teams, clubs }, fetchTextFromBrowser)
    if (!results) return setFetch({ state: 'unreachable' })
    const lines = ffttResultLines(results, games, (g) => gameScoreTotal(g, { matchDays, groups, divisions }))
    const fresh = lines.filter((l) => l.status === 'new')
    for (const line of fresh) void setGameScore(line.game.id, line.score)
    setFetch({ state: 'done', written: fresh.length, differs: lines.filter((l) => l.status === 'differs'), replaced: 0 })
  }

  const replaceDiffering = () => {
    if (fetch.state !== 'done') return
    for (const line of fetch.differs) void setGameScore(line.game.id, line.score)
    setFetch({ ...fetch, differs: [], replaced: fetch.replaced + fetch.differs.length })
  }

  const fixtureOf = (game: Game) => `${nameOf(game.homeTeamId)} – ${nameOf(game.awayTeamId)}`

  const note = standings.missing > 0
    ? `${standings.missing === 1 ? '1 rencontre jouée n’a' : `${standings.missing} rencontres jouées n’ont`} pas encore de résultat : le classement ne ${standings.missing === 1 ? 'la' : 'les'} compte pas.`
    : 'Victoire 3 points, nul 2, défaite 1.'

  const importStatus = fetch.state === 'unreachable'
    ? 'La FFTT ne répond pas. Réessayez plus tard.'
    : fetch.state === 'done'
      ? [
        fetch.written === 0 ? 'Aucun nouveau résultat.'
          : fetch.written === 1 ? '1 résultat importé.' : `${fetch.written} résultats importés.`,
        ...(fetch.replaced > 0
          ? [fetch.replaced === 1 ? '1 résultat remplacé par celui de la FFTT.' : `${fetch.replaced} résultats remplacés par ceux de la FFTT.`]
          : []),
      ].join(' ')
      : null

  return (
    <View style={[styles.card, style]} testID="pool-standings">
      <Text style={styles.title}>{heading ?? `Classement · ${poolTitle(group, { divisions, competitions })}`}</Text>
      <View style={[styles.row, styles.head]}>
        <Text style={[styles.rank, styles.headTxt]}>Rg</Text>
        <Text style={[styles.team, styles.headTxt]}>Équipe</Text>
        <Text style={[styles.num, styles.headTxt]}>Pts</Text>
        <Text style={[styles.num, styles.headTxt]}>J</Text>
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
            ].join(', ')}
          >
            <Text style={[styles.rank, styles.cell]}>{shared ? '' : row.rank}</Text>
            <Text style={[styles.team, styles.cell, own && styles.ownTxt]} numberOfLines={1}>{nameOf(row.teamId)}</Text>
            <Text style={[styles.num, styles.cell, styles.points]}>{row.points}</Text>
            <Text style={[styles.num, styles.cell]}>{row.played}</Text>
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
              {fetch.state === 'loading' ? 'Lecture des résultats…' : 'Récupérer les résultats FFTT'}
            </Text>
          </TouchableOpacity>
          {importStatus ? (
            <Text style={styles.importStatus} testID="pool-standings-import-status">{importStatus}</Text>
          ) : null}
          {fetch.state === 'done' && fetch.differs.length > 0 ? (
            <View style={styles.differs} testID="pool-standings-differs">
              <Text style={styles.differsTitle}>
                {fetch.differs.length === 1
                  ? '1 résultat saisi autrement que la FFTT'
                  : `${fetch.differs.length} résultats saisis autrement que la FFTT`}
              </Text>
              {fetch.differs.map((line) => (
                <View
                  key={line.game.id}
                  style={styles.differsRow}
                  testID={`pool-standings-differs-${line.game.id}`}
                  accessible
                  accessibilityLabel={`${fixtureOf(line.game)} : ${line.stored ? formatScore(line.stored) : '—'} enregistré, ${formatScore(line.score)} à la FFTT`}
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
                <Text style={styles.importTxt}>Les remplacer par le score de la FFTT</Text>
              </TouchableOpacity>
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
})
