import { describe, expect, it } from 'vitest'
import { squadSuggestions, squadsToSave } from './squadSuggestions'

// #869 — who played and could join the squad.
const data = {
  teams: [
    { id: 't1', clubId: 'c', phaseId: 'ph', divisionId: 'd', playerIds: ['a'] },
    { id: 't2', clubId: 'c', phaseId: 'ph', divisionId: 'd', playerIds: ['b'] },
    { id: 'old', clubId: 'c', phaseId: 'ph0', divisionId: 'd', playerIds: ['c'] },
  ],
  seasons: [{ id: '27', status: 'active' as const }],
  playerSeasonCategories: [{ seasonId: '27', playerId: 'c', category: 'S' }, { seasonId: '27', playerId: 'e', category: 'J' }],
  divisions: [{ id: 'd', competitionId: 'comp' }],
  competitions: [] as never[],
  competitionGroups: [],
  memberGroups: [],
}
const lines = [{ teamId: 't1', playedIds: ['a', 'b', 'c', 'e'] }]

describe('squadSuggestions', () => {
  it('offers who is in no team this phase: not the squad, not a renfort, whatever the last phase', () => {
    expect(squadSuggestions(lines, data).map((s) => s.playerId)).toEqual(['c', 'e'])
  })

  it('leaves out whom the competition does not admit', () => {
    const competitions = [{ id: 'comp', displayName: 'Seniors', categories: ['S'], sortOrder: 1, isArchived: false }] as never[]
    expect(squadSuggestions(lines, { ...data, competitions }).map((s) => s.playerId)).toEqual(['c'])
  })

  it('writes each squad once, with everyone accepted for it', () => {
    expect(squadsToSave([{ teamId: 't1', playerId: 'c' }, { teamId: 't1', playerId: 'e' }], data.teams))
      .toEqual([{ teamId: 't1', playerIds: ['a', 'c', 'e'] }])
    expect(squadsToSave([], data.teams)).toEqual([])
  })
})
