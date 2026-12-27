// @vitest-environment node
//
// `node:sqlite`, every migration: a competition is found through
// competition_fftt_contests, a join only a real database can check.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import {
  SMARTPING_CONTESTS_GRAND_EST,
  SMARTPING_DIVISIONS_GRAND_EST,
  SMARTPING_DIVISIONS_HAUT_RHIN,
  SMARTPING_ORGANIZATIONS,
  SMARTPING_POOLS_GE7,
} from '../../src/lib/__fixtures__/smartping'
import { DEFAULT_TEAM_COLOR } from '../../src/lib/teamColors'
import { parseSmartpingPools } from '../../src/lib/ffttSmartping'

// #853 — FFTT closed GraphQL. The competitions, divisions, season and
// organisations imports read its public smartping endpoints instead, which
// carry no contest identifier: a competition is matched on the contest's id
// for the season, then on its FFTT name. These run on the real answers.

const MEN = 'FED_Championnat de France par Equipes Masculin'

/**
 * FFTT as smartping serves it: every answer stamped with its season. `season`
 * is what the header says; `contests` replaces the listing (a rename, say).
 */
function mockSmartping(opts: { season?: string; contests?: unknown } = {}) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    const headers = { 'Content-Type': 'application/json', 'Current-Season': opts.season ?? '27' }
    const body =
      url.pathname.endsWith('/organizations') ? SMARTPING_ORGANIZATIONS
      : url.pathname.endsWith('/contests') ? (opts.contests ?? SMARTPING_CONTESTS_GRAND_EST)
      : url.pathname.endsWith('/divisions')
        ? (url.searchParams.get('organization') === '72' ? SMARTPING_DIVISIONS_HAUT_RHIN : SMARTPING_DIVISIONS_GRAND_EST)
      : null
    return body ? new Response(JSON.stringify(body), { status: 200, headers }) : new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

async function world() {
  const d1 = migratedD1()
  addMember(d1.exec, { id: 'ga', firstName: 'Jade', email: 'jade@example.fr', clubId: null, role: 'general_admin' })
  d1.exec("INSERT INTO seasons (id, display_name, status) VALUES ('26', '2025/2026', 'archived'), ('27', '2026/2027', 'active')")
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey('token-ga'), 'ga', Date.now() + 3_600_000)
  const call = (method: string, path: string, body?: unknown) => app.fetch(new Request(`http://localhost/api${path}`, {
    method,
    headers: { Authorization: 'Bearer token-ga', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), { DB: d1.db })
  const competitions = () => d1.rows<{ id: string; display_name: string; fftt_contest_name: string | null; categories: string }>(
    'SELECT id, display_name, fftt_contest_name, categories FROM competitions ORDER BY sort_order')
  const contests = () => d1.rows<{ competition_id: string; season_id: string; contest_id: string }>(
    'SELECT competition_id, season_id, contest_id FROM competition_fftt_contests ORDER BY season_id, contest_id')
  const divisions = () => d1.rows<{ id: string; display_name: string; rank: number; players_per_game: number; competition_id: string | null; identifier: string | null; parent_id: string | null }>(
    'SELECT id, display_name, rank, players_per_game, competition_id, identifier, parent_id FROM divisions ORDER BY rank')
  /** A competition held from an earlier season: an FFTT name, no id for 27. */
  const heldCompetition = (id: string, displayName: string, ffttName: string, season?: { id: string; contest: string }) => {
    d1.exec(`INSERT INTO competitions (id, display_name, categories, sort_order, is_archived, fftt_contest_name, federation_id)
      VALUES (?, ?, '["S"]', 1, 0, ?, 'fftt')`, id, displayName, ffttName)
    if (season) {
      d1.exec('INSERT INTO competition_fftt_contests (competition_id, season_id, contest_id) VALUES (?, ?, ?)', id, season.id, season.contest)
    }
  }
  return { d1, call, competitions, contests, divisions, heldCompetition }
}

describe('the current season, from the Current-Season header', () => {
  it('reads 2026/2027 off the header', async () => {
    mockSmartping({ season: '27' })
    const w = await world()
    const res = await w.call('GET', '/seasons/fftt-current')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: '27', displayName: '2026/2027', exists: true, status: 'active' })
  })
})

describe('POST /fftt/organizations/refresh', () => {
  it('replaces the FFTT organisations, typed on their identifier, and leaves the AGR’s', async () => {
    mockSmartping()
    const w = await world()
    expect((await w.call('POST', '/fftt/organizations/refresh')).status).toBe(200)
    const rows = w.d1.rows<{ id: string; type: string; identifier: string; federation_id: string }>(
      'SELECT id, type, identifier, federation_id FROM organizations ORDER BY federation_id, id')
    expect(rows.filter((r) => r.federation_id === 'fftt').map((r) => [r.id, r.type, r.identifier])).toEqual([
      ['1', 'Federation', 'FEDE'], ['14', 'League', 'L06'], ['16', 'League', 'L08'],
      ['4', 'Zone', 'Z05'], ['71', 'Committee', 'D67'], ['72', 'Committee', 'D68'],
    ])
    expect(rows.filter((r) => r.federation_id === 'agr').map((r) => r.id)).toEqual(['agr-67', 'agr-68'])
  })

  it('keeps the cache when FFTT answers with something else', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"code":401,"message":"JWT Token not found"}', { status: 401 })))
    const w = await world()
    w.d1.exec("INSERT INTO organizations (id, type, identifier, name, updated_at) VALUES ('14', 'League', 'L06', 'GRAND-EST', '')")
    expect((await w.call('POST', '/fftt/organizations/refresh')).status).toBe(502)
    expect(w.d1.rows("SELECT id FROM organizations WHERE federation_id = 'fftt'")).toEqual([{ id: '14' }])
  })
})

describe('the competitions import', () => {
  it('lists every championship, and finds one held from last season by its FFTT name', async () => {
    mockSmartping()
    const w = await world()
    w.heldCompetition('comp-men', 'Championnat masculin', MEN, { id: '26', contest: '15954' })
    const res = await w.call('GET', '/fftt/competitions-preview?organizationId=14&seasonId=27')
    const body = await res.json() as { competitions: Array<{ id: string; name: string; exists: boolean; localName?: string }> }
    expect(body.competitions).toHaveLength(9)
    expect(body.competitions.find((c) => c.id === '18368')).toEqual(
      { id: '18368', name: MEN, exists: true, localName: 'Championnat masculin' })
    expect(body.competitions.find((c) => c.id === '18369')?.exists).toBe(false)
  })

  it('creates the ticked ones open to every category, and records their id for the season', async () => {
    mockSmartping()
    const w = await world()
    const res = await w.call('POST', '/competitions/import', {
      organizationId: 14, seasonId: 27,
      selections: [{ contestId: '18369', name: 'Championnat féminin' }, { contestId: '18721', name: ' ' }, { contestId: '99999' }],
    })
    expect(res.status).toBe(200)
    expect(w.competitions().map((c) => [c.display_name, c.fftt_contest_name, c.categories])).toEqual([
      ['Championnat féminin', 'FED_Championnat de France par Equipes Féminin', '[]'],
      ['FED_Championnat par Equipes Jeunes', 'FED_Championnat par Equipes Jeunes', '[]'],
    ])
    expect(w.contests().map((c) => c.contest_id)).toEqual(['18369', '18721'])
  })

  it('skips one already held, and records this season’s id against it', async () => {
    mockSmartping()
    const w = await world()
    w.heldCompetition('comp-men', 'Championnat masculin', MEN, { id: '26', contest: '15954' })
    const res = await w.call('POST', '/competitions/import', { organizationId: 14, seasonId: 27, selections: [{ contestId: '18368' }] })
    expect(await res.json()).toMatchObject({ created: [], skipped: [{ name: MEN }] })
    expect(w.competitions()).toHaveLength(1)
    expect(w.contests()).toEqual([
      { competition_id: 'comp-men', season_id: '26', contest_id: '15954' },
      { competition_id: 'comp-men', season_id: '27', contest_id: '18368' },
    ])
  })

  it('finds a contest on its id within a season, whatever FFTT now calls it', async () => {
    const w = await world()
    w.heldCompetition('comp-men', 'Championnat masculin', MEN, { id: '27', contest: '18368' })
    mockSmartping({ contests: { items: [{ id: 18368, name: 'FED_Championnat de France Masculin' }] } })
    const res = await w.call('GET', '/fftt/competitions-preview?organizationId=14&seasonId=27')
    expect((await res.json() as { competitions: Array<{ exists: boolean }> }).competitions[0].exists).toBe(true)
  })

  it('offers a renamed one to re-attach, and re-attaching follows FFTT’s new name', async () => {
    const w = await world()
    w.heldCompetition('comp-top', 'Top de zone', 'TOP DE ZONE 2526', { id: '26', contest: '15001' })
    mockSmartping({ contests: { items: [{ id: 18647, name: 'TOP DE ZONE 2627' }] } })
    const preview = await (await w.call('GET', '/fftt/competitions-preview?organizationId=14&seasonId=27')).json() as {
      competitions: Array<{ exists: boolean }>; adoptable: Array<{ id: string; displayName: string }>
    }
    expect(preview.competitions[0].exists).toBe(false)
    expect(preview.adoptable).toEqual([{ id: 'comp-top', displayName: 'Top de zone' }])

    const res = await w.call('POST', '/competitions/import', {
      organizationId: 14, seasonId: 27, selections: [{ contestId: '18647', adoptId: 'comp-top' }],
    })
    expect(await res.json()).toMatchObject({ created: [], adopted: [{ id: 'comp-top', name: 'TOP DE ZONE 2627' }] })
    expect(w.competitions().map((c) => [c.id, c.display_name, c.fftt_contest_name])).toEqual([
      ['comp-top', 'Top de zone', 'TOP DE ZONE 2627'],
    ])
  })

  it('never re-attaches a competition already tied to another contest this season', async () => {
    const w = await world()
    w.heldCompetition('comp-men', 'Championnat masculin', MEN, { id: '27', contest: '18368' })
    mockSmartping()
    await w.call('POST', '/competitions/import', {
      organizationId: 14, seasonId: 27, selections: [{ contestId: '18369', adoptId: 'comp-men' }],
    })
    expect(w.competitions()).toHaveLength(2)
    expect(w.contests().filter((c) => c.competition_id === 'comp-men').map((c) => c.contest_id)).toEqual(['18368'])
  })

  it('finds nothing to import for a season smartping is not serving', async () => {
    mockSmartping({ season: '27' })
    const w = await world()
    const res = await w.call('GET', '/fftt/competitions-preview?organizationId=14&seasonId=26')
    expect(await res.json()).toMatchObject({ competitions: [] })
  })
})

describe('the divisions import', () => {
  it('imports one phase, top of the ladder first, filed under the competition it creates', async () => {
    mockSmartping()
    const w = await world()
    const res = await w.call('POST', '/divisions/import', { organizationId: 14, seasonId: 27, phase: 1, contestId: '18368' })
    expect(res.status).toBe(200)
    const [competition] = w.competitions()
    expect(competition).toMatchObject({ display_name: MEN, categories: '[]' })
    const rows = w.divisions()
    expect(rows.map((d) => [d.display_name, d.rank, d.players_per_game])).toEqual([
      ['GE Elite', 1, 4], ['GE 1', 2, 4], ['GE 2', 3, 4], ['GE 3', 4, 4],
      ['GE 4', 5, 4], ['GE 5', 6, 4], ['GE 6', 7, 4], ['GE 7', 8, 3],
    ])
    expect(new Set(rows.map((d) => d.competition_id))).toEqual(new Set([competition.id]))
    // Neither is published any more.
    expect(rows.every((d) => d.identifier === null && d.parent_id === null)).toBe(true)
    expect(w.contests()).toEqual([{ competition_id: competition.id, season_id: '27', contest_id: '18368' }])
  })

  it('reads the men’s team championship by name when no contest is named', async () => {
    mockSmartping()
    const w = await world()
    w.heldCompetition('comp-men', 'Championnat masculin', MEN)
    expect((await w.call('POST', '/divisions/import', { organizationId: 72, seasonId: 27, phase: 2 })).status).toBe(200)
    // Haut-Rhin names two divisions alike: two FFTT ids, two divisions.
    expect(w.divisions().map((d) => d.display_name)).toEqual([
      'Departementale 1', 'Departementale 1', 'Departementale 2',
      'Departementale 3', 'Departementale 4', 'Departementale 4',
    ])
    expect(new Set(w.divisions().map((d) => d.competition_id))).toEqual(new Set(['comp-men']))
  })

  it('previews against what the phase holds, without writing', async () => {
    mockSmartping()
    const w = await world()
    w.heldCompetition('comp-men', 'Championnat masculin', MEN)
    w.d1.exec("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('phase-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active')")
    w.d1.exec("INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived) VALUES ('234322', 'phase-27-1', 'GE 1', 1, 4, 0)")
    const res = await w.call('GET', '/fftt/divisions-preview?organizationId=14&seasonId=27&phase=1&contestId=18368')
    const body = await res.json() as {
      contest: { id: string; name: string }; competition: { id?: string; exists: boolean }
      divisions: Array<{ id: string; name: string; exists: boolean; attachable?: boolean; playersPerGame: number }>
    }
    expect(body.contest).toEqual({ id: '18368', name: MEN })
    expect(body.competition).toMatchObject({ id: 'comp-men', exists: true })
    expect(body.divisions.find((d) => d.id === '234322')).toMatchObject({ exists: true, attachable: true })
    expect(body.divisions.find((d) => d.name === 'GE 7')?.playersPerGame).toBe(3)
    expect(w.contests()).toEqual([])
  })

  it('says there is no such contest for an id FFTT does not run', async () => {
    mockSmartping()
    const w = await world()
    const res = await w.call('GET', '/fftt/divisions-preview?organizationId=14&seasonId=27&phase=1&contestId=1')
    expect(res.status).toBe(404)
  })

  it('files the divisions under a renamed competition the admin names', async () => {
    const w = await world()
    w.heldCompetition('comp-men', 'Championnat masculin', 'FED_Championnat Masculin (ancien nom)', { id: '26', contest: '15954' })
    mockSmartping()
    const preview = await (await w.call('GET', '/fftt/divisions-preview?organizationId=14&seasonId=27&phase=1&contestId=18368')).json() as {
      competition: { exists: boolean }; adoptable?: Array<{ id: string }>
    }
    expect(preview.competition.exists).toBe(false)
    expect(preview.adoptable).toEqual([{ id: 'comp-men', displayName: 'Championnat masculin' }])
    await w.call('POST', '/divisions/import', { organizationId: 14, seasonId: 27, phase: 1, contestId: '18368', adoptCompetitionId: 'comp-men' })
    expect(w.competitions().map((c) => [c.id, c.fftt_contest_name])).toEqual([['comp-men', MEN]])
    expect(new Set(w.divisions().map((d) => d.competition_id))).toEqual(new Set(['comp-men']))
  })

  it('sends FFTT nothing from the request but digits', async () => {
    const fetchMock = mockSmartping()
    const w = await world()
    await w.call('GET', '/fftt/divisions-preview?organizationId=14&seasonId=27&phase=1&contestId=18368')
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      'https://apiv2.fftt.com/api/public/smartping/contests?organization=14&type=E',
      'https://apiv2.fftt.com/api/public/smartping/divisions?organization=14&contest=18368&type=E',
    ])
  })
})

describe('the groups import of a large division', () => {
  // GE 7 Phase 1 has 45 pools; the payload used to stop at 40, and smartping
  // lists them in text order (Poule 1, 10, 11 … 9), so the last ones lost were
  // poules 5 to 9.
  it('creates every pool smartping lists', async () => {
    const w = await world()
    w.d1.exec("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('phase-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active')")
    w.d1.exec("INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived) VALUES ('234612', 'phase-27-1', 'GE 7', 1, 3, 0)")
    const pools = parseSmartpingPools(SMARTPING_POOLS_GE7)!.map((p) => ({ ...p, matches: [] }))
    expect(pools).toHaveLength(45)

    const preview = await (await w.call('POST', '/fftt/groups-preview', { divisionId: '234612', pools })).json() as {
      groups: Array<{ number: number | null }>
    }
    expect(preview.groups).toHaveLength(45)

    const res = await w.call('POST', '/groups/import', { divisionId: '234612', pools })
    expect(res.status).toBe(200)
    const numbers = w.d1.rows<{ number: number }>("SELECT number FROM groups WHERE division_id = '234612' ORDER BY number")
      .map((g) => g.number)
    expect(numbers).toEqual(Array.from({ length: 45 }, (_, i) => i + 1))
  })
})

describe('the teams import, across championships', () => {
  // A club's listing names the contest of each engagement (#853). Rixheim's
  // youth teams are numbered 1, 2, 3 in the same phase as its senior teams:
  // read by number, youth team 1 was "senior team 1, moved", and importing it
  // dragged the senior team into a youth poule. A club numbers its teams per
  // championship (#855): the youth team 1 is a team of its own.
  const season = { id: '27', displayName: '2026/2027' }
  const senior1 = {
    id: '5458', number: 1, phase: 1, divisionId: '234595', divisionName: 'GE Elite', divisionIdentifier: '',
    divisionParentId: null, poolId: '1502291', poolNumber: 3, label: 'RIXHEIM PPA 1',
    contestId: '18368', contestName: MEN,
  }
  const youth1 = {
    id: '54939', number: 1, phase: 1, divisionId: '241001', divisionName: 'CHPT JEUNES JUNIORS D3 TOUR 1',
    divisionIdentifier: '', divisionParentId: null, poolId: '1600001', poolNumber: 1, label: 'RIXHEIM PPA (1)',
    contestId: '18404', contestName: "Championat d'Alsace Jeunes",
  }
  const youth4 = { ...youth1, id: '54968', number: 4, label: 'RIXHEIM PPA 4' }
  /** The id #282 derives for Rixheim's team 1 of phase 27-1 — the senior team's. */
  const SENIOR_1 = 'team-rix-27-1-1'

  async function rixheim() {
    const w = await world()
    w.d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('rix', '06680011', 'Rixheim PPA', 0)")
    w.d1.exec("INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default) VALUES ('addr', 'rix', 'Complexe Sportif', '', '68170', 'Rixheim', 1)")
    w.d1.exec("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('phase-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active')")
    w.heldCompetition('men', 'Championnat par équipes', MEN, { id: '27', contest: '18368' })
    w.d1.exec("INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id) VALUES ('234595', 'phase-27-1', 'GE Elite', 1, 4, 0, 'men')")
    w.d1.exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived, group_id) VALUES ('g-elite-3', '234595', 3, '["${SENIOR_1}"]', 0, '1502291')`)
    w.d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, team_id, game_location_id) VALUES ('${SENIOR_1}', 'rix', 'phase-27-1', 1, 'g-elite-3', '5458', 'addr')`)
    return w
  }

  const overrides = (ids: string[]) => ids.map((id) => ({ id, gameLocationId: 'addr', defaultDay: '', defaultTime: '' }))
  type Imported = { createdTeams: Array<{ id: string; teamId: string; groupId: string }>; movedTeams: unknown[]; skipped: Array<{ id: string; reason: string }> }
  async function importYouth(w: Awaited<ReturnType<typeof rixheim>>) {
    return await (await w.call('POST', '/teams/import', {
      clubId: 'rix', season, ffttTeams: [senior1, youth1, youth4], teams: overrides(['54939', '54968']),
    })).json() as Imported
  }

  it('names the competition of each team, ours when we hold it', async () => {
    const w = await rixheim()
    const res = await w.call('POST', '/fftt/teams-preview', { clubId: 'rix', season, ffttTeams: [senior1, youth1, youth4] })
    const body = await res.json() as { teams: Array<Record<string, unknown>> }
    expect(body.teams.map((t) => [t.id, t.contestId, t.competitionName])).toEqual([
      ['5458', '18368', 'Championnat par équipes'],
      ['54939', '18404', "Championat d'Alsace Jeunes"],
      ['54968', '18404', "Championat d'Alsace Jeunes"],
    ])
  })

  it('imports the youth team 1 beside the senior team 1, never as it', async () => {
    const w = await rixheim()
    const res = await w.call('POST', '/fftt/teams-preview', { clubId: 'rix', season, ffttTeams: [senior1, youth1, youth4] })
    const body = await res.json() as { teams: Array<{ id: string; exists: boolean; moved: boolean; numberTaken: boolean; importable: boolean }> }
    const byId = new Map(body.teams.map((t) => [t.id, t]))
    expect(byId.get('5458')).toMatchObject({ exists: true, moved: false, importable: false })
    expect(byId.get('54939')).toMatchObject({ exists: false, moved: false, numberTaken: false, importable: true })
    expect(byId.get('54968')).toMatchObject({ exists: false, numberTaken: false, importable: true })

    const imported = await importYouth(w)
    expect(imported.movedTeams).toEqual([])
    expect(imported.skipped).toEqual([])
    const youthCompetition = w.contests().find((c) => c.contest_id === '18404')!.competition_id
    // The senior team keeps the id #282 gave it; the youth team 1 takes it
    // followed by its championship, and the youth team 4 the plain one.
    expect(imported.createdTeams.map((t) => [t.teamId, t.id])).toEqual([
      ['54939', `${SENIOR_1}-${youthCompetition.replace(/^comp-/, '')}`],
      ['54968', 'team-rix-27-1-4'],
    ])
    // The senior team stays where it plays, and the youth division is filed
    // under its own championship.
    expect(w.d1.rows(`SELECT group_id FROM teams WHERE id = '${SENIOR_1}'`)).toEqual([{ group_id: 'g-elite-3' }])
    expect(w.d1.rows("SELECT competition_id FROM divisions WHERE id = '241001'")).toEqual([{ competition_id: youthCompetition }])

    // Imported again, nothing is created twice.
    const again = await importYouth(w)
    expect(again.createdTeams).toEqual([])
    expect(again.skipped.map((t) => t.reason)).toEqual(['already_exists', 'already_exists'])
  })

  it('still refuses a second team of a number in the same championship', async () => {
    const w = await rixheim()
    await importYouth(w)
    // Another FFTT team claiming youth number 1: the club numbers once per championship.
    const other = { ...youth1, id: '59999', label: 'RIXHEIM PPA 1 bis' }
    const res = await w.call('POST', '/fftt/teams-preview', { clubId: 'rix', season, ffttTeams: [other] })
    const body = await res.json() as { teams: Array<{ numberTaken: boolean; importable: boolean }> }
    expect(body.teams[0]).toMatchObject({ numberTaken: true, importable: false })
  })

  it("dates a match in the poule's season when the FFTT prints another year", async () => {
    const w = await rixheim()
    const side = (teamId: string, clubIdentifier: string, clubName: string) => ({
      teamId, teamName: `${clubName} 1`, teamNumber: 1, clubIdentifier, clubName,
    })
    const pools = [{ divisionId: '234595', pools: [{ id: '1502291', poolNumber: 3, matches: [
      { id: '700003', round: 6, date: '2026-05-22', home: side('5458', '06680011', 'RIXHEIM PPA'), away: side('60002', '06880098', 'ANOULD') },
    ] }] }]
    expect((await w.call('POST', '/games/import', { groupIds: ['g-elite-3'], pools })).status).toBe(200)
    expect(w.d1.rows('SELECT date FROM games')).toEqual([{ date: '2027-05-22' }])
    expect(w.d1.rows('SELECT date FROM match_days')).toEqual([{ date: '2027-05-22' }])
  })

  it('files each calendar on its own team 1', async () => {
    const w = await rixheim()
    const imported = await importYouth(w)
    const youthTeam = imported.createdTeams.find((t) => t.teamId === '54939')!
    const side = (teamId: string, clubIdentifier: string, clubName: string, teamNumber: number) => ({
      teamId, teamName: `${clubName} ${teamNumber}`, teamNumber, clubIdentifier, clubName,
    })
    const pools = [
      { divisionId: '241001', pools: [{ id: '1600001', poolNumber: 1, matches: [
        { id: '700001', round: 1, date: '2026-10-03', home: side('54939', '06680011', 'RIXHEIM PPA', 1), away: side('60001', '06680099', 'ILLZACH', 1) },
      ] }] },
      { divisionId: '234595', pools: [{ id: '1502291', poolNumber: 3, matches: [
        { id: '700002', round: 1, date: '2026-09-26', home: side('5458', '06680011', 'RIXHEIM PPA', 1), away: side('60002', '06680098', 'MULHOUSE', 1) },
      ] }] },
    ]
    const res = await w.call('POST', '/games/import', { groupIds: [youthTeam.groupId, 'g-elite-3'], pools })
    expect(res.status).toBe(200)
    const games = w.d1.rows<{ game_id: string; home_team_id: string }>('SELECT game_id, home_team_id FROM games ORDER BY game_id')
    expect(games).toEqual([
      { game_id: '700001', home_team_id: youthTeam.id },
      { game_id: '700002', home_team_id: SENIOR_1 },
    ])
  })

  // #852 — the review names each team's captain, and a colour comes with it.
  it('creates a team with its captain on its roster, and the colour of its number', async () => {
    const w = await rixheim()
    addMember(w.d1.exec, { id: 'cap', firstName: 'Léa', email: 'cap@example.fr', clubId: 'rix' })
    addMember(w.d1.exec, { id: 'stranger', firstName: 'Hugo', email: 'hugo@example.fr' })
    const [a, b] = overrides(['54939', '54968'])
    const res = await (await w.call('POST', '/teams/import', {
      clubId: 'rix', season, ffttTeams: [youth1, youth4],
      teams: [{ ...a, captainId: 'cap' }, { ...b, captainId: 'stranger' }],
    })).json() as { createdTeams: Array<{ captainId: string; playerIds: string[]; color: string }> }
    // Somebody else's member is no captain of this club.
    expect(res.createdTeams.map((t) => [t.captainId, t.playerIds])).toEqual([['cap', ['cap']], ['', []]])
    const rows = w.d1.rows<{ captain_id: string; player_ids: string; color: string }>(
      "SELECT captain_id, player_ids, color FROM teams WHERE team_id IN ('54939', '54968') ORDER BY number")
    expect(rows.map((r) => [r.captain_id, r.player_ids])).toEqual([['cap', '["cap"]'], ['', '[]']])
    // One number, one colour: youth 1 wears senior 1's, youth 4 another.
    expect(rows[0].color).toBe(DEFAULT_TEAM_COLOR)
    expect(rows[1].color).not.toBe(DEFAULT_TEAM_COLOR)
  })

  it('sets up a team another club’s calendar had created', async () => {
    const w = await rixheim()
    w.d1.exec(`UPDATE teams SET game_location_id = '', team_id = NULL WHERE id = '${SENIOR_1}'`)
    addMember(w.d1.exec, { id: 'cap', firstName: 'Léa', email: 'cap@example.fr', clubId: 'rix' })
    const preview = await (await w.call('POST', '/fftt/teams-preview', { clubId: 'rix', season, ffttTeams: [senior1] })).json() as { teams: object[] }
    expect(preview.teams[0]).toMatchObject({ exists: true, incomplete: true, importable: true, moved: false })
    const body = { clubId: 'rix', season, ffttTeams: [senior1], teams: [{ id: '5458', gameLocationId: 'addr', defaultDay: 'Jeudi', defaultTime: '20h00', captainId: 'cap' }] }
    const res = await (await w.call('POST', '/teams/import', body)).json() as { createdTeams: unknown[]; completedTeams: object[] }
    expect(res.createdTeams).toEqual([])
    expect(res.completedTeams).toEqual([expect.objectContaining({ id: SENIOR_1, captainId: 'cap', playerIds: ['cap'], defaultDay: 'Jeudi' })])
    expect(w.d1.rows('SELECT captain_id, default_time, group_id, team_id FROM teams'))
      .toEqual([{ captain_id: 'cap', default_time: '20h00', group_id: 'g-elite-3', team_id: '5458' }])
    // Set up now, so it is « déjà présente » the next time, whatever is sent.
    const again = await (await w.call('POST', '/teams/import', { ...body, teams: [{ ...body.teams[0], captainId: '', defaultDay: 'Lundi' }] })).json() as { completedTeams: unknown[]; skipped: Array<{ reason: string }> }
    expect(again.completedTeams).toEqual([])
    expect(again.skipped.map((t) => t.reason)).toEqual(['already_exists'])
    expect(w.d1.rows('SELECT captain_id, default_day FROM teams')).toEqual([{ captain_id: 'cap', default_day: 'Jeudi' }])
  })
})
