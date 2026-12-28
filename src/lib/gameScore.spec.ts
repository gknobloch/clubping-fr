import { describe, expect, it } from 'vitest'
import {
  faultLabel, flipScore, forfeitOf, forfeitSideOf, formatScore, gameScore, gameScoreTotal, mayEnterPoolScore, mayEnterScore, otherSideScore, outcomeFor, parseScoreField,
  sameScore, scoreBody, scoreFitsTotal, scoreTotalFor, spokenScore, withScore, withSides,
} from './gameScore'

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

describe('mayEnterPoolScore (#806)', () => {
  const fixture = [
    { id: 'h', clubId: 'c1', captainId: 'cap1' },
    { id: 'a', clubId: 'c2', captainId: 'cap2' },
  ]
  const teams = [...fixture, { id: 'm', clubId: 'c3', captainId: 'cap3' }]
  const neighbour = { id: 'cap3', role: 'player' as const, clubId: 'c3' }

  it('lets whoever runs a team of an FFTT poule write its other fixtures', () => {
    expect(mayEnterPoolScore(neighbour, fixture, { teams, published: true })).toBe(true)
    expect(mayEnterPoolScore({ id: 'x', role: 'club_admin', clubId: 'c3' }, fixture, { teams, published: true })).toBe(true)
  })

  it('not in a poule of another federation, nor anyone outside the poule', () => {
    expect(mayEnterPoolScore(neighbour, fixture, { teams, published: false })).toBe(false)
    expect(mayEnterPoolScore({ id: 'x', role: 'club_admin', clubId: 'c4' }, fixture, { teams, published: true })).toBe(false)
    expect(mayEnterPoolScore({ id: 'x', role: 'player', clubId: 'c3' }, fixture, { teams, published: true })).toBe(false)
  })

  it('still lets the fixture’s own sides write it, in any poule', () => {
    expect(mayEnterPoolScore({ id: 'cap1', role: 'player', clubId: 'c1' }, fixture, { teams, published: false })).toBe(true)
  })
})

describe('withScore', () => {
  it('sets, replaces and clears both sides at once', () => {
    const g = { id: 'g', homeScore: 1, awayScore: 2 }
    expect(withScore(g, { home: 7, away: 7 })).toEqual({ id: 'g', homeScore: 7, awayScore: 7 })
    expect(withScore(g, null)).toEqual({ id: 'g' })
    expect(g).toEqual({ id: 'g', homeScore: 1, awayScore: 2 })
  })
})

describe('the total a match is played in (#801)', () => {
  it('is 10, 14 or 20 for three, four or six players, and unknown otherwise', () => {
    expect(scoreTotalFor(3)).toBe(10)
    expect(scoreTotalFor(4)).toBe(14)
    expect(scoreTotalFor(6)).toBe(20)
    expect(scoreTotalFor(5)).toBeNull()
    expect(scoreTotalFor(undefined)).toBeNull()
  })

  it('is read on the division, through the journée and its poule', () => {
    const data = {
      matchDays: [{ id: 'md', groupId: 'g' }],
      groups: [{ id: 'g', divisionId: 'd' }],
      divisions: [{ id: 'd', playersPerGame: 3 }],
    }
    expect(gameScoreTotal({ matchDayId: 'md' }, data)).toBe(10)
    expect(gameScoreTotal({ matchDayId: 'elsewhere' }, data)).toBeNull()
  })

  it('accepts a result that adds up, and any result when no total is known', () => {
    expect(scoreFitsTotal({ home: 3, away: 11 }, 14)).toBe(true)
    expect(scoreFitsTotal({ home: 7, away: 7 }, 14)).toBe(true)
    expect(scoreFitsTotal({ home: 9, away: 4 }, 14)).toBe(false)
    expect(scoreFitsTotal({ home: 9, away: 4 }, null)).toBe(true)
  })

  it('deduces the other side, and nothing it cannot', () => {
    expect(otherSideScore(3, 14)).toBe(11)
    expect(otherSideScore(0, 10)).toBe(10)
    expect(otherSideScore(14, 14)).toBe(0)
    expect(otherSideScore(15, 14)).toBeNull()
    expect(otherSideScore(3, null)).toBeNull()
    expect(otherSideScore(null, 14)).toBeNull()
  })
})

describe('a forfeit (#858)', () => {
  it('goes with the team that gave it when the sides swap, and stays imported', () => {
    const game = { homeTeamId: 'a', awayTeamId: 'b', homeScore: 14, awayScore: 0, forfeit: 'away' as const, scoreImported: true }
    expect(withSides(game, 'b', 'a')).toEqual({ homeTeamId: 'b', awayTeamId: 'a', homeScore: 0, awayScore: 14, forfeit: 'home', scoreImported: true })
    expect(withSides(game, 'a', 'c')).toEqual({ ...game, awayTeamId: 'c' })
  })

  const forfeit = { home: 14, away: 0, forfeit: 'away' as const }

  it('prints an F for the side at fault, and is read out in words', () => {
    expect([formatScore(forfeit), formatScore(flipScore(forfeit))]).toEqual(['14 – F', 'F – 14'])
    expect(spokenScore(forfeit)).toBe('14 – 0, par forfait')
    expect(spokenScore({ home: 14, away: 0 })).toBe('14 – 0')
  })

  // The AGR's « P - 14 »: the same count, but it is not a forfeit.
  it('is told from a penalty, which follows its side too', () => {
    const penalty = { ...forfeit, penalty: true }
    expect([formatScore(penalty), formatScore(flipScore(penalty))]).toEqual(['14 – P', 'P – 14'])
    expect(spokenScore(penalty)).toBe('14 – 0, par pénalité')
    expect([faultLabel(forfeit), faultLabel(penalty), faultLabel({})]).toEqual(['Forfait', 'Pénalité', null])
    expect([sameScore(penalty, forfeit), sameScore(penalty, { ...penalty })]).toEqual([false, true])
    const game = withScore({ homeScore: 1, awayScore: 13 }, penalty, true)
    expect(gameScore(game)).toEqual(penalty)
    expect(scoreBody(penalty)).toEqual({ homeScore: 14, awayScore: 0, forfeit: 'away', penalty: true })
    // Typed over, neither is left.
    expect(withScore(game, { home: 9, away: 5 })).toEqual({ homeScore: 9, awayScore: 5 })
    expect(scoreBody(null)).toEqual({ homeScore: null, awayScore: null })
  })

  it('is not the same result as a 14–0 played', () => {
    expect(sameScore(forfeit, { ...forfeit })).toBe(true)
    expect(sameScore(forfeit, { home: 14, away: 0 })).toBe(false)
  })

  it('may only be the side’s that has nothing', () => {
    expect([forfeitSideOf(forfeit), forfeitSideOf({ home: 0, away: 14 }), forfeitSideOf({ home: 0, away: 0 }), forfeitSideOf({ home: 10, away: 4 }), forfeitSideOf(null)])
      .toEqual(['away', 'home', null, null, null])
    expect([forfeitOf('away', forfeit), forfeitOf(undefined, forfeit), forfeitOf('home', forfeit), forfeitOf(1, forfeit)])
      .toEqual(['away', null, undefined, undefined])
  })

  it('rides with the game, and leaves with its score', () => {
    const game = withScore({}, forfeit)
    expect(game).toEqual({ homeScore: 14, awayScore: 0, forfeit: 'away' })
    expect(gameScore(game)).toEqual(forfeit)
    expect(withScore(game, { home: 9, away: 5 })).toEqual({ homeScore: 9, awayScore: 5 })
    expect(withScore(game, null)).toEqual({})
  })
})
