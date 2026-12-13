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
import { fetchFfttResults, ffttResultLines, mayImportPoolResults } from '@shared/lib/ffttResults'
import { gameScoreTotal } from '@shared/lib/gameScore'
import { hasStandings, poolStandings } from '@shared/lib/poolStandings'
import { poolTitle } from '@shared/lib/poolLabel'

type Import =
  | { state: 'idle' | 'loading' | 'unreachable' }
  | { state: 'done'; written: number; kept: number }

/**
 * A poule's standings (#806), computed from the scores we hold — the web's
 * `PoolStandings`, from the same rule (`poolStandings`). Rank, team, points,
 * played and parties; the team on screen stands out. Says how many played
 * fixtures still lack a score, and offers to fetch them from the FFTT to
 * whoever runs a team of the poule (`mayImportPoolResults`).
 *
 * The phone's import fills blanks only: a score the FFTT contradicts is
 * counted and kept, and replacing it is a review — the web's.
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
    setFetch({ state: 'done', written: fresh.length, kept: lines.filter((l) => l.status === 'differs').length })
  }

  const note = standings.missing > 0
    ? `${standings.missing === 1 ? '1 rencontre jouée n’a' : `${standings.missing} rencontres jouées n’ont`} pas encore de résultat : le classement ne ${standings.missing === 1 ? 'la' : 'les'} compte pas.`
    : 'Victoire 3 points, nul 2, défaite 1.'

  const importStatus = fetch.state === 'unreachable'
    ? 'La FFTT ne répond pas. Réessayez plus tard.'
    : fetch.state === 'done'
      ? [
        fetch.written === 0 ? 'Aucun nouveau résultat.'
          : fetch.written === 1 ? '1 résultat importé.' : `${fetch.written} résultats importés.`,
        ...(fetch.kept > 0
          ? [`${fetch.kept === 1 ? '1 résultat saisi autrement que la FFTT, gardé' : `${fetch.kept} résultats saisis autrement que la FFTT, gardés`} — à revoir sur le site.`]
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
})
