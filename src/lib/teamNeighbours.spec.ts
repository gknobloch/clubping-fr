import { describe, expect, it } from 'vitest'
import type { Competition, Division, Team } from '../types'
import { teamNeighbours } from './teamNeighbours'

const team = (id: string, number: number, over: Partial<Team> = {}) =>
  ({ id, number, clubId: 'c1', phaseId: 'ph1', divisionId: 'senior', ...over }) as Team
const divisions = [
  { id: 'senior', competitionId: 'k1' }, { id: 'youth', competitionId: 'k2' },
] as Division[]
const competitions = [{ id: 'k1' }, { id: 'k2' }] as Competition[]
const of = (id: string, teams: Team[]) => teamNeighbours(id, { teams, divisions, competitions })

describe('teamNeighbours (#868)', () => {
  it('follows the Équipes list: by competition, then by number', () => {
    const teams = [team('y1', 1, { divisionId: 'youth' }), team('s10', 10), team('s2', 2)]
    expect(of('s10', teams)).toEqual({ index: 1, total: 3, previousId: 's2', nextId: 'y1' })
    expect(of('y1', teams)).toEqual({ index: 2, total: 3, previousId: 's10', nextId: undefined })
  })

  it('stays in the club and in the phase, and is null for a team alone in it', () => {
    const teams = [team('a', 1), team('b', 2, { phaseId: 'ph2' }), team('c', 3, { clubId: 'c2' })]
    expect(of('a', teams)).toBeNull()
    expect(of('nobody', teams)).toBeNull()
  })
})
