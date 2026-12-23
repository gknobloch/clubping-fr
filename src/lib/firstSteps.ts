// The first steps of a club that has just come in (#852).
//
// Shared domain logic — keep this module free of any browser/RN/Node deps: the
// welcome e-mail lists the same steps the page does.
//
// An invitation has only succeeded once the club can play: its members, its
// teams and its calendar are in, and its captains named. What the data says is
// read off the data; the two steps only a person can vouch for — the club's
// details are right, the app has been shared — are marked by hand.
import type { Club, ClubFirstSteps, Game, Phase, Player, Team } from '../types'
import { AGR_FEDERATION_ID, clubFederationIds, FFTT_FEDERATION_ID } from './federations'

export type FirstStepId = 'club' | 'members' | 'teams' | 'captains' | 'share'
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

/** The steps' titles, by the federations of the club — the e-mail's list too. */
export function firstStepTitles(federationIds: readonly string[]): Record<FirstStepId, { title: string; detail: string }> {
  const fftt = federationIds.includes(FFTT_FEDERATION_ID)
  const agr = federationIds.includes(AGR_FEDERATION_ID)
  const by = (a: string, b: string) => [...(fftt ? [a] : []), ...(agr ? [b] : [])].join(' ; ')
  return {
    club: { title: 'Vérifier la fiche du club', detail: 'Son nom, sa salle et son logo.' },
    members: {
      title: 'Importer les licenciés',
      detail: `${by('FFTT : la liste se lit toute seule', 'AGR : depuis le PDF « Liste des joueurs »')}.`,
    },
    teams: {
      title: 'Importer les équipes et le calendrier',
      detail: `${by('FFTT : les équipes, puis leurs matchs', 'AGR : le PDF du calendrier de chaque poule')}.`,
    },
    captains: {
      title: 'Désigner les capitaines',
      detail: 'Le capitaine compose son équipe et relance les disponibilités.',
    },
    share: {
      title: 'Partager l’app aux membres',
      detail: 'Un message prêt à envoyer. Chacun se connecte avec l’adresse e-mail de sa fiche.',
    },
  }
}

export const FIRST_STEP_ORDER: readonly FirstStepId[] = ['club', 'members', 'teams', 'captains', 'share']

export interface FirstStepsInput {
  state: ClubFirstSteps
  club: Club
  /** The administrator reading them: one member who is not them is a list. */
  viewerId: string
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
  const done: Record<FirstStepId, boolean> = {
    club: state.checked,
    members: input.players.some((p) => p.clubId === club.id && p.status === 'active' && p.id !== input.viewerId),
    // The calendar too: teams alone have nothing to answer for.
    teams: input.games.some((g) => ids.has(g.homeTeamId) || ids.has(g.awayTeamId)),
    captains: teams.length > 0 && teams.every((t) => !!t.captainId),
    share: state.shared,
  }
  const paths: Partial<Record<FirstStepId, string>> = {
    club: '/club', members: '/joueurs', teams: '/equipes', captains: '/equipes',
  }
  const titles = firstStepTitles(clubFederationIds(club))
  return FIRST_STEP_ORDER.map((id) => ({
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
  return { state, club, viewerId: viewer.id, players: data.players, teams: data.teams, phases: data.phases, games: data.games }
}
