// Which federations of their club an administrator runs (#877).
//
// Shared domain logic — imported by the web app (@/lib/adminScope), the mobile
// app (@shared/lib/adminScope) and the API. Keep this module free of any
// browser/RN/Node deps.
//
// A club in two federations stays one club, but its administrators need not
// run both sides: someone who runs its FFTT side may play in the AGR for
// another club, and has no business with this one's AGR teams. So the role is
// a club's, for some of its federations — `adminFederations`, absent meaning
// the whole club, which is what every administrator was before.
//
// What belongs to one federation (a team, a calendar, a result, a licence) is
// asked with `viewerIn`; what belongs to the club (its details, its groups, its
// trainings) is any of its administrators'.
import type { Club, FederationLicence, Phase, Role, Team } from '../types'
import { clubFederationIds, FFTT_FEDERATION_ID, federationOfPhase } from './federations'
import { licencesOf } from './licences'

/** Anybody who may be an administrator, reduced to what the scope reads. */
export interface ScopedViewer {
  role: Role
  /** The federations they administer their club for; absent = all of them. */
  adminFederations?: string[]
}

/**
 * A viewer already judged for one federation. The rules on teams and matches
 * take only this: a raw `User`, whose scope nobody has read yet, does not
 * type-check there, so no screen and no route can forget the question.
 */
export type ViewerIn<V> = Omit<V, 'adminFederations'> & { adminFederations?: never }

/** Whether an administrator runs that federation's side of their club. */
export function coversFederation(viewer: ScopedViewer, federationId: string): boolean {
  if (viewer.role === 'general_admin') return true
  return viewer.role === 'club_admin' && (!viewer.adminFederations || viewer.adminFederations.includes(federationId))
}

/**
 * The viewer as one federation's side of the club sees them: an administrator
 * of the other side is a member there like any other — still the captain of
 * their team, still answering for themselves.
 */
export function viewerIn<V extends ScopedViewer>(viewer: V, federationId: string): ViewerIn<V> {
  const role: Role = viewer.role === 'club_admin' && !coversFederation(viewer, federationId) ? 'player' : viewer.role
  const judged = { ...viewer, role }
  delete judged.adminFederations
  return judged as ViewerIn<V>
}

/** The same, for what a phase holds: its teams, their matches, its poules. */
export function viewerInPhase<V extends ScopedViewer>(
  viewer: V, phaseId: string | undefined, phases: ReadonlyArray<Pick<Phase, 'id' | 'federationId'>>,
): ViewerIn<V> {
  return viewerIn(viewer, federationOfPhaseId(phaseId, phases))
}

/** A phase we do not hold reads as the FFTT's, as a phase without a federation does. */
const federationOfPhaseId = (phaseId: string | undefined, phases: ReadonlyArray<Pick<Phase, 'id' | 'federationId'>>) => {
  const phase = phases.find((p) => p.id === phaseId)
  return phase ? federationOfPhase(phase) : FFTT_FEDERATION_ID
}

type Licensee = { licenseNumber?: string; licences?: FederationLicence[] }
const federationsPlayed = (m: Licensee) =>
  licencesOf({ licenseNumber: m.licenseNumber ?? '', licences: m.licences }).map((l) => l.federationId)

/**
 * Whether the member is, at least in part, one of the viewer's: they hold a
 * licence in a federation the viewer runs, or none at all — somebody has to be
 * able to correct them. Says nothing of the club, which the caller asks first.
 */
export function coversMember(viewer: ScopedViewer, member: Licensee): boolean {
  if (!viewer.adminFederations) return true
  const played = federationsPlayed(member)
  return played.length === 0 || played.some((f) => coversFederation(viewer, f))
}

/**
 * Whether they are entirely the viewer's: archiving somebody, or moving them to
 * another club, takes them away from every federation they play in.
 */
export function coversWholeMember(viewer: ScopedViewer, member: Licensee): boolean {
  return !viewer.adminFederations || federationsPlayed(member).every((f) => coversFederation(viewer, f))
}

/**
 * The federations of a club a member is part of: those they administer, hold a
 * licence in, or have a team in. What the federation switch offers them — one
 * alone, and there is no switch. `undefined` when nothing narrows the club's
 * own list: a general admin, an administrator of the whole club, somebody of
 * another club, or a member nothing is known of yet.
 */
export function ownFederations(
  viewer: (ScopedViewer & { id: string; clubId?: string }) | null | undefined,
  club: Pick<Club, 'id' | 'affiliationNumber' | 'affiliations'> | undefined,
  data: {
    members: ReadonlyArray<{ id: string } & Licensee>
    teams: ReadonlyArray<Pick<Team, 'clubId' | 'phaseId' | 'playerIds' | 'captainId' | 'isArchived'>>
    phases: ReadonlyArray<Pick<Phase, 'id' | 'federationId'>>
  },
): string[] | undefined {
  if (!viewer || !club || viewer.role === 'general_admin' || viewer.clubId !== club.id) return undefined
  if (viewer.role === 'club_admin' && !viewer.adminFederations) return undefined
  const member = data.members.find((m) => m.id === viewer.id)
  const mine = new Set([
    ...(viewer.role === 'club_admin' ? viewer.adminFederations ?? [] : []),
    ...(member ? federationsPlayed(member) : []),
    ...data.teams
      .filter((t) => t.clubId === club.id && !t.isArchived && (t.captainId === viewer.id || (t.playerIds ?? []).includes(viewer.id)))
      .map((t) => federationOfPhaseId(t.phaseId, data.phases)),
  ])
  const own = clubFederationIds(club).filter((id) => mine.has(id))
  return own.length > 0 ? own : undefined
}

/**
 * What the club's own page switches between: the same, and for an administrator
 * the federations nobody runs yet, where anyone who runs the club may name the
 * first one (`canManageClubAdmins`).
 */
export function clubPageFederations(
  viewer: (ScopedViewer & { id: string; clubId?: string }) | null | undefined,
  club: Pick<Club, 'id' | 'affiliationNumber' | 'affiliations'>,
  data: Parameters<typeof ownFederations>[2] & { users: ReadonlyArray<ScopedViewer & { clubId?: string }> },
): string[] | undefined {
  const own = ownFederations(viewer, club, data)
  if (!own || viewer?.role !== 'club_admin') return own
  const unrun = clubFederationIds(club)
    .filter((f) => !data.users.some((u) => u.clubId === club.id && u.role === 'club_admin' && coversFederation(u, f)))
  return [...new Set([...own, ...unrun])]
}

/** A scope written down: none at all when it is the club's every federation. */
export function scopeOverClub(scope: readonly string[] | undefined, clubFederations: readonly string[]): string[] | undefined {
  if (!scope || clubFederations.every((f) => scope.includes(f))) return undefined
  return [...scope]
}
