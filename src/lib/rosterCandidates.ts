// Shared domain logic — who may join a team's squad, and why the others are
// not offered. Imported by the web app (@/lib/rosterCandidates) and the mobile
// app (@shared/lib/rosterCandidates): keep it free of any browser/RN/Node deps.
//
// The picker used to leave people out without a word: a competition reserved
// to a group (#604) showed the squad alone, which reads as a broken screen.
import type { GameSelection, Team } from '../types'
import {
  competitionGroupOf, competitionOfDivision, playerEligibility, type EligiblePlayer, type TeamEligibilityContext,
} from './competitionEligibility'

export interface RosterCandidates<P> {
  /** The squad, and everyone who may join it. */
  offered: P[]
  /** Why the club's other active members are not there; null when nobody is left out. */
  leftOut: string | null
}

/**
 * One team per phase, and the competition's own rule (#482, #604) — except for
 * whoever is already in the squad, or already in one of this team's line-ups:
 * the restriction bears on who could be brought in, not on who has played.
 */
export function rosterCandidates<P extends EligiblePlayer & { clubId: string | null; status: string }>(
  team: { id?: string; clubId: string; phaseId: string; divisionId?: string; playerIds: string[] },
  players: P[],
  data: TeamEligibilityContext & {
    teams: Pick<Team, 'id' | 'phaseId' | 'playerIds' | 'isArchived'>[]
    gameSelections: Pick<GameSelection, 'teamId' | 'playerIds'>[]
  },
): RosterCandidates<P> {
  const squad = new Set(team.playerIds)
  const elsewhere = new Set(data.teams
    .filter((t) => t.phaseId === team.phaseId && t.id !== team.id && !t.isArchived)
    .flatMap((t) => t.playerIds ?? []))
  const played = new Set(data.gameSelections.filter((s) => s.teamId === team.id).flatMap((s) => s.playerIds))
  const competition = competitionOfDivision(team.divisionId, data.divisions, data.competitions)
  const group = competition
    && competitionGroupOf(team.clubId, competition.id, data.competitionGroups, data.memberGroups)

  let inOtherTeam = 0
  let outOfGroup = 0
  let outOfCategory = 0
  const offered = players.filter((p) => {
    if (p.clubId !== team.clubId) return false
    if (squad.has(p.id)) return true
    if (p.status !== 'active') return false
    if (elsewhere.has(p.id)) { inOtherTeam++; return false }
    if (!competition || played.has(p.id)) return true
    const { eligible, reason } = playerEligibility(p, competition, group)
    if (eligible) return true
    if (reason === 'not_in_group') outOfGroup++
    else outOfCategory++
    return false
  })

  const reasons = [
    inOtherTeam && `${inOtherTeam} dans une autre équipe`,
    outOfGroup && `${outOfGroup} hors du groupe « ${group?.displayName} », auquel le club réserve cette compétition`,
    outOfCategory && `${outOfCategory} hors des catégories de la compétition`,
  ].filter(Boolean)
  return { offered, leftOut: reasons.length ? `Non proposés : ${reasons.join(' ; ')}.` : null }
}
