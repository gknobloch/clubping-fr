// What the member looking at the accueil has to do (#817) — shared by the web
// (@/lib/accueilTodos) and the app (@shared/lib/accueilTodos), so keep it free
// of any browser/RN deps.
//
// A captain sees their teams; a club admin sees their club. Each item is
// something one screen fixes, and the card shows nothing at all when the list
// is empty: « Rien à faire » would be a card that is always there.
import type {
  Division, Game, GameAvailability, GameSelection, Group, MatchDay, Phase, PlayerSeasonLicence, Team, Player,
} from '../types'
import { declinedPicks } from './declinedPicks'
import { gameScore } from './gameScore'
import { hasVisited } from './lastSeen'
import { gameDate } from './matchdays'
import { playersRequired } from './phaseAvailability'
import { clubLicences } from './seasonLicences'
import { coversFederation, coversMember, viewerInPhase } from './adminScope'
import { FFTT_FEDERATION_ID } from './federations'
import { mayManageTeam, type AskingViewer } from './teamAuthority'

/**
 * How far ahead an incomplete line-up becomes something to do: the week the
 * reminder sweep asks the players in (#495), which is also the captain's
 * lead time to fill a gap. Further out, a line-up not made yet is not late.
 */
export const LINEUP_HORIZON_DAYS = 7

/**
 * How far back a match without a result is still something to do. A result
 * is typed the night of the match or in the days after; older ones are a
 * backlog — the whole phase, for a club that started entering scores
 * mid-season (#793) — which « Résultats FFTT » / « Résultats AGR » import at once on Journées.
 */
export const SCORE_LOOKBACK_DAYS = 14

/**
 * Past this many rows of one kind, they fold into one that opens Journées on
 * the round: a club admin with nine teams would otherwise read nine rows
 * saying the same thing, and the matrix is where they are all fixed at once.
 */
export const FOLD_ABOVE = 2

export type AccueilTodo =
  /** A club just come in by an invitation, not up and running yet (#852). */
  | { kind: 'firstSteps'; count: number }
  /** A match within the week whose line-up is not the division's count, or names a « Non ». */
  | {
      kind: 'lineup'
      teamId: string
      gameId: string
      date: string
      selected: number
      required: number
      declined: number
    }
  /** Matches of a team played without a result; `gameId` is the latest of them. */
  | { kind: 'score'; teamId: string; gameId: string; count: number }
  /** Line-ups of more than FOLD_ABOVE matches, folded: the round of the earliest. */
  | { kind: 'lineups'; count: number; date: string; phaseId: string; round: number }
  /** Results of more than FOLD_ABOVE teams, folded: the round of the latest. */
  | { kind: 'scores'; count: number; phaseId: string; round: number }
  /** Active licensees of the club the federation did not list this season (#488). */
  | { kind: 'licence'; count: number }
  /** Active licensees of the club who have never opened the app (#406). */
  | { kind: 'signIn'; count: number }

/** The members' list a club admin's rows lead to, filtered (`?suivi=`). */
export type MemberFollowUp = 'licence' | 'connexion'

export const MEMBER_FOLLOW_UP_LABELS: Record<MemberFollowUp, string> = {
  licence: 'Licence non validée',
  connexion: 'Jamais connectés',
}

/** The route parameter, read once for both apps; anything else is no filter. */
export function memberFollowUpFromParam(value: string | null | undefined): MemberFollowUp | undefined {
  return value === 'licence' || value === 'connexion' ? value : undefined
}

export interface AccueilMember {
  id: string
  clubId: string
  status: string
  lastSeenAt?: string
  /** Outside the FFTT (#644): held, a member is not « sans licence ». */
  licences?: Player['licences']
}

export interface AccueilTodoInput {
  viewer: AskingViewer
  today: string
  teams: readonly Team[]
  phases: ReadonlyArray<Pick<Phase, 'id' | 'status' | 'federationId'>>
  games: readonly Game[]
  matchDays: readonly MatchDay[]
  groups: Group[]
  divisions: Division[]
  gameSelections: ReadonlyArray<Pick<GameSelection, 'gameId' | 'teamId' | 'playerIds'>>
  gameAvailabilities: ReadonlyArray<Pick<GameAvailability, 'gameId' | 'playerId' | 'status'>>
  /** The licensees (`players`), every club; only the viewer's own are read. */
  members: readonly AccueilMember[]
  playerSeasonLicences: PlayerSeasonLicence[]
  seasonId: string | undefined
  /** First steps left in the viewer's club (`firstStepsLeft`, #852); null: none. */
  firstSteps?: number | null
}

/** A civil date moved by whole days, without a timezone to shift it. */
function plusDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * The teams whose to-dos are the viewer's: their own club's, in an active
 * phase of any federation (#645), that they run — captain or club admin.
 * Scoped to their club even for rules that would admit more: a general
 * admin, with no club, oversees everything and is asked about nothing here.
 */
export function managedTeams(
  viewer: AskingViewer,
  teams: readonly Team[],
  phases: ReadonlyArray<Pick<Phase, 'id' | 'status' | 'federationId'>>,
): Team[] {
  if (!viewer.clubId) return []
  const active = new Set(phases.filter((p) => p.status === 'active').map((p) => p.id))
  return teams
    .filter((t) => t.clubId === viewer.clubId && !t.isArchived && active.has(t.phaseId)
      && mayManageTeam(viewerInPhase(viewer, t.phaseId, phases), t))
    .sort((a, b) => a.number - b.number)
}

/** The to-dos: a new club's first steps, then line-ups (they have a date), results, the club's. */
export function accueilTodos(input: AccueilTodoInput): AccueilTodo[] {
  const { viewer, today } = input
  const mdById = new Map(input.matchDays.map((md) => [md.id, md]))
  const horizon = plusDays(today, LINEUP_HORIZON_DAYS)
  const dateOf = (g: Game): string | null => {
    const md = mdById.get(g.matchDayId)
    return md ? gameDate(g, md) : null
  }

  const since = plusDays(today, -SCORE_LOOKBACK_DAYS)
  type Lineup = Extract<AccueilTodo, { kind: 'lineup' }> & { phaseId: string; round: number }
  type Score = Extract<AccueilTodo, { kind: 'score' }> & { phaseId: string; round: number; date: string }
  const lineups: Lineup[] = []
  const scores: Score[] = []
  for (const team of managedTeams(viewer, input.teams, input.phases)) {
    const required = playersRequired(team, input.groups, input.divisions)
    const own = input.games.filter((g) => g.homeTeamId === team.id || g.awayTeamId === team.id)

    for (const g of own) {
      const date = dateOf(g)
      if (!date || date < today || date > horizon) continue
      const picked = input.gameSelections.find((s) => s.gameId === g.id && s.teamId === team.id)?.playerIds ?? []
      const declined = declinedPicks(picked.map((id) => ({ id })), (playerId) =>
        input.gameAvailabilities.find((a) => a.gameId === g.id && a.playerId === playerId)?.status).length
      if (picked.length === required && declined === 0) continue
      lineups.push({
        kind: 'lineup', teamId: team.id, gameId: g.id, date, selected: picked.length, required, declined,
        phaseId: team.phaseId, round: mdById.get(g.matchDayId)?.number ?? 0,
      })
    }

    // Played: the day after, not the evening of — a result typed at the
    // table that night is the ordinary case, not a late one.
    const unscored = own
      .map((g) => ({ g, date: dateOf(g) }))
      .filter((x): x is { g: Game; date: string } =>
        !!x.date && x.date < today && x.date >= since && !gameScore(x.g))
      .sort((a, b) => b.date.localeCompare(a.date))
    if (unscored.length > 0) {
      const latest = unscored[0]
      scores.push({
        kind: 'score', teamId: team.id, gameId: latest.g.id, count: unscored.length,
        phaseId: team.phaseId, round: mdById.get(latest.g.matchDayId)?.number ?? 0, date: latest.date,
      })
    }
  }
  lineups.sort((a, b) => a.date.localeCompare(b.date))
  scores.sort((a, b) => b.date.localeCompare(a.date))

  const matchTodos: AccueilTodo[] = []
  if (lineups.length > FOLD_ABOVE) {
    const first = lineups[0]
    matchTodos.push({ kind: 'lineups', count: lineups.length, date: first.date, phaseId: first.phaseId, round: first.round })
  } else {
    matchTodos.push(...lineups.map((x): AccueilTodo => ({
      kind: 'lineup', teamId: x.teamId, gameId: x.gameId, date: x.date,
      selected: x.selected, required: x.required, declined: x.declined,
    })))
  }
  if (scores.length > FOLD_ABOVE) {
    const latest = scores[0]
    matchTodos.push({
      kind: 'scores', count: scores.reduce((n, x) => n + x.count, 0), phaseId: latest.phaseId, round: latest.round,
    })
  } else {
    matchTodos.push(...scores.map((x): AccueilTodo => ({
      kind: 'score', teamId: x.teamId, gameId: x.gameId, count: x.count,
    })))
  }

  const club: AccueilTodo[] = []
  // The club's own rows are its administrator's: `lastSeenAt` only reaches
  // whoever administers the member (#406), so for anyone else every member
  // would read as « never signed in ».
  if (viewer.role === 'club_admin' && viewer.clubId) {
    const roster = input.members.filter((m) => m.clubId === viewer.clubId && m.status === 'active' && coversMember(viewer, m))
    const { statusOf } = clubLicences(input.playerSeasonLicences, input.seasonId, roster)
    const missing = roster.filter((m) => statusOf(m.id) === 'missing').length
    // « Sans licence » is the FFTT's word (#644): nothing to whoever runs another side.
    if (missing > 0 && coversFederation(viewer, FFTT_FEDERATION_ID)) club.push({ kind: 'licence', count: missing })
    const never = roster.filter((m) => !hasVisited(m.lastSeenAt)).length
    if (never > 0) club.push({ kind: 'signIn', count: never })
  }

  const starting: AccueilTodo[] = input.firstSteps ? [{ kind: 'firstSteps', count: input.firstSteps }] : []
  return [...starting, ...matchTodos, ...club]
}

/** Whether a member of the list a follow-up row leads to belongs on it. */
export function matchesFollowUp(
  followUp: MemberFollowUp | undefined,
  member: { lastSeenAt?: string },
  unlicensed: boolean,
): boolean {
  if (followUp === 'licence') return unlicensed
  if (followUp === 'connexion') return !hasVisited(member.lastSeenAt)
  return true
}

/** « aujourd'hui », « demain », « dans 3 jours » — a line-up's deadline. */
export function whenLabel(date: string, today: string): string {
  const days = Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  )
  if (days <= 0) return "aujourd'hui"
  if (days === 1) return 'demain'
  return `dans ${days} jours`
}

/**
 * One row of the card, as two lines: what (the team, or the club) and the fact.
 * `teamName` is the screen's own (`getTeamName`), the one it prints elsewhere.
 * Facts, never consequences — and no pronoun: we know nothing of anyone's
 * gender.
 */
export function accueilTodoText(
  todo: AccueilTodo,
  teamName: (teamId: string) => string,
  today: string,
): { title: string; detail: string } {
  switch (todo.kind) {
    case 'firstSteps':
      return {
        title: 'Premiers pas du club',
        detail: todo.count === 1 ? 'Il reste une étape' : `Il reste ${todo.count} étapes`,
      }
    case 'lineup': {
      const compo = todo.selected === 0
        ? 'Composition à faire'
        : `Compo ${todo.selected}/${todo.required}`
      const declined = todo.declined > 0 ? ` · ${todo.declined} « Non »` : ''
      return { title: teamName(todo.teamId), detail: `${compo}${declined} — match ${whenLabel(todo.date, today)}` }
    }
    case 'lineups':
      return {
        title: `Journée ${todo.round}`,
        detail: `${todo.count} compositions à revoir — ${whenLabel(todo.date, today)}`,
      }
    case 'scores':
      return {
        title: 'Résultats',
        detail: `${todo.count} matchs joués sans score ces deux dernières semaines`,
      }
    case 'score':
      return {
        title: teamName(todo.teamId),
        detail: todo.count === 1
          ? 'Un match joué sans score'
          : `${todo.count} matchs joués sans score ces deux dernières semaines`,
      }
    case 'licence':
      return {
        title: 'Licences',
        detail: todo.count === 1
          ? 'Une licence non validée par la FFTT cette saison'
          : `${todo.count} licences non validées par la FFTT cette saison`,
      }
    case 'signIn':
      return {
        title: 'Application',
        detail: todo.count === 1
          ? "Un licencié n'a jamais ouvert l'application"
          : `${todo.count} licenciés n'ont jamais ouvert l'application`,
      }
  }
}

/** The « Dispo à donner » tile (#817): « Aucune », or how many matches. */
export function availabilityToGiveLabel(count: number): string {
  return count === 0 ? 'Aucune' : `${count} match${count > 1 ? 's' : ''}`
}
