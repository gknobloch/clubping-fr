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
 * The colour of a team being created. Teams of the same number wear the same
 * one: what the same team wears in another phase, else what the club's other
 * championship gave that number, else the colour that number always gets. A
 * colour an other number of this phase already wears is passed over, so a list
 * still tells them apart. `clubTeams` is the club's own teams, every phase,
 * oldest first.
 *
 * A team without a colour counts for nothing here: it is drawn in red, but an
 * opponent an import has just met is about to get its own, and reading it as
 * red gave phase 2's team 1 another colour than phase 1's.
 */
export function newTeamColor(team: Omit<ColoredTeam, 'color'>, clubTeams: readonly ColoredTeam[]): string {
  const colored = clubTeams.filter((t) => !!t.color)
  const used = new Set(colored.filter((t) => t.phaseId === team.phaseId && t.number !== team.number)
    .map((t) => t.color!.toLowerCase()))
  const alike = colored.filter((t) => t.number === team.number)
  const own = alike.filter((t) => t.phaseId !== team.phaseId && sameCompetition(t.competitionId, team.competitionId)).slice(-1)[0]
  const usual = TEAM_COLORS[Math.max(0, team.number - 1) % TEAM_COLORS.length]
  const wanted = [own?.color, alike[alike.length - 1]?.color, usual]
  return wanted.find((c): c is string => !!c && !used.has(c.toLowerCase())) ?? TEAM_COLORS.find((c) => !used.has(c)) ?? usual
}
