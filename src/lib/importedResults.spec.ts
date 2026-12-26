import { describe, expect, it } from 'vitest'
import { isLineupLocked, isScoreLocked, sameOrder, typedScoreWarning } from './importedResults'

describe('what an import locks (#866)', () => {
  it('locks an imported result, not a typed one nor a blank', () => {
    expect(isScoreLocked({ homeScore: 8, awayScore: 6, scoreImported: true })).toBe(true)
    expect(isScoreLocked({ homeScore: 8, awayScore: 6 })).toBe(false)
    expect(isScoreLocked({ scoreImported: true })).toBe(false)
  })

  it('locks the line-up of one team on one match', () => {
    const selections = [{ gameId: 'g1', teamId: 't1', imported: true }, { gameId: 'g1', teamId: 't2' }]
    expect(isLineupLocked(selections, 'g1', 't1')).toBe(true)
    expect(isLineupLocked(selections, 'g1', 't2')).toBe(false)
    expect(isLineupLocked(selections, 'g2', 't1')).toBe(false)
  })

  it('tells the same players on other lines apart (#869)', () => {
    expect(sameOrder(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(sameOrder(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameOrder(['a', 'b'], ['a'])).toBe(false)
  })

  it('warns only when the published score contradicts the typed one', () => {
    expect(typedScoreWarning({ home: 8, away: 6 }, { home: 9, away: 5 }, 'la FFTT'))
      .toBe('Attention : le résultat saisi à la main est 8 – 6, la FFTT publie 9 – 5.')
    expect(typedScoreWarning({ home: 9, away: 5 }, { home: 9, away: 5 }, 'la FFTT')).toBeNull()
    expect(typedScoreWarning(null, { home: 9, away: 5 }, 'la FFTT')).toBeNull()
  })
})
