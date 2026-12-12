import { describe, expect, it, vi } from 'vitest'
import {
  fetchFfttResultFixtures, ffttResultLines, ffttResultsGroupOf, ffttResultsTargets, matchFfttResults,
  parseDafunkerResultFixtures, parseDafunkerTeamPools,
} from './ffttResults'

// GE Elite P1 Poule 3 (D1=234142, cx_poule=1502291), the poule of #804's
// request: the shape of the real xml_result_equ.php, one rencontre played,
// one not yet, one played with its score only in the link.
const RESULTS_XML =
  '<?xml version="1.0" encoding="ISO-8859-1"?>' +
  '<liste>' +
  '<tour><libelle>Poule 3 - tour n°1 du 20/09/2026</libelle>' +
  '<equa>RIXHEIM PPA 1</equa><equb>METZ TT 2</equb><scorea>10</scorea><scoreb>4</scoreb>' +
  '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1&res_1=10&res_2=4&equip_1=RIXHEIM+PPA++1&equip_2=METZ+TT+2&equip_id1=5458&equip_id2=7001&clubnum_1=06680011&clubnum_2=06570001]]></lien>' +
  '<dateprevue>20/09/2026</dateprevue><datereelle>20/09/2026</datereelle></tour>' +
  '<tour><libelle>Poule 3 - tour n°2 du 04/10/2026</libelle>' +
  '<equa>NANCY 1</equa><equb>RIXHEIM PPA 1</equb><scorea/><scoreb/>' +
  '<lien><![CDATA[renc_id=6490002&is_retour=0&phase=1&res_1=&res_2=&equip_1=NANCY+1&equip_2=RIXHEIM+PPA++1&equip_id1=7002&equip_id2=5458&clubnum_1=06540001&clubnum_2=06680011]]></lien>' +
  '<dateprevue>04/10/2026</dateprevue><datereelle>04/10/2026</datereelle></tour>' +
  '<tour><libelle>Poule 3 - tour n°1 du 20/09/2026</libelle>' +
  '<equa>NANCY 1</equa><equb>COLMAR 3</equb><scorea/><scoreb/>' +
  '<lien><![CDATA[renc_id=6490003&is_retour=0&phase=1&res_1=7&res_2=7&equip_1=NANCY+1&equip_2=COLMAR+3&equip_id1=7002&equip_id2=7003&clubnum_1=06540001&clubnum_2=06680002]]></lien>' +
  '<dateprevue>20/09/2026</dateprevue><datereelle>20/09/2026</datereelle></tour>' +
  '<tour><libelle>Poule 3 - tour n°3 du 18/10/2026</libelle>' +
  '<equa>METZ TT 2</equa><equb>COLMAR 3</equb><scorea>F</scorea><scoreb>0</scoreb>' +
  '<lien><![CDATA[renc_id=6490004&is_retour=0&phase=1&res_1=F&res_2=0&equip_1=METZ+TT+2&equip_2=COLMAR+3&equip_id1=7001&equip_id2=7003&clubnum_1=06570001&clubnum_2=06680002]]></lien>' +
  '<dateprevue>18/10/2026</dateprevue><datereelle>18/10/2026</datereelle></tour>' +
  '</liste>'

const CLUB_TEAMS_XML =
  '<?xml version="1.0" encoding="ISO-8859-1"?>' +
  '<liste>' +
  '<equipe><idepr>18368</idepr><idequipe>5458</idequipe><libequipe>RIXHEIM PPA  1 - Phase 1</libequipe>' +
  '<libdivision>GE Elite P1 Poule 3</libdivision>' +
  '<liendivision><![CDATA[cx_poule=1502291&D1=234142&organisme_pere=14]]></liendivision></equipe>' +
  '<equipe><idepr>18368</idepr><idequipe>3354</idequipe><libequipe>RIXHEIM PPA  2 - Phase 1</libequipe>' +
  '<libdivision>GE 2 Phase 1 Poule 9</libdivision>' +
  '<liendivision><![CDATA[cx_poule=1502306&D1=234461&organisme_pere=14]]></liendivision></equipe>' +
  '</liste>'

describe('parseDafunkerResultFixtures', () => {
  const fixtures = parseDafunkerResultFixtures(RESULTS_XML)

  it('reads every rencontre, without a DOM', () => {
    expect(fixtures.map((f) => f.rencId)).toEqual(['6490001', '6490002', '6490003', '6490004'])
    expect(fixtures[0]).toMatchObject({
      poolNumber: 3, round: 1,
      home: { teamId: '5458', teamName: 'RIXHEIM PPA 1', teamNumber: 1, clubIdentifier: '06680011' },
      away: { teamId: '7001', teamName: 'METZ TT 2', teamNumber: 2, clubIdentifier: '06570001' },
    })
  })

  it('reads the score home first, from scorea / scoreb', () => {
    expect(fixtures[0].score).toEqual({ home: 10, away: 4 })
  })

  it('has no score for a rencontre not yet played', () => {
    expect(fixtures[1].score).toBeNull()
  })

  it('falls back on res_1 / res_2 when the tags are blank', () => {
    expect(fixtures[2].score).toEqual({ home: 7, away: 7 })
  })

  it('reads no score from a forfeit written as a letter', () => {
    expect(fixtures[3].score).toBeNull()
  })

  it('reads nothing from a response that is not a liste', () => {
    expect(parseDafunkerResultFixtures('<html>erreur</html>')).toEqual([])
  })
})

describe('parseDafunkerTeamPools', () => {
  it("reads each team's (D1, cx_poule, poule number)", () => {
    expect(parseDafunkerTeamPools(CLUB_TEAMS_XML)).toEqual([
      { divisionId: '234142', cxPoule: '1502291', poolNumber: 3 },
      { divisionId: '234461', cxPoule: '1502306', poolNumber: 9 },
    ])
  })
})

describe('ffttResultsGroupOf', () => {
  const data = {
    matchDays: [{ id: 'md-1', groupId: 'g-fftt' }, { id: 'md-2', groupId: 'g-agr' }, { id: 'md-3', groupId: 'g-local' }],
    groups: [
      { id: 'g-fftt', divisionId: '234142' },
      { id: 'g-agr', divisionId: '900001' },
      { id: 'g-local', divisionId: 'div-manual' },
    ],
    divisions: [
      { id: '234142', competitionId: undefined },
      { id: '900001', competitionId: 'comp-agr' },
      { id: 'div-manual', competitionId: undefined },
    ],
    competitions: [{ id: 'comp-agr', federationId: 'agr' }],
  }

  it("is the poule of an FFTT division the FFTT knows by its id", () => {
    expect(ffttResultsGroupOf({ matchDayId: 'md-1' }, data)).toBe('g-fftt')
  })

  it('is nothing for another federation — the AGR has no API', () => {
    expect(ffttResultsGroupOf({ matchDayId: 'md-2' }, data)).toBeNull()
  })

  it('is nothing for a division created by hand, whose id dafunker does not know', () => {
    expect(ffttResultsGroupOf({ matchDayId: 'md-3' }, data)).toBeNull()
  })
})

describe('fetchFfttResultFixtures', () => {
  const target = {
    groupId: 'g1', divisionId: '234142', number: 3, ffttPoolId: '999', affiliationNumbers: ['06680011'],
  }

  it("finds the poule's cx_poule through one of its clubs' teams", async () => {
    const fetchText = vi.fn(async (url: string) => {
      if (url.includes('xml_equipe.php')) return CLUB_TEAMS_XML
      if (url.includes('cx_poule=1502291')) return RESULTS_XML
      return '<liste/>'
    })
    const byGroup = await fetchFfttResultFixtures([target], fetchText)
    expect(byGroup?.get('g1')?.length).toBe(4)
    expect(fetchText).not.toHaveBeenCalledWith(expect.stringContaining('cx_poule=999'))
  })

  it("falls back on the poule's own FFTT pool id", async () => {
    const fetchText = vi.fn(async (url: string) => {
      if (url.includes('xml_equipe.php')) return '<liste/>'
      if (url.includes('cx_poule=999')) return RESULTS_XML
      return '<liste/>'
    })
    const byGroup = await fetchFfttResultFixtures([target], fetchText)
    expect(byGroup?.get('g1')?.length).toBe(4)
  })

  it('maps a poule found nowhere to nothing', async () => {
    const byGroup = await fetchFfttResultFixtures([target], async () => '<liste/>')
    expect(byGroup?.get('g1')).toEqual([])
  })

  it('is null when nothing answered — not the same as no result yet', async () => {
    expect(await fetchFfttResultFixtures([target], async () => null)).toBeNull()
  })
})

describe('ffttResultsTargets', () => {
  it("collects the poule's clubs' affiliation numbers and its own pool id", () => {
    expect(ffttResultsTargets(['g1'], {
      groups: [{ id: 'g1', divisionId: '234142', number: 3, teamIds: [], isArchived: false, groupId: '1502291' }],
      teams: [{ groupId: 'g1', clubId: 'c1' }, { groupId: 'g1', clubId: 'c2' }, { groupId: 'g2', clubId: 'c3' }],
      clubs: [{ id: 'c1', affiliationNumber: '06680011' }, { id: 'c2', affiliationNumber: '' }, { id: 'c3', affiliationNumber: '1' }],
    })).toEqual([{
      groupId: 'g1', divisionId: '234142', number: 3, ffttPoolId: '1502291', affiliationNumbers: ['06680011'],
    }])
  })
})

describe('matchFfttResults', () => {
  const fixtures = parseDafunkerResultFixtures(RESULTS_XML)
  const phaseId = 'phase-27-1'
  const teams = [
    // Imported from FFTT before #282: the id is FFTT's own.
    { id: '5458', clubId: 'club-fftt-06680011', number: 1, phaseId },
    // Derived ids (#282): reached through the club's affiliation number.
    { id: 'team-06570001-27-1-2', clubId: 'club-fftt-06570001', number: 2, phaseId },
    { id: 'team-06540001-27-1-1', clubId: 'club-fftt-06540001', number: 1, phaseId },
    { id: 'team-colmar-3', clubId: 'club-colmar', number: 3, phaseId },
  ]
  const clubs = [{ id: 'club-colmar', affiliationNumber: '06680002' }]
  const matchDays = [
    { id: 'md-1', groupId: 'g1', number: 1 },
    { id: 'md-2', groupId: 'g1', number: 2 },
    { id: 'md-other', groupId: 'g2', number: 1 },
  ]
  const ctx = (games: Parameters<typeof matchFfttResults>[1]['games']) =>
    ({ groupId: 'g1', phaseId, matchDays, games, teams, clubs })

  it('lays a score on the game carrying the FFTT match id', () => {
    expect(matchFfttResults(fixtures, ctx([
      { id: 'game-a', matchDayId: 'md-1', homeTeamId: '5458', awayTeamId: 'team-06570001-27-1-2', gameId: '6490001' },
    ]))).toEqual([{ gameId: 'game-a', score: { home: 10, away: 4 } }])
  })

  it('finds a game with no FFTT id by its pairing on the journée', () => {
    expect(matchFfttResults(fixtures, ctx([
      { id: 'game-b', matchDayId: 'md-1', homeTeamId: 'team-06540001-27-1-1', awayTeamId: 'team-colmar-3' },
    ]))).toEqual([{ gameId: 'game-b', score: { home: 7, away: 7 } }])
  })

  it('flips the score of a game held the other way round', () => {
    expect(matchFfttResults(fixtures, ctx([
      { id: 'game-c', matchDayId: 'md-1', homeTeamId: 'team-06570001-27-1-2', awayTeamId: '5458' },
    ]))).toEqual([{ gameId: 'game-c', score: { home: 4, away: 10 } }])
  })

  it('leaves alone a game of another poule, and a rencontre with no score', () => {
    expect(matchFfttResults(fixtures, ctx([
      { id: 'game-d', matchDayId: 'md-other', homeTeamId: '5458', awayTeamId: 'team-06570001-27-1-2' },
      { id: 'game-e', matchDayId: 'md-2', homeTeamId: 'team-06540001-27-1-1', awayTeamId: '5458', gameId: '6490002' },
    ]))).toEqual([])
  })
})

describe('ffttResultLines', () => {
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
    const lines = ffttResultLines(results, games, () => 14)
    expect(lines.map((l) => [l.game.id, l.status])).toEqual([
      ['g-new', 'new'], ['g-same', 'same'], ['g-differs', 'differs'], ['g-misfit', 'misfit'],
    ])
    expect(lines[2].stored).toEqual({ home: 8, away: 6 })
  })

  it('checks no total for a division of an unknown format', () => {
    expect(ffttResultLines(results.slice(3, 4), games, () => null)[0].status).toBe('new')
  })
})

