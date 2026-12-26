import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useAppData } from '@/contexts/DataContext'
import { GameResult } from '@/components/GameResult'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { getTeamName } from '@/utils/roles'
import { gameDate, gameTime, isSlotConfirmed, shortDate } from '@/utils/matchdays'
import { todayIso } from '@/utils/weeks'
import { gameScore } from '@shared/lib/gameScore'
import type { Game, MatchDay, Team } from '@shared/types'

/**
 * One match in a list of a single team's matches (#869): the journée and its
 * date, the opponent, and at the end the score — or the time, until the day
 * of the match. No division, poule or team badge as in `MatchHeader`: the
 * whole list shares them, and the screen's title says them. No line-up
 * either: the planning, one tap above, shows it for every match at once.
 */
export function CompactGameCard({ game, matchDay, team, onPress }: {
  game: Game
  matchDay: MatchDay
  team: Team
  onPress: () => void
}) {
  const { teams, clubs } = useAppData()
  const isHome = game.homeTeamId === team.id
  const opponent = teams.find((t) => t.id === (isHome ? game.awayTeamId : game.homeTeamId))
  const homeTeam = teams.find((t) => t.id === game.homeTeamId)
  const date = gameDate(game, matchDay)
  const time = gameTime(game, matchDay, homeTeam)
  // Until the receiving club's day is known, the date is a guess (#429).
  const confirmed = isSlotConfirmed(game, matchDay, homeTeam)
  const hasResult = gameScore(game) !== null || date <= todayIso()

  return (
    <TouchableOpacity style={s.card} activeOpacity={0.7} onPress={onPress} testID={`game-card-${game.id}`}>
      <View style={s.body}>
        <Text style={[s.meta, !confirmed && s.unconfirmed]}>
          J{matchDay.number} · {shortDate(date)}{confirmed ? '' : ' · à confirmer'}
        </Text>
        <View style={s.fixture}>
          <Ionicons
            name={isHome ? 'home' : 'paper-plane-outline'}
            size={15}
            color={colors.textSecondary}
            accessibilityLabel={isHome ? 'Domicile' : 'Extérieur'}
          />
          <Text style={s.opponent} numberOfLines={2}>{opponent ? getTeamName(opponent, clubs) : '—'}</Text>
        </View>
      </View>
      {hasResult
        ? <GameResult game={game} teamId={team.id} date={date} />
        : time ? <Text style={s.time}>{time}</Text> : null}
      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  )
}

const s = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
    paddingVertical: 12, paddingHorizontal: 14,
  },
  body: { flex: 1, minWidth: 0, gap: 4 },
  meta: { fontSize: 13, color: colors.textSecondary },
  unconfirmed: { color: colors.warningText },
  fixture: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  opponent: { flexShrink: 1, fontSize: 16, fontFamily: fonts.bold, color: colors.textPrimary },
  time: { fontSize: 14, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
})
