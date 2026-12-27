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
  it('gives a number its usual colour, whatever phase is imported first', () => {
    expect(newTeamColor(team(1), [])).toBe(DEFAULT_TEAM_COLOR)
    expect(newTeamColor(team(2), [team(1)])).toBe(TEAM_COLORS[1])
    // Phase 1's team 1, still without a colour, does not take red from phase 2's.
    expect(newTeamColor(team(1, { phaseId: 'p2' }), [team(1), team(2, { phaseId: 'p2' })])).toBe(DEFAULT_TEAM_COLOR)
  })
  it('keeps the colour the team wore in the phase before', () => {
    const before = [team(2, { phaseId: 'p0', color: '#123456' })]
    expect(newTeamColor(team(2), before)).toBe('#123456')
    // Another championship's team 2 wears it too, but its own comes first (#855).
    expect(newTeamColor(team(2, { competitionId: 'agr' }), before)).toBe('#123456')
    const both = [team(2, { phaseId: 'p0', competitionId: 'agr', color: '#654321' }), ...before]
    expect(newTeamColor(team(2, { competitionId: 'agr' }), both)).toBe('#654321')
    // A colour another number of the phase wears is taken.
    expect(newTeamColor(team(2), [...before, team(1, { color: '#123456' })])).toBe(TEAM_COLORS[1])
  })
  it('stays readable under a white number', () => {
    const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    for (const c of TEAM_COLORS) {
      const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(c.slice(i, i + 2), 16) / 255))
      expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05), c).toBeGreaterThan(4)
    }
  })
})
