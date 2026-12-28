import { StyleSheet, Text } from 'react-native'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { federationTag } from '@shared/lib/federations'

/** « FFTT », « AGR » beside a name that does not say whose it is — the web's `FederationTag`. */
export function FederationTag({ federationId }: { federationId: string }) {
  const { federations = [] } = useAppData()
  const tag = federationTag(federationId, federations)
  return tag ? <Text style={s.tag} testID="federation-tag">{tag}</Text> : null
}

const s = StyleSheet.create({
  tag: {
    flexShrink: 0, alignSelf: 'center', fontSize: 11, fontFamily: fonts.semiBold, color: colors.textSecondary,
    backgroundColor: colors.border, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden',
  },
})
