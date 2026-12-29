import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Sheet } from '@/components/Sheet'
import { PoolStandings } from '@/components/PoolStandings'
import { selection } from '@/components/Selection'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { getTeamName } from '@/utils/roles'
import type { Team } from '@shared/types'

/** One table or several: the button on Équipes and the sheet it opens. */
export const standingsTitle = (count: number) => (count > 1 ? 'Classements' : 'Classement')

/**
 * « Classements » from Équipes (#806) — the web's `PoolStandingsModal`: the
 * standings of each poule the club plays in this phase, one per team, in the
 * order of the team numbers. Each poule says what it is missing and offers
 * its own import, as on the team's fiche.
 */
export function PoolStandingsSheet({ teams, context, onClose }: {
  /** The club's teams in the phase whose poule has standings. */
  teams: Team[]
  context: string
  onClose: () => void
}) {
  const { clubs, divisions } = useAppData()
  const ordered = teams.filter((t) => t.groupId).sort((a, b) => a.number - b.number)

  return (
    <Sheet onClose={onClose} testID="pool-standings-sheet">
      <Text style={selection.title}>{standingsTitle(ordered.length)}</Text>
      {context ? <Text style={s.context}>{context}</Text> : null}
      {/* flexShrink: under the capped panel a ScrollView otherwise claims its
          whole content's height and pushes the footer out (CLAUDE.md). */}
      <ScrollView style={s.scroll} contentContainerStyle={s.list}>
        {ordered.map((team) => {
          const division = divisions.find((d) => d.id === team.divisionId)
          return (
            <PoolStandings
              key={team.id}
              groupId={team.groupId!}
              highlightTeamId={team.id}
              heading={`${getTeamName(team, clubs)}${division ? ` · ${division.displayName}` : ''}`}
              style={s.card}
            />
          )
        })}
      </ScrollView>
      <View style={selection.actions}>
        <TouchableOpacity testID="pool-standings-close" style={selection.cancelBtn} onPress={onClose}>
          <Text style={selection.cancelTxt}>Fermer</Text>
        </TouchableOpacity>
      </View>
    </Sheet>
  )
}

const s = StyleSheet.create({
  context: { fontSize: 13, color: colors.textSecondary, marginTop: -4, marginBottom: 8 },
  scroll: { flexShrink: 1 },
  list: { gap: 12, paddingBottom: 4 },
  // The sheet already has its margins; the fiche's card adds its own.
  card: { marginHorizontal: 0 },
})
