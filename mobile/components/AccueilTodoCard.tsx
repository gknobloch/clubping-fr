import { useMemo } from 'react'
import { Linking, View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { getTeamName } from '@/utils/roles'
import { API_BASE_URL } from '@/constants/api'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { accueilTodos, accueilTodoText, type AccueilTodo } from '@shared/lib/accueilTodos'
import { firstStepsLeft, viewerFirstSteps } from '@shared/lib/firstSteps'
import { activeSeasonId } from '@shared/lib/season'

// ---------------------------------------------------------------------------
// « À faire » (#817) — at the top of the accueil, what this member has to do:
// a captain about their teams, a club admin about the club. Each row pushes
// the screen that fixes it, with its chevron back here — the match screen, or
// the players list on `(detail)/membres` narrowed to whom the row counts (a
// tab is a root, and pushing `/joueurs` would leave no way back, #602).
// Nothing at all when there is nothing to do.
// ---------------------------------------------------------------------------
export function AccueilTodoCard({ today }: { today: string }) {
  const router = useRouter()
  const { user } = useAuth()
  const {
    clubs, seasons, teams, phases, games, matchDays, groups, divisions,
    gameSelections, gameAvailabilities, players, playerSeasonLicences, clubFirstSteps, users,
  } = useAppData()

  const todos = useMemo(
    () =>
      user
        ? accueilTodos({
            viewer: user,
            today,
            teams, phases, games, matchDays, groups, divisions,
            gameSelections, gameAvailabilities,
            members: players,
            playerSeasonLicences,
            seasonId: activeSeasonId(seasons),
            firstSteps: firstStepsLeft(viewerFirstSteps(user, { clubs, users, clubFirstSteps, players, playerSeasonLicences, teams, phases, games })),
          })
        : [],
    [user, today, teams, phases, games, matchDays, groups, divisions, gameSelections, gameAvailabilities, players, playerSeasonLicences, seasons, clubs, clubFirstSteps, users],
  )
  if (todos.length === 0) return null

  const teamName = (teamId: string) => {
    const team = teams.find((t) => t.id === teamId)
    return team ? getTeamName(team, clubs) : 'Équipe'
  }

  const open = (todo: AccueilTodo) => {
    switch (todo.kind) {
      case 'firstSteps':
        // The list is the site's: its imports are, for the most part (#852).
        void Linking.openURL(`${API_BASE_URL}/premiers-pas`).catch(() => {})
        return
      case 'lineup':
      case 'score':
        router.push({ pathname: '/match/[id]', params: { id: todo.gameId, teamId: todo.teamId } })
        return
      case 'lineups':
      case 'scores':
        // Journées on that round, pushed with its chevron (#608).
        router.push({ pathname: '/journee', params: { phase: todo.phaseId, journee: String(todo.round) } })
        return
      case 'licence':
        router.push({ pathname: '/membres', params: { suivi: 'licence' } })
        return
      case 'signIn':
        router.push({ pathname: '/membres', params: { suivi: 'connexion' } })
    }
  }

  return (
    <View style={s.card} testID="home-todo">
      <Text style={s.title}>À faire</Text>
      {todos.map((todo) => {
        const { title, detail } = accueilTodoText(todo, teamName, today)
        const key = todo.kind === 'lineup' ? `lineup-${todo.gameId}-${todo.teamId}`
          : todo.kind === 'score' ? `score-${todo.teamId}` : todo.kind
        return (
          <TouchableOpacity
            key={key}
            testID={`home-todo-${key}`}
            style={s.row}
            onPress={() => open(todo)}
            accessibilityRole="link"
            accessibilityLabel={`${title}, ${detail}`}
          >
            <View style={s.body}>
              <Text style={s.rowTitle}>{title}</Text>
              <Text style={s.rowDetail}>{detail}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.card, borderRadius: 12, paddingHorizontal: 16, paddingTop: 14,
    paddingBottom: 4, borderWidth: 1, borderColor: '#FDE68A',
  },
  // The amber of `LicenceTag`: the app's palette has no warning tint yet.
  title: {
    fontSize: 13, fontFamily: fonts.semiBold, color: '#B45309',
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    minHeight: 44, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border,
  },
  body: { flex: 1 },
  rowTitle: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.textPrimary },
  rowDetail: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
})
