import { describe, expect, it } from 'vitest'
import { formatScore, gameScore, mayEnterScore, outcomeFor, parseScoreField } from './gameScore'

describe('gameScore (#793)', () => {
  it('is the result only when both sides are known', () => {
    expect(gameScore({ homeScore: 4, awayScore: 10 })).toEqual({ home: 4, away: 10 })
    expect(gameScore({ homeScore: 0, awayScore: 0 })).toEqual({ home: 0, away: 0 })
    expect(gameScore({ homeScore: 4 })).toBeNull()
    expect(gameScore({})).toBeNull()
  })

  it('reads V, N or D from either side', () => {
    expect(outcomeFor({ home: 4, away: 10 }, 'away')).toBe('V')
    expect(outcomeFor({ home: 4, away: 10 }, 'home')).toBe('D')
    expect(outcomeFor({ home: 7, away: 7 }, 'home')).toBe('N')
    expect(outcomeFor({ home: 10, away: 0 }, 'away')).toBe('D')
  })

  it('prints home first with an en dash', () => {
    expect(formatScore({ home: 2, away: 12 })).toBe('2 – 12')
  })

  it('parses a field: digits only, empty is not zero', () => {
    expect(parseScoreField('7')).toBe(7)
    expect(parseScoreField(' 12 ')).toBe(12)
    expect(parseScoreField('0')).toBe(0)
    expect(parseScoreField('')).toBeNull()
    expect(parseScoreField('-1')).toBeNull()
    expect(parseScoreField('100')).toBeNull()
    expect(parseScoreField('7,5')).toBeNull()
  })

  it('admits whoever runs either side', () => {
    const teams = [
      { id: 'h', clubId: 'c1', captainId: 'cap1' },
      { id: 'a', clubId: 'c2', captainId: 'cap2' },
    ]
    expect(mayEnterScore({ id: 'cap2', role: 'player', clubId: 'c2' }, teams)).toBe(true)
    expect(mayEnterScore({ id: 'x', role: 'club_admin', clubId: 'c1' }, teams)).toBe(true)
    expect(mayEnterScore({ id: 'x', role: 'general_admin' }, teams)).toBe(true)
    expect(mayEnterScore({ id: 'x', role: 'player', clubId: 'c1' }, teams)).toBe(false)
    expect(mayEnterScore({ id: 'x', role: 'club_admin', clubId: 'c3' }, teams)).toBe(false)
  })
})

describe('withScore', () => {
  it('sets, replaces and clears both sides at once', async () => {
    const { withScore } = await import('./gameScore')
    const g = { id: 'g', homeScore: 1, awayScore: 2 }
    expect(withScore(g, { home: 7, away: 7 })).toEqual({ id: 'g', homeScore: 7, awayScore: 7 })
    expect(withScore(g, null)).toEqual({ id: 'g' })
    expect(g).toEqual({ id: 'g', homeScore: 1, awayScore: 2 })
  })
})
