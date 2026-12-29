// The first steps of a club that has just come in (#852).
//
// Shared domain logic — keep this module free of any browser/RN/Node deps: the
// welcome e-mail lists the same steps the page does.
//
// An invitation has only succeeded once the club can play: its members, its
// teams and its calendar are in. What
// the data says is read off the data; the two steps only a person can vouch for — the club's
// details are right, the app has been shared — are marked by hand.
import type { Club, ClubFirstSteps, Competition, Division, Game, Phase, Player, PlayerSeasonLicence, Team, User } from '../types'
import { coversFederation, type ScopedViewer } from './adminScope'
import { AGR_FEDERATION_ID, clubFederationIds, federationOfPhase, FFTT_FEDERATION_ID } from './federations'
import { licenceOf } from './licences'
import { teamCompetitionTag } from './teamCompetition'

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
  /** The federation its screen should open on, for a club of two: the first one left. */
  federationId?: string
  done: boolean
  /** « Fait pour la FFTT, reste l’AGR » : a club of two federations, half way. */
  half?: string
  /** Which teams keep the step open, by name: an unticked step has to say why. */
  missing?: string[]
  /** What can wait: it does not hold the step. */
  reminder?: string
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
  /** The federations whose steps these are (#877); absent = the club's. */
  federationIds?: readonly string[]
  /** The club's administrators: the invitation made them, so they are no list of licensees. */
  adminIds: readonly string[]
  players: ReadonlyArray<Pick<Player, 'id' | 'clubId' | 'status'> & Partial<Pick<Player, 'licenseNumber' | 'licences'>>>
  teams: readonly Team[]
  phases: ReadonlyArray<Pick<Phase, 'id' | 'name' | 'seasonId' | 'status' | 'federationId'>>
  /** Whom the FFTT's list named (#488): what an import of it leaves behind. */
  playerSeasonLicences: readonly PlayerSeasonLicence[]
  games: ReadonlyArray<Pick<Game, 'homeTeamId' | 'awayTeamId'>>
  /** For naming a team whose number two championships share (#855). */
  divisions?: ReadonlyArray<Pick<Division, 'id' | 'competitionId'>>
  competitions?: ReadonlyArray<Pick<Competition, 'id' | 'displayName'>>
}

/**
 * Whether a club's own import has been over a team. One known only from another
 * club's calendar has no hall, no captain and no player; its colour proves
 * nothing, an AGR calendar gives one to both sides. The captain alone is not
 * asked for: naming them is optional in every import.
 */
const isSetUp = (t: Team) => !!t.captainId || !!t.gameLocationId || (t.playerIds ?? []).length > 0

export const THE_FEDERATION: Readonly<Record<string, string>> = { [FFTT_FEDERATION_ID]: 'la FFTT', [AGR_FEDERATION_ID]: 'l’AGR' }

/**
 * The steps, and which are done. A club of two federations has two lists of
 * licensees and two sets of teams to bring in, so a step is done once it is for
 * each — less a federation with no active phase, whose teams have nowhere to go.
 *
 * Teams and calendar are read in the active phase, or in one the season has
 * already been through when that is where the club was brought in: the FFTT
 * opens phase 2 weeks before it says who plays there, and a club that has
 * imported phase 1 has nothing left to do.
 */
export function firstSteps(input: FirstStepsInput): FirstStep[] {
  const { state, club } = input
  const federationIds = input.federationIds ?? clubFederationIds(club)
  // The club's, not the viewer's: its other side still has to be told apart.
  const several = clubFederationIds(club).length > 1
  const active = input.phases.filter((p) => p.status === 'active')
  // One match is what another club's calendar leaves of an opponent; a team's
  // own has a phase of them.
  const matches = new Map<string, number>()
  for (const g of input.games) for (const id of [g.homeTeamId, g.awayTeamId]) matches.set(id, (matches.get(id) ?? 0) + 1)

  const isDated = (t: Team) => (matches.get(t.id) ?? 0) > 1

  const teamsOf = (phases: ReadonlyArray<{ id: string }>) =>
    input.teams.filter((t) => t.clubId === club.id && !t.isArchived && phases.some((p) => p.id === t.phaseId))
  const teamsIn = (f: string): Team[] => {
    const current = active.filter((p) => !several || federationOfPhase(p) === f)
    const earlier = input.phases
      .filter((p) => current.some((c) =>
        c.seasonId === p.seasonId && federationOfPhase(c) === federationOfPhase(p) && p.name < c.name))
      .sort((a, b) => b.name.localeCompare(a.name))
    const byPhase = [teamsOf(current), ...earlier.map((p) => teamsOf([p]))]
    return byPhase.find((teams) => teams.length > 0 && teams.every((t) => isSetUp(t) && isDated(t)))
      ?? byPhase.find((teams) => teams.some(isSetUp))
      ?? byPhase[0]
  }
  const hasCalendar = (f: string) => {
    const teams = teamsIn(f)
    return teams.length > 0 && teams.every(isDated)
  }
  const hasTeams = (f: string) => {
    const teams = teamsIn(f)
    return teams.length > 0 && teams.every(isSetUp) && (f === FFTT_FEDERATION_ID || hasCalendar(f))
  }
  // Members typed in by hand are not the federation's list (#883), licence or
  // not. The FFTT's import records whom it named, this season; the AGR's
  // leaves nothing but the licences themselves.
  const members = input.players.filter((p) => p.clubId === club.id && p.status === 'active' && !input.adminIds.includes(p.id))
  const seasonIds = new Set(active.map((p) => p.seasonId))
  const onFfttList = new Set(input.playerSeasonLicences.filter((l) => seasonIds.has(l.seasonId)).map((l) => l.playerId))
  const hasMembers = (f: string) => members.some((p) =>
    !!licenceOf({ licenseNumber: p.licenseNumber ?? '', licences: p.licences }, f)
    && (f !== FFTT_FEDERATION_ID || onFfttList.has(p.id)))

  const playing = several ? federationIds.filter((f) => active.some((p) => federationOfPhase(p) === f)) : federationIds
  const asked: Partial<Record<FirstStepId, [ids: readonly string[], done: (f: string) => boolean]>> = {
    members: [federationIds, hasMembers],
    teams: [playing.length > 0 ? playing : federationIds, hasTeams],
    calendar: [[FFTT_FEDERATION_ID], hasCalendar],
  }

  const nameOf = (t: Team, f: string) => {
    const tag = teamCompetitionTag(t, teamsIn(f), input.divisions ?? [], input.competitions ?? [])
    return `équipe ${t.number}${several ? ` ${f.toUpperCase()}` : ''}${tag ? ` (${tag})` : ''}`
  }
  /** « Label : équipe 2 FFTT, équipe 1 AGR. », or nothing when no team is concerned. */
  const listed = (label: string, ids: readonly string[], among: (teams: Team[], f: string) => Team[]) => {
    const names = ids.flatMap((f) =>
      among(teamsIn(f), f).sort((a, b) => a.number - b.number).map((t) => nameOf(t, f)))
    return names.length > 0 ? [`${label} : ${names.join(', ')}.`] : []
  }
  // Nothing is named while none of a federation's teams is in: the step has
  // simply not been started, and its opponents' calendars name only a few.
  const others = (teams: Team[], isIn: (t: Team) => boolean) => teams.some(isIn) ? teams.filter((t) => !isIn(t)) : []
  const teamFederations = asked.teams?.[0] ?? []
  const missing: Partial<Record<FirstStepId, string[]>> = {
    teams: [
      ...listed('Reste à importer', teamFederations, (teams, f) => others(teams, f === FFTT_FEDERATION_ID ? isSetUp : isDated)),
      // One file brings every team of a poule, so its matches do not say whose import it was.
      ...listed('Ni capitaine ni joueurs', teamFederations.filter((f) => f !== FFTT_FEDERATION_ID),
        (teams) => teams.filter((t) => isDated(t) && !isSetUp(t))),
    ],
    calendar: listed('Pas encore de calendrier', [FFTT_FEDERATION_ID], (teams) => others(teams, isDated)),
  }
  const [reminder] = listed('Capitaine à désigner', teamFederations, (teams) => teams.filter((t) => isSetUp(t) && !t.captainId))
  // Journées opens on the active phase, and imports the calendar of the one it shows.
  const played = teamsIn(FFTT_FEDERATION_ID)[0]?.phaseId
  const paths: Partial<Record<FirstStepId, string>> = {
    club: '/club', members: '/joueurs', teams: '/equipes',
    calendar: played && !active.some((p) => p.id === played) ? `/journees?phase=${encodeURIComponent(played)}` : '/journees',
  }
  const titles = firstStepTitles(federationIds)
  return firstStepOrder(federationIds).map((id) => {
    const [ids, isDone] = asked[id] ?? [[], () => false]
    const left = ids.filter((f) => !isDone(f))
    const done = id === 'club' ? state.checked : id === 'share' ? state.shared : ids.length > 0 && left.length === 0
    const the = (list: readonly string[]) => list.map((f) => THE_FEDERATION[f] ?? f.toUpperCase()).join(' et ')
    return {
      id, ...titles[id], ...(paths[id] ? { path: paths[id] } : {}), done,
      ...(left.length > 0 && left.length < ids.length
        ? { half: `Fait pour ${the(ids.filter((f) => !left.includes(f)))}, reste ${the(left)}.` } : {}),
      ...(several && left.length > 0 ? { federationId: left[0] } : {}),
      ...(missing[id]?.length ? { missing: missing[id] } : {}),
      ...(id === 'teams' && reminder ? { reminder } : {}),
    }
  })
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
  viewer: (ScopedViewer & { id: string; clubId?: string | null }) | null | undefined,
  data: {
    clubs: readonly Club[]
    users: ReadonlyArray<Pick<User, 'id' | 'clubId' | 'role'>>
    clubFirstSteps?: readonly ClubFirstSteps[]
    players: FirstStepsInput['players']
    teams: readonly Team[]
    phases: FirstStepsInput['phases']
    playerSeasonLicences: FirstStepsInput['playerSeasonLicences']
    games: FirstStepsInput['games']
    divisions?: FirstStepsInput['divisions']
    competitions?: FirstStepsInput['competitions']
  },
): FirstStepsInput | null {
  if (viewer?.role !== 'club_admin' || !viewer.clubId) return null
  const club = data.clubs.find((c) => c.id === viewer.clubId)
  const state = data.clubFirstSteps?.find((s) => s.clubId === viewer.clubId)
  if (!club || !state) return null
  // Each side of the club is set up, and put away, by whoever runs it (#877).
  const mine = clubFederationIds(club).filter((f) => coversFederation(viewer, f))
  const left = mine.filter((f) => !state.doneFederations?.includes(f))
  const adminIds = [viewer.id, ...data.users.filter((u) => u.clubId === club.id && u.role !== 'player').map((u) => u.id)]
  return {
    state: { ...state, done: state.done || (mine.length > 0 && left.length === 0) },
    federationIds: left.length > 0 ? left : mine,
    club, adminIds, players: data.players, teams: data.teams, phases: data.phases, games: data.games,
    playerSeasonLicences: data.playerSeasonLicences,
    divisions: data.divisions, competitions: data.competitions,
  }
}
