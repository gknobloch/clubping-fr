import { describe, expect, it } from 'vitest'
import {
  poolNumberFromName, selectPoolForGroup, teamNumberFromName,
  type FfttMatch, type FfttPool,
} from './ffttGames'

const MATCH: FfttMatch = {
  id: '5646635',
  round: 1,
  date: '2026-02-07',
  home: {
    teamId: '5838', teamName: 'STRASBOURG EMTT 1', teamNumber: 1,
    clubIdentifier: '06670270', clubName: 'STRASBOURG EMTT',
  },
  away: {
    teamId: '5424', teamName: 'SPICHEREN C.S.N 1', teamNumber: 1,
    clubIdentifier: '06570030', clubName: 'SPICHEREN C.S.N',
  },
}

describe('teamNumberFromName', () => {
  it.each([
    ['THIONVILLE TT 1', 1],
    ['LUNEVILLE ALTT (1)', 1],
    ['BAZEILLES PPC 12', 12],
    ['SANS NUMERO', null],
  ])('%s → %s', (name, expected) => {
    expect(teamNumberFromName(name)).toBe(expected)
  })
})

describe('poolNumberFromName', () => {
  it.each([
    ['3', 3],
    [' 12 ', 12],
    ['B', 2],
    ['Poule 3', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('%s → %s', (name, expected) => {
    expect(poolNumberFromName(name as string | null | undefined)).toBe(expected)
  })
})

describe('selectPoolForGroup', () => {
  const matchWith = (homeId: string, awayId: string) => ({
    ...MATCH,
    home: { ...MATCH.home, teamId: homeId },
    away: { ...MATCH.away, teamId: awayId },
  })
  const pools: FfttPool[] = [
    { id: '1162587', poolNumber: 1, matches: [matchWith('100', '101')] },
    { id: '1162588', poolNumber: 2, matches: [matchWith('200', '201')] },
    { id: '1162590', poolNumber: 4, matches: [] },
  ]

  it('prefers the pool whose matches involve one of the group’s teams', () => {
    // Numbering drifted (group says poule 9) but team 201 is known locally.
    const pool = selectPoolForGroup(pools, { number: 9, teamIds: ['201', 'other'] })
    expect(pool?.id).toBe('1162588')
  })

  it('falls back to matching the poule number', () => {
    const pool = selectPoolForGroup(pools, { number: 4, teamIds: ['999'] })
    expect(pool?.id).toBe('1162590')
  })

  it('membership beats a competing number match', () => {
    const pool = selectPoolForGroup(pools, { number: 1, teamIds: ['200'] })
    expect(pool?.id).toBe('1162588')
  })

  it('the group’s own FFTT pool id wins over membership and number (#278)', () => {
    // Number says poule 1 and team 200 sits in 1162588, but the group knows
    // exactly which pool it is.
    const pool = selectPoolForGroup(pools, { number: 1, teamIds: ['200'], groupId: '1162590' })
    expect(pool?.id).toBe('1162590')
  })

  it('falls back to the old inference when the pool id is unknown locally', () => {
    // A group carrying a pool id FFTT no longer returns must not resolve to
    // nothing when membership still identifies it.
    const pool = selectPoolForGroup(pools, { number: 9, teamIds: ['201'], groupId: 'gone' })
    expect(pool?.id).toBe('1162588')
  })

  it('returns null when nothing lines up', () => {
    expect(selectPoolForGroup(pools, { number: 9, teamIds: ['999'] })).toBeNull()
    expect(selectPoolForGroup([], { number: 1, teamIds: [] })).toBeNull()
  })
})
