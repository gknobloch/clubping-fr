import { describe, expect, it } from 'vitest'
import type { Club, Game, Phase, Player, Team } from '../types'
import { firstSteps, firstStepsLeft, firstStepTitles, type FirstStepsInput } from './firstSteps'

const club = { id: 'c', displayName: 'Valmont TT', affiliationNumber: '06680901', affiliations: [], addresses: [], channels: [], isArchived: false } as Club
const team = (o: Partial<Team> = {}) => ({ id: 't1', clubId: 'c', phaseId: 'p', number: 1, captainId: '', isArchived: false, ...o }) as Team
const input = (o: Partial<FirstStepsInput> = {}): FirstStepsInput => ({
  state: { clubId: 'c', checked: false, shared: false, done: false },
  club, viewerId: 'me', players: [], teams: [], phases: [{ id: 'p', status: 'active' } as Phase], games: [], ...o,
})
const done = (i: FirstStepsInput) => firstSteps(i).filter((s) => s.done).map((s) => s.id)

describe('the first steps of an invited club (#852)', () => {
  it('starts with five of them', () => {
    expect(done(input())).toEqual([])
    expect(firstStepsLeft(input())).toBe(5)
  })
  it('reads the members, the calendar and the captains off the data', () => {
    const me = { id: 'me', clubId: 'c', status: 'active' } as Player
    expect(done(input({ players: [me] }))).toEqual([])
    expect(done(input({ players: [me, { ...me, id: 'x' }] }))).toEqual(['members'])
    // Teams alone are not a calendar; one team without a captain is not done.
    expect(done(input({ teams: [team()] }))).toEqual([])
    const game = { homeTeamId: 'z', awayTeamId: 't1' } as Game
    expect(done(input({ teams: [team({ captainId: 'x' })], games: [game] }))).toEqual(['teams', 'captains'])
    expect(done(input({ teams: [team({ captainId: 'x' }), team({ id: 't2' })], games: [game] }))).toEqual(['teams'])
  })
  it('is over once put away, whatever is left', () => {
    expect(firstStepsLeft(input({ state: { clubId: 'c', checked: false, shared: false, done: true } }))).toBeNull()
    expect(firstStepsLeft(null)).toBeNull()
  })
  it('speaks of the club’s own federations', () => {
    expect(firstStepTitles(['fftt']).members.detail).not.toContain('AGR')
    expect(firstStepTitles(['agr']).teams.detail).toBe('AGR : le PDF du calendrier de chaque poule.')
    expect(firstStepTitles(['fftt', 'agr']).members.detail).toMatch(/FFTT.*AGR/)
  })
})
