// The colour an import gives a team (#852).
//
// A team's colour is what tells it apart on a badge, a list or the matrix. The
// imports left it empty, so every team of a new club wore the same brand red.
// Shared by the web and the API: no DOM and no database here.
import { sameCompetition } from './teamCompetition'

/** What a team without a colour is drawn in. */
export const DEFAULT_TEAM_COLOR = '#e23b3b'

/** Told apart from one another, and dark enough for the white number on them. */
export const TEAM_COLORS: readonly string[] = [
  DEFAULT_TEAM_COLOR, '#2563eb', '#15803d', '#7c3aed', '#c2410c', '#0e7490',
  '#be185d', '#1e3a8a', '#4d7c0f', '#92400e', '#0f766e', '#475569',
]

export interface ColoredTeam {
  phaseId: string
  number: number
  color?: string | null
  competitionId?: string | null
}

/**
 * The colour of a team being created: the one the same team wears in another
 * phase, else the first the club does not use in this one. `clubTeams` is the
 * club's own teams, every phase, oldest first. Not a random draw: twelve teams
 * would collide long before the colours run out.
 */
export function newTeamColor(team: Omit<ColoredTeam, 'color'>, clubTeams: readonly ColoredTeam[]): string {
  const used = new Set(clubTeams.filter((t) => t.phaseId === team.phaseId)
    .map((t) => (t.color || DEFAULT_TEAM_COLOR).toLowerCase()))
  const [last] = clubTeams.filter((t) => t.phaseId !== team.phaseId && t.number === team.number && !!t.color
    && sameCompetition(t.competitionId, team.competitionId)).slice(-1)
  const before = last?.color
  if (before && !used.has(before.toLowerCase())) return before
  return TEAM_COLORS.find((c) => !used.has(c)) ?? TEAM_COLORS[Math.max(0, team.number - 1) % TEAM_COLORS.length]
}
