import { describe, expect, it } from 'vitest'
import type { Club, Game, Phase, Player, Team } from '../types'
import { firstSteps, firstStepsLeft, firstStepTitles, type FirstStepsInput } from './firstSteps'

const club = { id: 'c', displayName: 'Valmont TT', affiliationNumber: '06680901', affiliations: [], addresses: [], channels: [], isArchived: false } as Club
const team = (o: Partial<Team> = {}) => ({ id: 't1', clubId: 'c', phaseId: 'p', number: 1, captainId: '', gameLocationId: '', playerIds: [], isArchived: false, ...o }) as Team
const input = (o: Partial<FirstStepsInput> = {}): FirstStepsInput => ({
  state: { clubId: 'c', checked: false, shared: false, done: false },
  club, adminIds: ['me'], players: [], teams: [], phases: [{ id: 'p', status: 'active', seasonId: '27' } as Phase], games: [],
  playerSeasonLicences: [{ seasonId: '27', playerId: 'x' }], ...o,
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
    const x = { ...me, id: 'x', licenseNumber: '6890001' }
    expect(done(input({ players: [me, x] }))).toEqual(['members'])
    // Invited together, two administrators are not an imported list (#852).
    expect(done(input({ adminIds: ['me', 'x'], players: [me, x] }))).toEqual([])
    // A team is imported once it is set up, and its matches are another import.
    const captained = team({ captainId: 'x' })
    expect(done(input({ teams: [captained] }))).toEqual(['teams'])
    expect(done(input({ teams: [captained, team({ id: 't2' })] }))).toEqual([])
    const home = { homeTeamId: 't1', awayTeamId: 'z' } as Game
    const away = { homeTeamId: 'y', awayTeamId: 't1' } as Game
    expect(done(input({ teams: [captained], games: [home, away] }))).toEqual(['teams', 'calendar'])
  })
  it('does not take a member typed in by hand for the federation’s list (#883)', () => {
    const typed = { id: 'x', clubId: 'c', status: 'active', licenseNumber: '' } as Player
    expect(done(input({ players: [typed] }))).toEqual([])
    // With a licence number either: nobody has read the FFTT's list this season.
    const licensed = [{ ...typed, licenseNumber: '6890001' }]
    expect(done(input({ players: licensed, playerSeasonLicences: [] }))).toEqual([])
    expect(done(input({ players: licensed, playerSeasonLicences: [{ seasonId: '26', playerId: 'x' }] }))).toEqual([])
    // At the AGR alone, its licence is what tells.
    const agr = { ...club, affiliationNumber: '', affiliations: [{ federationId: 'agr', affiliationNumber: '680901' }] }
    expect(done(input({ club: agr, players: licensed }))).toEqual([])
    expect(done(input({ club: agr, players: [{ ...typed, licences: [{ federationId: 'agr', number: '351101' }] }] }))).toEqual(['members'])
  })
  it('does not wait for a captain, which every import leaves optional', () => {
    const teams = [team({ gameLocationId: 'hall', captainId: 'x' }), team({ id: 't2', number: 2, gameLocationId: 'hall' })]
    const step = firstSteps(input({ teams })).find((s) => s.id === 'teams')
    expect(step).toMatchObject({ done: true, reminder: 'Capitaine à désigner : équipe 2.' })
    expect(step?.missing).toBeUndefined()
  })
  it('names the teams that hold a step open', () => {
    const teams = [
      team({ gameLocationId: 'hall', divisionId: 'men' }),
      team({ id: 't3', number: 3, divisionId: 'men' }),
      team({ id: 'y1', gameLocationId: 'hall', divisionId: 'youth' }),
    ]
    const games = [{ homeTeamId: 't1', awayTeamId: 'z' }, { homeTeamId: 'y', awayTeamId: 't1' }] as Game[]
    const steps = firstSteps(input({
      teams, games,
      divisions: [{ id: 'men', competitionId: 'm' }, { id: 'youth', competitionId: 'j' }],
      competitions: [{ id: 'm', displayName: 'Masculin' }, { id: 'j', displayName: 'Jeunes' }],
    }))
    expect(steps.find((s) => s.id === 'teams')).toMatchObject({ done: false, missing: ['Reste à importer : équipe 3 (Masculin).'] })
    expect(steps.find((s) => s.id === 'calendar')).toMatchObject({
      done: false, missing: ['Pas encore de calendrier : équipe 1 (Jeunes), équipe 3 (Masculin).'],
    })
  })
  // The FFTT opens phase 2 before it has engaged anybody in it.
  it('counts the phase the club was brought in for, while the next one has no teams', () => {
    const phases = [
      { id: 'p1', name: 'Phase 1', seasonId: '27', status: 'archived' }, { id: 'p2', name: 'Phase 2', seasonId: '27', status: 'active' },
      { id: 'old', name: 'Phase 1', seasonId: '26', status: 'archived' },
    ] as Phase[]
    const first = team({ phaseId: 'p1', gameLocationId: 'hall' })
    const games = [{ homeTeamId: 't1', awayTeamId: 'z' }, { homeTeamId: 'y', awayTeamId: 't1' }] as Game[]
    const whole = ['teams', 'calendar']
    expect(done(input({ phases, games, teams: [first] }))).toEqual(whole)
    // Nor do phase 2's teams reopen it, as they come in or as opponents.
    for (const o of [{}, { gameLocationId: 'hall' }]) {
      expect(done(input({ phases, games, teams: [first, team({ id: 't2', phaseId: 'p2', ...o })] }))).toEqual(whole)
    }
    // What phase 1 still lacks is said; last season, or a phase to come, is no answer.
    expect(firstSteps(input({ phases, teams: [first, team({ id: 't2', number: 2, phaseId: 'p1' })] })).find((s) => s.id === 'teams'))
      .toMatchObject({ done: false, missing: ['Reste à importer : équipe 2.'] })
    // And its calendar is imported from that phase's journées.
    expect(firstSteps(input({ phases, teams: [first] })).find((s) => s.id === 'calendar'))
      .toMatchObject({ done: false, path: '/journees?phase=p1' })
    expect(done(input({ phases, games, teams: [{ ...first, phaseId: 'old' }] }))).toEqual([])
    const starting = [{ ...phases[0], status: 'active' }, { ...phases[1], status: 'archived' }] as Phase[]
    expect(done(input({ phases: starting, games, teams: [{ ...first, phaseId: 'p2' }] }))).toEqual([])
  })
  it('is not fooled by a team another club’s calendar brought in', () => {
    // One match, against that club, and no captain: this club has done nothing yet.
    const known = input({ teams: [team()], games: [{ homeTeamId: 'z', awayTeamId: 't1' } as Game] })
    expect(done(known)).toEqual([])
    expect(firstSteps(known).some((s) => s.missing || s.reminder)).toBe(false)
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
    const phases = [{ id: 'p', status: 'active', seasonId: '27' }, { id: 'a', status: 'active', seasonId: '27', federationId: 'agr' }] as Phase[]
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
      // Its screen opens on what is left, not on the federation already done.
      expect(step(half, 'members')?.federationId).toBe('agr')
      expect(step(half, 'calendar')?.federationId).toBeUndefined()
      const players = [{ ...member, licences: [{ federationId: 'agr', number: '351101' }] }]
      const whole = input({ club: both, phases, games, teams: [fftt, agr], players })
      expect(done(whole)).toEqual(['members', 'teams', 'calendar'])
      expect(step(whole, 'teams')?.half).toBeUndefined()
    })
    it('say which team of which federation is left', () => {
      const teams = [{ ...fftt, captainId: '', gameLocationId: 'hall' }, agr, team({ id: 't3', number: 2, phaseId: 'a' })]
      const g3 = [{ homeTeamId: 't3', awayTeamId: 'z' }, { homeTeamId: 'y', awayTeamId: 't3' }] as Game[]
      expect(step(input({ club: both, phases, games, teams }), 'teams')).toMatchObject({
        done: false, half: 'Fait pour la FFTT, reste l’AGR.',
        missing: ['Reste à importer : équipe 2 AGR.'], reminder: 'Capitaine à désigner : équipe 1 FFTT.',
      })
      expect(step(input({ club: both, phases, games: [...games, ...g3], teams }), 'teams'))
        .toMatchObject({ done: false, missing: ['Ni capitaine ni joueurs : équipe 2 AGR.'] })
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
