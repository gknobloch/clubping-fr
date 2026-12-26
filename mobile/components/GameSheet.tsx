import { View, Text, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { sheetPlayerRanking } from '@shared/lib/poolResults'
import type { PlayedPartie, PlayedSide } from '@shared/lib/ffttGameSheet'

// A played rencontre's sheet as its source prints it (#807, #848): each side's
// players, then who won against whom. Drawn under a rencontre of the poule
// (#865, PoolRounds); the match itself takes the sheet through its header's
// « Récupérer depuis… » (#869). The web draws the same
// (src/components/GameSheet.tsx).

/** One side of a match sheet. */
export function SideList({ side, label, testID }: {
  side: PlayedSide
  label: string
  testID: string
}) {
  return (
    <View style={styles.side} testID={testID}>
      <View style={styles.sideHead}>
        <Text style={styles.team} numberOfLines={1}>{side.teamName}</Text>
        <Text style={styles.meta}>{label}{side.score !== null ? ` · ${side.score}` : ''}</Text>
      </View>
      {side.players.map((p, i) => {
        const ranking = sheetPlayerRanking(p)
        return (
          <View key={`${p.name}-${i}`} style={styles.player}>
            <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
            <Text style={styles.meta}>
              {ranking ? `${ranking} · ` : ''}{p.wins}/{p.singles}
            </Text>
          </View>
        )
      })}
    </View>
  )
}

/**
 * Who won against whom: each game of the sheet, home side first, the winner
 * ticked as well as bold — weight alone is easy to miss. The two names meet
 * in the middle, the tick outside, so a pairing reads at any width. Nothing
 * when the sheet prints no game.
 */
export function PartiesList({ parties, testID }: { parties: PlayedPartie[]; testID: string }) {
  if (parties.length === 0) return null
  return (
    <View testID={testID}>
      <Text style={styles.partiesTitle}>Parties</Text>
      {parties.map((p, i) => {
        const home = p.home.join(' / ') || '—'
        const away = p.away.join(' / ') || '—'
        const winner = p.winner === 'home' ? home : p.winner === 'away' ? away : null
        const tick = <Ionicons name="checkmark" size={13} color={colors.successText} />
        return (
          <View
            key={i}
            style={styles.partie}
            accessible
            accessibilityLabel={`${home} contre ${away}${winner ? `, gagné par ${winner}` : ''}`}
          >
            <View style={[styles.partieSide, styles.partieHome]}>
              {p.winner === 'home' ? tick : null}
              <Text style={[styles.partieName, styles.partieHomeName, p.winner === 'home' && styles.partieWon]}>{home}</Text>
            </View>
            <View style={styles.partieSide}>
              <Text style={[styles.partieName, p.winner === 'away' && styles.partieWon]}>{away}</Text>
              {p.winner === 'away' ? tick : null}
            </View>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  partiesTitle: { fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary, marginBottom: 2, textAlign: 'center' },
  partie: { flexDirection: 'row', gap: 20, paddingVertical: 4 },
  partieSide: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  partieHome: { justifyContent: 'flex-end' },
  partieName: { flexShrink: 1, fontSize: 12, color: colors.textSecondary },
  partieHomeName: { textAlign: 'right' },
  partieWon: { fontFamily: fonts.semiBold, color: colors.textPrimary },
  side: { borderWidth: 1, borderColor: colors.border, borderRadius: 10 },
  sideHead: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8,
    paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  team: { flex: 1, minWidth: 0, fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  player: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  name: { flex: 1, minWidth: 0, fontSize: 14, color: colors.textPrimary },
  meta: { fontSize: 12, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
})
