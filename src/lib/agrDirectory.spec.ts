import { describe, expect, it, vi } from 'vitest'
import type { Club } from '../types'
import {
  AGR_PAGES, agrDirectoryClubFor, agrNumberOfName, agrVenue, calendarsOfTeam, fetchAgrCalendar,
  fetchAgrCalendarSource, fetchAgrDirectoryDirect, fetchAgrPlayers, isAgrDirectoryRef, isCalendarImported,
  parseAgrCalendarMenu, parseAgrCalendarPage, parseAgrClub, parseAgrClubs, parseAgrTeamMembers, parseAgrTeams,
  type AgrDirectoryRef,
} from './agrDirectory'
import { agrSiteUrl, type AgrSite } from './agrSites'
import { AGR_67_CALENDAR, AGR_67_CALENDARS, AGR_67_TEAMS, agr67Page } from './__fixtures__/agrBasRhin'
import {
  AGR_CALENDAR, AGR_CALENDARS, AGR_CALENDAR_STEP, AGR_CLUB, AGR_CLUBS, AGR_PLAYERS, AGR_PLAYERS_STEP, AGR_TEAM, AGR_TEAMS,
  AGR_YOUTH_CALENDAR, agrCalendarPage, agrPage,
} from './__fixtures__/agrDirectory'

const directory = parseAgrClubs(AGR_CLUBS)
const menu = parseAgrCalendarMenu(AGR_CALENDARS)
const club = (displayName: string, agrNumber = '', over: Partial<Club> = {}): Club => ({
  id: displayName, affiliationNumber: '', displayName, isArchived: false, addresses: [], channels: [],
  affiliations: [{ federationId: 'agr', affiliationNumber: agrNumber, organizationId: 'agr-68' }], ...over,
})
const site = async (ref: AgrDirectoryRef) => agrPage(ref)

describe('isAgrDirectoryRef', () => {
  it('admits the pages this reads, named by numbers and short names', () => {
    for (const ref of [
      { page: 'clubs' }, { page: 'club', club: '680036' }, { page: 'players', club: 'ENT-680039-680072-' },
      { page: 'team', club: '680036', team: '968' }, { page: 'calendar', ...menu[0].ref },
    ]) expect(isAgrDirectoryRef(ref), JSON.stringify(ref)).toBe(true)
  })

  it('refuses anything else — a field too many, one missing, another form’s', () => {
    for (const ref of [
      null, 'clubs', { page: 'toString' }, { page: 'player', joueur: '1' }, { page: 'club' }, { page: 'club', club: '680036&x=1' },
      { page: 'players', club: '680036', result_tab_joueurs: 'a:0:{}' }, { page: 'club', club: ['680036'] },
      { page: 'calendar', ...menu[0].ref, poule: 'A;' },
    ]) expect(isAgrDirectoryRef(ref), JSON.stringify(ref)).toBe(false)
  })
})

describe('fetchAgrDirectoryDirect', () => {
  it('posts the second form back exactly as the AGR wrote it', async () => {
    const answers = [AGR_PLAYERS_STEP, AGR_PLAYERS]
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(answers.shift()))
    expect(await fetchAgrDirectoryDirect({ page: 'players', club: '680036' }, '68', fetchMock as unknown as typeof fetch)).toBe(AGR_PLAYERS)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([agrSiteUrl('68', AGR_PAGES.players), agrSiteUrl('68', AGR_PAGES.players)])
    const bodies = fetchMock.mock.calls.map(([, init]) => new URLSearchParams(init!.body as string))
    expect([...bodies[0]]).toEqual([['club', '680036']])
    expect(bodies[1].get('result_tab_joueurs')).toBe('a:1:{i:0;a:1:{s:3:"nom";s:6:"MARTIN";}}')
    expect(bodies[1].get('affichage')).toBe('OUI')
  })

  it('asks for a calendar in the menu’s own words, then for its page', async () => {
    const answers = [AGR_CALENDAR_STEP, AGR_CALENDAR]
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(answers.shift()))
    await fetchAgrDirectoryDirect({ page: 'calendar', ...menu[3].ref }, '67', fetchMock as unknown as typeof fetch)
    expect(fetchMock.mock.calls[0]).toEqual([agrSiteUrl('67', AGR_PAGES.calendars), expect.objectContaining({
      body: 'numero_secteur=99&phase=3&championnat=MESSIEURS&division=PROMOTION+HONNEUR&poule=A',
    })])
    expect(new URLSearchParams(fetchMock.mock.calls[1][1]!.body as string).get('nom_secteur')).toBe('Départemental')
  })

  it('tells « nothing for this » from « no answer »', async () => {
    const answering = (r: () => Response) => (async () => r()) as unknown as typeof fetch
    expect(await fetchAgrDirectoryDirect({ page: 'players', club: '680036' }, '68', answering(() => new Response('<html></html>')))).toBe('')
    expect(await fetchAgrDirectoryDirect({ page: 'clubs' }, '68', answering(() => new Response('', { status: 503 })))).toBeNull()
    expect(await fetchAgrDirectoryDirect({ page: 'clubs' }, '68', answering(() => { throw new TypeError('network') }))).toBeNull()
  })
})

describe('the clubs', () => {
  it('reads the directory, an entente having no number', () => {
    expect(directory).toHaveLength(7)
    expect(directory).toContainEqual({ value: '680036', number: '680036', name: 'LANDSER ASL' })
    expect(directory).toContainEqual({ value: 'ENT-680039-680072-', number: '', name: 'ENT. LUTTERBACH/WITTENHEIM' })
  })

  it('finds a club of ours by its number, else by its name', () => {
    expect(agrDirectoryClubFor(club('Un autre nom', '680036'), directory)?.name).toBe('LANDSER ASL')
    expect(agrDirectoryClubFor(club('ASL Landser'), directory)?.number).toBe('680036')
    // A number the AGR does not know was mistyped here.
    expect(agrDirectoryClubFor(club('Kembs TT', '680021'), directory)?.number).toBe('680032')
    expect(agrDirectoryClubFor(club('Rixheim PPA'), directory)).toBeUndefined()
  })

  it('gives the number of a name a calendar prints, and none to an entente', () => {
    expect(agrNumberOfName('LANDSER ASL', directory)).toBe('680036')
    expect(agrNumberOfName('ENT. LUTTERBACH/WITTENHEIM', directory)).toBe('')
    expect(agrNumberOfName('LANDSER', directory)).toBe('')
  })

  it('reads a club’s correspondent, addresses and hall', () => {
    expect(parseAgrClub(AGR_CLUB)).toEqual({
      number: '680036', name: 'LANDSER ASL', correspondent: 'Léa DUBOIS', emails: ['lea.dubois@example.fr', 'club@example.fr'],
      venue: { label: 'Salle Communale', street: 'Rue du Stade', postalCode: '', city: 'Landser' },
    })
    expect(parseAgrClub('<html></html>')).toBeNull()
  })

})

describe('agrVenue', () => {
  it.each([
    ['Salle Polyvalente\n7, rue des Prés\n68570 VALMONT\n', { label: 'Salle Polyvalente', street: '7, rue des Prés', postalCode: '68570', city: 'Valmont' }],
    // A second name line, a phone number, the opening days: none is a street.
    ['Complexe sportif\nSalle B\nTél : 03 00 00 00 00\nVALMONT (Lu à Ve)', { label: 'Complexe sportif – Salle B', street: '', postalCode: '', city: 'Valmont' }],
    // Two halls: the first.
    ['COSEC\nRUE DES GRAINS\nVALMONT\n\nGymnase\nBUHL', { label: 'Cosec', street: 'Rue des Grains', postalCode: '', city: 'Valmont' }],
    ['Cercle\n\nBUHL', { label: 'Cercle', street: '', postalCode: '', city: 'Buhl' }],
  ])('reads %j', (text, venue) => { expect(agrVenue(text)).toEqual(venue) })

  it('gives none without a town', () => {
    expect(agrVenue('')).toBeNull()
    expect(agrVenue('Salle Polyvalente')).toBeNull()
    expect(agrVenue('Salle Polyvalente\n7, rue des Prés 12')).toBeNull()
  })
})

describe('the teams', () => {
  it('reads each team, its division and its poule', () => {
    expect(parseAgrTeams(AGR_TEAMS)).toEqual([
      { id: '968', team: { name: 'LANDSER ASL 1', club: 'LANDSER ASL', number: 1 }, championnat: 'MESSIEURS', division: 'EXCELLENCE', poule: 'A' },
      { id: '1024', team: { name: 'LANDSER ASL 2', club: 'LANDSER ASL', number: 2 }, championnat: 'MESSIEURS', division: 'PROMOTION HONNEUR', poule: 'A' },
    ])
  })

  it('reads a team’s captain and players by their licence', () => {
    expect(parseAgrTeamMembers(AGR_TEAM)).toEqual({
      captain: { name: 'DUPONT Gregory', licence: '351101' },
      titulaires: [{ name: 'MARTIN Lucas', licence: '1251100' }, { name: 'BERNARD Jean pierre', licence: '351102' }],
    })
    expect(parseAgrTeamMembers('')).toEqual({ captain: null, titulaires: [] })
  })
})

describe('fetchAgrPlayers', () => {
  it('reads the club’s list in the PDF’s own shape, « NC-D » included', async () => {
    const result = await fetchAgrPlayers(club('Landser ASL', '680036'), site)
    if (!result.ok) throw new Error(result.message)
    expect(result.otherNumber).toBeUndefined()
    expect(result.list.unread).toEqual([])
    expect(result.list.licences.map((l) => [l.licence, l.firstName, l.lastName, l.points])).toEqual([
      ['1251100', 'Lucas', 'Martin', '70'], ['351101', 'Gregory', 'Dupont', '80'], ['351102', 'Jean-Pierre', 'Bernard', 'NC-D'],
    ])
  })

  it('says the number the AGR has when ours is another', async () => {
    expect(await fetchAgrPlayers(club('Landser ASL', '680999'), site)).toMatchObject({ ok: true, otherNumber: '680036' })
  })

  it('says why it has nothing', async () => {
    expect(await fetchAgrPlayers(club('Rixheim PPA'), site)).toEqual({ ok: false, message: 'Le site de l’AGR ne connaît pas ce club.' })
    expect(await fetchAgrPlayers(club('Landser ASL', '680036'), async () => null)).toEqual({ ok: false, message: 'Le site de l’AGR ne répond pas.' })
  })
})

describe('the calendars', () => {
  it('reads the menu, phase 2 off its heading and not off « 3 »', () => {
    expect(menu.map((e) => [e.phaseNumber, e.ref.phase, e.ref.championnat, e.ref.division])).toEqual([
      [1, '1', 'MESSIEURS', 'EXCELLENCE'], [1, '1', 'MESSIEURS', 'PROMOTION HONNEUR'], [1, '1', 'JEUNES', 'CADETS'],
      [2, '3', 'MESSIEURS', 'PROMOTION HONNEUR'],
    ])
    const [one, two] = parseAgrTeams(AGR_TEAMS)
    expect(calendarsOfTeam(one, menu).map((e) => e.phaseNumber)).toEqual([1])
    expect(calendarsOfTeam(two, menu).map((e) => e.phaseNumber)).toEqual([1, 2])
  })

  it('turns a page into the document its PDF gives, byes left out', () => {
    const doc = parseAgrCalendarPage(AGR_CALENDAR)
    if ('error' in doc) throw new Error(doc.error)
    expect(doc).toMatchObject({ division: 'Promotion Honneur', poolLetter: 'A', poolNumber: 1, seasonEndYear: 2027, phaseNumber: 1, unread: [] })
    expect(doc.clubs).toEqual(expect.arrayContaining(['LANDSER ASL', 'KEMBS ASL TT', 'SPECHBACH MJC', 'LUTTERBACH SG']))
    expect(doc.clubs).toHaveLength(4)
    expect(doc.journees.map((j) => [j.number, j.matches.length])).toEqual([[1, 2], [2, 2]])
    expect(doc.journees[0].matches[0]).toMatchObject({ home: { club: 'LANDSER ASL', number: 2 }, away: { club: 'KEMBS ASL TT', number: 4 }, date: '2026-09-25', time: '20h00' })
    expect(doc.notes).toContain('SPECHBACH 2 JOUE A L\'ÉCOLE')
  })

  it('tells the youth championship from the seniors’', () => {
    expect(parseAgrCalendarPage(AGR_YOUTH_CALENDAR)).toMatchObject({ championship: 'Championnat JEUNES', division: 'Cadets' })
  })

  it('names a rencontre without a date, and refuses a calendar with none', () => {
    const undated = ['------', '---', 'LANDSER ASL 2', 'KEMBS ASL TT 4']
    const page = agrCalendarPage({}, [[1, [undated, ['Mar 12-01-2027', '20 h00', 'SPECHBACH MJC 2', 'LUTTERBACH SG 1']]]])
    // January: the season is the one ending this year.
    expect(parseAgrCalendarPage(page)).toMatchObject({ seasonEndYear: 2027, unread: ['LANDSER ASL 2 – KEMBS ASL TT 4 (sans date)'] })
    expect(parseAgrCalendarPage(agrCalendarPage({}, [[1, [undated]]]))).toEqual({ error: 'Ce calendrier n’a pas encore de dates.' })
    expect(parseAgrCalendarPage('Ce calendrier n\'existe pas.')).toHaveProperty('error')
  })

  it('brings what is published of the club’s own teams in that poule, and no other', async () => {
    const source = await fetchAgrCalendarSource('68', club('Landser ASL', '680036'), site)
    const fetchPage = vi.fn(site)
    const result = await fetchAgrCalendar(menu[1], source!, fetchPage)
    expect(result).toMatchObject({ ok: true, published: { teams: [{ number: 2, captain: { licence: '351101' } }] } })
    expect(fetchPage.mock.calls.map(([ref]) => ref.page)).toEqual(['calendar', 'team'])
    // A team's page that does not come costs its names, not the calendar.
    expect(await fetchAgrCalendar(menu[1], source!, async (ref) => (ref.page === 'team' ? null : agrPage(ref))))
      .toMatchObject({ ok: true, published: { teams: [{ number: 2, captain: null, titulaires: [] }] } })
    expect(await fetchAgrCalendarSource('68', undefined, async () => null)).toBeNull()
  })

  it('knows a calendar already here: its poule, with a dated rencontre', () => {
    const data = {
      phases: [{ id: 'p1', seasonId: '27', name: 'Phase 1', displayName: '', status: 'active' as const, federationId: 'agr' }],
      seasonId: '27', site: '68' as const,
      divisions: [{ id: 'd', phaseId: 'p1', displayName: 'Prom. Honneur', rank: 1, playersPerGame: 4, isArchived: false }],
      groups: [{ id: 'g', divisionId: 'd', number: 1 }],
      matchDays: [{ id: 'md', groupId: 'g' }],
      games: [{ matchDayId: 'md', date: '2026-09-25' }],
    }
    expect(menu.map((e) => isCalendarImported(e, data))).toEqual([false, true, false, false])
    // A return leg copied from phase 1 has no date yet (#649): still to import.
    expect(isCalendarImported(menu[1], { ...data, games: [{ matchDayId: 'md', date: undefined }] })).toBe(false)
  })
})

// #858 — the Bas-Rhin's site: the same pages, a sector to each.
describe('the Bas-Rhin', () => {
  const menu67 = parseAgrCalendarMenu(AGR_67_CALENDARS)
  const [ententeTeam, own] = parseAgrTeams(AGR_67_TEAMS)

  it('reads a team’s sector, and the entente it is engaged through', () => {
    expect(ententeTeam).toMatchObject({
      team: { club: 'BREMMELBACH ETOILE', number: 1 }, sector: '4', entente: 'ENT. SOULTZ S/F/BREMMELBACH', division: 'PROMOTION HONNEUR',
    })
    expect(own).toMatchObject({ team: { club: 'BREMMELBACH ETOILE', number: 2 }, sector: '4' })
    expect(own).not.toHaveProperty('entente')
    // The Haut-Rhin's sectors play nothing apart.
    expect(parseAgrTeams(AGR_TEAMS)[0]).not.toHaveProperty('sector')
  })

  it('finds a team’s calendar in its own sector, where two play the same division', () => {
    expect(calendarsOfTeam(own, menu67).map((e) => [e.ref.secteur, e.ref.division])).toEqual([['4', 'DIVISION I']])
    // A département's division is not the club's sector's: it is the only one.
    expect(calendarsOfTeam({ ...own, division: 'EXCELLENCE' }, menu67).map((e) => e.ref.secteur)).toEqual(['99'])
  })

  it('reads a calendar’s sector, and a club whose name ends with a number', () => {
    const doc = parseAgrCalendarPage(AGR_67_CALENDAR)
    expect(doc).toMatchObject({ sector: 'Secteur Haguenau - Wissembourg', unread: [] })
    expect('error' in doc ? [] : doc.journees[0].matches.map((m) => [m.home, m.away])).toEqual([
      [{ club: 'ENT. SOULTZ S/F/BREMMELBACH', number: 1 }, { club: 'GUNDERSHOFFEN PONGISTE 79', number: 1 }],
      [{ club: 'ROHRWILLER AS', number: 1 }, { club: 'GUNDERSHOFFEN PONGISTE 79', number: 2 }],
    ])
  })

  it('brings the entente with the club’s team, off its own site', async () => {
    const fetchPage = vi.fn(async (ref: AgrDirectoryRef, from: AgrSite) => (from === '67' ? agr67Page(ref) : null))
    const bremmelbach = club('Bremmelbach Etoile', '670901', { affiliations: [{ federationId: 'agr', affiliationNumber: '670901', organizationId: 'agr-67' }] })
    const source = (await fetchAgrCalendarSource('67', bremmelbach, fetchPage))!
    const entry = source.menu.find((e) => e.ref.division === 'PROMOTION HONNEUR')!
    expect(await fetchAgrCalendar(entry, source, fetchPage))
      .toMatchObject({ ok: true, published: { site: '67', teams: [{ number: 1, entente: 'ENT. SOULTZ S/F/BREMMELBACH' }] } })
  })

  it('does not take another sector’s poule for this one’s', () => {
    const data = {
      phases: [{ id: 'p1', seasonId: '27', name: 'Phase 1', displayName: '', status: 'active' as const, federationId: 'agr' }],
      seasonId: '27', site: '67' as const,
      divisions: [{ id: 'd', phaseId: 'p1', displayName: 'Division 1', rank: 1, playersPerGame: 4, isArchived: false, organizationId: 'agr-67', sector: '1' }],
      groups: [{ id: 'g', divisionId: 'd', number: 1 }], matchDays: [{ id: 'md', groupId: 'g' }], games: [{ matchDayId: 'md', date: '2026-09-25' }],
    }
    expect(menu67.filter((e) => isCalendarImported(e, data)).map((e) => e.ref.secteur)).toEqual(['1'])
  })
})
