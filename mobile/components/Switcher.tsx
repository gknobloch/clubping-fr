import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'

// Stacked < title > switcher used to page through phases / match-days.
// Shared by the Journées and Équipes screens.
//
// `titleAction` is an icon about what the title names — « Partager la
// journée » (#783) sits on the journée it shares rather than on a row of its
// own. It spans the title AND the subtitle, centred on the pair, and the pair
// stays one block centred between the chevrons: a spacer the icon's width on
// the other side balances it. Beside the title line alone it hung off
// « Journée 6 » and left the dates centred on their own, a few points apart.
export interface SwitcherTitleAction {
  icon: React.ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  testID?: string
}

export function Switcher({
  title, subtitle, onPrev, onNext, large, titleAction, prevLabel, nextLabel, testID,
}: {
  title: string; subtitle?: string; onPrev?: () => void; onNext?: () => void; large?: boolean
  titleAction?: SwitcherTitleAction
  /** What the chevrons do, for VoiceOver: « Journée précédente ». */
  prevLabel?: string; nextLabel?: string
  /** Names the chevrons, `…-prev` and `…-next` — the store captures page with it (#893). */
  testID?: string
}) {
  return (
    <View style={[sw.row, large && sw.rowLarge]}>
      <TouchableOpacity testID={testID && `${testID}-prev`} onPress={onPrev} disabled={!onPrev} style={sw.btn} hitSlop={8} accessibilityRole="button" accessibilityLabel={prevLabel}>
        <Ionicons name="chevron-back" size={large ? 22 : 18} color={onPrev ? colors.textSecondary : colors.border} />
      </TouchableOpacity>
      {titleAction ? (
        <View style={sw.actionRow}>
          <View style={sw.actionSpacer} />
          <View style={sw.textBlock}>
            <Text style={large ? sw.titleLarge : sw.title}>{title}</Text>
            {subtitle ? <Text style={sw.subtitle}>{subtitle}</Text> : null}
          </View>
          <TouchableOpacity
            testID={titleAction.testID}
            onPress={titleAction.onPress}
            style={sw.action}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={titleAction.label}
          >
            <Ionicons name={titleAction.icon} size={large ? 20 : 18} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : (
        <View style={sw.center}>
          <Text style={large ? sw.titleLarge : sw.title}>{title}</Text>
          {subtitle ? <Text style={sw.subtitle}>{subtitle}</Text> : null}
        </View>
      )}
      <TouchableOpacity testID={testID && `${testID}-next`} onPress={onNext} disabled={!onNext} style={sw.btn} hitSlop={8} accessibilityRole="button" accessibilityLabel={nextLabel}>
        <Ionicons name="chevron-forward" size={large ? 22 : 18} color={onNext ? colors.textSecondary : colors.border} />
      </TouchableOpacity>
    </View>
  )
}

const sw = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 },
  rowLarge: {
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: 12, paddingHorizontal: 6, paddingVertical: 8,
  },
  btn: { padding: 6 },
  center: { alignItems: 'center', flex: 1 },
  // The middle of the row: [spacer][title over subtitle][icon], the block
  // centred, the icon centred on both lines.
  actionRow: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  textBlock: { alignItems: 'center', flexShrink: 1 },
  // 40 pt and a 4 pt slop: the 44 pt target, inside a card ~70 pt tall.
  action: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  actionSpacer: { width: 40 },
  title: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  titleLarge: { fontSize: 16, fontFamily: fonts.bold, color: colors.textPrimary },
  subtitle: { fontSize: 12, color: colors.textSecondary, marginTop: 1 },
})
