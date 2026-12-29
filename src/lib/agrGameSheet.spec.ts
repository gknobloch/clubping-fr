import { describe, expect, it, vi } from 'vitest'
import {
  agrConsultationUrl, agrSheetFormBody, agrSheetSelectionBody, fetchAgrSheetDirect, isAgrSheetRef,
  parseAgrGameSheet, parseAgrSheetMenu, type AgrSheetRef,
} from './agrGameSheet'
import { fetchAgrPlayedGame, fetchAgrSheetLineups } from './agrSheetLineups'
import { matchSheetPlayers, orientGameSheet } from './ffttGameSheet'
import {
  AGR_SHEET_EXCELLENCE_A_J1, AGR_SHEET_MENU, AGR_SHEET_PROMOTION_HONNEUR_A_J4, AGR_SHEET_SELECTION,
} from './__fixtures__/agrGameSheets'

// #846 — the AGR Haut-Rhin's match sheets, real pages (16 December 2026),
// the players' names and licences invented.

const baldersheimLandser: AgrSheetRef = {
  secteur: '99', phase: '1', championnat: 'MESSIEURS', division: 'EXCELLENCE', poule: 'A',
  journee: '1', rencontre: '961-968',
}

describe('parseAgrSheetMenu', () => {
  const menu = parseAgrSheetMenu(AGR_SHEET_MENU)

  it('lists every rencontre with its selection, and the teams it names, home first', () => {
    expect(menu).toHaveLength(40)
    expect(menu[0].ref).toEqual(baldersheimLandser)
    expect(menu[0].home).toEqual({ name: 'Baldersheim astt 1', club: 'Baldersheim astt', number: 1 })
    expect(menu[0].away).toEqual({ name: 'Landser asl 1', club: 'Landser asl', number: 1 })
    expect(menu.some((r) => r.ref.division === 'PROMOTION HONNEUR' && r.ref.rencontre === '1019-1024')).toBe(true)
  })

  it('lists only selections the API would relay', () => {
    expect(menu.every((r) => isAgrSheetRef(r.ref))).toBe(true)
  })
})

describe('isAgrSheetRef', () => {
  it('admits a poule’s form, a journée and a pair of numbers — nothing else', () => {
    expect(isAgrSheetRef(baldersheimLandser)).toBe(true)
    expect(isAgrSheetRef({ ...baldersheimLandser, rencontre: '961-968&x=1' })).toBe(false)
    expect(isAgrSheetRef({ ...baldersheimLandser, journee: 'un' })).toBe(false)
    expect(isAgrSheetRef({ ...baldersheimLandser, division: 'excellence' })).toBe(false)
    expect(isAgrSheetRef({ ...baldersheimLandser, tableau_infos_du_match: 'a:1:{}' })).toBe(false)
    expect(isAgrSheetRef({ ...baldersheimLandser, rencontre: undefined })).toBe(false)
    expect(isAgrSheetRef(null)).toBe(false)
  })
})

describe('agrSheetFormBody', () => {
  it('posts back the hidden form the selection answers with, as the AGR wrote it', () => {
    expect(new URLSearchParams(agrSheetSelectionBody(baldersheimLandser)).get('match')).toBe('OUI')
    const body = new URLSearchParams(agrSheetFormBody(AGR_SHEET_SELECTION)!)
    expect(body.get('match')).toBe('961_968;BALDERSHEIM ASTT 1_LANDSER  ASL 1;680003_680036;000')
    expect(body.get('MATCH_A_CONSULTER')).toBe('OUI')
    // Url-encoded once by the AGR, as the attribute holds it — the form
    // encoding adds the second layer a browser would.
    expect(body.get('tableau_infos_du_match')).toMatch(/^a%3A104%3A%7B/)
    expect(decodeURIComponent(body.get('tableau_infos_du_match')!)).toContain('s:8:"joueur_A";s:6:"900101"')
  })

  it('is null on a page without it', () => {
    expect(agrSheetFormBody('<html><body>Aucune rencontre</body></html>')).toBeNull()
  })
})

describe('parseAgrGameSheet', () => {
  const sheet = parseAgrGameSheet(AGR_SHEET_EXCELLENCE_A_J1)!

  it('reads each side’s players by letter, with their licence and ranking — an absent player is none', () => {
    expect(sheet.a.teamName).toBe('BALDERSHEIM ASTT 1')
    expect(sheet.b.teamName).toBe('LANDSER ASL 1')
    expect(sheet.a.players.map((p) => p.name)).toEqual(['ROLLAND PAUL', 'GARNIER LUCAS', 'MOREL HéLèNE', 'LEROY MARC'])
    expect(sheet.a.players[2]).toEqual({ name: 'MOREL HéLèNE', points: null, licence: '1900105', ranking: '40-D' })
    expect(sheet.b.players.map((p) => p.licence)).toEqual(['1900102', '900104', '900106'])
  })

  it('reads the score and the games played — not those left unplayed once the rencontre was decided', () => {
    expect([sheet.a.score, sheet.b.score]).toEqual([8, 6])
    expect(sheet.games).toHaveLength(14)
    expect(sheet.games).toContainEqual({ a: ['ROLLAND PAUL', 'LEROY MARC'], b: ['MÜLLER THOMAS', 'FAURE ANTOINE'], winner: 'b' })
  })

  it('reads another division’s sheet alike', () => {
    const ph = parseAgrGameSheet(AGR_SHEET_PROMOTION_HONNEUR_A_J4)!
    expect(ph.a.teamName).toBe('SPECHBACH MJC 3')
    expect(ph.b.players).toHaveLength(4)
    expect([ph.a.score, ph.b.score]).toEqual([7, 7])
  })

  // Three a side: one double, « DD » and not « D1 ». The markup is the AGR's, the people invented.
  const row = (...c: string[]) => `<tr id="lettres_joueurs">${c.map((x) => `<td style="width: 5%;">${x}</td>`).join('')}</tr>`
  const threeASide = (z: string) => parseAgrGameSheet([
    '<td id="titre_equipes">EQUIPE : VALMONT TT 3</td><td id="titre_equipes">EQUIPE : BEAUVAL TT 2</td>',
    row('A', 'ROLLAND PAUL', 'NC', '900101', '', 'U', 'FAURE ANTOINE', '90', '900104'),
    row('B', 'GARNIER LUCAS', '85', '900103', '', 'V', 'GIRARD JULIEN', 'NC', '900106'),
    row('C', 'MOREL HéLèNE', '85-D', '900105', '', 'W', z, '---', '---'),
    row('A', 'ROLLAND PAUL', 'U', 'FAURE ANTOINE', '0', '1'),
    row('DD', 'B - C', 'DD', 'V - W', '1', '0'),
  ].join(''))!

  it('reads the one double of a three-a-side rencontre', () => {
    const three = threeASide('LEROY MARC')
    expect(three.games).toEqual([
      { a: ['ROLLAND PAUL'], b: ['FAURE ANTOINE'], winner: 'b' },
      { a: ['GARNIER LUCAS', 'MOREL HéLèNE'], b: ['GIRARD JULIEN', 'LEROY MARC'], winner: 'a' },
    ])
  })

  it('keeps a double a double when a partner is absent', () => {
    const three = threeASide('Joueur absent')
    expect(three.games[1].b).toEqual(['GIRARD JULIEN', 'Joueur absent'])
    const played = orientGameSheet(three, { home: { teamName: 'Valmont TT 3' }, away: { teamName: 'Beauval TT 2' } }, false)!
    expect(played.away.players.find((p) => p.name === 'GIRARD JULIEN')).toMatchObject({ singles: 0, wins: 0 })
  })

  it('is null for a sheet without a player — one not entered yet', () => {
    const empty = AGR_SHEET_EXCELLENCE_A_J1.replace(/<tr id="lettres_joueurs"[\s\S]*?<\/tr>/g, '')
    expect(parseAgrGameSheet(empty)).toBeNull()
  })

  it('turns to our game by team name, and counts each player’s singles', () => {
    // We hold Landser 1 at home: the other way round from the AGR.
    const played = orientGameSheet(sheet, { home: { teamName: 'Baldersheim astt 1' }, away: { teamName: 'Landser  asl 1' } }, true)!
    expect(played.home.teamName).toBe('LANDSER ASL 1')
    expect(played.home.players[0]).toMatchObject({ name: 'MÜLLER THOMAS', singles: 3, wins: 2 })
  })
})

describe('matchSheetPlayers with a licence', () => {
  const played = orientGameSheet(parseAgrGameSheet(AGR_SHEET_EXCELLENCE_A_J1)!,
    { home: { teamName: 'Landser asl 1' }, away: { teamName: 'Baldersheim astt 1' } }, false)!

  it('finds a player by their AGR licence whatever the name, then by name', () => {
    const members = [
      // The FFTT's spelling: only the licence says it is them.
      { id: 'm-faure', firstName: 'Antoine', lastName: 'Favre', licences: [{ federationId: 'agr', number: '900104' }] },
      { id: 'm-muller', firstName: 'Thomas', lastName: 'Muller', licences: [{ federationId: 'agr', number: '1900102' }] },
      // No AGR licence on file: by name.
      { id: 'm-girard', firstName: 'Julien', lastName: 'Girard' },
    ]
    expect(matchSheetPlayers(played.home, members, new Set(), 'agr').map((m) => m.playerId))
      .toEqual(['m-muller', 'm-faure', 'm-girard'])
    // Without the federation, a licence is not read: Favre is not Faure.
    expect(matchSheetPlayers(played.home, members).map((m) => m.playerId)).toEqual(['m-muller', null, 'm-girard'])
  })
})

describe('fetchAgrSheetDirect', () => {
  const ok = (text: string) => ({ ok: true, text: async () => text }) as Response

  it('reads the menu without a form', async () => {
    const fetchImpl = vi.fn(async () => ok(AGR_SHEET_MENU))
    expect(await fetchAgrSheetDirect(null, '68', fetchImpl as unknown as typeof fetch)).toBe(AGR_SHEET_MENU)
    expect(fetchImpl).toHaveBeenCalledWith(agrConsultationUrl('68'), expect.not.objectContaining({ method: 'POST' }))
  })

  it('posts the selection, then exactly the form the AGR answered with', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) =>
      ok(String(init?.body).includes('MATCH_A_CONSULTER') ? AGR_SHEET_EXCELLENCE_A_J1 : AGR_SHEET_SELECTION))
    expect(await fetchAgrSheetDirect(baldersheimLandser, '68', fetchImpl as unknown as typeof fetch)).toBe(AGR_SHEET_EXCELLENCE_A_J1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[0][1]?.body).toBe(agrSheetSelectionBody(baldersheimLandser))
    expect(fetchImpl.mock.calls[1][1]?.body).toBe(agrSheetFormBody(AGR_SHEET_SELECTION))
  })

  it('answers « no sheet » apart from « no answer »', async () => {
    const noForm = vi.fn(async () => ok('<html></html>'))
    expect(await fetchAgrSheetDirect(baldersheimLandser, '68', noForm as unknown as typeof fetch)).toBe('')
    expect(noForm).toHaveBeenCalledTimes(1)
    const down = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    expect(await fetchAgrSheetDirect(baldersheimLandser, '68', down as unknown as typeof fetch)).toBeNull()
    const refused = vi.fn(async () => ({ ok: false, text: async () => '' }) as Response)
    expect(await fetchAgrSheetDirect(null, '68', refused as unknown as typeof fetch)).toBeNull()
  })
})

// Our Excellence A: Landser 1, ours, and Baldersheim 1.
const data = {
  groups: [{ id: 'g-exc', number: 1, divisionId: 'd-exc' }],
  divisions: [{ id: 'd-exc', displayName: 'Excellence', phaseId: 'phase-agr-27-1', organizationId: 'agr-68' }],
  matchDays: [{ id: 'md1', groupId: 'g-exc', number: 1 }],
  teams: [
    { id: 'landser-1', clubId: 'club-landser', number: 1, groupId: 'g-exc', playerIds: [] },
    { id: 'bald-1', clubId: 'club-bald', number: 1, groupId: 'g-exc', playerIds: [] },
  ],
  clubs: [
    { id: 'club-landser', displayName: 'ASL Landser', isArchived: false,
      affiliations: [{ federationId: 'agr', affiliationNumber: '680036', name: 'LANDSER ASL' }] },
    { id: 'club-bald', displayName: 'Baldersheim ASTT', isArchived: false, affiliations: [] },
  ],
  // Stored the other way round: our home side is the AGR's away side.
  games: [{ id: 'game-1', matchDayId: 'md1', homeTeamId: 'landser-1', awayTeamId: 'bald-1' }],
  players: [
    { id: 'm-muller', firstName: 'Thomas', lastName: 'Muller', clubId: 'club-landser', licences: [{ federationId: 'agr', number: '1900102' }] },
    { id: 'm-faure', firstName: 'Antoine', lastName: 'Favre', clubId: 'club-landser', licences: [{ federationId: 'agr', number: '900104' }] },
    { id: 'm-girard', firstName: 'Julien', lastName: 'Girard', clubId: 'club-landser' },
  ],
  gameSelections: [],
}
// What the results import matched (`fetchAgrPublished`): the score is the AGR's.
const fixtures = [{
  gameId: 'game-1', groupId: 'g-exc', flipped: true,
  fixture: {
    phase: 1, round: 1, score: { home: 8, away: 6 },
    home: { name: 'Baldersheim astt 1', club: 'Baldersheim astt', number: 1 },
    away: { name: 'Landser asl 1', club: 'Landser asl', number: 1 },
  },
}]
const fetchSheet = (ref: AgrSheetRef | null) =>
  Promise.resolve(ref === null ? AGR_SHEET_MENU : ref.rencontre === '961-968' ? AGR_SHEET_EXCELLENCE_A_J1 : '')

describe('fetchAgrSheetLineups', () => {
  it('finds each played rencontre in the menu and fills our line-up from its sheet, our side only', async () => {
    const fetch = vi.fn(fetchSheet)
    const { lines, unread } = await fetchAgrSheetLineups(fixtures, data, (id) => id === 'landser-1', fetch)
    expect(unread).toEqual([])
    expect(lines).toEqual([{
      gameId: 'game-1', teamId: 'landser-1', playedIds: ['m-muller', 'm-faure', 'm-girard'],
      // Landser visits, and the sheet prints it on the right: U, V, W (#869).
      current: [], unknown: [], status: 'new', letters: 'away', reorders: false,
    }])
    expect(fetch).toHaveBeenCalledWith(null, '68')
    expect(fetch).toHaveBeenCalledWith(baldersheimLandser, '68')
  })

  it('reads nothing for a rencontre no side of which the viewer runs, nor for one not played', async () => {
    const fetch = vi.fn(fetchSheet)
    expect(await fetchAgrSheetLineups(fixtures, data, () => false, fetch)).toEqual({ lines: [], unread: [] })
    const unplayed = [{ ...fixtures[0], fixture: { ...fixtures[0].fixture, score: null } }]
    expect(await fetchAgrSheetLineups(unplayed, data, () => true, fetch)).toEqual({ lines: [], unread: [] })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('counts every sheet as unread when the AGR does not answer', async () => {
    const result = await fetchAgrSheetLineups(fixtures, data, () => true, async () => null)
    expect(result).toEqual({ lines: [], unread: fixtures.map((f) => f.gameId) })
  })

  it('says nothing of a rencontre whose sheet the AGR does not have', async () => {
    const fetch = (ref: AgrSheetRef | null) => Promise.resolve(ref === null ? AGR_SHEET_MENU : '')
    expect(await fetchAgrSheetLineups(fixtures, data, () => true, fetch)).toEqual({ lines: [], unread: [] })
  })
})

describe('fetchAgrPlayedGame (#848)', () => {
  it('finds the game in the menu and turns its sheet to our order', async () => {
    const fetch = vi.fn(fetchSheet)
    const result = await fetchAgrPlayedGame({ id: 'game-1' }, 'g-exc', data, fetch)
    if (result.state !== 'found') throw new Error(result.state)
    // Stored the other way round: Landser, the AGR's away side, is our home.
    expect(result.played.home.players.map((p) => p.name)).toEqual(['MÜLLER THOMAS', 'FAURE ANTOINE', 'GIRARD JULIEN'])
    expect(result.played.away.score).toBe(8)
    expect(fetch).toHaveBeenCalledWith(baldersheimLandser, '68')
  })

  it('says the AGR does not know a game its menu does not list', async () => {
    const other = { ...data, games: [{ id: 'game-2', matchDayId: 'md1', homeTeamId: 'landser-1', awayTeamId: 'nobody' }] }
    expect(await fetchAgrPlayedGame({ id: 'game-2' }, 'g-exc', other, fetchSheet)).toEqual({ state: 'not_found' })
  })

  it('says the sheet is not published when the AGR has none', async () => {
    const fetch = (ref: AgrSheetRef | null) => Promise.resolve(ref === null ? AGR_SHEET_MENU : '')
    expect(await fetchAgrPlayedGame({ id: 'game-1' }, 'g-exc', data, fetch)).toEqual({ state: 'not_played' })
  })

  it('says the AGR does not answer, for its menu or for the sheet', async () => {
    expect(await fetchAgrPlayedGame({ id: 'game-1' }, 'g-exc', data, async () => null)).toEqual({ state: 'unreachable' })
    const sheetDown = (ref: AgrSheetRef | null) => Promise.resolve(ref === null ? AGR_SHEET_MENU : null)
    expect(await fetchAgrPlayedGame({ id: 'game-1' }, 'g-exc', data, sheetDown)).toEqual({ state: 'unreachable' })
  })
})
