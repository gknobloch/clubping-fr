import { describe, expect, it } from 'vitest'
import { sheetSquadRows, squadRowLabel, squadsToSave } from './squadSuggestions'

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

describe('squadsToSave', () => {
  it('writes each squad once, with everyone accepted for it', () => {
    expect(squadsToSave([{ teamId: 't1', playerId: 'c' }, { teamId: 't1', playerId: 'e' }], teams))
      .toEqual([{ teamId: 't1', playerIds: ['a', 'c', 'e'] }])
    expect(squadsToSave([], teams)).toEqual([])
  })
})
