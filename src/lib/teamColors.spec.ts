import { describe, expect, it } from 'vitest'
import { DEFAULT_TEAM_COLOR, newTeamColor, TEAM_COLORS, type ColoredTeam } from './teamColors'

const team = (number: number, o: Partial<ColoredTeam> = {}): ColoredTeam => ({ phaseId: 'p1', number, competitionId: 'men', ...o })

describe('the colour of a team an import creates (#852)', () => {
  it('tells a club’s teams of a phase apart', () => {
    const teams: ColoredTeam[] = []
    for (let n = 1; n <= TEAM_COLORS.length; n++) teams.push(team(n, { color: newTeamColor(team(n), teams) }))
    expect(new Set(teams.map((t) => t.color)).size).toBe(TEAM_COLORS.length)
    expect(TEAM_COLORS).toContain(newTeamColor(team(13), teams))
  })
  it('counts a team without a colour as the red it is drawn in', () => {
    expect(newTeamColor(team(2), [team(1)])).not.toBe(DEFAULT_TEAM_COLOR)
  })
  it('keeps the colour the team wore in the phase before', () => {
    const before = [team(2, { phaseId: 'p0', color: '#123456' })]
    expect(newTeamColor(team(2), before)).toBe('#123456')
    // Another championship's team 2 is another team (#855); and a colour taken is taken.
    expect(newTeamColor(team(2, { competitionId: 'youth' }), before)).toBe(DEFAULT_TEAM_COLOR)
    expect(newTeamColor(team(2), [...before, team(1, { color: '#123456' })])).toBe(DEFAULT_TEAM_COLOR)
  })
  it('stays readable under a white number', () => {
    const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    for (const c of TEAM_COLORS) {
      const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(c.slice(i, i + 2), 16) / 255))
      expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05), c).toBeGreaterThan(4)
    }
  })
})
