// Shared domain logic — where each player an imported match sheet names stands:
// in the squad they played for, a renfort from another team, or in no team at
// all, and then offered to that squad (#869). Imported by the web app
// (@/lib/squadSuggestions) and the mobile app (@shared/lib/squadSuggestions):
// keep it free of any browser/RN/Node deps.
//
// Offered one by one, never done by the import itself: playing once for a
// team does not put somebody in it.
import type { Team } from '../types'
import type { SheetLineupLine } from './ffttGameSheet'

export type SquadPlace = 'squad' | 'renfort' | 'none'

export interface SheetSquadRow {
  teamId: string
  playerId: string
  place: SquadPlace
  /** The club's other team of the phase a renfort comes from. */
  fromTeamId?: string
}

/** A box is one (team, player): a match between two of the club's teams has two lists. */
export const squadRowKey = (row: Pick<SheetSquadRow, 'teamId' | 'playerId'>) => `${row.teamId}|${row.playerId}`

/**
 * One row per recognised player, in the sheet's order. Whoever is in no team of
 * the club this phase may join, whatever the competition's categories or group
 * say (#482, #604): the federation's own sheet has them playing for this team.
 */
export function sheetSquadRows(
  line: Pick<SheetLineupLine, 'teamId' | 'playedIds'>,
  teams: Pick<Team, 'id' | 'clubId' | 'phaseId' | 'playerIds' | 'isArchived'>[],
): SheetSquadRow[] {
  const team = teams.find((t) => t.id === line.teamId)
  if (!team) return []
  const others = teams.filter((t) =>
    t.id !== team.id && t.clubId === team.clubId && t.phaseId === team.phaseId && !t.isArchived)
  return line.playedIds.map((playerId) => {
    const row = { teamId: team.id, playerId }
    if (team.playerIds?.includes(playerId)) return { ...row, place: 'squad' }
    const from = others.find((t) => t.playerIds?.includes(playerId))
    return from ? { ...row, place: 'renfort', fromTeamId: from.id } : { ...row, place: 'none' }
  })
}

/** Matches played for one team from which the import ticks the box itself. */
export const REGULAR_MATCHES = 3

export interface SquadCandidate {
  teamId: string
  playerId: string
  /** Matches played for that team, in the sheets read. */
  matches: number
}

/**
 * Who a whole import's sheets have playing without being in any team of the
 * phase (#852): one row per player, for the team they played most for — a
 * player is in one team per phase — by team number, the most regular first.
 */
export function squadCandidates(
  lines: Pick<SheetLineupLine, 'teamId' | 'playedIds'>[],
  teams: Pick<Team, 'id' | 'number' | 'clubId' | 'phaseId' | 'playerIds' | 'isArchived'>[],
): SquadCandidate[] {
  const counted = new Map<string, SquadCandidate>()
  for (const row of lines.flatMap((l) => sheetSquadRows(l, teams))) {
    if (row.place !== 'none') continue
    const key = squadRowKey(row)
    counted.set(key, { teamId: row.teamId, playerId: row.playerId, matches: (counted.get(key)?.matches ?? 0) + 1 })
  }
  const teamOf = (c: SquadCandidate) => teams.find((t) => t.id === c.teamId)
  const number = (c: SquadCandidate) => teamOf(c)?.number ?? 0
  const best = new Map<string, SquadCandidate>()
  for (const c of [...counted.values()].sort((a, b) => b.matches - a.matches || number(a) - number(b))) {
    const key = `${teamOf(c)?.phaseId}|${c.playerId}`
    if (!best.has(key)) best.set(key, c)
  }
  return [...best.values()].sort((a, b) => number(a) - number(b) || b.matches - a.matches)
}

/** The boxes ticked to begin with: whoever played regularly. */
export const regularKeys = (candidates: SquadCandidate[]): ReadonlySet<string> =>
  new Set(candidates.filter((c) => c.matches >= REGULAR_MATCHES).map(squadRowKey))

/** « 6 matchs · Ajouter à l'équipe 3 » */
export function squadCandidateLabel(c: SquadCandidate, teams: Pick<Team, 'id' | 'number'>[]): string {
  return `${c.matches === 1 ? '1 match' : `${c.matches} matchs`} · ${squadRowLabel({ ...c, place: 'none' }, teams)}`
}

export const SQUAD_CANDIDATES_TITLE = 'Joueurs sans équipe'
export const SQUAD_CANDIDATES_NOTE =
  `Ils ont joué sans être dans l'effectif d'une équipe. Ceux qui ont joué au moins ${REGULAR_MATCHES} matchs sont cochés.`
export const addPlayersLabel = (n: number) => (n === 1 ? 'Ajouter 1 joueur' : `Ajouter ${n} joueurs`)
export const playersAddedSentence = (n: number) =>
  n === 1 ? '1 joueur ajouté à son équipe.' : `${n} joueurs ajoutés à leur équipe.`

/** The squads to write: each team once, with everyone ticked for it. */
export function squadsToSave(
  accepted: Pick<SheetSquadRow, 'teamId' | 'playerId'>[],
  teams: Pick<Team, 'id' | 'playerIds'>[],
): { teamId: string; playerIds: string[] }[] {
  return [...new Set(accepted.map((s) => s.teamId))].flatMap((teamId) => {
    const team = teams.find((t) => t.id === teamId)
    if (!team) return []
    const added = accepted.filter((s) => s.teamId === teamId).map((s) => s.playerId)
    return [{ teamId, playerIds: [...new Set([...(team.playerIds ?? []), ...added])] }]
  })
}

/** What stands beside the name: the team, where they come from, or the offer. */
export function squadRowLabel(row: SheetSquadRow, teams: Pick<Team, 'id' | 'number'>[]): string {
  const number = (id: string | undefined) => teams.find((t) => t.id === id)?.number ?? '?'
  switch (row.place) {
    case 'squad': return `Équipe ${number(row.teamId)}`
    case 'renfort': return `Renfort · Équipe ${number(row.fromTeamId)}`
    case 'none': return `Ajouter à l'équipe ${number(row.teamId)}`
  }
}

/** A name on the sheet we could not turn into a member. */
export function unknownRowLabel(match: { ambiguous: boolean }): string {
  return match.ambiguous ? 'Plusieurs licenciés de ce nom' : 'Non reconnu au club'
}
