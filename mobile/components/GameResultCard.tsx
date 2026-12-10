import { useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import {
  formatScore, gameScore, outcomeFor, parseScoreField, type GameOutcome,
} from '@shared/lib/gameScore'
import type { Game } from '@shared/types'

/** The V / N / D disc, as the results flyer draws it (#793). */
export const OUTCOME_COLORS: Record<GameOutcome, string> = { V: '#15803d', N: '#b45309', D: '#b91c1c' }
const OUTCOME_LABELS: Record<GameOutcome, string> = { V: 'Victoire', N: 'Match nul', D: 'Défaite' }

export function OutcomeBadge({ outcome }: { outcome: GameOutcome }) {
  return (
    <View
      style={[styles.badge, { backgroundColor: OUTCOME_COLORS[outcome] }]}
      accessible
      accessibilityLabel={OUTCOME_LABELS[outcome]}
    >
      <Text style={styles.badgeTxt}>{outcome}</Text>
    </View>
  )
}

/**
 * A match's result (#793) on the match screen, from `side`: the score and
 * V / N / D for everyone, and the two fields to enter, change or clear it for
 * whoever runs either team — the caller decides that (`mayEnterScore`).
 *
 * Nothing before the day of the match unless a score is already there.
 */
export function GameResultCard({
  game, side, homeName, awayName, canEdit, played, onSave,
}: {
  game: Game
  side: 'home' | 'away'
  homeName: string
  awayName: string
  canEdit: boolean
  played: boolean
  onSave: (score: { home: number; away: number } | null) => void
}) {
  const score = gameScore(game)
  const [editing, setEditing] = useState(false)
  const [home, setHome] = useState('')
  const [away, setAway] = useState('')

  if (!score && !(canEdit && played)) return null

  const showForm = canEdit && (editing || !score)
  const h = parseScoreField(home)
  const a = parseScoreField(away)
  const valid = h !== null && a !== null

  const startEditing = () => {
    setHome(score ? String(score.home) : '')
    setAway(score ? String(score.away) : '')
    setEditing(true)
  }

  return (
    <View style={styles.card} testID="game-result">
      <Text style={styles.title}>Résultat</Text>
      {showForm ? (
        <>
          <View style={styles.row}>
            <Text style={[styles.name, styles.nameHome]} numberOfLines={2}>{homeName}</Text>
            <TextInput
              style={styles.field}
              value={home}
              onChangeText={(t) => setHome(t.replace(/\D/g, ''))}
              keyboardType="number-pad"
              maxLength={2}
              accessibilityLabel={`Points de ${homeName}`}
              testID="score-home"
            />
            <Text style={styles.dash}>–</Text>
            <TextInput
              style={styles.field}
              value={away}
              onChangeText={(t) => setAway(t.replace(/\D/g, ''))}
              keyboardType="number-pad"
              maxLength={2}
              accessibilityLabel={`Points de ${awayName}`}
              testID="score-away"
            />
            <Text style={styles.name} numberOfLines={2}>{awayName}</Text>
          </View>
          <View style={styles.actions}>
            {score && (
              <TouchableOpacity
                style={styles.textBtn}
                onPress={() => { onSave(null); setHome(''); setAway(''); setEditing(false) }}
                accessibilityRole="button"
              >
                <Text style={[styles.textBtnTxt, { color: colors.danger }]}>Effacer</Text>
              </TouchableOpacity>
            )}
            {editing && (
              <TouchableOpacity style={styles.textBtn} onPress={() => setEditing(false)} accessibilityRole="button">
                <Text style={styles.textBtnTxt}>Annuler</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.saveBtn, !valid && styles.saveBtnOff]}
              disabled={!valid}
              onPress={() => {
                if (h === null || a === null) return
                onSave({ home: h, away: a })
                setEditing(false)
              }}
              accessibilityRole="button"
              accessibilityState={{ disabled: !valid }}
            >
              <Text style={styles.saveTxt}>Enregistrer</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : score ? (
        <View style={styles.row}>
          <Text style={[styles.name, styles.nameHome, side === 'home' && styles.own]} numberOfLines={2}>
            {homeName}
          </Text>
          <Text style={styles.score}>{formatScore(score)}</Text>
          <Text style={[styles.name, side === 'away' && styles.own]} numberOfLines={2}>{awayName}</Text>
          <OutcomeBadge outcome={outcomeFor(score, side)} />
          {canEdit && (
            <TouchableOpacity style={styles.textBtn} onPress={startEditing} accessibilityRole="button">
              <Text style={[styles.textBtnTxt, { color: colors.accent }]}>Modifier</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10,
  },
  title: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 14, fontFamily: fonts.regular, color: colors.textSecondary },
  nameHome: { textAlign: 'right' },
  own: { fontFamily: fonts.semiBold, color: colors.textPrimary },
  score: { fontSize: 22, fontFamily: fonts.bold, color: colors.primary },
  dash: { fontSize: 18, color: colors.textSecondary },
  field: {
    width: 56, height: 44, borderRadius: 8, borderWidth: 1, borderColor: '#cbd5e1',
    textAlign: 'center', fontSize: 20, fontFamily: fonts.semiBold, color: colors.primary,
    // iOS invents a letter-spacing otherwise (#118).
    letterSpacing: 0,
  },
  badge: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  badgeTxt: { color: '#ffffff', fontSize: 12, fontFamily: fonts.bold },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 4 },
  textBtn: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  textBtnTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textSecondary },
  saveBtn: {
    minHeight: 44, paddingHorizontal: 16, borderRadius: 10,
    backgroundColor: colors.accent, justifyContent: 'center',
  },
  saveBtnOff: { opacity: 0.4 },
  saveTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: '#ffffff' },
})
