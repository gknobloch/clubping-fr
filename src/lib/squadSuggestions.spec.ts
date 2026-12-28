import { describe, expect, it } from 'vitest'
import {
  regularKeys, sheetSquadRows, squadCandidateLabel, squadCandidates, squadRowLabel, squadsToSave,
} from './squadSuggestions'

// #869 — who played, and which team each one is in.
const team = (id: string, number: number, playerIds: string[], extra = {}) =>
  ({ id, number, clubId: 'c', phaseId: 'ph', playerIds, isArchived: false, ...extra })
const teams = [
  team('t1', 1, ['a']),
  team('t2', 2, ['b']),
  team('old', 1, ['c'], { phaseId: 'ph0' }),
  team('gone', 3, ['e'], { isArchived: true }),
  team('away', 1, ['f'], { clubId: 'other' }),
]

describe('sheetSquadRows', () => {
  it('says the squad, a renfort’s own team, or that they are in none this phase', () => {
    const rows = sheetSquadRows({ teamId: 't1', playedIds: ['a', 'b', 'c', 'e', 'f'] }, teams)
    expect(rows.map((r) => r.place)).toEqual(['squad', 'renfort', 'none', 'none', 'none'])
    expect(rows.slice(0, 3).map((r) => squadRowLabel(r, teams)))
      .toEqual(['Équipe 1', 'Renfort · Équipe 2', "Ajouter à l'équipe 1"])
  })
})

describe('squadCandidates', () => {
  const line = (teamId: string, ...playedIds: string[]) => ({ teamId, playedIds })

  it('offers whoever is in no team, ticked from three matches for that team', () => {
    const rows = squadCandidates([
      line('t1', 'a', 'x', 'y'), line('t1', 'b', 'x', 'y'), line('t1', 'a', 'x', 'z'),
    ], teams)
    expect(rows).toEqual([
      { teamId: 't1', playerId: 'x', matches: 3 },
      { teamId: 't1', playerId: 'y', matches: 2 },
      { teamId: 't1', playerId: 'z', matches: 1 },
    ])
    expect([...regularKeys(rows)]).toEqual(['t1|x'])
    expect(rows.slice(1).map((r) => squadCandidateLabel(r, teams)))
      .toEqual(["2 matchs · Ajouter à l'équipe 1", "1 match · Ajouter à l'équipe 1"])
  })

  it('offers a player to one team a phase, the one they played most for', () => {
    const rows = squadCandidates([line('t1', 'x'), line('t2', 'x'), line('t2', 'x'), line('old', 'x')], teams)
    expect(rows.map((r) => [r.teamId, r.matches])).toEqual([['old', 1], ['t2', 2]])
  })
})

describe('squadsToSave', () => {
  it('writes each squad once, with everyone accepted for it', () => {
    expect(squadsToSave([{ teamId: 't1', playerId: 'c' }, { teamId: 't1', playerId: 'e' }], teams))
      .toEqual([{ teamId: 't1', playerIds: ['a', 'c', 'e'] }])
    expect(squadsToSave([], teams)).toEqual([])
  })
})
