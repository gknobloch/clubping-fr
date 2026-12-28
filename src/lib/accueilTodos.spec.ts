import { describe, expect, it } from 'vitest'
import {
  accueilTodos, accueilTodoText, availabilityToGiveLabel, managedTeams, matchesFollowUp,
  memberFollowUpFromParam, whenLabel, type AccueilTodoInput,
} from './accueilTodos'
import type { Division, Game, Group, MatchDay, Team } from '@/types'

const TODAY = '2026-12-13'

const team = (id: string, number: number, extra: Partial<Team> = {}): Team => ({
  id, clubId: 'c1', phaseId: 'ph1', number, groupId: 'g-' + id, captainId: 'cap-' + id,
  playerIds: [], isArchived: false, ...extra,
} as Team)

const division: Division = { id: 'd1', phaseId: 'ph1', displayName: 'D1', playersPerGame: 4 } as Division
const groups: Group[] = [
  { id: 'g-t1', divisionId: 'd1' } as Group,
  { id: 'g-t2', divisionId: 'd1' } as Group,
]

const md = (id: string, date: string): MatchDay => ({ id, groupId: 'g-t1', number: 1, date })
const game = (id: string, mdId: string, home: string, away = 'opp', extra: Partial<Game> = {}): Game =>
  ({ id, matchDayId: mdId, homeTeamId: home, awayTeamId: away, ...extra }) as Game

const base = (over: Partial<AccueilTodoInput> = {}): AccueilTodoInput => ({
  viewer: { id: 'cap-t1', role: 'player', clubId: 'c1' },
  today: TODAY,
  teams: [team('t1', 1), team('t2', 2)],
  phases: [{ id: 'ph1', status: 'active' }],
  games: [],
  matchDays: [],
  groups,
  divisions: [division],
  gameSelections: [],
  gameAvailabilities: [],
  members: [],
  playerSeasonLicences: [],
  seasonId: 's1',
  ...over,
})

describe('managedTeams', () => {
  it('gives a captain their own teams, an admin the club’s, a general admin none', () => {
    const teams = [team('t1', 1), team('t2', 2), team('t3', 3, { clubId: 'c2' })]
    const phases = [{ id: 'ph1', status: 'active' as const }]
    expect(managedTeams({ id: 'cap-t1', role: 'player', clubId: 'c1' }, teams, phases).map((t) => t.id)).toEqual(['t1'])
    expect(managedTeams({ id: 'adm', role: 'club_admin', clubId: 'c1' }, teams, phases).map((t) => t.id)).toEqual(['t1', 't2'])
    expect(managedTeams({ id: 'ga', role: 'general_admin' }, teams, phases)).toEqual([])
  })

  it('leaves out archived teams and phases that are not active', () => {
    const teams = [team('t1', 1, { isArchived: true }), team('t2', 2, { phaseId: 'old' })]
    const viewer = { id: 'adm', role: 'club_admin' as const, clubId: 'c1' }
    expect(managedTeams(viewer, teams, [{ id: 'ph1', status: 'active' }, { id: 'old', status: 'archived' }])).toEqual([])
  })
})

describe('accueilTodos — line-ups', () => {
  const matchDays = [md('m-soon', '2026-12-16'), md('m-far', '2026-12-30'), md('m-past', '2026-12-06')]

  it('lists a match within the week whose line-up is short, and not one further out', () => {
    const todos = accueilTodos(base({
      matchDays,
      games: [game('soon', 'm-soon', 't1'), game('far', 'm-far', 't1')],
      gameSelections: [{ gameId: 'soon', teamId: 't1', playerIds: ['a', 'b'] }],
    }))
    expect(todos).toEqual([
      { kind: 'lineup', teamId: 't1', gameId: 'soon', date: '2026-12-16', selected: 2, required: 4, declined: 0 },
    ])
  })

  it('says nothing of a full line-up, and lists one that names a « Non »', () => {
    const full = { gameId: 'soon', teamId: 't1', playerIds: ['a', 'b', 'c', 'd'] }
    expect(accueilTodos(base({ matchDays, games: [game('soon', 'm-soon', 't1')], gameSelections: [full] }))).toEqual([])
    const todos = accueilTodos(base({
      matchDays,
      games: [game('soon', 'm-soon', 't1')],
      gameSelections: [full],
      gameAvailabilities: [{ gameId: 'soon', playerId: 'c', status: 'unavailable' }],
    }))
    expect(todos).toMatchObject([{ kind: 'lineup', selected: 4, declined: 1 }])
  })

  it('reads the game’s own date before its journée’s', () => {
    const todos = accueilTodos(base({
      matchDays,
      games: [game('moved', 'm-far', 't1', 'opp', { date: '2026-12-15' })],
    }))
    expect(todos).toMatchObject([{ kind: 'lineup', gameId: 'moved', date: '2026-12-15', selected: 0 }])
  })

  it('only reads the line-up of the viewer’s own side of a derby', () => {
    const todos = accueilTodos(base({
      matchDays,
      games: [game('derby', 'm-soon', 't1', 't2')],
      gameSelections: [{ gameId: 'derby', teamId: 't2', playerIds: ['a', 'b', 'c', 'd'] }],
    }))
    expect(todos).toMatchObject([{ kind: 'lineup', teamId: 't1', selected: 0 }])
  })
})

describe('accueilTodos — a new club’s first steps (#852)', () => {
  it('leads the list while any is left, and says how many', () => {
    const [first] = accueilTodos(base({ firstSteps: 4 }))
    expect(first).toEqual({ kind: 'firstSteps', count: 4 })
    expect(accueilTodoText(first, () => '', TODAY)).toEqual({ title: 'Premiers pas du club', detail: 'Il reste 4 étapes' })
    expect(accueilTodos(base({ firstSteps: null }))).toEqual([])
  })
})

describe('accueilTodos — scores', () => {
  it('counts the played matches without a result, pointing at the latest', () => {
    const todos = accueilTodos(base({
      matchDays: [md('a', '2026-11-29'), md('b', '2026-12-06'), md('c', '2026-12-13')],
      games: [
        game('old', 'a', 't1'),
        game('last', 'b', 't1'),
        game('scored', 'a', 't1', 'x', { homeScore: 8, awayScore: 6 }),
        game('tonight', 'c', 't1'),
      ],
      gameSelections: [{ gameId: 'tonight', teamId: 't1', playerIds: ['a', 'b', 'c', 'd'] }],
    }))
    expect(todos).toEqual([{ kind: 'score', teamId: 't1', gameId: 'last', count: 2 }])
  })
})

describe('accueilTodos — what is old, and what is many', () => {
  it('leaves out a result older than two weeks: a backlog, not a to-do', () => {
    const todos = accueilTodos(base({
      matchDays: [md('old', '2026-11-28'), md('edge', '2026-11-29')],
      games: [game('old', 'old', 't1'), game('edge', 'edge', 't1')],
    }))
    expect(todos).toEqual([{ kind: 'score', teamId: 't1', gameId: 'edge', count: 1 }])
  })

  const admin = { id: 'adm', role: 'club_admin' as const, clubId: 'c1' }
  const four = [team('t1', 1), team('t2', 2), team('t3', 3, { groupId: 'g-t1' }), team('t4', 4, { groupId: 'g-t1' })]
  const days = [{ ...md('next', '2026-12-17'), number: 5 }, { ...md('soon', '2026-12-15'), number: 4 }, { ...md('last', '2026-12-06'), number: 3 }]

  it('folds more than two line-ups into one row, on the earliest round', () => {
    const todos = accueilTodos(base({
      viewer: admin, teams: four, matchDays: days,
      games: [game('a', 'next', 't1'), game('b', 'soon', 't2'), game('c', 'next', 't3')],
    }))
    expect(todos).toEqual([{ kind: 'lineups', count: 3, date: '2026-12-15', phaseId: 'ph1', round: 4 }])
  })

  it('folds the results of more than two teams into one row, on the latest round', () => {
    const todos = accueilTodos(base({
      viewer: admin, teams: four, matchDays: days,
      games: [game('a', 'last', 't1'), game('b', 'last', 't2'), game('c', 'last', 't3'), game('d', 'last', 't4')],
    }))
    expect(todos).toEqual([{ kind: 'scores', count: 4, phaseId: 'ph1', round: 3 }])
  })

  it('keeps two of a kind as two rows', () => {
    const todos = accueilTodos(base({
      viewer: admin, teams: four, matchDays: days,
      games: [game('a', 'last', 't1'), game('b', 'last', 't2')],
    }))
    expect(todos.map((t) => t.kind)).toEqual(['score', 'score'])
  })
})

describe('accueilTodos — the club', () => {
  const members = [
    { id: 'p1', clubId: 'c1', status: 'active', lastSeenAt: '2026-12-01T10:00:00Z' },
    { id: 'p2', clubId: 'c1', status: 'active' },
    { id: 'p3', clubId: 'c1', status: 'archived' },
    { id: 'p4', clubId: 'c2', status: 'active' },
  ]
  const licences = [{ seasonId: 's1', playerId: 'p1' }]

  it('gives a club admin the unvalidated licences and who has never signed in', () => {
    const todos = accueilTodos(base({
      viewer: { id: 'adm', role: 'club_admin', clubId: 'c1' },
      members,
      playerSeasonLicences: licences,
    }))
    expect(todos).toEqual([{ kind: 'licence', count: 1 }, { kind: 'signIn', count: 1 }])
  })

  it('says nothing of licences before the club has imported its list', () => {
    const todos = accueilTodos(base({ viewer: { id: 'adm', role: 'club_admin', clubId: 'c1' }, members }))
    expect(todos).toEqual([{ kind: 'signIn', count: 1 }])
  })

  it('gives a captain none of it: `lastSeenAt` never reaches them', () => {
    expect(accueilTodos(base({ members, playerSeasonLicences: licences }))).toEqual([])
  })
})

describe('accueilTodoText', () => {
  const name = (id: string) => (id === 't1' ? 'Rixheim 1' : '?')

  it('says a line-up as a fact with its deadline', () => {
    expect(accueilTodoText(
      { kind: 'lineup', teamId: 't1', gameId: 'g', date: '2026-12-15', selected: 3, required: 4, declined: 1 },
      name, TODAY,
    )).toEqual({ title: 'Rixheim 1', detail: 'Compo 3/4 · 1 « Non » — match dans 2 jours' })
    expect(accueilTodoText(
      { kind: 'lineup', teamId: 't1', gameId: 'g', date: '2026-12-14', selected: 0, required: 4, declined: 0 },
      name, TODAY,
    ).detail).toBe('Composition à faire — match demain')
  })

  it('says a folded row by its round', () => {
    expect(accueilTodoText({ kind: 'lineups', count: 4, date: '2026-12-16', phaseId: 'p', round: 5 }, name, TODAY))
      .toEqual({ title: 'Journée 5', detail: '4 compositions à revoir — dans 3 jours' })
    expect(accueilTodoText({ kind: 'scores', count: 9, phaseId: 'p', round: 5 }, name, TODAY).detail)
      .toBe('9 matchs joués sans score ces deux dernières semaines')
  })

  it('agrees in number', () => {
    expect(accueilTodoText({ kind: 'score', teamId: 't1', gameId: 'g', count: 1 }, name, TODAY).detail)
      .toBe('Un match joué sans score')
    expect(accueilTodoText({ kind: 'signIn', count: 12 }, name, TODAY).detail)
      .toBe("12 licenciés n'ont jamais ouvert l'application")
  })
})

describe('the small helpers', () => {
  it('reads the follow-up parameter', () => {
    expect(memberFollowUpFromParam('licence')).toBe('licence')
    expect(memberFollowUpFromParam('connexion')).toBe('connexion')
    expect(memberFollowUpFromParam('autre')).toBeUndefined()
    expect(memberFollowUpFromParam(null)).toBeUndefined()
  })

  it('filters a member list on it', () => {
    expect(matchesFollowUp(undefined, {}, false)).toBe(true)
    expect(matchesFollowUp('licence', {}, true)).toBe(true)
    expect(matchesFollowUp('licence', {}, false)).toBe(false)
    expect(matchesFollowUp('connexion', {}, false)).toBe(true)
    expect(matchesFollowUp('connexion', { lastSeenAt: '2026-01-01T00:00:00Z' }, false)).toBe(false)
  })

  it('counts days on civil dates', () => {
    expect(whenLabel(TODAY, TODAY)).toBe("aujourd'hui")
    expect(whenLabel('2026-12-14', TODAY)).toBe('demain')
    expect(whenLabel('2026-12-20', TODAY)).toBe('dans 7 jours')
  })

  it('says the availability tile in words', () => {
    expect(availabilityToGiveLabel(0)).toBe('Aucune')
    expect(availabilityToGiveLabel(1)).toBe('1 match')
    expect(availabilityToGiveLabel(3)).toBe('3 matchs')
  })
})
