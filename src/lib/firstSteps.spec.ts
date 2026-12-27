import { describe, expect, it } from 'vitest'
import type { Club, Game, Phase, Player, Team } from '../types'
import { firstSteps, firstStepsLeft, firstStepTitles, type FirstStepsInput } from './firstSteps'

const club = { id: 'c', displayName: 'Valmont TT', affiliationNumber: '06680901', affiliations: [], addresses: [], channels: [], isArchived: false } as Club
const team = (o: Partial<Team> = {}) => ({ id: 't1', clubId: 'c', phaseId: 'p', number: 1, captainId: '', isArchived: false, ...o }) as Team
const input = (o: Partial<FirstStepsInput> = {}): FirstStepsInput => ({
  state: { clubId: 'c', checked: false, shared: false, done: false },
  club, adminIds: ['me'], players: [], teams: [], phases: [{ id: 'p', status: 'active' } as Phase], games: [], ...o,
})
const done = (i: FirstStepsInput) => firstSteps(i).filter((s) => s.done).map((s) => s.id)

describe('the first steps of an invited club (#852)', () => {
  it('starts with five of them', () => {
    expect(done(input())).toEqual([])
    expect(firstStepsLeft(input())).toBe(5)
  })
  it('reads the members, the teams and the calendar off the data', () => {
    const me = { id: 'me', clubId: 'c', status: 'active' } as Player
    expect(done(input({ players: [me] }))).toEqual([])
    expect(done(input({ players: [me, { ...me, id: 'x' }] }))).toEqual(['members'])
    // Invited together, two administrators are not an imported list (#852).
    expect(done(input({ adminIds: ['me', 'x'], players: [me, { ...me, id: 'x' }] }))).toEqual([])
    // A team is imported once it has its captain, and its matches are another import.
    const captained = team({ captainId: 'x' })
    expect(done(input({ teams: [captained] }))).toEqual(['teams'])
    expect(done(input({ teams: [captained, team({ id: 't2' })] }))).toEqual([])
    const home = { homeTeamId: 't1', awayTeamId: 'z' } as Game
    const away = { homeTeamId: 'y', awayTeamId: 't1' } as Game
    expect(done(input({ teams: [captained], games: [home, away] }))).toEqual(['teams', 'calendar'])
  })
  it('is not fooled by a team another club’s calendar brought in', () => {
    // One match, against that club, and no captain: this club has done nothing yet.
    expect(done(input({ teams: [team()], games: [{ homeTeamId: 'z', awayTeamId: 't1' } as Game] }))).toEqual([])
  })
  it('has one step for the teams and the calendar where one file brings both', () => {
    const agr = { ...club, affiliationNumber: '', affiliations: [{ federationId: 'agr', affiliationNumber: '680901' }] }
    const games = [{ homeTeamId: 't1', awayTeamId: 'z' }, { homeTeamId: 'y', awayTeamId: 't1' }] as Game[]
    expect(firstSteps(input({ club: agr })).map((s) => s.id)).toEqual(['club', 'members', 'teams', 'share'])
    expect(done(input({ club: agr, teams: [team({ captainId: 'x' })] }))).toEqual([])
    expect(done(input({ club: agr, teams: [team({ captainId: 'x' })], games }))).toEqual(['teams'])
  })
  describe('of a club of two federations', () => {
    const both = { ...club, affiliations: [{ federationId: 'agr', affiliationNumber: '680901' }] }
    const phases = [{ id: 'p', status: 'active' }, { id: 'a', status: 'active', federationId: 'agr' }] as Phase[]
    const games = ['t1', 't2'].flatMap((id) => [{ homeTeamId: id, awayTeamId: 'z' }, { homeTeamId: 'y', awayTeamId: id }]) as Game[]
    const fftt = team({ captainId: 'x' })
    const agr = team({ id: 't2', phaseId: 'a', captainId: 'x' })
    const member = { id: 'x', clubId: 'c', status: 'active', licenseNumber: '6890001' } as Player
    const step = (i: FirstStepsInput, id: string) => firstSteps(i).find((s) => s.id === id)

    it('are done once both have been brought in, and say which is left', () => {
      const half = input({ club: both, phases, games, teams: [fftt], players: [member] })
      expect(done(half)).toEqual(['calendar'])
      expect(step(half, 'members')?.half).toBe('Fait pour la FFTT, reste l’AGR.')
      expect(step(half, 'teams')?.half).toBe('Fait pour la FFTT, reste l’AGR.')
      const players = [{ ...member, licences: [{ federationId: 'agr', number: '351101' }] }]
      const whole = input({ club: both, phases, games, teams: [fftt, agr], players })
      expect(done(whole)).toEqual(['members', 'teams', 'calendar'])
      expect(step(whole, 'teams')?.half).toBeUndefined()
    })
    it('wait for no teams where the federation has no active phase', () => {
      expect(done(input({ club: both, phases: [phases[0]], games, teams: [fftt] }))).toEqual(['teams', 'calendar'])
    })
  })
  it('is over once put away, whatever is left', () => {
    expect(firstStepsLeft(input({ state: { clubId: 'c', checked: false, shared: false, done: true } }))).toBeNull()
    expect(firstStepsLeft(null)).toBeNull()
  })
  it('speaks of the club’s own federations', () => {
    expect(firstStepTitles(['fftt']).members.detail).not.toContain('AGR')
    expect(firstStepTitles(['agr']).teams.title).toBe('Importer les équipes et le calendrier')
    expect(firstStepTitles(['agr']).teams.detail).toMatch(/^AGR : le calendrier de chaque poule/)
    expect(firstStepTitles(['fftt', 'agr']).members.detail).toMatch(/FFTT.*AGR/)
  })
})
