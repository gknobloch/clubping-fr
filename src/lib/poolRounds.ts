// Shared by the web (@/lib/poolRounds) and the app (@shared/lib/poolRounds):
// no DOM, no RN.
//
// Every rencontre of a poule, journée by journée (#865) — the other clubs'
// included, which the Journées and « Tous les matchs » screens never list.
// From the calendar we hold: one imported for a single team (#287) lacks the
// others' rencontres until their results are imported (#840), so a round says
// how many it is missing rather than reading as complete.
import type { Game, Group, MatchDay, Team } from '../types'
import { activeMatchDayNumber, gameDate, gameSchedule, isProvisionalSlot, type GameSchedule } from './matchdays'
import { gameScore, type GameScore } from './gameScore'
import { todayIso } from './weeks'

export interface PoolRoundGame {
  game: Game
  score: GameScore | null
  schedule: GameSchedule
  /** Its day has come, or it has a score: its sheet may be asked for. */
  played: boolean
}

export interface PoolRound {
  number: number
  /** Earliest and latest date of its rencontres (YYYY-MM-DD). */
  startDate: string
  endDate: string
  games: PoolRoundGame[]
  /** Rencontres the poule's size calls for and the calendar does not hold. */
  missing: number
}

export interface PoolRounds {
  rounds: PoolRound[]
  /** The journée to open on — the one Journées opens on; null without any. */
  active: number | null
}

export function poolRounds(
  groupId: string,
  data: {
    groups: Pick<Group, 'id' | 'teamIds'>[]
    matchDays: MatchDay[]
    games: Game[]
    teams: Pick<Team, 'id' | 'defaultDay' | 'defaultTime'>[]
  },
  today: string = todayIso(),
): PoolRounds {
  const group = data.groups.find((g) => g.id === groupId)
  if (!group) return { rounds: [], active: null }
  // A poule of seven has three rencontres a round, one team sitting it out.
  const expected = Math.floor(group.teamIds.length / 2)
  const byNumber = new Map<number, MatchDay[]>()
  for (const md of data.matchDays) {
    if (md.groupId === groupId) byNumber.set(md.number, [...(byNumber.get(md.number) ?? []), md])
  }
  const groups = [...byNumber.entries()].sort(([a], [b]) => a - b).map(([number, matchDays]) => {
    const games = matchDays.flatMap((md) => data.games.filter((g) => g.matchDayId === md.id).map((game) => {
      const score = gameScore(game)
      const date = gameDate(game, md)
      return {
        date,
        entry: {
          game, score,
          schedule: gameSchedule(game, md, data.teams.find((t) => t.id === game.homeTeamId)),
          played: !!score || (date <= today && !isProvisionalSlot(game)),
        },
      }
    })).sort((a, b) => a.date.localeCompare(b.date))
    const dates = (games.length ? games.map((g) => g.date) : matchDays.map((m) => m.date)).sort()
    return {
      number, matchDays, startDate: dates[0], endDate: dates[dates.length - 1],
      games: games.map((g) => g.entry), missing: Math.max(0, expected - games.length),
    }
  })
  return {
    rounds: groups.map(({ number, startDate, endDate, games, missing }) => ({ number, startDate, endDate, games, missing })),
    active: activeMatchDayNumber(groups),
  }
}

const shortDate = (iso: string, weekday?: 'short') =>
  new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday, day: 'numeric', month: 'short' })

/** « ven. 10 oct. 20h00 », or « semaine du 5 oct. » when only the week is known. */
export function poolGameWhen(schedule: GameSchedule): string {
  if (schedule.date) return [shortDate(schedule.date, 'short'), schedule.time].filter(Boolean).join(' ')
  return schedule.week?.start ? `semaine du ${shortDate(schedule.week.start)}` : 'date à confirmer'
}

/**
 * The line under a rencontre: when it is or was played — the round's header
 * only gives a range, each poule playing over a week — and, once its day has
 * passed, that its result is still missing.
 */
export function poolGameNote({ schedule, score, played }: Pick<PoolRoundGame, 'schedule' | 'score' | 'played'>): string {
  const when = poolGameWhen(schedule)
  return played && !score ? `${when} · résultat à venir` : when
}

/** What a round lacks, in words — or null when it holds every rencontre. */
export function missingRoundGames(missing: number, mayImport: boolean): string | null {
  if (missing <= 0) return null
  const what = missing === 1
    ? '1 rencontre de cette journée n’est pas dans le calendrier.'
    : `${missing} rencontres de cette journée ne sont pas dans le calendrier.`
  return mayImport ? `${what} L’import des résultats ajoute celles qui ont été jouées.` : what
}
