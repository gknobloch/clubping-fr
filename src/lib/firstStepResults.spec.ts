import { describe, expect, it } from 'vitest'
import type { Competition, Division, Game, GameSelection, Group, MatchDay, Phase, Team } from '@/types'
import { firstStepResults } from './firstStepResults'

const TODAY = '2026-12-27'
const me = { id: 'me', role: 'club_admin' as const, clubId: 'c' }
const team = (id: string, phaseId: string, groupId: string, clubId = 'c') => ({ id, clubId, phaseId, groupId, number: 1, captainId: '', playerIds: [], isArchived: false }) as unknown as Team
const phase = (id: string, status: string, seasonId = '27') => ({ id, seasonId, status }) as Phase
const game = (id: string, matchDayId: string, o: Partial<Game> = {}) => ({ id, matchDayId, homeTeamId: 't1', awayTeamId: 'z', ...o }) as Game
const line = (gameId: string, teamId = 't1') => ({ gameId, teamId, playerIds: ['p'] }) as GameSelection

const data = (o: Partial<Parameters<typeof firstStepResults>[2]> = {}) => ({
  teams: [team('t1', 'p1', 'g1'), team('z', 'p1', 'g1', 'other')],
  phases: [phase('p1', 'active')],
  matchDays: [{ id: 'past', groupId: 'g1', number: 1, date: '2026-10-03' }, { id: 'today', groupId: 'g1', number: 2, date: TODAY }] as MatchDay[],
  games: [game('a', 'past'), game('b', 'today')],
  groups: [{ id: 'g1', divisionId: '198609', number: 1, teamIds: [], isArchived: false }, { id: 'g2', divisionId: 'd2', number: 1, teamIds: [], isArchived: false }] as Group[],
  divisions: [{ id: '198609', phaseId: 'p1' }, { id: 'd2', phaseId: 'p2', competitionId: 'agr', organizationId: 'agr-68' }] as Division[],
  competitions: [{ id: 'agr', federationId: 'agr' }] as Competition[],
  gameSelections: [] as GameSelection[],
  ...o,
})

describe('the results a new club already has (#852)', () => {
  it('shows nothing while no match has been played', () => {
    expect(firstStepResults(me, TODAY, data({ games: [] }))).toBeNull()
    // Today's is not over.
    expect(firstStepResults(me, TODAY, data({ games: [game('b', 'today')] }))).toBeNull()
    // Two other clubs' match is not ours to be asked about.
    expect(firstStepResults(me, TODAY, data({ games: [game('x', 'past', { homeTeamId: 'y' })] }))).toBeNull()
  })

  it('counts a match until it has both its score and its line-up', () => {
    const missing = (g: Partial<Game>, gameSelections: GameSelection[] = []) =>
      firstStepResults(me, TODAY, data({ games: [game('a', 'past', g)], gameSelections }))?.missing
    expect(missing({})).toBe(1)
    // Another club of the poule imported the scores: our line-ups are still to come.
    expect(missing({ homeScore: 8, awayScore: 6 })).toBe(1)
    expect(missing({ homeScore: 8, awayScore: 6 }, [line('a', 'z')])).toBe(1)
    expect(missing({ homeScore: 8, awayScore: 6 }, [line('a')])).toBe(0)
  })

  it('takes every phase of the season, each poule from its own source', () => {
    const both = data({
      teams: [team('t1', 'p1', 'g1'), team('t2', 'p2', 'g2'), team('t0', 'p0', 'g0')],
      phases: [phase('p1', 'archived'), phase('p2', 'active'), phase('p0', 'archived', '26')],
      matchDays: [{ id: 'past', groupId: 'g1', number: 1, date: '2026-10-03' }, { id: 'agr', groupId: 'g2', number: 1, date: '2026-10-04' }] as MatchDay[],
      games: [game('a', 'past'), game('b', 'agr', { homeTeamId: 't2' }), game('old', 'past', { homeTeamId: 't0' })],
    })
    expect(firstStepResults(me, TODAY, both)).toEqual({
      played: 2, missing: 2, sources: [{ source: 'fftt', groupIds: ['g1'] }, { source: 'agr', groupIds: ['g2'] }],
    })
    // A poule whose results nobody publishes has nothing to import.
    const divisions = [{ id: '198609', phaseId: 'p1', competitionId: 'agr' }] as Division[]
    expect(firstStepResults(me, TODAY, data({ divisions }))).toBeNull()
  })
})
