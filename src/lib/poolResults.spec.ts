import { describe, expect, it, vi } from 'vitest'
import {
  fetchGameImport, fetchGameScore, fetchPlayedGameFrom, lineupsToSave, mayImportLineup, replacesByDefault, fetchPoolResults, fetchScoreLabel, mayImportPoolResults, playedGameMessage,
  playedSheetLabel, poolResultLines, resultsFetchMessage, resultsGroupOf, resultsSourceOf, sheetLicenceFederation,
  sheetPlayerRanking, sheetScoreConflict, sheetScoreFill, resultsToConfirm,
} from './poolResults'
import type { SheetLineupLine } from './ffttGameSheet'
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

describe('sheetScoreFill (#865)', () => {
  const side = (score: number | null) => ({ teamName: '', score, players: [] })
  const read = (home: number | null, away: number | null) =>
    ({ state: 'found' as const, played: { home: side(home), away: side(away), parties: [] } })
  const data = {
    competitions: sources.competitions,
    divisions: sources.divisions.map((d) => ({ ...d, playersPerGame: 4 })),
    groups: [{ id: 'g', divisionId: '234142' }],
    matchDays: [{ id: 'md', groupId: 'g' }],
    teams: [{ id: 't', clubId: 'c1', captainId: 'cap', groupId: 'g', isArchived: false }],
  }
  const captain = { id: 'cap', role: 'player' as const, clubId: 'c1' }
  const blank = { matchDayId: 'md' }

  it('fills a blank: saved by whoever may import, seen by anyone else', () => {
    expect(sheetScoreFill(blank, read(8, 6), captain, data)).toEqual({ score: { home: 8, away: 6 }, save: true })
    expect(sheetScoreFill(blank, read(8, 6), { ...captain, id: 'x' }, data)).toEqual({ score: { home: 8, away: 6 }, save: false })
    expect(sheetScoreFill(blank, read(8, 6), null, data)?.save).toBe(false)
  })

  it('never replaces a result, nor fills a forfeit or a sheet without a score', () => {
    expect(sheetScoreFill({ ...blank, homeScore: 9, awayScore: 5 }, read(8, 6), captain, data)).toBeNull()
    expect(sheetScoreFill(blank, read(5, 0), captain, data)).toBeNull()
    expect(sheetScoreFill(blank, read(8, null), captain, data)).toBeNull()
    expect(sheetScoreFill(blank, { state: 'not_played' }, captain, data)).toBeNull()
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
      .toBe("Score publié par l'AGR : 8 – 6. Une fois enregistré, il ne se modifiera plus à la main.")
  })
})

describe('« Qui a joué » at either source (#848)', () => {
  it('names its source', () => {
    expect(playedSheetLabel('fftt')).toBe('Voir la feuille de la FFTT')
    expect(playedSheetLabel('agr')).toBe("Voir la feuille de l'AGR")
    expect(playedGameMessage({ state: 'not_played' }, 'fftt')).toBe("La FFTT n'a pas encore publié la feuille de cette rencontre.")
    expect(playedGameMessage({ state: 'unreachable' }, 'agr')).toBe("L'AGR ne répond pas. Réessayez plus tard.")
    expect(playedGameMessage({ state: 'not_found' }, 'agr')).toBe("L'AGR ne connaît pas cette rencontre.")
  })

  it('matches players by the AGR’s licence on its sheet, by name on the FFTT’s', () => {
    expect(sheetLicenceFederation('agr')).toBe('agr')
    expect(sheetLicenceFederation('fftt')).toBeUndefined()
  })

  it('prints the FFTT’s points, or the AGR’s classement', () => {
    expect(sheetPlayerRanking({ points: 1731 })).toBe('1731 pts')
    expect(sheetPlayerRanking({ points: null, ranking: '45' })).toBe('Classement 45')
    expect(sheetPlayerRanking({ points: null, ranking: '40-D' })).toBe('Classement 40-D')
    expect(sheetPlayerRanking({ points: null })).toBeNull()
  })

  it('asks each source its own way', async () => {
    const fetchers = { fftt: vi.fn(async () => null), agrSheet: vi.fn(async () => null) }
    const data = { groups: [], divisions: [], matchDays: [], games: [], teams: [], clubs: [] }
    expect(await fetchPlayedGameFrom({ id: 'g', matchDayId: 'md' }, { groupId: 'x', source: 'agr' }, data, fetchers))
      .toEqual({ state: 'unreachable' })
    expect(fetchers.agrSheet).toHaveBeenCalledWith(null)
    expect(fetchers.fftt).not.toHaveBeenCalled()
  })
})

describe('what an import finds entered by hand (#866)', () => {
  const data = {
    matchDays: [{ id: 'md', groupId: 'g' }],
    groups: [{ id: 'g', divisionId: 'd' }],
    divisions: [{ id: 'd', playersPerGame: 4 }],
  }
  const sheetAt = (home: number | null, away: number | null) =>
    ({ state: 'found', played: { home: { score: home }, away: { score: away } } }) as never
  const typed = { matchDayId: 'md', homeScore: 8, awayScore: 6 }

  it('gives both scores when the sheet contradicts ours', () => {
    expect(sheetScoreConflict(typed, sheetAt(9, 5), data as never))
      .toEqual({ stored: { home: 8, away: 6 }, sheet: { home: 9, away: 5 } })
  })

  it('says nothing when they agree, when one is missing, or for a score off the total', () => {
    expect(sheetScoreConflict(typed, sheetAt(8, 6), data as never)).toBeNull()
    expect(sheetScoreConflict({ matchDayId: 'md' }, sheetAt(9, 5), data as never)).toBeNull()
    expect(sheetScoreConflict(typed, sheetAt(null, null), data as never)).toBeNull()
    expect(sheetScoreConflict(typed, sheetAt(14, 5), data as never)).toBeNull()
    expect(sheetScoreConflict(typed, { state: 'not_played' }, data as never)).toBeNull()
  })

  it('confirms the results typed right, once', () => {
    const line = (id: string, status: string, scoreImported?: boolean) =>
      ({ status, game: { id, homeScore: 8, awayScore: 6, scoreImported }, score: { home: 8, away: 6 } }) as never
    expect(resultsToConfirm([line('a', 'same'), line('b', 'same', true), line('c', 'differs')]).map((l) => l.game.id))
      .toEqual(['a'])
  })
})

describe('the line-up with the score', () => {
  const line = (over: Partial<SheetLineupLine>): SheetLineupLine =>
    ({ gameId: 'g', teamId: 't', playedIds: ['a', 'b'], current: ['a', 'c'], unknown: [], status: 'differs', ...over })
  const unknown = [{ name: 'X', points: null, playerId: null, ambiguous: false }] as unknown as SheetLineupLine['unknown']
  const ticked = new Set(['t'])
  const none = new Set<string>()

  it('writes a blank, a ticked difference, and a typed line-up the whole sheet confirms', () => {
    expect(lineupsToSave([line({ status: 'new', current: [] })], none)).toHaveLength(1)
    expect(lineupsToSave([line({})], none)).toHaveLength(0)
    expect(lineupsToSave([line({})], ticked)).toHaveLength(1)
    expect(lineupsToSave([line({ status: 'same' })], none)).toHaveLength(1)
    expect(lineupsToSave([line({ status: 'same', imported: true })], none)).toHaveLength(0)
    expect(lineupsToSave([line({ status: 'unmatched' })], ticked)).toHaveLength(0)
  })

  it('never replaces an imported line-up from a sheet with an unknown name', () => {
    expect(lineupsToSave([line({ imported: true, unknown })], ticked)).toHaveLength(0)
    expect(lineupsToSave([line({ imported: true })], ticked)).toHaveLength(1)
  })

  it('proposes replacing ticked only when the sheet names everybody', () => {
    expect(replacesByDefault(line({}))).toBe(true)
    expect(replacesByDefault(line({ unknown }))).toBe(false)
  })

  it("is the viewer's own club's, and the team on screen — never the club's across the table", () => {
    const ours = { id: 't', clubId: 'c1', captainId: 'cap', playerIds: [], isArchived: false } as never
    const theirs = { id: 'u', clubId: 'c2', captainId: 'x', playerIds: [], isArchived: false } as never
    const captain = { id: 'cap', role: 'player', clubId: 'c1' } as never
    const general = { id: 'ga', role: 'general_admin' } as never
    expect(mayImportLineup(captain, ours, 'u')).toBe(true)
    expect(mayImportLineup(captain, theirs, 'u')).toBe(false)
    expect(mayImportLineup(general, ours, 't')).toBe(true)
    expect(mayImportLineup(general, theirs, 't')).toBe(false)
  })

  it('keeps the score when the sheet fails, and reads none when there is no score', async () => {
    const published = { results: [{ gameId: 'g', score: { home: 4, away: 10 } }], missing: [], ffttFixtures: [], agrFixtures: [] }
    const failing = async () => { throw new Error('offline') }
    expect(await fetchGameImport({ id: 'g' }, 'p', 14, async () => published, failing))
      .toEqual({ result: { state: 'found', score: { home: 4, away: 10 } }, lineups: [], sheetUnreachable: true })
    expect(await fetchGameImport({ id: 'other' }, 'p', 14, async () => published, failing))
      .toEqual({ result: { state: 'none' }, lineups: [], sheetUnreachable: false })
  })
})
