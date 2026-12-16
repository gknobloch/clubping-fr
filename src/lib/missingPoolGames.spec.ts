import { describe, expect, it } from 'vitest'
import { holdsPublishedGame, missingPoolGames, placeMissingGame, poolTeamIds } from './missingPoolGames'

// #840 — the rencontres a poule's source publishes that we do not hold.
const matchDays = [{ id: 'md1', groupId: 'g1', number: 1 }, { id: 'mdx', groupId: 'g2', number: 2 }]
const games = [{ matchDayId: 'md1', homeTeamId: 't1', awayTeamId: 't2', gameId: '100' }]
const ctx = { groupId: 'g1', poolTeamIds: new Set(['t1', 't2', 't3', 't4']), matchDays, games }
const played = { home: 9, away: 5 }

describe('poolTeamIds', () => {
  it('is the poule’s composition and the teams filed in it', () => {
    expect([...poolTeamIds('g1', {
      groups: [{ id: 'g1', teamIds: ['t1', 't2'] }],
      teams: [{ id: 't3', groupId: 'g1' }, { id: 't9', groupId: 'g2' }],
    })].sort()).toEqual(['t1', 't2', 't3'])
  })
})

describe('missingPoolGames', () => {
  it('lists a played rencontre of two teams of the poule that we do not hold', () => {
    expect(missingPoolGames([{ round: 1, homeTeamId: 't3', awayTeamId: 't4', date: '2026-09-20', sourceGameId: '101', score: played }], ctx))
      .toEqual([{ groupId: 'g1', round: 1, homeTeamId: 't3', awayTeamId: 't4', date: '2026-09-20', sourceGameId: '101', score: played }])
  })

  it('skips one we hold, either way round, or under its own id', () => {
    expect(missingPoolGames([
      { round: 1, homeTeamId: 't2', awayTeamId: 't1', date: '2026-09-20', score: played },
      { round: 3, homeTeamId: 't3', awayTeamId: 't4', date: '2026-10-20', sourceGameId: '100', score: played },
    ], ctx)).toEqual([])
  })

  it('skips an unplayed one, an unknown side, a team outside the poule, and a repeat', () => {
    expect(missingPoolGames([
      { round: 1, homeTeamId: 't3', awayTeamId: 't4', date: '2026-09-20', score: null },
      { round: 1, homeTeamId: null, awayTeamId: 't4', date: '2026-09-20', score: played },
      { round: 1, homeTeamId: 't3', awayTeamId: 't9', date: '2026-09-20', score: played },
      { round: 2, homeTeamId: 't3', awayTeamId: 't4', date: '2026-10-04', score: played },
      { round: 2, homeTeamId: 't4', awayTeamId: 't3', date: '2026-10-04', score: played },
    ], ctx).map((m) => m.round)).toEqual([2])
  })

  it('places one on a journée to create only with a date: the AGR gives none', () => {
    expect(missingPoolGames([{ round: 2, homeTeamId: 't3', awayTeamId: 't4', score: played }], ctx)).toEqual([])
    expect(missingPoolGames([{ round: 1, homeTeamId: 't3', awayTeamId: 't4', score: played }], ctx)).toHaveLength(1)
  })
})

describe('placeMissingGame', () => {
  it('uses the poule’s journée of that number, else names one, and derives the game’s id', () => {
    expect(placeMissingGame({ groupId: 'g1', round: 1, homeTeamId: 'team-3', awayTeamId: 'team-4' }, matchDays))
      .toEqual({ matchDayId: 'md1', createsMatchDay: false, gameId: 'game-md1-3-4' })
    expect(placeMissingGame({ groupId: 'g1', round: 2, homeTeamId: 't3', awayTeamId: 't4' }, matchDays))
      .toEqual({ matchDayId: 'md-g1-r2', createsMatchDay: true, gameId: 'game-g1-r2-t3-t4' })
  })
})

describe('holdsPublishedGame', () => {
  it('does not read another poule’s journée', () => {
    expect(holdsPublishedGame({ groupId: 'g1', round: 2, homeTeamId: 'a', awayTeamId: 'b', sourceGameId: null }, {
      matchDays, games: [{ matchDayId: 'mdx', homeTeamId: 'a', awayTeamId: 'b' }],
    })).toBe(false)
  })
})
