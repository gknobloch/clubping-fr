import { describe, expect, it, vi } from 'vitest'
import {
  fetchFfttResultFixtures, ffttResultsGroupOf, ffttResultsTargets, matchFfttResults,
  missingFfttGames, parseDafunkerResultFixtures, parseDafunkerTeamPools,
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

  it('reads its date, the actual one first (#840)', () => {
    expect(fixtures[0].date).toBe('2026-09-20')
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

  it('is nothing for another federation — dafunker is the FFTT’s', () => {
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
    expect((await fetchFfttResultFixtures([{ ...target, ffttPoolId: undefined }], fetchText))?.get('g1')?.length).toBe(4)
  })

  it("asks for nothing but the poule when it knows the poule's own FFTT id (#883)", async () => {
    const fetchText = vi.fn(async (url: string) => (url.includes('cx_poule=999') ? RESULTS_XML : '<liste/>'))
    const byGroup = await fetchFfttResultFixtures([target], fetchText)
    expect(byGroup?.get('g1')?.length).toBe(4)
    expect(fetchText).toHaveBeenCalledTimes(1)
  })

  it('leaves out a poule it could not read, rather than say it has no result (#883)', async () => {
    const other = { ...target, groupId: 'g2', ffttPoolId: '777' }
    const down = (answer: string | null) => async (url: string) => (url.includes('cx_poule=999') ? RESULTS_XML : answer)
    for (const answer of [null, '<html>502 Bad Gateway</html>']) {
      expect([...(await fetchFfttResultFixtures([target, other], down(answer)))!.keys()]).toEqual(['g1'])
    }
    expect([...(await fetchFfttResultFixtures([target, other], down('<liste/>')))!.keys()].sort()).toEqual(['g1', 'g2'])
  })

  it('looks a poule up past one club that does not answer, not past two', async () => {
    const clubs = { ...target, ffttPoolId: undefined, affiliationNumbers: ['01', '02', '03', '04'] }
    const fetchText = (silent: string[]) => vi.fn(async (url: string) =>
      silent.some((n) => url.endsWith(`numclu=${n}`)) ? null
        : url.includes('xml_equipe.php') ? CLUB_TEAMS_XML
          : url.includes('cx_poule=1502291') ? RESULTS_XML : '<liste/>')
    expect((await fetchFfttResultFixtures([clubs], fetchText(['01'])))?.get('g1')?.length).toBe(4)
    const down = fetchText(['01', '02'])
    expect(await fetchFfttResultFixtures([clubs], down)).toBeNull()
    expect(down).toHaveBeenCalledTimes(2)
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

// GE 1 Phase 1 Poule 6 (#842), three of its real rencontres. The results page
// names « Ent Eloyes/Ballons 1 » by club 06880064; the calendar import filed
// it under the entente's other club, so club and number find nothing.
const ENTENTE_XML =
  '<?xml version="1.0" encoding="ISO-8859-1"?>' +
  '<liste>' +
  '<tour><libelle>Poule 6 - tour n°1 du 20/09/2026</libelle>' +
  '<equa>CHANTEHEUX TT 1</equa><equb>Ent Eloyes/Ballons 1</equb><scorea>8</scorea><scoreb>6</scoreb>' +
  '<lien><![CDATA[renc_id=6490998&is_retour=0&phase=1&res_1=8&res_2=6&equip_1=CHANTEHEUX+TT+1&equip_2=Ent+Eloyes%2FBallons+1&equip_id1=5457&equip_id2=42458&clubnum_1=06540088&clubnum_2=06880064]]></lien>' +
  '<dateprevue>20/09/2026</dateprevue><datereelle>20/09/2026</datereelle></tour>' +
  '<tour><libelle>Poule 6 - tour n°2 du 04/10/2026</libelle>' +
  '<equa>Ent Eloyes/Ballons 1</equa><equb>COLMAR AJE  1</equb><scorea>12</scorea><scoreb>2</scoreb>' +
  '<lien><![CDATA[renc_id=6491001&is_retour=0&phase=1&res_1=12&res_2=2&equip_1=Ent+Eloyes%2FBallons+1&equip_2=COLMAR+AJE++1&equip_id1=42458&equip_id2=3355&clubnum_1=06880064&clubnum_2=06680080]]></lien>' +
  '<dateprevue>04/10/2026</dateprevue><datereelle>04/10/2026</datereelle></tour>' +
  '<tour><libelle>Poule 6 - tour n°3 du 18/10/2026</libelle>' +
  '<equa>FCJ BOOTZHEIM 1</equa><equb>Ent Eloyes/Ballons 1</equb><scorea>5</scorea><scoreb>9</scoreb>' +
  '<lien><![CDATA[renc_id=6491004&is_retour=0&phase=1&res_1=5&res_2=9&equip_1=FCJ+BOOTZHEIM+1&equip_2=Ent+Eloyes%2FBallons+1&equip_id1=3852&equip_id2=42458&clubnum_1=06670183&clubnum_2=06880064]]></lien>' +
  '<dateprevue>18/10/2026</dateprevue><datereelle>17/10/2026</datereelle></tour>' +
  '</liste>'

describe('an entente filed under its other club (#842)', () => {
  const fixtures = parseDafunkerResultFixtures(ENTENTE_XML)
  const phaseId = 'phase-27-1'
  const bootzheim = 'team-06670183-27-1-1'
  const chanteheux = 'team-06540088-27-1-1'
  const colmar = 'team-06680080-27-1-1'
  const entente = 'team-06880099-27-1-1'
  const teamsWith = (ententeFfttId?: string) => [
    { id: bootzheim, clubId: 'club-fftt-06670183', number: 1, phaseId },
    { id: chanteheux, clubId: 'club-fftt-06540088', number: 1, phaseId },
    { id: colmar, clubId: 'club-fftt-06680080', number: 1, phaseId },
    { id: entente, clubId: 'club-fftt-06880099', number: 1, phaseId,
      ...(ententeFfttId ? { teamId: ententeFfttId } : {}) },
  ]
  const matchDays = [{ id: 'md-r3', groupId: 'g6', number: 3 }]
  const ctx = (
    teams: ReturnType<typeof teamsWith>,
    games: Parameters<typeof missingFfttGames>[1]['games'],
  ) => ({
    groupId: 'g6', phaseId, matchDays, games, teams, clubs: [],
    poolTeamIds: new Set([bootzheim, chanteheux, colmar, entente]),
  })
  const sides = (missing: ReturnType<typeof missingFfttGames>) =>
    missing.map((m) => [m.round, m.homeTeamId, m.awayTeamId, m.score])

  it('learns the team from the rencontre we hold under its FFTT id', () => {
    const held = [{ id: 'game-r3', matchDayId: 'md-r3', homeTeamId: bootzheim, awayTeamId: entente, gameId: '6491004' }]
    expect(sides(missingFfttGames(fixtures, ctx(teamsWith(), held)))).toEqual([
      [1, chanteheux, entente, { home: 8, away: 6 }],
      [2, entente, colmar, { home: 12, away: 2 }],
    ])
  })

  it('learns it from a game held the other way round too', () => {
    const held = [{ id: 'game-r3', matchDayId: 'md-r3', homeTeamId: entente, awayTeamId: bootzheim, gameId: '6491004' }]
    expect(sides(missingFfttGames(fixtures, ctx(teamsWith(), held))).map((s) => s.slice(0, 3))).toEqual([
      [1, chanteheux, entente],
      [2, entente, colmar],
    ])
  })

  it('reads the FFTT team id the team keeps, with no game to learn from', () => {
    expect(sides(missingFfttGames(fixtures, ctx(teamsWith('42458'), []))).map((s) => s.slice(0, 2))).toEqual([
      [1, chanteheux],
      [2, entente],
      [3, bootzheim],
    ])
  })

  it('lays a score on a game found by its pairing, through the kept id', () => {
    const held = [{ id: 'game-r3', matchDayId: 'md-r3', homeTeamId: entente, awayTeamId: bootzheim }]
    expect(matchFfttResults(fixtures, ctx(teamsWith('42458'), held)))
      .toEqual([{ gameId: 'game-r3', score: { home: 9, away: 5 } }])
  })

  it('without either, still adds nothing it cannot place', () => {
    expect(missingFfttGames(fixtures, ctx(teamsWith(), []))).toEqual([])
  })
})
