import { describe, expect, it, vi } from 'vitest'
import {
  fetchGameScore, fetchPoolResults, fetchScoreLabel, mayImportPoolResults, poolResultLines,
  resultsFetchMessage, resultsGroupOf, resultsSourceOf,
} from './poolResults'
import { publishesPoolResults } from './gameScore'

// #804, #831 — a poule's published results, whoever publishes them.

const sources = {
  divisions: [
    { id: '234142' },
    { id: 'd-hr', competitionId: 'c-agr', organizationId: 'agr-68' },
    { id: 'd-br', competitionId: 'c-agr', organizationId: 'agr-67' },
  ],
  competitions: [{ id: 'c-agr', federationId: 'agr' }],
}

describe('resultsSourceOf', () => {
  it('is the FFTT for its poules, the AGR for the Haut-Rhin’s, nothing elsewhere', () => {
    expect(resultsSourceOf({ divisionId: '234142' }, sources)).toBe('fftt')
    expect(resultsSourceOf({ divisionId: 'd-hr' }, sources)).toBe('agr')
    expect(resultsSourceOf({ divisionId: 'd-br' }, sources)).toBeNull()
    expect(resultsSourceOf(undefined, sources)).toBeNull()
  })

  it('finds a game’s poule and its source', () => {
    const data = { ...sources, matchDays: [{ id: 'md', groupId: 'g' }], groups: [{ id: 'g', divisionId: 'd-hr' }] }
    expect(resultsGroupOf({ matchDayId: 'md' }, data)).toEqual({ groupId: 'g', source: 'agr' })
    expect(resultsGroupOf({ matchDayId: 'other' }, data)).toBeNull()
  })
})

describe('publishesPoolResults — the API’s question', () => {
  it('asks the federation and the organisation of the division', () => {
    expect(publishesPoolResults('fftt', null)).toBe(true)
    expect(publishesPoolResults('agr', 'agr-68')).toBe(true)
    expect(publishesPoolResults('agr', 'agr-67')).toBe(false)
    expect(publishesPoolResults('agr', null)).toBe(false)
  })
})

describe('mayImportPoolResults', () => {
  const teams = [{ id: 't', clubId: 'c1', captainId: 'cap', groupId: 'g', isArchived: false }]
  const data = { ...sources, teams }
  it('is whoever runs a team of a poule with a source', () => {
    const captain = { id: 'cap', role: 'player' as const, clubId: 'c1' }
    expect(mayImportPoolResults(captain, { id: 'g', divisionId: 'd-hr' }, data)).toBe(true)
    expect(mayImportPoolResults(captain, { id: 'g', divisionId: 'd-br' }, data)).toBe(false)
    expect(mayImportPoolResults({ id: 'x', role: 'player', clubId: 'c1' }, { id: 'g', divisionId: 'd-hr' }, data)).toBe(false)
    expect(mayImportPoolResults(null, { id: 'g', divisionId: 'd-hr' }, data)).toBe(false)
  })
})

describe('fetchPoolResults', () => {
  const data = {
    ...sources,
    groups: [{ id: 'g-br', divisionId: 'd-br', number: 1, teamIds: [] }],
    matchDays: [], games: [], teams: [], clubs: [],
  } as unknown as Parameters<typeof fetchPoolResults>[1]

  it('asks no source for a poule that has none, and says nobody answered', async () => {
    const fetchers = { fftt: vi.fn(async () => null), agr: vi.fn(async () => null), agrSheet: vi.fn(async () => null) }
    expect(await fetchPoolResults(['g-br'], data, fetchers)).toBeNull()
    expect(fetchers.fftt).not.toHaveBeenCalled()
    expect(fetchers.agr).not.toHaveBeenCalled()
  })
})

describe('poolResultLines', () => {
  const results = [
    { gameId: 'g-new', score: { home: 10, away: 4 } },
    { gameId: 'g-same', score: { home: 7, away: 7 } },
    { gameId: 'g-differs', score: { home: 9, away: 5 } },
    { gameId: 'g-misfit', score: { home: 3, away: 0 } },
    { gameId: 'g-gone', score: { home: 1, away: 13 } },
  ]
  const games = [
    { id: 'g-new' },
    { id: 'g-same', homeScore: 7, awayScore: 7 },
    { id: 'g-differs', homeScore: 8, awayScore: 6 },
    { id: 'g-misfit' },
  ]

  it('says what an import would do with each', () => {
    const lines = poolResultLines(results, games, () => 14)
    expect(lines.map((l) => [l.game.id, l.status])).toEqual([
      ['g-new', 'new'], ['g-same', 'same'], ['g-differs', 'differs'], ['g-misfit', 'misfit'],
    ])
    expect(lines[2].stored).toEqual({ home: 8, away: 6 })
  })

  it('checks no total for a division of an unknown format', () => {
    expect(poolResultLines(results.slice(3, 4), games, () => null)[0].status).toBe('new')
  })
})

describe('« Récupérer depuis… »', () => {
  const game = { id: 'g1' }
  it('fills a score that fits, says one that does not, and tells silence from absence', async () => {
    const found = async () => [{ gameId: 'g1', score: { home: 8, away: 6 } }]
    expect(await fetchGameScore(game, 'g', 14, found)).toEqual({ state: 'found', score: { home: 8, away: 6 } })
    expect((await fetchGameScore(game, 'g', 10, found)).state).toBe('misfit')
    expect((await fetchGameScore(game, 'g', 14, async () => [])).state).toBe('none')
    expect((await fetchGameScore(game, 'g', 14, async () => null)).state).toBe('unreachable')
  })

  it('names its source', () => {
    expect(fetchScoreLabel('fftt')).toBe('Récupérer depuis la FFTT')
    expect(fetchScoreLabel('agr')).toBe("Récupérer depuis l'AGR")
    expect(resultsFetchMessage({ state: 'none' }, 14, 'agr')).toBe("L'AGR n'a pas encore publié ce résultat.")
    expect(resultsFetchMessage({ state: 'unreachable' }, 14, 'fftt')).toMatch(/^La FFTT ne répond pas/)
    expect(resultsFetchMessage({ state: 'found', score: { home: 8, away: 6 } }, 14, 'agr'))
      .toBe("Score publié par l'AGR : 8 – 6. Vérifiez puis enregistrez.")
  })
})
