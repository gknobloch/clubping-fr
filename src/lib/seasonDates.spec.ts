import { describe, expect, it } from 'vitest'
import { dateInSeason, seasonBounds } from '@/lib/seasonDates'

describe('dateInSeason', () => {
  it("gives a date its season's year, July to June", () => {
    expect(dateInSeason('2026-05-22', '27')).toBe('2027-05-22')
    expect(dateInSeason('2027-09-19', '27')).toBe('2026-09-19')
    expect(dateInSeason('2025-07-01', '27')).toBe('2026-07-01')
    expect(dateInSeason('2026-06-30', '27')).toBe('2027-06-30')
  })

  it('leaves a date that fits, or that it cannot place', () => {
    expect(dateInSeason('2027-05-29', '27')).toBe('2027-05-29')
    expect(dateInSeason('2028-02-29', '27')).toBe('2028-02-29')
    expect(dateInSeason('2026-05-22', null)).toBe('2026-05-22')
    expect(dateInSeason('', '27')).toBe('')
  })
})

describe('seasonBounds', () => {
  it('runs from July to June', () => {
    expect(seasonBounds('27')).toEqual({ start: '2026-07-01', end: '2027-06-30' })
    expect(seasonBounds('')).toBeNull()
    expect(seasonBounds(undefined)).toBeNull()
  })
})
