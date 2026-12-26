import { View, Text, StyleSheet } from 'react-native'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'

/** «On the line-up»: the red check in front of a name, and in the phase planning. */
export function LineupCheck({ size = 18 }: { size?: number }) {
  return (
    <View style={[s.badge, { width: size, height: size, borderRadius: size / 2 }]}>
      {/* Fixed to its circle, whatever the phone's text size. */}
      <Text style={[s.mark, { fontSize: Math.round(size * 0.56) }]} allowFontScaling={false}>✓</Text>
    </View>
  )
}

const s = StyleSheet.create({
  badge: { backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  mark: { color: '#fff', fontFamily: fonts.bold },
})
