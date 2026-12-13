import { describe, expect, it } from 'vitest'
import { hasStandings, poolStandings, teamsWithStandings } from './poolStandings'

// #806 — a poule's standings, computed from the scores we hold.
const group = { id: 'g', teamIds: ['A', 'B', 'C', 'D'] }
const days = [
  { id: 'j1', groupId: 'g', date: '2026-09-20' },
  { id: 'j2', groupId: 'g', date: '2026-10-04' },
  { id: 'j3', groupId: 'g', date: '2026-10-18' },
]
let n = 0
const game = (matchDayId: string, home: string, away: string, score?: [number, number]) => ({
  id: `x${n++}`, matchDayId, homeTeamId: home, awayTeamId: away,
  ...(score ? { homeScore: score[0], awayScore: score[1] } : {}),
})
const standings = (games: ReturnType<typeof game>[], today = '2026-12-31') =>
  poolStandings('g', { groups: [group], matchDays: days, games }, today)
const order = (s: ReturnType<typeof standings>) => s.rows.map((r) => `${r.rank}${r.teamId}`)

describe('poolStandings (#806)', () => {
  it('counts 3 for a win, 2 for a draw, 1 for a loss, and the parties', () => {
    const s = standings([
      game('j1', 'A', 'B', [10, 4]),
      game('j1', 'C', 'D', [7, 7]),
    ])
    expect(order(s)).toEqual(['1A', '2C', '2D', '4B'])
    expect(s.rows[0]).toMatchObject({ points: 3, played: 1, won: 1, drawn: 0, lost: 0, partiesFor: 10, partiesAgainst: 4 })
    expect(s.rows.find((r) => r.teamId === 'C')).toMatchObject({ points: 2, drawn: 1 })
    expect(s.rows[3]).toMatchObject({ points: 1, lost: 1, partiesFor: 4, partiesAgainst: 10 })
  })

  it('lists every team of the poule, those without a result at the bottom with nothing played', () => {
    const s = standings([game('j1', 'A', 'B', [8, 6])])
    expect(s.rows.map((r) => r.teamId)).toEqual(['A', 'B', 'C', 'D'])
    expect(s.rows[2]).toMatchObject({ rank: 3, played: 0, points: 0 })
    expect(s.rows[3].rank).toBe(3)
  })

  it('breaks a tie by the game between the tied teams first, whatever the parties overall', () => {
    // A and B on 4 points: B has the better parties overall, A beat B.
    const s = standings([
      game('j1', 'A', 'B', [8, 6]),
      game('j2', 'B', 'D', [14, 0]),
      game('j2', 'A', 'C', [6, 8]),
      game('j3', 'C', 'D', [8, 6]),
    ])
    const ab = s.rows.filter((r) => r.teamId === 'A' || r.teamId === 'B')
    expect(ab.map((r) => r.points)).toEqual([4, 4])
    expect(ab.map((r) => r.teamId)).toEqual(['A', 'B'])
    expect(ab[0].rank).toBeLessThan(ab[1].rank)
  })

  it('then by the parties quotient over the poule, when the tied teams have not met', () => {
    const s = standings([
      game('j1', 'A', 'C', [10, 4]),
      game('j1', 'B', 'D', [8, 6]),
    ])
    expect(order(s)).toEqual(['1A', '2B', '3D', '4C'])
  })

  it('shares a rank the score cannot break', () => {
    const s = standings([
      game('j1', 'A', 'C', [8, 6]),
      game('j1', 'B', 'D', [8, 6]),
    ])
    expect(order(s)).toEqual(['1A', '1B', '3C', '3D'])
  })

  it('between three teams that beat one another, goes to their parties between them', () => {
    // A beat B, B beat C, C beat A: 4 points each between them. Their
    // parties between them: A 16/12, C 14/14, B 12/16.
    const s = standings([
      game('j1', 'A', 'B', [10, 4]),
      game('j2', 'B', 'C', [8, 6]),
      game('j3', 'C', 'A', [8, 6]),
    ])
    expect(order(s)).toEqual(['1A', '2C', '3B', '4D'])
  })

  it('counts the played fixtures still without a score, and only those', () => {
    const s = standings([
      game('j1', 'A', 'B', [8, 6]),
      game('j1', 'C', 'D'),
      game('j2', 'A', 'C'),
      game('j3', 'B', 'D'),
    ], '2026-10-04')
    expect(s.missing).toBe(2)
  })

  it('reads only the poule asked for', () => {
    const other = { id: 'other', groupId: 'h', date: '2026-09-20' }
    const s = poolStandings('g', {
      groups: [group, { id: 'h', teamIds: ['A', 'Z'] }],
      matchDays: [...days, other],
      games: [game('other', 'A', 'Z', [14, 0])],
    }, '2026-12-31')
    expect(s.rows.every((r) => r.played === 0)).toBe(true)
  })
})

describe('hasStandings (#806)', () => {
  const competitions = [{ id: 'agr-ph', federationId: 'agr' }]
  it('is an FFTT poule’s, not an AGR one’s', () => {
    expect(hasStandings({ divisionId: 'd1' }, { divisions: [{ id: 'd1' }], competitions })).toBe(true)
    expect(hasStandings({ divisionId: 'd2' }, { divisions: [{ id: 'd2', competitionId: 'agr-ph' }], competitions })).toBe(false)
    expect(hasStandings(undefined, { divisions: [], competitions })).toBe(false)
  })
})

describe('teamsWithStandings', () => {
  const data = {
    groups: [{ id: 'gF', divisionId: 'dF' }, { id: 'gA', divisionId: 'dA' }],
    divisions: [{ id: 'dF' }, { id: 'dA', competitionId: 'agr' }],
    competitions: [{ id: 'agr', federationId: 'agr' }],
  }
  it('keeps the active teams of an FFTT poule, by number', () => {
    const teams = [
      { id: 'b', number: 3, groupId: 'gF', isArchived: false },
      { id: 'a', number: 1, groupId: 'gF', isArchived: false },
      { id: 'agr', number: 2, groupId: 'gA', isArchived: false },
      { id: 'old', number: 4, groupId: 'gF', isArchived: true },
      { id: 'none', number: 5, groupId: '', isArchived: false },
    ]
    expect(teamsWithStandings(teams, data).map((t) => t.id)).toEqual(['a', 'b'])
  })
})
