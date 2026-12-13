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

  // #824 — I.202.2, « toutes les parties sont jouées »: the parties quotient
  // over the whole poule comes before the games between the tied teams. #806
  // had it the other way round (I.202.1, the Pro championship's rule).
  it('breaks a tie by the parties quotient over the poule first, even against the game between them', () => {
    // A and B on 4 points: A beat B, but B has the better parties overall.
    const s = standings([
      game('j1', 'A', 'B', [8, 6]),
      game('j2', 'B', 'D', [14, 0]),
      game('j2', 'A', 'C', [6, 8]),
      game('j3', 'C', 'D', [8, 6]),
    ])
    const ab = s.rows.filter((r) => r.teamId === 'A' || r.teamId === 'B')
    expect(ab.map((r) => r.points)).toEqual([4, 4])
    expect(ab.map((r) => r.teamId)).toEqual(['B', 'A'])
    expect(ab[0].rank).toBeLessThan(ab[1].rank)
  })

  it('then by the game between them, when the quotient over the poule is level', () => {
    // A and B on 4 points and 14-14 each: A beat B.
    const s = standings([
      game('j1', 'A', 'B', [8, 6]),
      game('j2', 'A', 'C', [6, 8]),
      game('j2', 'B', 'D', [8, 6]),
    ])
    const ab = s.rows.filter((r) => r.teamId === 'A' || r.teamId === 'B')
    expect(ab.map((r) => [r.teamId, r.points, r.partiesFor, r.partiesAgainst])).toEqual([
      ['A', 4, 14, 14], ['B', 4, 14, 14],
    ])
    expect(ab[0].rank).toBeLessThan(ab[1].rank)
  })

  it('reproduces a real poule: Saint-Louis above Issenheim on fifteen points, Rixheim above Kembs on thirteen', () => {
    // Groupe 28, 2026: three teams on 15 points, two on 13. Only the
    // quotients matter here, so each team's season is one aggregate line
    // against a filler team — what the rule reads off them is the same.
    const teamIds = ['ill', 'iss', 'stl', 'kem', 'rix', 'f1', 'f2', 'f3', 'f4', 'f5']
    const g = { id: 'p', teamIds }
    const md = [{ id: 'm', groupId: 'p', date: '2026-09-20' }]
    let k = 0
    const res = (home: string, away: string, hs: number, as: number) => ({
      id: `p${k++}`, matchDayId: 'm', homeTeamId: home, awayTeamId: away, homeScore: hs, awayScore: as,
    })
    const s = poolStandings('p', {
      groups: [g], matchDays: md,
      games: [
        // Same points everywhere a win is a win: one win each, so all five
        // sit on 3 points, and the order is the quotient's alone.
        res('ill', 'f1', 57, 41),
        res('iss', 'f2', 49, 48), // 49-48 stands in for 49-49 (a win must win)
        res('stl', 'f3', 51, 47),
        res('kem', 'f4', 45, 44),
        res('rix', 'f5', 46, 44),
      ],
    }, '2026-12-31')
    const top = s.rows.slice(0, 5).map((r) => r.teamId)
    expect(top).toEqual(['ill', 'stl', 'rix', 'kem', 'iss'])
  })

  it('shares the rank of teams level on the poule and on their own meeting', () => {
    // A and B on 6 points and 21-21 each over the poule; they drew 7-7.
    const s = standings([
      game('j1', 'A', 'B', [7, 7]),
      game('j1', 'C', 'D', [6, 8]),
      game('j2', 'C', 'A', [8, 6]),
      game('j2', 'B', 'D', [8, 6]),
      game('j3', 'B', 'C', [6, 8]),
      game('j3', 'A', 'D', [8, 6]),
    ])
    expect(s.rows.slice(0, 3).map((r) => [r.rank, r.teamId, r.points])).toEqual([
      [1, 'C', 7], [2, 'A', 6], [2, 'B', 6],
    ])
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
