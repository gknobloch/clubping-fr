import { describe, expect, it } from 'vitest'
import { rosterCandidates } from './rosterCandidates'

const player = (id: string, extra = {}) => ({ id, clubId: 'c', status: 'active', category: 'S', ...extra })
const players = [
  player('squad'), player('free'), player('member'), player('played'), player('taken'), player('was'),
  player('young', { category: 'J1' }), player('archived', { status: 'archived' }), player('other', { clubId: 'x' }),
]
const team = { id: 't1', clubId: 'c', phaseId: 'ph', divisionId: 'd', playerIds: ['squad'] }
const data = {
  teams: [
    { id: 't2', phaseId: 'ph', playerIds: ['taken'], isArchived: false },
    { id: 't3', phaseId: 'ph', playerIds: ['was'], isArchived: true },
  ],
  gameSelections: [{ teamId: 't1', playerIds: ['played'] }],
  divisions: [{ id: 'd', competitionId: 'comp' }],
  competitions: [{ id: 'comp', displayName: 'Championnat', categories: [], sortOrder: 1, isArchived: false }] as never[],
  competitionGroups: [],
  memberGroups: [],
}
const ids = (r: { offered: { id: string }[] }) => r.offered.map((p) => p.id)

describe('rosterCandidates', () => {
  it('offers the club’s active members of no other team; an archived team holds nobody', () => {
    const r = rosterCandidates(team, players, data)
    expect(ids(r)).toEqual(['squad', 'free', 'member', 'played', 'was', 'young'])
    expect(r.leftOut).toBe('Non proposés : 1 dans une autre équipe.')
  })

  it('keeps to the reserved group, plus whoever already played for the team, and names the group', () => {
    const r = rosterCandidates(team, players, {
      ...data,
      competitionGroups: [{ clubId: 'c', competitionId: 'comp', groupId: 'g' }],
      memberGroups: [{ id: 'g', clubId: 'c', displayName: 'Compétiteurs', memberIds: ['member'] }],
    })
    expect(ids(r)).toEqual(['squad', 'member', 'played'])
    expect(r.leftOut).toContain('3 hors du groupe « Compétiteurs »')
  })

  it('counts who the categories refuse', () => {
    const competitions = [{ id: 'comp', displayName: 'Seniors', categories: ['S'], sortOrder: 1, isArchived: false }] as never[]
    const r = rosterCandidates(team, players, { ...data, competitions })
    expect(ids(r)).not.toContain('young')
    expect(r.leftOut).toContain('1 hors des catégories')
  })

  it('says nothing when nobody is left out', () => {
    expect(rosterCandidates(team, [player('squad'), player('free')], data).leftOut).toBeNull()
  })
})
