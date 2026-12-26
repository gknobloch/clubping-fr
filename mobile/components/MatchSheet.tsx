import { useRef, useState } from 'react'
import { formatRankingShort } from '@shared/lib/ranking'
import {
  SHEET_LOCKED_NOTE, placeBestRanked, reservedLine, reservedLineNote, sheetLetters, sheetOrderRefusal, type SheetSide,
} from '@shared/lib/matchSheet'
import {
  ScrollView, StyleSheet, Text, TouchableOpacity, View,
  PanResponder, type PanResponderInstance,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Sheet } from '@/components/Sheet'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'

export interface MatchSheetPlayer {
  id: string
  firstName: string
  lastName: string
  license?: string
  points?: string
}

// Fixed row pitch — the drag maths convert finger travel into slot moves.
const ROW_H = 60

// The "feuille de match" — club identity + the selected line-up with licences
// and phase points, to help fill the official sheet on site. The order and
// the letters are the line-up's (#869): `onChange` saves each drag and each
// change of letters, and is only given to whoever runs the team — anyone else
// reads. An imported line-up (`locked`) has the official sheet's, which nobody
// edits.
// Letters and placement are the federation's (`@shared/lib/matchSheet`, #650):
// at the AGR, four a side, the best ranked holds A or V, and a drag that
// would put anyone else there springs back, saying why.
export function MatchSheet({
  matchup,
  clubName,
  affiliationNumber,
  players,
  side,
  locked = false,
  onChange,
  federationId,
  onClose,
}: {
  matchup: string
  clubName: string
  affiliationNumber: string
  /** In the sheet's order. */
  players: MatchSheetPlayer[]
  /** Whose letters: A… at home, …Z away. */
  side: SheetSide
  /** The official sheet's order and letters, imported. */
  locked?: boolean
  onChange?: (playerIds: string[], side: SheetSide) => void
  /** Whose ranking the values are: « 1731 pts », or « 45 » at the AGR (#646, #735). */
  federationId?: string
  onClose: () => void
}) {
  const editable = !locked && !!onChange
  const byKey = new Map(players.map((p) => [p.id, p]))
  const inOrder = (keys: string[]) => keys.flatMap((k) => byKey.get(k) ?? [])
  const placed = (keys: string[], at: SheetSide) => placeBestRanked(inOrder(keys), federationId, at).map((p) => p.id)
  const ids = players.map((p) => p.id)
  // While a row is being dragged, the order under the finger; otherwise the
  // line-up's own — the official sheet's as it is, its reserved line included.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null)
  const order = dragOrder ?? (locked ? ids : placed(ids, side))
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)

  // The letter follows the row position, so reordering reassigns letters
  // while the set stays top-to-bottom.
  const n = players.length
  const homeSet = sheetLetters(federationId, n, 'home')
  const awaySet = sheetLetters(federationId, n, 'away')
  const activeSet = side === 'home' ? homeSet : awaySet
  const reserved = reservedLine(federationId, n, side)
  const note = reservedLineNote(federationId, n)
  const changeSide = (next: SheetSide) => {
    if (next !== side) onChange?.(placed(order, next), next)
    setRefusal(null)
  }
  // A drop the federation refuses goes back where it started.
  const drop = () => {
    const why = sheetOrderRefusal(inOrder(orderRef.current), federationId, side)
    setRefusal(why)
    if (!why && orderRef.current.join() !== baseOrderRef.current.join()) onChange?.(orderRef.current, side)
    setDragOrder(null)
    setDragKey(null)
  }

  const orderRef = useRef(order)
  orderRef.current = order
  const baseOrderRef = useRef<string[]>([])
  // The responders outlive a render, so they reach the latest `drop` through a ref.
  const dropRef = useRef(drop)
  dropRef.current = drop
  const pansRef = useRef<Record<string, PanResponderInstance>>({})

  function getPan(key: string): PanResponderInstance {
    if (!pansRef.current[key]) {
      pansRef.current[key] = PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          baseOrderRef.current = orderRef.current.slice()
          setDragKey(key)
        },
        onPanResponderMove: (_e, g) => {
          const base = baseOrderRef.current
          const from = base.indexOf(key)
          const to = Math.max(0, Math.min(base.length - 1, from + Math.round(g.dy / ROW_H)))
          const next = base.filter((k) => k !== key)
          next.splice(to, 0, key)
          orderRef.current = next
          setDragOrder(next)
        },
        onPanResponderRelease: () => dropRef.current(),
        onPanResponderTerminate: () => {
          setDragOrder(null)
          setDragKey(null)
        },
      })
    }
    return pansRef.current[key]
  }

  return (
    <Sheet onClose={onClose} maxHeight="88%" testID="match-sheet">
      <ScrollView showsVerticalScrollIndicator={false} scrollEnabled={dragKey === null}>
        <Text style={s.title}>Feuille de match</Text>
        <Text style={s.matchup}>{matchup}</Text>

        <View style={s.divider} />

        <Text style={s.sectionHeading}>Club</Text>
        <View style={s.kvRow}>
          <Text style={s.label}>Nom</Text>
          <Text style={s.value}>{clubName}</Text>
        </View>
        <View style={s.kvRow}>
          <Text style={s.label}>N° club</Text>
          <Text style={s.value}>{affiliationNumber}</Text>
        </View>

        <View style={s.divider} />

        <View style={s.joueursHead}>
          <Text style={[s.sectionHeading, { marginBottom: 0 }]}>Joueurs ({order.length})</Text>
          {n > 0 && (
            <View style={s.toggle}>
              <TouchableOpacity
                style={[s.toggleBtn, side === 'home' ? s.toggleBtnActive : !editable && s.toggleBtnOff]}
                onPress={() => changeSide('home')}
                disabled={!editable}
                accessibilityRole="button"
                accessibilityState={{ selected: side === 'home', disabled: !editable }}
                testID="sheet-letters-home"
              >
                <Text style={[s.toggleTxt, side === 'home' && s.toggleTxtActive]}>{homeSet.join('')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.toggleBtn, side === 'away' ? s.toggleBtnActive : !editable && s.toggleBtnOff]}
                onPress={() => changeSide('away')}
                disabled={!editable}
                accessibilityRole="button"
                accessibilityState={{ selected: side === 'away', disabled: !editable }}
                testID="sheet-letters-away"
              >
                <Text style={[s.toggleTxt, side === 'away' && s.toggleTxtActive]}>{awaySet.join('')}</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
        {order.map((k, i) => {
          const p = byKey.get(k)!
          return (
            <View key={k} style={[s.playerRow, dragKey === k && s.playerRowActive]}>
              {editable && (
                <View style={s.dragHandle} {...getPan(k).panHandlers} testID={`sheet-drag-${k}`}>
                  <Ionicons name="reorder-three-outline" size={24} color={colors.textSecondary} />
                </View>
              )}
              <Text style={[s.letter, i === reserved && s.letterReserved]}>{activeSet[i]}</Text>
              <View style={s.playerName}>
                <Text style={s.firstName} numberOfLines={1}>{p.firstName}</Text>
                <Text style={s.lastName} numberOfLines={1}>{p.lastName}</Text>
              </View>
              <View style={s.playerMeta}>
                <Text style={s.license}>{p.license ?? '—'}</Text>
                <Text style={s.points}>{formatRankingShort(p.points, federationId)}</Text>
              </View>
            </View>
          )
        })}
        {order.length === 0 && <Text style={s.empty}>Aucun joueur sélectionné.</Text>}
        {refusal && <Text style={s.refusal} accessibilityRole="alert">{refusal}</Text>}
        {note && !locked && order.length > 0 && <Text style={s.rule}>{note}</Text>}
        {locked && order.length > 0 && <Text style={s.rule}>{SHEET_LOCKED_NOTE}</Text>}
      </ScrollView>

      <TouchableOpacity testID="match-sheet-close" style={s.closeBtn} onPress={onClose}>
        <Text style={s.closeTxt}>Fermer</Text>
      </TouchableOpacity>
    </Sheet>
  )
}

const s = StyleSheet.create({
  title: { fontSize: 20, fontFamily: fonts.bold, color: colors.textPrimary },
  matchup: { fontSize: 15, color: colors.textSecondary, marginTop: 2 },
  divider: { height: 1, backgroundColor: colors.border, marginVertical: 14 },
  sectionHeading: {
    fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10,
  },
  joueursHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12,
  },
  toggle: {
    flexDirection: 'row', borderWidth: 1, borderColor: colors.border,
    borderRadius: 8, overflow: 'hidden',
  },
  toggleBtn: { paddingHorizontal: 12, paddingVertical: 6 },
  toggleBtnOff: { opacity: 0.4 },
  toggleBtnActive: { backgroundColor: colors.accent },
  toggleTxt: { fontSize: 13, fontFamily: fonts.bold, color: colors.textSecondary, letterSpacing: 1 },
  toggleTxtActive: { color: '#fff' },
  letter: { width: 22, fontSize: 16, fontFamily: fonts.bold, color: colors.accent, textAlign: 'center' },
  letterReserved: { backgroundColor: colors.bg, borderRadius: 4, overflow: 'hidden' },
  refusal: { fontSize: 14, color: colors.danger, marginTop: 12 },
  rule: { fontSize: 13, color: colors.textSecondary, marginTop: 12 },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  label: { fontSize: 15, color: colors.textSecondary },
  value: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.textPrimary, flexShrink: 1, textAlign: 'right' },
  playerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, height: ROW_H,
    borderTopWidth: 1, borderTopColor: colors.border,
  },
  playerRowActive: { backgroundColor: colors.bg },
  dragHandle: { paddingHorizontal: 4, paddingVertical: 8 },
  playerName: { flex: 1 },
  firstName: { fontSize: 14, color: colors.textSecondary },
  lastName: { fontSize: 16, fontFamily: fonts.semiBold, color: colors.textPrimary },
  playerMeta: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  license: { fontSize: 15, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  points: { fontSize: 16, fontFamily: fonts.bold, color: colors.textPrimary, minWidth: 64, textAlign: 'right' },
  empty: { fontSize: 15, color: colors.textSecondary, paddingTop: 8 },
  closeBtn: {
    backgroundColor: colors.bg, borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 20,
  },
  closeTxt: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.textPrimary },
})
