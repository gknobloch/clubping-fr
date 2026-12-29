import { describe, expect, it, vi } from 'vitest'
import {
  agrPoolRefsFor, agrResultsFormBody, agrResultsUrl, agrScore, agrTeamName, fetchAgrPageDirect, fetchAgrPublished, fetchAgrResults,
  isAgrPoolRef, isAgrResultsGroup, matchAgrResults, parseAgrResultsMenu, parseAgrResultsPage,
  type AgrPoolRef,
} from './agrResults'
import { AGR_67_RESULTS } from './__fixtures__/agrBasRhin'
import { EXCELLENCE_A_PHASE_1, PROM_HONNEUR_A_PHASE_1, RESULTS_MENU } from './__fixtures__/agrResultsPages'

// #831 — the AGR Haut-Rhin's results pages, real ones (14 December 2026).

const excellenceA: AgrPoolRef = {
  secteur: '99', phase: '1', championnat: 'MESSIEURS', division: 'EXCELLENCE', poule: 'A',
}

describe('parseAgrResultsMenu', () => {
  const menu = parseAgrResultsMenu(RESULTS_MENU)

  it('lists every poule page the menu links to, as the form posts it', () => {
    expect(menu.length).toBeGreaterThan(20)
    expect(menu).toContainEqual(excellenceA)
    expect(menu).toContainEqual({ ...excellenceA, division: 'PROMOTION HONNEUR' })
  })

  it('keeps « 999 », both phases or every poule, as the site spells it', () => {
    expect(menu.some((r) => r.phase === '999')).toBe(true)
    expect(menu.some((r) => r.poule === '999')).toBe(true)
  })

  it('lists only forms the API would relay', () => {
    expect(menu.every(isAgrPoolRef)).toBe(true)
  })
})

describe('parseAgrResultsPage', () => {
  const page = parseAgrResultsPage(EXCELLENCE_A_PHASE_1)

  it('reads every rencontre of the phase under its journée, home side first', () => {
    expect(page.fixtures).toHaveLength(28)
    expect(page.fixtures[0]).toEqual({
      phase: 1, round: 1,
      home: { name: 'Baldersheim astt 1', club: 'Baldersheim astt', number: 1 },
      away: { name: 'Landser asl 1', club: 'Landser asl', number: 1 },
      score: { home: 8, away: 6 },
    })
    expect(new Set(page.fixtures.map((f) => f.round))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]))
  })

  it('reads « --- » as no result yet', () => {
    expect(page.fixtures.filter((f) => f.score)).toHaveLength(20)
    expect(page.fixtures.filter((f) => f.round >= 6).every((f) => f.score === null)).toBe(true)
  })

  it('reads the published table: rank, team, points, played and parties', () => {
    expect(page.standings).toHaveLength(8)
    expect(page.standings[0]).toMatchObject({
      rank: 1, team: { club: 'BALDERSHEIM ASTT', number: 1 }, points: 21, played: 5, partiesFor: 52, partiesAgainst: 18,
    })
    expect(page.standings.find((r) => r.team.club === 'LANDSER ASL')).toMatchObject({ rank: 5, points: 14 })
  })

  it('reads the other poule the same way', () => {
    const ph = parseAgrResultsPage(PROM_HONNEUR_A_PHASE_1)
    expect(ph.fixtures).toHaveLength(28)
    expect(ph.standings.find((r) => r.team.club === 'LANDSER ASL')).toMatchObject({ rank: 2, points: 18 })
  })

  it('finds nothing in a page that is not one', () => {
    expect(parseAgrResultsPage('<html><body>Maintenance</body></html>')).toEqual({ fixtures: [], standings: [] })
  })
})

describe('agrTeamName', () => {
  it('splits the club from the team number, double spaces and all', () => {
    expect(agrTeamName('LANDSER  ASL 2')).toEqual({ name: 'LANDSER ASL 2', club: 'LANDSER ASL', number: 2 })
    expect(agrTeamName('EXEMPT')).toEqual({ name: 'EXEMPT', club: 'EXEMPT', number: null })
  })
})

describe('isAgrPoolRef — what the API relays', () => {
  it('admits a poule’s form', () => {
    expect(isAgrPoolRef(excellenceA)).toBe(true)
    expect(isAgrPoolRef({ ...excellenceA, phase: '999', poule: '999' })).toBe(true)
  })

  it('refuses anything else: another field, a lowercase or quoted value, a missing field', () => {
    expect(isAgrPoolRef({ ...excellenceA, url: 'https://example.org' })).toBe(false)
    expect(isAgrPoolRef({ ...excellenceA, division: "EXCELLENCE' OR 1=1" })).toBe(false)
    expect(isAgrPoolRef({ ...excellenceA, championnat: 'messieurs' })).toBe(false)
    expect(isAgrPoolRef({ ...excellenceA, poule: 'AB' })).toBe(false)
    expect(isAgrPoolRef({ ...excellenceA, poule: undefined })).toBe(false)
    expect(isAgrPoolRef(null)).toBe(false)
  })

  it('posts exactly what the site’s own form posts', () => {
    expect(agrResultsFormBody(excellenceA))
      .toBe('secteur=99&phase=1&championnat=MESSIEURS&division=EXCELLENCE&poule=A&soumettre=OUI')
  })
})

describe('isAgrResultsGroup', () => {
  const competitions = [{ id: 'c', federationId: 'agr' }]
  it('is an AGR poule of either site, and no other', () => {
    const divisions = [
      { id: 'hr', competitionId: 'c', organizationId: 'agr-68' },
      { id: 'br', competitionId: 'c', organizationId: 'agr-67' },
      { id: 'fftt', organizationId: 'agr-68' },
    ]
    expect(isAgrResultsGroup({ divisionId: 'hr' }, { divisions, competitions })).toBe(true)
    expect(isAgrResultsGroup({ divisionId: 'br' }, { divisions, competitions })).toBe(true)
    expect(isAgrResultsGroup({ divisionId: 'fftt' }, { divisions, competitions })).toBe(false)
  })
})

describe('agrPoolRefsFor', () => {
  const menu = parseAgrResultsMenu(RESULTS_MENU)
  it('finds a poule by its division’s name, its letter and its phase', () => {
    expect(agrPoolRefsFor({ displayName: 'Excellence', phaseId: 'phase-agr-27-1' }, { number: 1 }, menu))
      .toEqual([excellenceA])
    expect(agrPoolRefsFor({ displayName: 'Prom. HONNEUR', phaseId: 'phase-agr-27-1' }, { number: 1 }, menu))
      .toEqual([{ ...excellenceA, division: 'PROMOTION HONNEUR' }])
  })

  it('falls back on both phases together when the menu does not list ours alone', () => {
    const refs = agrPoolRefsFor({ displayName: 'Excellence', phaseId: 'phase-agr-27-2' }, { number: 1 }, [
      excellenceA, { ...excellenceA, phase: '999' },
    ])
    expect(refs.map((r) => r.phase)).toEqual(['999'])
  })

  it('knows phase 2 as « 3 » too, the number the site’s calendars give it (#857)', () => {
    const second = { ...excellenceA, phase: '3' }
    expect(agrPoolRefsFor({ displayName: 'Excellence', phaseId: 'phase-agr-27-2' }, { number: 1 }, [excellenceA, { ...excellenceA, phase: '999' }, second]))
      .toEqual([second])
    expect(agrPoolRefsFor({ displayName: 'Excellence', phaseId: 'phase-agr-27-1' }, { number: 1 }, [second])).toEqual([])
  })

  it('finds nothing for a poule the menu does not have', () => {
    expect(agrPoolRefsFor({ displayName: 'Excellence', phaseId: 'phase-agr-27-1' }, { number: 26 }, menu)).toEqual([])
  })
})

// Our Excellence A: two of its clubs, their names as we store them.
const ctx = {
  groups: [{ id: 'g-exc', number: 1, divisionId: 'd-exc' }],
  divisions: [{ id: 'd-exc', displayName: 'Excellence', phaseId: 'phase-agr-27-1', competitionId: 'c-agr', organizationId: 'agr-68' }],
  competitions: [{ id: 'c-agr', federationId: 'agr' }],
  matchDays: [
    { id: 'md1', groupId: 'g-exc', number: 1 },
    { id: 'md2', groupId: 'g-exc', number: 2 },
  ],
  teams: [
    { id: 'landser-1', clubId: 'club-landser', number: 1, groupId: 'g-exc' },
    { id: 'bald-1', clubId: 'club-bald', number: 1, groupId: 'g-exc' },
    { id: 'riedi-1', clubId: 'club-riedi', number: 1, groupId: 'g-exc' },
  ],
  clubs: [
    // The AGR name the calendar import remembered (#647)…
    { id: 'club-landser', displayName: 'ASL Landser', isArchived: false,
      affiliations: [{ federationId: 'agr', affiliationNumber: '680001', name: 'LANDSER ASL' }] },
    // …or only the display name.
    { id: 'club-bald', displayName: 'Baldersheim ASTT', isArchived: false, affiliations: [] },
    { id: 'club-riedi', displayName: 'Riedisheim', isArchived: false, affiliations: [] },
  ],
  games: [
    // Stored the other way round: our home side is the AGR's away side.
    { id: 'game-1', matchDayId: 'md1', homeTeamId: 'landser-1', awayTeamId: 'bald-1' },
    { id: 'game-2', matchDayId: 'md2', homeTeamId: 'riedi-1', awayTeamId: 'landser-1' },
  ],
}

describe('matchAgrResults', () => {
  const fixtures = parseAgrResultsPage(EXCELLENCE_A_PHASE_1).fixtures

  it('lays each result on our game, by the clubs’ AGR names and the team numbers, flipped when we store it the other way', () => {
    const results = matchAgrResults(fixtures, { ...ctx, groupId: 'g-exc' })
    // Journée 1: Baldersheim 1 – Landser 1, 8-6 at the AGR.
    expect(results).toContainEqual({ gameId: 'game-1', score: { home: 6, away: 8 } })
  })

  it('finds the pair whatever the journée: two teams of a poule meet once in a phase', () => {
    const results = matchAgrResults(fixtures, { ...ctx, groupId: 'g-exc' })
    expect(results.map((r) => r.gameId)).toContain('game-2')
  })

  it('leaves out a rencontre one of whose teams it cannot find', () => {
    const clubs = ctx.clubs.filter((c) => c.id !== 'club-riedi')
    const results = matchAgrResults(fixtures, { ...ctx, clubs, groupId: 'g-exc' })
    expect(results.map((r) => r.gameId)).toEqual(['game-1'])
  })

  it('leaves out a game the AGR has no result for yet', () => {
    // Journée 7: Landser 1 – Wintzfelden 1, « --- ».
    const results = matchAgrResults(fixtures, {
      ...ctx,
      groupId: 'g-exc',
      teams: [...ctx.teams, { id: 'wintz-1', clubId: 'club-wintz', number: 1, groupId: 'g-exc' }],
      clubs: [...ctx.clubs, { id: 'club-wintz', displayName: 'Wintzfelden TT', isArchived: false, affiliations: [] }],
      games: [...ctx.games, { id: 'game-3', matchDayId: 'md1', homeTeamId: 'landser-1', awayTeamId: 'wintz-1' }],
    })
    expect(results.map((r) => r.gameId)).not.toContain('game-3')
  })
})

describe('fetchAgrResults', () => {
  it('reads the menu, then each poule’s page', async () => {
    const fetchPage = vi.fn(async (ref: AgrPoolRef | null) => ref === null ? RESULTS_MENU : EXCELLENCE_A_PHASE_1)
    const results = await fetchAgrResults(['g-exc'], ctx, fetchPage)
    expect(fetchPage).toHaveBeenCalledWith(null, '68')
    expect(fetchPage).toHaveBeenCalledWith(excellenceA, '68')
    expect(results).toContainEqual({ gameId: 'game-1', score: { home: 6, away: 8 } })
  })

  it('is null when the site does not answer — not « no result yet »', async () => {
    expect(await fetchAgrResults(['g-exc'], ctx, async () => null)).toBeNull()
  })

  it('is null for a poule whose page does not answer, though the menu has (#883)', async () => {
    expect(await fetchAgrResults(['g-exc'], ctx, async (ref) => ref === null ? RESULTS_MENU : null)).toBeNull()
  })
})

// #840 — a played rencontre of two of the poule's teams that we do not hold.
describe('fetchAgrPublished', () => {
  const fetchPage = async (ref: AgrPoolRef | null) => ref === null ? RESULTS_MENU : EXCELLENCE_A_PHASE_1

  it('lists the poule’s played rencontres we lack, on a journée the poule has', async () => {
    const published = await fetchAgrPublished(['g-exc'], ctx, fetchPage)
    // Journée 2: Riedisheim 1 – Baldersheim 1, 3-11. Journées 3 to 5 have no
    // row of ours, and the AGR's page gives no date to create one with.
    expect(published?.missing).toEqual([{
      groupId: 'g-exc', round: 2, homeTeamId: 'riedi-1', awayTeamId: 'bald-1',
      date: null, sourceGameId: null, score: { home: 3, away: 11 },
    }])
  })

  it('says which poule it could not read — not one without results (#883)', async () => {
    const noPage = async (ref: AgrPoolRef | null) => ref === null ? RESULTS_MENU : null
    expect(await fetchAgrPublished(['g-exc'], ctx, noPage)).toBeNull()
    expect((await fetchAgrPublished(['g-exc', 'g-unknown'], ctx, noPage))?.unread).toEqual(['g-exc'])
    expect((await fetchAgrPublished(['g-exc'], ctx, fetchPage))?.unread).toEqual([])
  })

  it('never a team outside the poule: its other clubs are the calendar import’s', async () => {
    const published = await fetchAgrPublished(['g-exc'], ctx, fetchPage)
    expect(published?.missing.every((m) => ['landser-1', 'bald-1', 'riedi-1'].includes(m.homeTeamId))).toBe(true)
  })
})

describe('fetchAgrPageDirect', () => {
  it('posts a poule’s form, and gets the menu', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>ok</html>'))
    expect(await fetchAgrPageDirect(excellenceA, '68', fetchImpl as unknown as typeof fetch)).toBe('<html>ok</html>')
    expect(fetchImpl).toHaveBeenCalledWith(agrResultsUrl('68'), expect.objectContaining({
      method: 'POST', body: agrResultsFormBody(excellenceA),
    }))
    await fetchAgrPageDirect(null, '68', fetchImpl as unknown as typeof fetch)
    expect(fetchImpl).toHaveBeenLastCalledWith(agrResultsUrl('68'), expect.not.objectContaining({ method: 'POST' }))
  })

  it('is null on an error status or no network', async () => {
    expect(await fetchAgrPageDirect(excellenceA, '68', (async () => new Response('', { status: 500 })) as unknown as typeof fetch)).toBeNull()
    expect(await fetchAgrPageDirect(excellenceA, '68', (async () => { throw new TypeError('offline') }) as unknown as typeof fetch)).toBeNull()
  })
})

// #858 — the Bas-Rhin: sectors, forfeits, ententes.
describe('agrScore', () => {
  it('reads a forfeit or a penalty as the whole match to the other side', () => {
    expect(agrScore('14 - F')).toEqual({ home: 14, away: 0, forfeit: 'away' })
    expect(agrScore('P - 18')).toEqual({ home: 0, away: 18, forfeit: 'home', penalty: true })
    expect(agrScore('14 - 0')).toEqual({ home: 14, away: 0 })
    expect([agrScore('---'), agrScore('F - F'), agrScore('0 - F'), agrScore('14 - X')]).toEqual([null, null, null, null])
  })
})

describe('a poule of a sector', () => {
  const ref = (secteur: string, division = 'PROMOTION HONNEUR'): AgrPoolRef => ({ secteur, phase: '1', championnat: 'MESSIEURS', division, poule: 'A' })
  const menu = [ref('2'), ref('4'), ref('99', 'EXCELLENCE')]
  const division = { displayName: 'Promotion Honneur', phaseId: 'phase-agr-27-1', organizationId: 'agr-67' }

  it('is read on its sector’s page — on every candidate’s while we do not know it', () => {
    expect(agrPoolRefsFor({ ...division, sector: '4' }, { number: 1 }, menu)).toEqual([ref('4')])
    expect(agrPoolRefsFor(division, { number: 1 }, menu)).toEqual([ref('2'), ref('4')])
    expect(agrPoolRefsFor({ ...division, displayName: 'Excellence' }, { number: 1 }, menu)).toEqual([ref('99', 'EXCELLENCE')])
    expect(agrPoolRefsFor({ ...division, sector: '1' }, { number: 1 }, menu)).toEqual([])
  })

  const team = (id: string, clubId: string, number: number) => ({ id, clubId, number, groupId: 'g' })
  const bas = {
    groupId: 'g',
    matchDays: [{ id: 'j1', groupId: 'g', number: 1 }, { id: 'j2', groupId: 'g', number: 2 }],
    // The calendar import filed the entente under Bremmelbach.
    teams: [team('ent', 'bremm', 1), team('gund-1', 'gund', 1), team('gund-2', 'gund', 2), team('rohr', 'rohr', 1)],
    clubs: [['bremm', 'Bremmelbach Etoile'], ['gund', 'Gundershoffen Pongiste 79'], ['rohr', 'Rohrwiller AS']]
      .map(([id, displayName]) => ({ id, displayName, isArchived: false, affiliations: [] })),
    games: [
      { id: 'a', matchDayId: 'j1', homeTeamId: 'ent', awayTeamId: 'gund-1' },
      { id: 'b', matchDayId: 'j1', homeTeamId: 'rohr', awayTeamId: 'gund-2' },
      // Held the other way round.
      { id: 'c', matchDayId: 'j2', homeTeamId: 'ent', awayTeamId: 'gund-2' },
    ],
  }
  const { fixtures } = parseAgrResultsPage(AGR_67_RESULTS)

  it('finds an entente as the one team left over, and turns a forfeit with its fixture', () => {
    expect(matchAgrResults(fixtures, bas)).toEqual([
      { gameId: 'a', score: { home: 18, away: 0, forfeit: 'away' } },
      { gameId: 'b', score: { home: 10, away: 8 } },
      { gameId: 'c', score: { home: 18, away: 0, forfeit: 'away', penalty: true } },
    ])
  })

  it('guesses nothing when two teams are left over, or the number is not its own', () => {
    const two = { ...bas, clubs: bas.clubs.filter((c) => c.id !== 'rohr') }
    expect(matchAgrResults(fixtures, two)).toEqual([])
    const other = { ...bas, teams: bas.teams.map((t) => (t.id === 'ent' ? { ...t, number: 3 } : t)) }
    expect(matchAgrResults(fixtures, other).map((r) => r.gameId)).toEqual(['b'])
  })
})
