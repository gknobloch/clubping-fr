import { describe, expect, it, vi } from 'vitest'
import {
  checkLineup, dafunkerGameSheetUrl, fetchGameSheets, fetchPlayedGame, fetchSheetLineups, matchSheetPlayers, orientGameSheet,
  parseFfttGameSheet, sheetLineupLines, sheetLineupsToWrite, sheetNameKey,
  isWholeSheet, sheetLineupsToConfirm,
} from './ffttGameSheet'

// The shape of a real xml_chp_renc.php answer (renc_id 6590626, GE Elite P1
// poule 3, journée 1: Illzach 2 receiving Rixheim 1, 9-5), names invented. Its
// A side is the VISITING team: the sheet is not in the calendar's order.
const SHEET_XML =
  '<?xml version="1.0" encoding="ISO-8859-1"?>' +
  '<liste><resultat><equa>RIXHEIM PPA  1</equa><equb>ILLZACH TTSJB 2</equb><resa>5</resa><resb>9</resb></resultat>' +
  '<joueur><xja>MARTIN Léa</xja><xca>F 1607pts</xca><xjb>DUPONT Jules</xjb><xcb>M 1793pts</xcb></joueur>' +
  '<joueur><xja>DA COSTA Hugo</xja><xca>M 1747pts</xca><xjb>BERNARD Paul</xjb><xcb>M 1746pts</xcb></joueur>' +
  '<joueur><xja>PETIT Marc</xja><xca>M 1731pts</xca><xjb>ROUX Jean</xjb><xcb>M 1808pts</xcb></joueur>' +
  '<partie><ja>MARTIN Léa</ja><scorea>-</scorea><jb>DUPONT Jules</jb><scoreb>1</scoreb><detail>-05 -05 08 -06</detail></partie>' +
  '<partie><ja>DA COSTA Hugo</ja><scorea>1</scorea><jb>BERNARD Paul</jb><scoreb>-</scoreb><detail>-07 -08 06 07 06</detail></partie>' +
  '<partie><ja>MARTIN Léa</ja><scorea>1</scorea><jb>ROUX Jean</jb><scoreb>-</scoreb><detail>09 09 09</detail></partie>' +
  '<partie><ja>MARTIN Léa et DA COSTA Hugo</ja><scorea>1</scorea><jb>DUPONT Jules et ROUX Jean</jb><scoreb>-</scoreb><detail>-09 11 07 -09 06</detail></partie>' +
  '</liste>'

const FIXTURE = {
  home: { teamId: '5465', teamName: 'ILLZACH TTSJB 2', teamNumber: 2, clubIdentifier: '06680091', clubName: '' },
  away: { teamId: '5458', teamName: 'RIXHEIM PPA 1', teamNumber: 1, clubIdentifier: '06680011', clubName: '' },
}

describe('dafunkerGameSheetUrl', () => {
  it('asks for the sheet by FFTT match id alone', () => {
    expect(dafunkerGameSheetUrl('6590626')).toBe('https://fftt.dafunker.com/v1/proxy/xml_chp_renc.php?renc_id=6590626')
    expect(dafunkerGameSheetUrl('65&x=9')).toBe('https://fftt.dafunker.com/v1/proxy/xml_chp_renc.php?renc_id=659')
  })
})

describe('parseFfttGameSheet', () => {
  const sheet = parseFfttGameSheet(SHEET_XML)!

  it('reads each side, its score and its players with their points', () => {
    expect(sheet.a).toEqual({
      teamName: 'RIXHEIM PPA 1', score: 5,
      players: [
        { name: 'MARTIN Léa', points: 1607 },
        { name: 'DA COSTA Hugo', points: 1747 },
        { name: 'PETIT Marc', points: 1731 },
      ],
    })
    expect(sheet.b.players.map((p) => p.name)).toEqual(['DUPONT Jules', 'BERNARD Paul', 'ROUX Jean'])
  })

  it('reads singles and doubles, and who won them', () => {
    expect(sheet.games[0]).toEqual({ a: ['MARTIN Léa'], b: ['DUPONT Jules'], winner: 'b' })
    expect(sheet.games[3]).toEqual({ a: ['MARTIN Léa', 'DA COSTA Hugo'], b: ['DUPONT Jules', 'ROUX Jean'], winner: 'a' })
  })

  it('is nothing for a rencontre with no players on its sheet', () => {
    expect(parseFfttGameSheet('<liste><resultat><equa>A 1</equa><equb>B 1</equb><resa/><resb/></resultat></liste>')).toBeNull()
    expect(parseFfttGameSheet('<liste/>')).toBeNull()
  })
})

describe('orientGameSheet', () => {
  const sheet = parseFfttGameSheet(SHEET_XML)!

  it('puts the receiving team at home, whatever side the sheet printed it on', () => {
    const played = orientGameSheet(sheet, FIXTURE, false)!
    expect(played.home.teamName).toBe('ILLZACH TTSJB 2')
    expect(played.home.score).toBe(9)
    expect(played.away.teamName).toBe('RIXHEIM PPA 1')
    expect(played.away.score).toBe(5)
  })

  it('counts singles won and played, never a double', () => {
    const lea = orientGameSheet(sheet, FIXTURE, false)!.away.players[0]
    expect(lea).toMatchObject({ name: 'MARTIN Léa', wins: 1, singles: 2 })
  })

  it('swaps once more for a game we hold the other way round', () => {
    expect(orientGameSheet(sheet, FIXTURE, true)!.home.teamName).toBe('RIXHEIM PPA 1')
  })

  it('turns every game with its sides, the winner included (#865)', () => {
    // Rixheim is the sheet's side A, and visits: its names go away.
    const played = orientGameSheet(sheet, FIXTURE, false)!
    expect(played.parties[0]).toEqual({ home: ['DUPONT Jules'], away: ['MARTIN Léa'], winner: 'home' })
    expect(played.parties[3]).toEqual({
      home: ['DUPONT Jules', 'ROUX Jean'], away: ['MARTIN Léa', 'DA COSTA Hugo'], winner: 'away',
    })
    expect(orientGameSheet(sheet, FIXTURE, true)!.parties[0])
      .toEqual({ home: ['MARTIN Léa'], away: ['DUPONT Jules'], winner: 'away' })
  })

  it("is nothing when neither of the sheet's teams is the rencontre's", () => {
    const other = { home: { ...FIXTURE.home, teamName: 'COLMAR MJC 1' }, away: { ...FIXTURE.away, teamName: 'METZ 1' } }
    expect(orientGameSheet(sheet, other, false)).toBeNull()
  })
})

describe('matchSheetPlayers', () => {
  const side = orientGameSheet(parseFfttGameSheet(SHEET_XML)!, FIXTURE, false)!.away
  const members = [
    { id: 'lea', firstName: 'Lea', lastName: 'Martin' },
    { id: 'hugo', firstName: 'Hugo', lastName: 'Da Costa' },
    { id: 'marc-1', firstName: 'Marc', lastName: 'Petit' },
    { id: 'marc-2', firstName: 'Marc', lastName: 'Petit' },
  ]

  it('finds a member by name, accents, case, order and compound names apart', () => {
    expect(sheetNameKey('DA COSTA Hugo')).toBe(sheetNameKey('Hugo Da-Costa'))
    const [lea, hugo] = matchSheetPlayers(side, members)
    expect(lea.playerId).toBe('lea')
    expect(hugo.playerId).toBe('hugo')
  })

  it('leaves two members of one name as a question', () => {
    expect(matchSheetPlayers(side, members)[2]).toMatchObject({ playerId: null, ambiguous: true })
  })

  it('tells them apart when the line-up holds exactly one', () => {
    expect(matchSheetPlayers(side, members, new Set(['marc-2']))[2].playerId).toBe('marc-2')
  })
})

describe('checkLineup', () => {
  const side = orientGameSheet(parseFfttGameSheet(SHEET_XML)!, FIXTURE, false)!.away
  const members = [
    { id: 'lea', firstName: 'Léa', lastName: 'Martin' },
    { id: 'hugo', firstName: 'Hugo', lastName: 'Da Costa' },
    { id: 'marc', firstName: 'Marc', lastName: 'Petit' },
  ]
  const matches = matchSheetPlayers(side, members)

  it('agrees with a line-up naming exactly who played', () => {
    expect(checkLineup(matches, ['marc', 'hugo', 'lea']).agrees).toBe(true)
  })

  it('says who played without being picked, and who was picked without playing', () => {
    const check = checkLineup(matches, ['lea', 'hugo', 'zoe'])
    expect(check).toMatchObject({ missing: ['marc'], extra: ['zoe'], agrees: false })
    expect(check.playedIds).toEqual(['lea', 'hugo', 'marc'])
  })

  it('does not agree while a name on the sheet is nobody at the club', () => {
    const check = checkLineup(matchSheetPlayers(side, members.slice(0, 2)), ['lea', 'hugo'])
    expect(check.unknown.map((m) => m.name)).toEqual(['PETIT Marc'])
    expect(check.agrees).toBe(false)
  })
})

describe('fetchPlayedGame', () => {
  const RESULTS_XML =
    '<liste><tour><libelle>Poule 3 - tour n°1 du 19/09/2026</libelle><scorea>9</scorea><scoreb>5</scoreb>' +
    '<lien><![CDATA[renc_id=6590626&is_retour=0&phase=1&res_1=9&res_2=5&equip_1=ILLZACH+TTSJB+2&equip_2=RIXHEIM+PPA++1' +
    '&equip_id1=5465&equip_id2=5458&clubnum_1=06680091&clubnum_2=06680011]]></lien></tour></liste>'
  const data = {
    groups: [{ id: 'g1', divisionId: '234142', number: 3, teamIds: [], isArchived: false, groupId: '1502291' }],
    divisions: [{ id: '234142', phaseId: 'phase-27-1' }],
    matchDays: [{ id: 'md1', groupId: 'g1', number: 1 }],
    games: [{ id: 'game-1', matchDayId: 'md1', homeTeamId: 't-illzach', awayTeamId: 't-rixheim' }],
    teams: [
      { id: 't-illzach', clubId: 'club-fftt-06680091', number: 2, phaseId: 'phase-27-1', groupId: 'g1' },
      { id: 't-rixheim', clubId: 'club-fftt-06680011', number: 1, phaseId: 'phase-27-1', groupId: 'g1' },
    ],
    clubs: [],
  }
  const game = { id: 'game-1', matchDayId: 'md1' }

  it('finds the rencontre in its poule, then reads its sheet in our order', async () => {
    const fetchText = vi.fn(async (url: string) =>
      url.includes('xml_chp_renc.php') ? SHEET_XML : url.includes('cx_poule=1502291') ? RESULTS_XML : '<liste/>')
    const result = await fetchPlayedGame(game, 'g1', data, fetchText)
    expect(result.state).toBe('found')
    if (result.state === 'found') expect(result.played.away.teamName).toBe('RIXHEIM PPA 1')
    expect(fetchText).toHaveBeenCalledWith('https://fftt.dafunker.com/v1/proxy/xml_chp_renc.php?renc_id=6590626')
  })

  it('says a rencontre with no result has no sheet yet', async () => {
    const unplayed = RESULTS_XML.replace('<scorea>9</scorea><scoreb>5</scoreb>', '<scorea/><scoreb/>')
      .replace('res_1=9&res_2=5', 'res_1=&res_2=')
    const result = await fetchPlayedGame(game, 'g1', data, async (url) =>
      url.includes('cx_poule=1502291') ? unplayed : '<liste/>')
    expect(result.state).toBe('not_played')
  })

  it('says when the FFTT does not answer', async () => {
    expect((await fetchPlayedGame(game, 'g1', data, async () => null)).state).toBe('unreachable')
  })
})

// #844 — the sheets of a whole results import, against our line-ups.
describe('sheet line-ups of an import (#844)', () => {
  // Illzach 2 (ours, 't-ill') receiving Rixheim 1 ('t-rix'); the sheet prints Rixheim as A.
  const fixture = { rencId: '6590626', poolNumber: 3, round: 1, ...FIXTURE, score: { home: 9, away: 5 } }
  const members = [
    { id: 'dupont', firstName: 'Jules', lastName: 'Dupont', clubId: 'ill' },
    { id: 'bernard', firstName: 'Paul', lastName: 'Bernard', clubId: 'ill' },
    { id: 'roux', firstName: 'Jean', lastName: 'Roux', clubId: 'ill' },
    { id: 'other', firstName: 'Léo', lastName: 'Autre', clubId: 'ill' },
    { id: 'martin', firstName: 'Léa', lastName: 'Martin', clubId: 'rix' },
  ]
  const data = (current?: string[]) => ({
    games: [{ id: 'g', homeTeamId: 't-ill', awayTeamId: 't-rix' }],
    teams: [{ id: 't-ill', clubId: 'ill', playerIds: [] }, { id: 't-rix', clubId: 'rix', playerIds: [] }],
    players: members,
    gameSelections: current ? [{ gameId: 'g', teamId: 't-ill', playerIds: current }] : [],
  })
  const ours = (teamId: string) => teamId === 't-ill'
  const fetchText = vi.fn(async () => SHEET_XML)

  it('reads the sheets of played fixtures only, and counts the ones dafunker did not answer for', async () => {
    const unplayed = { gameId: 'u', fixture: { ...fixture, rencId: '1', score: null }, flipped: false }
    const silent = { gameId: 's', fixture: { ...fixture, rencId: '2' }, flipped: false }
    const text = vi.fn(async (url: string) => (url.endsWith('=2') ? null : SHEET_XML))
    const { sheets, unreachable } = await fetchGameSheets([{ gameId: 'g', fixture, flipped: false }, unplayed, silent], text)
    expect(sheets.map((s) => s.gameId)).toEqual(['g'])
    expect(sheets[0].played.home.teamName).toBe('ILLZACH TTSJB 2')
    expect(unreachable).toBe(1)
    expect(text).toHaveBeenCalledTimes(2)
  })

  it('fills an empty line-up, and only the sides the viewer manages', async () => {
    const { lines } = await fetchSheetLineups([{ gameId: 'g', fixture, flipped: false }], data(), ours, fetchText)
    expect(lines).toEqual([expect.objectContaining({ teamId: 't-ill', status: 'new', playedIds: ['dupont', 'bernard', 'roux'] })])
    expect(sheetLineupsToWrite(lines, false)).toHaveLength(1)
  })

  it('tells a line-up that already says it from one that differs', async () => {
    const [sheetOf] = (await fetchGameSheets([{ gameId: 'g', fixture, flipped: false }], fetchText)).sheets
    const [same] = sheetLineupLines([sheetOf], data(['roux', 'dupont', 'bernard']), ours)
    expect(same.status).toBe('same')
    // The same three, not on the sheet's lines (#869): written in its order.
    expect(same.reorders).toBe(true)
    expect(same.playedIds).toEqual(['dupont', 'bernard', 'roux'])
    const [ordered] = sheetLineupLines([sheetOf], data(['dupont', 'bernard', 'roux']), ours)
    // Illzach receives, and the sheet prints it on the B side: its letters are the away ones.
    expect(ordered.letters).toBe('away')
    expect(ordered.reorders).toBe(true)
    const [differs] = sheetLineupLines([sheetOf], data(['dupont', 'bernard', 'other']), ours)
    expect(differs.status).toBe('differs')
    expect(sheetLineupsToWrite([differs], false)).toEqual([])
    expect(sheetLineupsToWrite([differs], true)).toEqual([differs])
  })

  it('reads no sheet when no side is the viewer’s', async () => {
    const text = vi.fn(async () => SHEET_XML)
    expect(await fetchSheetLineups([{ gameId: 'g', fixture, flipped: false }], data(), () => false, text))
      .toEqual({ lines: [], unreachable: 0 })
    expect(text).not.toHaveBeenCalled()
  })

  it('says a sheet with no member of the club is to be composed by hand', async () => {
    const [sheetOf] = (await fetchGameSheets([{ gameId: 'g', fixture, flipped: false }], fetchText)).sheets
    const strangers = { ...data(), players: members.filter((m) => m.clubId !== 'ill') }
    const [line] = sheetLineupLines([sheetOf], strangers, ours)
    expect(line.status).toBe('unmatched')
    expect(line.unknown.map((u) => u.name)).toEqual(['DUPONT Jules', 'BERNARD Paul', 'ROUX Jean'])
  })
})

describe('line-ups a sheet confirms (#866)', () => {
  const line = (gameId: string, over: object = {}) =>
    ({ gameId, teamId: 't', playedIds: ['a'], current: ['a'], unknown: [], status: 'same', ...over }) as never

  it('confirms a hand-made line-up once, and never one with a name nobody knows', () => {
    const lines = [
      line('hand'), line('done', { imported: true }), line('other', { status: 'differs' }),
      line('moved', { imported: true, reorders: true }),
      line('stranger', { unknown: [{ name: 'INCONNU Paul' }] }),
    ]
    expect(sheetLineupsToConfirm(lines).map((l) => l.gameId)).toEqual(['hand', 'moved'])
    expect(isWholeSheet(lines[4])).toBe(false)
  })
})
