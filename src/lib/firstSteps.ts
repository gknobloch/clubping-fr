// The first steps of a club that has just come in (#852).
//
// Shared domain logic — keep this module free of any browser/RN/Node deps: the
// welcome e-mail lists the same steps the page does.
//
// An invitation has only succeeded once the club can play: its members, its
// teams — captains named as they are imported — and its calendar are in. What
// the data says is read off the data; the two steps only a person can vouch for — the club's
// details are right, the app has been shared — are marked by hand.
import type { Club, ClubFirstSteps, Game, Phase, Player, Team, User } from '../types'
import { AGR_FEDERATION_ID, clubFederationIds, FFTT_FEDERATION_ID } from './federations'

export type FirstStepId = 'club' | 'members' | 'teams' | 'calendar' | 'share'
/** What a person marks by hand; `done` closes the list. */
export type FirstStepMark = 'checked' | 'shared' | 'done'
export const isFirstStepMark = (v: unknown): v is FirstStepMark => v === 'checked' || v === 'shared' || v === 'done'

export interface FirstStep {
  id: FirstStepId
  title: string
  detail: string
  /** The screen it is done on; none for what the page does itself. */
  path?: string
  done: boolean
}

/**
 * The steps' titles, by the federations of the club — the e-mail's list too.
 *
 * Teams and calendar are two imports at the FFTT and one file at the AGR, so a
 * club of the AGR alone has a single step for both.
 */
export function firstStepTitles(federationIds: readonly string[]): Record<FirstStepId, { title: string; detail: string }> {
  const fftt = federationIds.includes(FFTT_FEDERATION_ID)
  const agr = federationIds.includes(AGR_FEDERATION_ID)
  const by = (a: string, b: string) => [...(fftt ? [a] : []), ...(agr ? [b] : [])].join(' ; ')
  return {
    club: { title: 'Vérifier la fiche du club', detail: 'Son nom, sa salle et son logo.' },
    members: {
      title: 'Importer les licenciés',
      detail: `${by('FFTT : la liste se lit toute seule', 'AGR : la liste du club, lue sur son site ou depuis son PDF')}.`,
    },
    teams: {
      title: fftt ? 'Importer les équipes' : 'Importer les équipes et le calendrier',
      detail: `${by(
        'FFTT : chaque équipe, avec sa salle, son jour et son capitaine',
        'AGR : le calendrier de chaque poule, lu sur son site ou depuis son PDF, avec le capitaine de chaque équipe',
      )}.`,
    },
    calendar: {
      title: 'Importer le calendrier',
      detail: `${by('FFTT : les matchs des équipes importées', 'AGR : il est venu avec les équipes')}.`,
    },
    share: {
      title: 'Partager l’app aux membres',
      detail: 'Un message prêt à envoyer. Chacun se connecte avec l’adresse e-mail de sa fiche.',
    },
  }
}

export function firstStepOrder(federationIds: readonly string[]): FirstStepId[] {
  return ['club', 'members', 'teams', ...(federationIds.includes(FFTT_FEDERATION_ID) ? ['calendar' as const] : []), 'share']
}

export interface FirstStepsInput {
  state: ClubFirstSteps
  club: Club
  /** The club's administrators: the invitation made them, so they are no list of licensees. */
  adminIds: readonly string[]
  players: ReadonlyArray<Pick<Player, 'id' | 'clubId' | 'status'>>
  teams: readonly Team[]
  phases: ReadonlyArray<Pick<Phase, 'id' | 'status'>>
  games: ReadonlyArray<Pick<Game, 'homeTeamId' | 'awayTeamId'>>
}

export function firstSteps(input: FirstStepsInput): FirstStep[] {
  const { state, club } = input
  const active = new Set(input.phases.filter((p) => p.status === 'active').map((p) => p.id))
  const teams = input.teams.filter((t) => t.clubId === club.id && !t.isArchived && active.has(t.phaseId))
  const ids = new Set(teams.map((t) => t.id))
  const federationIds = clubFederationIds(club)
  const fftt = federationIds.includes(FFTT_FEDERATION_ID)
  // One match is what another club's calendar leaves of an opponent; a team's
  // own has a phase of them.
  const matches = new Map<string, number>()
  for (const g of input.games) {
    for (const id of [g.homeTeamId, g.awayTeamId]) if (ids.has(id)) matches.set(id, (matches.get(id) ?? 0) + 1)
  }
  const hasCalendar = teams.length > 0 && teams.every((t) => (matches.get(t.id) ?? 0) > 1)
  const done: Record<FirstStepId, boolean> = {
    club: state.checked,
    members: input.players.some((p) => p.clubId === club.id && p.status === 'active' && !input.adminIds.includes(p.id)),
    // Captains included: a team another club's calendar created is there before
    // this club has done anything, and has none.
    teams: teams.length > 0 && teams.every((t) => !!t.captainId) && (fftt || hasCalendar),
    calendar: hasCalendar,
    share: state.shared,
  }
  const paths: Partial<Record<FirstStepId, string>> = {
    club: '/club', members: '/joueurs', teams: '/equipes', calendar: '/journees',
  }
  const titles = firstStepTitles(federationIds)
  return firstStepOrder(federationIds).map((id) => ({
    id, ...titles[id], ...(paths[id] ? { path: paths[id] } : {}), done: done[id],
  }))
}

/** What is left, or null when there is nothing to show — finished, or put away. */
export function firstStepsLeft(input: FirstStepsInput | null): number | null {
  if (!input || input.state.done) return null
  return firstSteps(input).filter((s) => !s.done).length || null
}

/** The message a club sends its members, links included. */
export function shareAppText(clubName: string, links: { web: string; appStore: string; playStore: string }): string {
  return [
    `Bonjour, ${clubName} utilise maintenant Club Ping pour ses matchs : calendrier, disponibilités et compositions.`,
    '',
    `iPhone : ${links.appStore}`,
    `Android : ${links.playStore}`,
    `Sur ordinateur : ${links.web}`,
    '',
    'Connectez-vous avec l’adresse e-mail que le club a pour vous : un code vous est envoyé, il n’y a pas de mot de passe. Si rien n’arrive, donnez-nous votre adresse.',
  ].join('\n')
}

/**
 * The viewer's own club, if it is still on its first steps: what the page, the
 * club screen and « À faire » (#817) all ask. A club's administrator only — a
 * general admin oversees every club and is asked about none here.
 */
export function viewerFirstSteps(
  viewer: { id: string; role: string; clubId?: string | null } | null | undefined,
  data: {
    clubs: readonly Club[]
    users: ReadonlyArray<Pick<User, 'id' | 'clubId' | 'role'>>
    clubFirstSteps?: readonly ClubFirstSteps[]
    players: FirstStepsInput['players']
    teams: readonly Team[]
    phases: FirstStepsInput['phases']
    games: FirstStepsInput['games']
  },
): FirstStepsInput | null {
  if (viewer?.role !== 'club_admin' || !viewer.clubId) return null
  const club = data.clubs.find((c) => c.id === viewer.clubId)
  const state = data.clubFirstSteps?.find((s) => s.clubId === viewer.clubId)
  if (!club || !state) return null
  const adminIds = [viewer.id, ...data.users.filter((u) => u.clubId === club.id && u.role !== 'player').map((u) => u.id)]
  return { state, club, adminIds, players: data.players, teams: data.teams, phases: data.phases, games: data.games }
}
