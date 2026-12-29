import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { ChevronRightIcon } from '@/components/icons'
import { accueilTodos, accueilTodoText, type AccueilTodo } from '@/lib/accueilTodos'
import { firstStepsLeft, viewerFirstSteps } from '@/lib/firstSteps'
import { activeSeasonId } from '@/lib/season'
import { getTeamName } from '@/lib/teamName'

/** Where a row leads: the screen that fixes it. */
function todoPath(todo: AccueilTodo): string {
  switch (todo.kind) {
    case 'firstSteps':
      return '/premiers-pas'
    case 'lineup':
    case 'score':
      return `/journees/${todo.gameId}?equipe=${todo.teamId}`
    case 'lineups':
    case 'scores':
      // The matrix, on that round (#608): every team's line-up and result.
      return `/journees?${new URLSearchParams({ phase: todo.phaseId, journee: String(todo.round) })}`
    case 'licence':
      return '/joueurs?suivi=licence'
    case 'signIn':
      return '/joueurs?suivi=connexion'
  }
}

function todoKey(todo: AccueilTodo): string {
  if (todo.kind === 'lineup') return `lineup-${todo.gameId}-${todo.teamId}`
  if (todo.kind === 'score') return `score-${todo.teamId}`
  return todo.kind
}

/**
 * « À faire » (#817): at the top of the accueil, what this member has to do —
 * a captain about their teams, a club admin about the club. Nothing at all
 * when there is nothing: the card is news, not furniture.
 */
export function AccueilTodoCard({ today }: { today: string }) {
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

  return (
    <section
      aria-labelledby="home-todo"
      className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm"
    >
      <h2 id="home-todo" className="px-5 pt-4 pb-2 text-xs font-semibold uppercase tracking-wide text-amber-700">
        À faire
      </h2>
      <ul>
        {todos.map((todo) => {
          const { title, detail } = accueilTodoText(todo, teamName, today)
          const key = todoKey(todo)
          return (
            <li key={key} className="border-t border-slate-100">
              <Link
                to={todoPath(todo)}
                className="flex min-h-11 items-center gap-3 px-5 py-3 hover:bg-slate-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-800">{title}</span>
                  <span className="block text-sm text-slate-600">{detail}</span>
                </span>
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-slate-400" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
