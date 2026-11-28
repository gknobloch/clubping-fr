import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'

// Stacked < title > switcher used to page through phases / match-days.
// Shared by the Journées and Équipes screens.
//
// `titleAction` is an icon beside the title, about what the title names —
// « Partager la journée » (#783) sits on the journée it shares rather than on
// a row of its own. A spacer of the same width on the other side keeps the
// title centred between the chevrons.
export interface SwitcherTitleAction {
  icon: React.ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  testID?: string
}

export function Switcher({
  title, subtitle, onPrev, onNext, large, titleAction,
}: {
  title: string; subtitle?: string; onPrev?: () => void; onNext?: () => void; large?: boolean
  titleAction?: SwitcherTitleAction
}) {
  return (
    <View style={[sw.row, large && sw.rowLarge]}>
      <TouchableOpacity onPress={onPrev} disabled={!onPrev} style={sw.btn} hitSlop={8}>
        <Ionicons name="chevron-back" size={large ? 22 : 18} color={onPrev ? colors.textSecondary : colors.border} />
      </TouchableOpacity>
      <View style={sw.center}>
        {titleAction ? (
          <View style={sw.titleRow}>
            <View style={sw.actionSpacer} />
            <Text style={large ? sw.titleLarge : sw.title}>{title}</Text>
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
          <Text style={large ? sw.titleLarge : sw.title}>{title}</Text>
        )}
        {subtitle ? <Text style={sw.subtitle}>{subtitle}</Text> : null}
      </View>
      <TouchableOpacity onPress={onNext} disabled={!onNext} style={sw.btn} hitSlop={8}>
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
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  // 40 pt and a 4 pt slop: the 44 pt target, inside a card ~70 pt tall.
  action: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  actionSpacer: { width: 40 },
  title: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  titleLarge: { fontSize: 16, fontFamily: fonts.bold, color: colors.textPrimary },
  subtitle: { fontSize: 12, color: colors.textSecondary, marginTop: 1 },
})
