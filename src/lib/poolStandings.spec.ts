import { describe, expect, it } from 'vitest'
import { agrMatchPoints, firstLegOf, hasStandings, poolStandings, standingsFederationOf, standingsNote, teamsWithStandings } from './poolStandings'
import { parseAgrResultsPage } from './agrResults'
import { EXCELLENCE_A_PHASE_1, PROM_HONNEUR_A_PHASE_1 } from './__fixtures__/agrResultsPages'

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

describe('hasStandings (#806, #831)', () => {
  const competitions = [{ id: 'agr-ph', federationId: 'agr' }]
  const divisions = [
    { id: 'd1' },
    { id: 'd2', competitionId: 'agr-ph', organizationId: 'agr-68' },
    { id: 'd3', competitionId: 'agr-ph', organizationId: 'agr-67' },
    { id: 'd4', competitionId: 'agr-ph' },
  ]
  it('is an FFTT poule’s, and an AGR one’s in either département, whose results are published', () => {
    expect(standingsFederationOf({ divisionId: 'd1' }, { divisions, competitions })).toBe('fftt')
    expect(standingsFederationOf({ divisionId: 'd2' }, { divisions, competitions })).toBe('agr')
    expect(hasStandings({ divisionId: 'd2' }, { divisions, competitions })).toBe(true)
    expect(standingsFederationOf({ divisionId: 'd3' }, { divisions, competitions })).toBe('agr')
  })
  it('is no other AGR poule’s: a division of no organisation has no site to read', () => {
    expect(hasStandings({ divisionId: 'd4' }, { divisions, competitions })).toBe(false)
    expect(hasStandings(undefined, { divisions: [], competitions })).toBe(false)
  })
})

// #831 — the AGR's points depend on the score (règlement CRTT, art. 43, 49,
// 57, 64, 68), and its ties are broken by parties won (art. 80).
describe('agrMatchPoints (#831)', () => {
  it('gives 5 and 1 for a wide win, 4 and 2 for a narrow one, 3 each for a draw — at 14 parties (art. 57)', () => {
    expect([agrMatchPoints(12, 2), agrMatchPoints(2, 12)]).toEqual([5, 1])
    expect([agrMatchPoints(14, 0), agrMatchPoints(0, 14)]).toEqual([5, 1])
    expect([agrMatchPoints(11, 3), agrMatchPoints(3, 11)]).toEqual([4, 2])
    expect([agrMatchPoints(8, 6), agrMatchPoints(6, 8)]).toEqual([4, 2])
    expect(agrMatchPoints(7, 7)).toBe(3)
  })
  it('reads the bands of each total: 20, 18, 10 and 5 parties', () => {
    expect([agrMatchPoints(16, 4), agrMatchPoints(15, 5)]).toEqual([5, 4])
    expect([agrMatchPoints(14, 4), agrMatchPoints(13, 5)]).toEqual([5, 4])
    expect([agrMatchPoints(8, 2), agrMatchPoints(7, 3)]).toEqual([5, 4])
    expect([agrMatchPoints(5, 0), agrMatchPoints(4, 1), agrMatchPoints(1, 4)]).toEqual([5, 4, 2])
  })
  it('counts a win of a total it does not know as a narrow one', () => {
    expect([agrMatchPoints(9, 0), agrMatchPoints(0, 9)]).toEqual([4, 2])
  })
})

describe('poolStandings, AGR rules (#831)', () => {
  const agr = (games: ReturnType<typeof game>[]) =>
    poolStandings('g', { groups: [group], matchDays: days, games }, '2026-12-31', 'agr')

  it('breaks a tie on points by the parties won over the whole poule (art. 80 a), not their quotient', () => {
    const s = agr([
      game('j1', 'A', 'C', [6, 8]), // A 2
      game('j2', 'A', 'D', [6, 8]), // A 2
      game('j3', 'A', 'B', [7, 7]), // A 3 → 7 pts, 19-23; B 3
      game('j1', 'B', 'D', [8, 6]), // B 4 → 7 pts, 15-13: the better quotient, fewer parties
    ])
    expect(order(s)).toEqual(['1A', '2B', '3D', '4C'])
  })

  it('shares a rank when nothing in a score separates two teams', () => {
    const s = agr([
      game('j1', 'A', 'C', [8, 6]), // A 4, C 2
      game('j1', 'B', 'D', [8, 6]), // B 4, D 2
      game('j2', 'A', 'D', [7, 7]), // A 3, D 3
      game('j2', 'B', 'C', [7, 7]), // B 3, C 3
      game('j3', 'A', 'B', [6, 8]), // A 2, B 4 — A 9 pts, 21-21; B 11
    ])
    expect(order(s)).toEqual(['1B', '2A', '3C', '3D'])
    // C and D: 5 points, 13 parties each, and they never met: shared.
  })

  it('then by the parties won between the tied teams (b), then the points between them (c)', () => {
    // A and B level on points and on parties over the poule; A won the game between them.
    const s = agr([
      game('j1', 'A', 'B', [8, 6]), // A 4 (8), B 2 (6)
      game('j2', 'A', 'C', [6, 8]), // A 2 (6), C 4
      game('j2', 'B', 'D', [8, 6]), // B 4 (8), D 2
      game('j3', 'A', 'D', [7, 7]), // A 3 (7) → 9 pts, 21 parties
      game('j3', 'B', 'C', [7, 7]), // B 3 (7) → 9 pts, 21 parties
    ])
    expect(order(s).slice(0, 2)).toEqual(['1A', '2B'])
  })

  // The AGR publishes its own table; ours, from the same scores, must say the same.
  it.each([
    ['Excellence, poule A', EXCELLENCE_A_PHASE_1],
    ['Promotion Honneur, poule A', PROM_HONNEUR_A_PHASE_1],
  ])('reproduces the ranking the AGR publishes for %s', (_, html) => {
    const page = parseAgrResultsPage(html)
    const id = (name: string) => name.toUpperCase()
    const teamIds = page.standings.map((r) => id(r.team.name))
    const matchDays = [1, 2, 3, 4, 5, 6, 7].map((round) => ({ id: `md${round}`, groupId: 'p', date: `2026-10-${10 + round}` }))
    const games = page.fixtures.map((f, i) => ({
      id: `g${i}`, matchDayId: `md${f.round}`, homeTeamId: id(f.home.name), awayTeamId: id(f.away.name),
      ...(f.score ? { homeScore: f.score.home, awayScore: f.score.away } : {}),
    }))
    const ours = poolStandings('p', { groups: [{ id: 'p', teamIds }], matchDays, games }, '2026-10-01', 'agr')
    expect(ours.rows.map((r) => [r.rank, r.teamId, r.points, r.partiesFor, r.partiesAgainst]))
      .toEqual(page.standings.map((r) => [r.rank, id(r.team.name), r.points, r.partiesFor, r.partiesAgainst]))
  })
})

// #858 — a forfeit is played, all its parties counted, and gives no point.
describe('a forfeit in the standings (#858)', () => {
  const games = [
    { ...game('j1', 'A', 'B', [14, 0]), forfeit: 'away' as const },
    game('j1', 'C', 'D', [14, 0]),
  ]
  const of = (federation: 'fftt' | 'agr') =>
    poolStandings('g', { groups: [group], matchDays: days, games }, '2026-12-31', federation).rows
      .map((r) => [r.teamId, r.points, r.played, r.partiesFor, r.partiesAgainst])

  it('is worth nothing to the side at fault, and the best win to the other', () => {
    expect(of('agr')).toEqual([['A', 5, 1, 14, 0], ['C', 5, 1, 14, 0], ['D', 1, 1, 0, 14], ['B', 0, 1, 0, 14]])
    expect(of('fftt')).toEqual([['A', 3, 1, 14, 0], ['C', 3, 1, 14, 0], ['D', 1, 1, 0, 14], ['B', 0, 1, 0, 14]])
  })

  it('counts a penalty the same, and each in its own column, apart from a defeat played', () => {
    const lost = [...games, { ...game('j1', 'B', 'C', [0, 14]), forfeit: 'home' as const, penalty: true }]
    const rows = poolStandings('g', { groups: [group], matchDays: days, games: lost }, '2026-12-31', 'agr').rows
    expect(rows.map((r) => [r.teamId, r.points, r.lost, r.penalties, r.forfeits]))
      .toEqual([['C', 10, 0, 0, 0], ['A', 5, 0, 0, 0], ['D', 1, 1, 0, 0], ['B', 0, 0, 1, 1]])
  })
})

describe('teamsWithStandings', () => {
  const data = {
    groups: [{ id: 'gF', divisionId: 'dF' }, { id: 'gA', divisionId: 'dA' }],
    divisions: [{ id: 'dF' }, { id: 'dA', competitionId: 'agr' }],
    competitions: [{ id: 'agr', federationId: 'agr' }],
  }
  it('keeps the active teams of a poule with standings, by number', () => {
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

// #852 — phase 2 as phase 1 reversed goes on from it; anything else does not.
describe('a return leg’s standings', () => {
  const clubs = ['A', 'B', 'C']
  const base = {
    phases: [
      { id: 'p1', seasonId: '27', name: 'Phase 1', federationId: 'agr' }, { id: 'p2', seasonId: '27', name: 'Phase 2', federationId: 'agr' },
      { id: 'f1', seasonId: '27', name: 'Phase 1' }, { id: 'f2', seasonId: '27', name: 'Phase 2' },
    ],
    competitions: [{ id: 'agr', federationId: 'agr' }, { id: 'fftt', federationId: 'fftt' }],
    divisions: [
      { id: 'd1', phaseId: 'p1', displayName: 'Prom. EXCELLENCE', competitionId: 'agr', organizationId: 'agr-67' },
      { id: 'd2', phaseId: 'p2', displayName: 'Promotion Excellence', competitionId: 'agr', organizationId: 'agr-67' },
    ],
    groups: [
      { id: 'g1', divisionId: 'd1', teamIds: ['A1', 'B1', 'C1'] },
      { id: 'g2', divisionId: 'd2', teamIds: ['C2', 'A2', 'B2'] },
    ],
    teams: [1, 2].flatMap((p) => clubs.map((c) => ({ id: `${c}${p}`, clubId: c, number: 1 }))),
  }
  const matchDays = [
    { id: 'j1', groupId: 'g1', date: '2026-09-20' }, { id: 'j8', groupId: 'g2', date: '2027-01-08' },
  ]
  const first = game('j1', 'A1', 'B1', [12, 8])
  const back = game('j8', 'B2', 'A2', [16, 4])

  it('starts from where phase 1 ended, whose own stay as they were', () => {
    const data = { groups: base.groups, matchDays, games: [first, back] }
    const leg = firstLegOf('g2', base)
    expect(leg?.groupId).toBe('g1')
    const s = poolStandings('g2', data, '2027-01-31', 'agr', leg)
    // B: 2 then 5; A: 4 then 1. C has played nothing and is listed.
    expect(s.rows.map((r) => [r.teamId, r.points, r.played, r.partiesFor])).toEqual([['B2', 7, 2, 24], ['A2', 5, 2, 16], ['C2', 0, 0, 0]])
    expect(firstLegOf('g1', base)).toBeNull()
    expect(poolStandings('g1', data, '2027-01-31', 'agr').rows.map((r) => [r.teamId, r.points])).toEqual([['A1', 4], ['B1', 2], ['C1', 0]])
  })

  it('follows a phase-1 result that comes in late, and says so meanwhile', () => {
    const leg = firstLegOf('g2', base)
    const late = { ...first, homeScore: undefined, awayScore: undefined }
    const before = poolStandings('g2', { groups: base.groups, matchDays, games: [late] }, '2027-01-02', 'agr', leg)
    expect(before.missing).toBe(1)
    expect(standingsNote(before.missing, 'agr', leg)).toMatch(/^Phase retour : le classement continue celui de la phase 1\. 1 rencontre jouée/)
    expect(poolStandings('g2', { groups: base.groups, matchDays, games: [first] }, '2027-01-02', 'agr', leg).rows[0])
      .toMatchObject({ teamId: 'A2', points: 4 })
  })

  it('is a poule of its own with another club, another division, or at the FFTT', () => {
    expect(firstLegOf('g2', { ...base, teams: base.teams.map((t) => (t.id === 'C2' ? { ...t, clubId: 'D' } : t)) })).toBeNull()
    expect(firstLegOf('g2', { ...base, teams: base.teams.map((t) => (t.id === 'C2' ? { ...t, number: 2 } : t)) })).toBeNull()
    expect(firstLegOf('g2', { ...base, divisions: [base.divisions[0], { ...base.divisions[1], displayName: 'Excellence' }] })).toBeNull()
    expect(firstLegOf('g2', { ...base, divisions: [{ ...base.divisions[0], organizationId: 'agr-68' }, base.divisions[1]] })).toBeNull()
    expect(firstLegOf('g2', {
      ...base, divisions: base.divisions.map((d, i) => ({ ...d, competitionId: 'fftt', phaseId: i ? 'f2' : 'f1' })),
    })).toBeNull()
  })
})
