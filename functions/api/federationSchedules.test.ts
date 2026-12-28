// @vitest-environment node
//
// `node:sqlite`, every migration: the import builds a poule from nothing and
// must find it again on the second run — the claims are about the rows.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import { parseAgrScheduleLines, type AgrScheduleDocument } from '../../src/lib/agrScheduleDocument'
import { PROM_HONNEUR_A_PHASE_1, PROM_HONNEUR_A_PHASE_2 } from '../../src/lib/__fixtures__/agrSchedules'

// #647 — an AGR calendar, read in the browser, written here. Landser and Kembs
// play in the same Promotion Honneur poule: whichever imports second finds it.

const LANDSER = 'club-agr-680036'
const KEMBS = 'club-fftt-06680140'
const RIXHEIM = 'club-fftt-06680011'

function world() {
  const d1 = migratedD1()
  d1.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES
    ('${LANDSER}', '', 'Landser ASL', 0), ('${KEMBS}', '06680140', 'Kembs TT', 0), ('${RIXHEIM}', '06680011', 'Rixheim PPA', 0)`)
  d1.exec(`INSERT INTO club_federations (club_id, federation_id, affiliation_number, name) VALUES
    ('${LANDSER}', 'agr', '680036', NULL), ('${KEMBS}', 'agr', '680021', 'KEMBS ASL TT')`)
  d1.exec("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  d1.exec(`INSERT INTO phases (id, season_id, name, display_name, status, federation_id) VALUES
    ('phase-agr-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active', 'agr'),
    ('phase-agr-27-2', '27', 'Phase 2', '2026/2027 Phase 2', 'upcoming', 'agr')`)
  d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('comp-agr', 'Championnat Messieurs', 'agr')")
  addMember(d1.exec, { id: 'ga', firstName: 'Jade', email: 'jade@example.fr', clubId: null, role: 'general_admin' })
  addMember(d1.exec, { id: 'landser-admin', firstName: 'Lou', email: 'lou@example.fr', clubId: LANDSER, role: 'club_admin' })
  addMember(d1.exec, { id: 'kembs-admin', firstName: 'Kim', email: 'kim@example.fr', clubId: KEMBS, role: 'club_admin' })
  addMember(d1.exec, { id: 'rixheim-admin', firstName: 'Rémi', email: 'remi@example.fr', clubId: RIXHEIM, role: 'club_admin' })
  const count = (sql: string) => d1.rows<{ n: number }>(`SELECT count(*) AS n FROM ${sql}`)[0].n
  return { ...d1, count }
}

async function as(d1: ReturnType<typeof world>, userId: string) {
  const token = `token-${userId}`
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey(token), userId, Date.now() + 3_600_000)
  return (body: unknown) =>
    app.fetch(new Request('http://localhost/api/federation-schedules/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }), { DB: d1.db })
}

const doc = (lines: string[]) => parseAgrScheduleLines(lines) as AgrScheduleDocument

/** What the review sends: the document, its phase, and each club as the admin resolved it. */
const payload = (d: AgrScheduleDocument, phaseId: string, resolved: Record<string, string>) => ({
  federationId: 'agr', phaseId, competitionId: 'comp-agr',
  division: d.division, poolNumber: d.poolNumber, playersPerGame: 4, notes: d.notes,
  clubs: d.clubs.map((name) => ({ name, clubId: resolved[name] ?? null })),
  journees: d.journees,
})

describe('importing an AGR calendar (#647)', () => {
  it('lets Landser’s admin build the poule: division, poule, bare opponents, teams, journées, matches', async () => {
    const d1 = world()
    const landser = await as(d1, 'landser-admin')
    const res = await landser(payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      created: { division: true, group: true, clubs: 5, teams: 8, matchDays: 7, games: 28 }, updatedGames: 0,
    })
    expect(d1.rows("SELECT display_name, competition_id, players_per_game FROM divisions"))
      .toEqual([{ display_name: 'Prom. HONNEUR', competition_id: 'comp-agr', players_per_game: 4 }])
    const [group] = d1.rows<{ number: number; note: string }>('SELECT number, note FROM groups')
    expect(group.number).toBe(1)
    expect(group.note.split('\n')[0]).toBe('KIRCHBERG/NIEDERBRUCK 4 JOUE A NIEDERBRUCK')
    // Each match its own date and time; a team seeded with its usual home slot.
    expect(d1.rows("SELECT date, time FROM games WHERE time = '20h15'")).toEqual([{ date: '2026-09-24', time: '20h15' }])
    expect(d1.rows(`SELECT default_day, default_time FROM teams WHERE club_id = '${LANDSER}'`))
      .toEqual([{ default_day: 'Vendredi', default_time: '20h00' }])
    // The bare opponents are known by their AGR name next time; Landser gains its own.
    expect(d1.count("club_federations WHERE federation_id = 'agr' AND name IS NOT NULL")).toBe(7)
    expect(d1.rows(`SELECT name FROM club_federations WHERE club_id = '${LANDSER}'`)).toEqual([{ name: 'LANDSER ASL' }])
  })

  // #852 — the review names the captains of the importer's own teams.
  it('names a captain of one’s own team, never of another club’s, and colours the teams', async () => {
    const d1 = world()
    addMember(d1.exec, { id: 'cap', firstName: 'Léa', email: 'cap@example.fr', clubId: LANDSER })
    const landser = await as(d1, 'landser-admin')
    const body = payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS })
    const named = (club: string) => body.journees.flatMap((j) => j.matches.flatMap((m) => [m.home, m.away])).find((s) => s.club === club)!
    const captains = [
      { ...named('LANDSER ASL'), playerId: 'cap' }, { ...named('KEMBS ASL TT'), playerId: 'kembs-admin' },
    ]
    expect((await landser({ ...body, captains })).status).toBe(200)
    const team = `SELECT captain_id, player_ids FROM teams WHERE club_id = '${LANDSER}'`
    expect(d1.rows(team)).toEqual([{ captain_id: 'cap', player_ids: '["cap"]' }])
    expect(d1.rows(`SELECT captain_id, player_ids FROM teams WHERE club_id = '${KEMBS}'`)).toEqual([{ captain_id: '', player_ids: '[]' }])
    expect(d1.count('teams WHERE color IS NULL')).toBe(0)
    // Imported again under another name, the captain it has stays.
    expect((await landser({ ...body, captains: [{ ...captains[0], playerId: 'landser-admin' }] })).status).toBe(200)
    expect(d1.rows(team)).toEqual([{ captain_id: 'cap', player_ids: '["cap"]' }])
  })

  // #857 — off the AGR's site, each club comes with its number.
  it('keeps the numbers the AGR gives: a new club’s id, a blank filled, a holder found, never two for one', async () => {
    const d1 = world()
    d1.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-spech', '', 'Mon Spechbach', 0), ('club-lutt', '', 'Lutterbach', 0)`)
    d1.exec(`INSERT INTO club_federations (club_id, federation_id, affiliation_number, name) VALUES ('club-spech', 'agr', '680063', NULL), ('club-lutt', 'agr', '', NULL)`)
    const body = payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS, 'LUTTERBACH SG': 'club-lutt' })
    const numbers: Record<string, string> = {
      'KEMBS ASL TT': '680032', 'SPECHBACH MJC': '680063', 'LUTTERBACH SG': '680039', 'ILLZACH ST JEAN BAPTISTE': '680029', 'LANDSER ASL': 'x; DROP',
    }
    const landser = await as(d1, 'landser-admin')
    const sent = { ...body, clubs: body.clubs.map((cl, i) => ({ ...cl, number: numbers[cl.name] ?? `68090${i}` })) }
    const res = await landser(sent)
    expect(res.status).toBe(200)
    const agr = Object.fromEntries(d1.rows<{ club_id: string; n: string }>(
      "SELECT club_id, affiliation_number AS n FROM club_federations WHERE federation_id = 'agr'").map((r) => [r.club_id, r.n]))
    expect(agr).toMatchObject({
      [LANDSER]: '680036', 'club-lutt': '680039', 'club-spech': '680063',
      // Ours, however it differs: a number somebody wrote is not overwritten.
      [KEMBS]: '680021',
    })
    expect(agr['club-agr-680029']).toBe('680029')
    // Spechbach was sent as « to create »: its number is somebody's already.
    expect(d1.count("teams WHERE club_id = 'club-spech'")).toBe(1)
    expect(d1.count("clubs WHERE display_name LIKE 'Spechbach%'")).toBe(0)
    // Who has no hall yet, for the browser to look up; not a club whose own admin keeps it.
    const { clubsWithoutHall } = await res.json() as { clubsWithoutHall: Array<{ id: string; affiliations: unknown[] }> }
    expect(clubsWithoutHall.find((cl) => cl.id === 'club-agr-680029')?.affiliations)
      .toEqual([{ federationId: 'agr', affiliationNumber: '680029', name: 'ILLZACH ST JEAN BAPTISTE' }])
    expect(clubsWithoutHall.map((cl) => cl.id)).toContain(LANDSER)
    expect(clubsWithoutHall.map((cl) => cl.id)).not.toContain(KEMBS)
    // Again, still sent as « to create »: the same clubs.
    const before = d1.count('clubs')
    expect((await landser(sent)).status).toBe(200)
    expect(d1.count('clubs')).toBe(before)
  })

  it('fills the roster of one’s own team with the published players, and only one nobody has made (#857)', async () => {
    const d1 = world()
    for (const id of ['cap', 'ann', 'bea', 'busy']) addMember(d1.exec, { id, firstName: id, email: `${id}@example.fr`, clubId: LANDSER })
    const landser = await as(d1, 'landser-admin')
    const body = payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS })
    const side = (club: string) => {
      const { club: name, number } = body.journees.flatMap((j) => j.matches.flatMap((m) => [m.home, m.away])).find((s) => s.club === club)!
      return { club: name, number }
    }
    const roster = (clubId: string, number: number) => JSON.parse(
      d1.rows<{ p: string }>('SELECT player_ids AS p FROM teams WHERE club_id = \'' + clubId + '\' AND number = ' + number)[0].p) as string[]
    const mine = side('LANDSER ASL'), theirs = side('KEMBS ASL TT')
    // « busy » already plays in another team of the same championship.
    d1.exec("INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, competition_id) VALUES ('d-x', 'phase-agr-27-1', 'Excellence', 1, 4, 'comp-agr')")
    d1.exec("INSERT INTO groups (id, division_id, number, team_ids) VALUES ('g-x', 'd-x', 1, '[]')")
    d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, is_archived)
      VALUES ('t-x', '${LANDSER}', 'phase-agr-27-1', 9, 'g-x', '', '', '', '', '["busy"]', 0)`)
    const sent = {
      ...body, captains: [{ ...mine, playerId: 'cap' }],
      rosters: [
        { ...mine, playerIds: ['ann', 'busy', 'kembs-admin', 'nobody', 'cap'] },
        { ...theirs, playerIds: ['kembs-admin'] },
      ],
    }
    expect((await landser(sent)).status).toBe(200)
    expect(roster(LANDSER, mine.number).sort()).toEqual(['ann', 'cap'])
    expect(roster(KEMBS, theirs.number)).toEqual([])
    // A roster somebody has made is theirs.
    expect((await landser({ ...sent, rosters: [{ ...mine, playerIds: ['bea'] }] })).status).toBe(200)
    expect(roster(LANDSER, mine.number).sort()).toEqual(['ann', 'cap'])
  })

  it('finds the same poule again when Kembs imports it, and creates nothing', async () => {
    const d1 = world()
    await (await as(d1, 'landser-admin'))(payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS }))
    const byName = Object.fromEntries(d1.rows<{ club_id: string; name: string }>(
      "SELECT club_id, name FROM club_federations WHERE federation_id = 'agr'").map((r) => [r.name, r.club_id]))
    const res = await (await as(d1, 'kembs-admin'))(payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', byName))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      created: { division: false, group: false, clubs: 0, teams: 0, matchDays: 0, games: 0 }, updatedGames: 0,
    })
    expect(d1.count('groups')).toBe(1)
    expect(d1.count('games')).toBe(28)
  })

  // Two calendars reviewed together: the second still says « to create » of the
  // clubs the first has just created (#852).
  it('finds by its printed name a club the calendar before created', async () => {
    const d1 = world()
    const imp = await as(d1, 'landser-admin')
    const body = payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER })
    expect((await imp(body)).status).toBe(200)
    const clubs = d1.count('clubs')
    const again = await (await imp(body)).json() as { created: { clubs: number; teams: number; games: number } }
    expect(again.created).toMatchObject({ clubs: 0, teams: 0, games: 0 })
    expect(d1.count('clubs')).toBe(clubs)
  })

  it('names the clubs it creates for people, and the ones still in capitals it finds again (#704)', async () => {
    const d1 = world()
    // Created by an earlier import, never renamed — and one an admin wrote.
    d1.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES
      ('club-old', '', 'ILLZACH ST JEAN BAPTISTE', 0)`)
    const d = doc(PROM_HONNEUR_A_PHASE_1)
    const opponent = d.clubs.find((n) => n.startsWith('ILLZACH'))!
    const res = await (await as(d1, 'landser-admin'))(payload(d, 'phase-agr-27-1', {
      'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS, [opponent]: 'club-old',
    }))
    expect(res.status).toBe(200)
    // No club the import touched is left in capitals; Landser's own name stands.
    const names = d1.rows<{ display_name: string }>('SELECT display_name FROM clubs').map((r) => r.display_name)
    expect(names.filter((n) => n === n.toUpperCase())).toEqual([])
    expect(names).toContain('Landser ASL')
    expect(d1.rows("SELECT display_name FROM clubs WHERE id = 'club-old'")).toEqual([{ display_name: 'Illzach St Jean Baptiste' }])
    // The printed name is still what the next calendar is matched on.
    expect(d1.count("club_federations WHERE name = 'LANDSER ASL'")).toBe(1)
  })

  it('keeps phase 2’s journées 8 to 14, in the AGR’s phase 2', async () => {
    const d1 = world()
    const res = await (await as(d1, 'landser-admin'))(payload(doc(PROM_HONNEUR_A_PHASE_2), 'phase-agr-27-2', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS }))
    expect(res.status).toBe(200)
    expect(d1.rows<{ number: number }>('SELECT number FROM match_days ORDER BY number').map((r) => r.number))
      .toEqual([8, 9, 10, 11, 12, 13, 14])
  })

  it('refuses the admin of a club outside the federation, or one the calendar does not name', async () => {
    const d1 = world()
    const body = payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER })
    expect((await (await as(d1, 'rixheim-admin'))(body)).status).toBe(403)
    // Kembs is in the AGR, but this payload left « KEMBS ASL TT » unresolved: not its poule.
    expect((await (await as(d1, 'kembs-admin'))(body)).status).toBe(403)
    expect(d1.count('groups')).toBe(0)
  })

  it('refuses a phase or competition of another federation, and a federation the app imports from', async () => {
    const d1 = world()
    // The FFTT's Phase 1 of the same, shared season (#645).
    d1.exec("INSERT INTO phases (id, season_id, name, display_name, status, federation_id) VALUES ('phase-27-1', '27', 'Phase 1', 'x', 'active', 'fftt')")
    const ga = await as(d1, 'ga')
    const body = payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER })
    expect((await ga({ ...body, phaseId: 'phase-27-1' })).status).toBe(400)
    expect((await ga({ ...body, federationId: 'fftt' })).status).toBe(400)
    expect((await ga({ ...body, competitionId: 'nope' })).status).toBe(400)
    expect(d1.count('divisions')).toBe(0)
  })

  it('puts « Prom. HONNEUR » in our « Promotion Honneur », or in the division the review chose (#647)', async () => {
    const d1 = world()
    d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id) VALUES
      ('d-ph', 'phase-agr-27-1', 'Promotion Honneur', 4, 4, 0, 'comp-agr'),
      ('d-other', 'phase-agr-27-1', 'Honneur', 3, 4, 0, 'comp-agr')`)
    const landser = await as(d1, 'landser-admin')
    const res = await landser(payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS }))
    expect(await res.json()).toMatchObject({ divisionId: 'd-ph', created: { division: false } })
    expect(d1.rows('SELECT division_id FROM groups')).toEqual([{ division_id: 'd-ph' }])
    expect(d1.rows('SELECT count(*) AS n FROM divisions')).toEqual([{ n: 2 }])
  })

  describe('a calendar imported again into another division (#763)', () => {
    // The Bas-Rhin's poule first imported into the Haut-Rhin's division, then
    // into the right one: the same teams (#282), which have to move.
    function misfiled() {
      const d1 = world()
      d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id) VALUES
        ('d-wrong', 'phase-agr-27-1', 'Promotion Honneur', 4, 4, 0, 'comp-agr'),
        ('d-right', 'phase-agr-27-1', 'Promotion Honneur Erstein/Sélestat', 5, 4, 0, 'comp-agr')`)
      return d1
    }
    // Each name as the review resolves it: the clubs the first import created
    // are found again by their AGR name.
    const body = (divisionId: string, extra: Record<string, unknown> = {}) => (d1: ReturnType<typeof world>) => {
      const byName = Object.fromEntries(d1.rows<{ club_id: string; name: string }>(
        "SELECT club_id, name FROM club_federations WHERE federation_id = 'agr' AND name IS NOT NULL").map((r) => [r.name, r.club_id]))
      return {
        ...payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { ...byName, 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS }),
        divisionId, ...extra,
      }
    }

    it('refuses to move a team without the review’s confirmation, and writes nothing', async () => {
      const d1 = misfiled()
      const ga = await as(d1, 'ga')
      await ga(body('d-wrong')(d1))
      const res = await ga(body('d-right')(d1))
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ error: 'teams_elsewhere' })
      expect(d1.count('groups')).toBe(1)
      expect(d1.count('games')).toBe(28)
    })

    it('moves the teams to the right poule, and takes their fixtures out of the wrong one', async () => {
      const d1 = misfiled()
      const ga = await as(d1, 'ga')
      await ga(body('d-wrong')(d1))
      const [wrong] = d1.rows<{ id: string }>("SELECT id FROM groups WHERE division_id = 'd-wrong'")
      const res = await ga(body('d-right', { moveTeams: true })(d1))
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ created: { group: true, teams: 0, games: 28 }, moved: { teams: 8, games: 28 } })
      const [right] = d1.rows<{ id: string; team_ids: string }>("SELECT id, team_ids FROM groups WHERE division_id = 'd-right'")
      expect(JSON.parse(right.team_ids)).toHaveLength(8)
      expect(d1.count(`teams WHERE group_id = '${right.id}'`)).toBe(8)
      expect(d1.rows(`SELECT team_ids FROM groups WHERE id = '${wrong.id}'`)).toEqual([{ team_ids: '[]' }])
      // Nothing left of them in the wrong poule: no fixture, no journée.
      expect(d1.count(`match_days WHERE group_id = '${wrong.id}'`)).toBe(0)
      expect(d1.count('games')).toBe(28)
    })

    it('leaves the wrong poule’s own teams alone, their journées dated by their own fixtures again', async () => {
      const d1 = misfiled()
      const ga = await as(d1, 'ga')
      await ga(body('d-wrong')(d1))
      const [wrong] = d1.rows<{ id: string; team_ids: string }>("SELECT id, team_ids FROM groups WHERE division_id = 'd-wrong'")
      const [j1] = d1.rows<{ id: string; date: string }>(`SELECT id, date FROM match_days WHERE group_id = '${wrong.id}' AND number = 1`)
      // The poule's real teams, playing a fortnight later than the misfiled ones.
      d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id) VALUES
        ('t-stay-1', '${RIXHEIM}', 'phase-agr-27-1', 1, '${wrong.id}'), ('t-stay-2', '${RIXHEIM}', 'phase-agr-27-1', 2, '${wrong.id}')`)
      d1.exec(`UPDATE groups SET team_ids = ? WHERE id = ?`, JSON.stringify([...JSON.parse(wrong.team_ids), 't-stay-1', 't-stay-2']), wrong.id)
      d1.exec(`INSERT INTO games (id, match_day_id, home_team_id, away_team_id, date) VALUES ('g-stay', '${j1.id}', 't-stay-1', 't-stay-2', '2026-12-01')`)
      d1.exec(`INSERT INTO game_availabilities (game_id, player_id, status) VALUES ('g-stay', 'ga', 'available')`)

      const res = await ga(body('d-right', { moveTeams: true })(d1))
      expect(await res.json()).toMatchObject({ moved: { teams: 8, games: 28 } })
      expect(d1.rows(`SELECT team_ids FROM groups WHERE id = '${wrong.id}'`)).toEqual([{ team_ids: '["t-stay-1","t-stay-2"]' }])
      expect(d1.rows(`SELECT id, date FROM match_days WHERE group_id = '${wrong.id}'`)).toEqual([{ id: j1.id, date: '2026-12-01' }])
      expect(d1.count("game_availabilities WHERE game_id = 'g-stay'")).toBe(1)
    })

    it('lets a club admin move a bare club’s team, never one of a club with administrators of its own', async () => {
      const d1 = misfiled()
      await (await as(d1, 'ga'))(body('d-wrong')(d1))
      // Kembs, in this calendar, has its admin: Landser cannot move Kembs's team.
      const landser = await as(d1, 'landser-admin')
      const refused = await landser(body('d-right', { moveTeams: true })(d1))
      expect(refused.status).toBe(403)
      expect(d1.count("groups WHERE division_id = 'd-right'")).toBe(0)
      // Without one, the import moves it like the bare opponents it created.
      d1.exec("UPDATE users SET role = 'player' WHERE id = 'kembs-admin'")
      const res = await landser(body('d-right', { moveTeams: true })(d1))
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ moved: { teams: 8 } })
    })
  })

  it('takes the division chosen in the review, and refuses one of another phase', async () => {
    const d1 = world()
    d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id) VALUES
      ('d-chosen', 'phase-agr-27-1', 'PH secteur Sud', 4, 4, 0, 'comp-agr'),
      ('d-p2', 'phase-agr-27-2', 'Promotion Honneur', 4, 4, 0, 'comp-agr')`)
    const landser = await as(d1, 'landser-admin')
    const body = payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS })
    expect((await landser({ ...body, divisionId: 'd-p2' })).status).toBe(400)
    expect(await (await landser({ ...body, divisionId: 'd-chosen' })).json()).toMatchObject({ divisionId: 'd-chosen' })
  })
})

// #858 — the Bas-Rhin plays a « Division 1 » per sector: the same name, four
// divisions. Its calendar says which; the API never files one in another's.
describe('a calendar of a sector (#858)', () => {
  const FEW = { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS }
  const inSector = (sector: string | undefined, extra: Record<string, unknown> = {}) => ({
    ...payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', FEW), organizationId: 'agr-67', ...(sector ? { sector } : {}), ...extra,
  })
  const divisions = (d1: ReturnType<typeof world>) =>
    d1.rows<{ id: string; sector: string | null; players_per_game: number; score_total: number | null }>(
      'SELECT id, sector, players_per_game, score_total FROM divisions ORDER BY rank')

  it('creates the sector’s own division, with how it is played, and finds it again', async () => {
    const d1 = world()
    const ga = await as(d1, 'ga')
    expect((await ga(inSector('4', { scoreTotal: 18 }))).status).toBe(200)
    expect(divisions(d1)).toMatchObject([{ sector: '4', players_per_game: 4, score_total: 18 }])
    expect(await (await ga(inSector('4'))).json()).toMatchObject({ created: { division: false, group: false } })
    expect(divisions(d1)).toHaveLength(1)
  })

  it('never uses another sector’s, nor another département’s, division of the same name', async () => {
    const d1 = world()
    d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id, organization_id, sector) VALUES
      ('d-strasbourg', 'phase-agr-27-1', 'Promotion Honneur', 1, 4, 0, 'comp-agr', 'agr-67', '2'),
      ('d-unknown', 'phase-agr-27-1', 'Promotion Honneur', 2, 4, 0, 'comp-agr', 'agr-67', NULL),
      ('d-haut-rhin', 'phase-agr-27-1', 'Promotion Honneur', 3, 4, 0, 'comp-agr', 'agr-68', NULL)`)
    const ga = await as(d1, 'ga')
    expect(await (await ga(inSector('4'))).json()).toMatchObject({ created: { division: true } })
    expect(divisions(d1)).toHaveLength(4)
    expect(divisions(d1).find((d) => d.id === 'd-unknown')?.sector).toBeNull()
  })

  it('gives its sector to the division the review chose, and never changes one', async () => {
    const d1 = world()
    d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id, organization_id) VALUES
      ('d-unknown', 'phase-agr-27-1', 'Promotion Honneur', 1, 4, 0, 'comp-agr', 'agr-67')`)
    const ga = await as(d1, 'ga')
    expect((await ga(inSector('1', { divisionId: 'd-unknown' }))).status).toBe(200)
    expect(divisions(d1)).toMatchObject([{ id: 'd-unknown', sector: '1' }])
    await ga(inSector('3', { divisionId: 'd-unknown' }))
    expect(divisions(d1)).toMatchObject([{ id: 'd-unknown', sector: '1' }])
  })

  it('takes six a side, and no format it does not know', async () => {
    const d1 = world()
    const ga = await as(d1, 'ga')
    await ga(inSector('99', { playersPerGame: 6, scoreTotal: 'x' }))
    expect(divisions(d1)).toMatchObject([{ players_per_game: 6, score_total: null }])
  })

  it('does not learn an entente as its club’s name', async () => {
    const d1 = world()
    d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('bremm', '', 'Bremmelbach Etoile', 0)")
    const lines = PROM_HONNEUR_A_PHASE_1.map((l) => l.replaceAll('KEMBS ASL TT', 'ENT. SOULTZ/BREMMELBACH'))
    const body = payload(doc(lines), 'phase-agr-27-1', { 'LANDSER ASL': LANDSER, 'ENT. SOULTZ/BREMMELBACH': 'bremm' })
    const ga = await as(d1, 'ga')
    expect((await ga({ ...body, organizationId: 'agr-67', sector: '4' })).status).toBe(200)
    expect(d1.count("teams WHERE club_id = 'bremm'")).toBe(1)
    expect(d1.rows("SELECT name, organization_id FROM club_federations WHERE club_id = 'bremm'")).toEqual([{ name: null, organization_id: 'agr-67' }])
  })
})

// #852 — the structure is every club's: an invited club's admin, or anybody,
// never files a calendar in another organisation's championship.
describe('a calendar stays in its own championship (#852)', () => {
  const FEW = { 'LANDSER ASL': LANDSER, 'KEMBS ASL TT': KEMBS }
  const body = (extra: Record<string, unknown> = {}) => ({
    ...payload(doc(PROM_HONNEUR_A_PHASE_1), 'phase-agr-27-1', FEW), organizationId: 'agr-68', competitionId: 'c-haut', championship: 'Championnat Messieurs', ...extra,
  })
  function regions() {
    const d1 = world()
    d1.exec("DELETE FROM competitions WHERE id = 'comp-agr'")
    d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('c-haut', 'Championnat du Haut-Rhin', 'agr')")
    return d1
  }
  const refused = async (res: Response, error: string, status = 400) => {
    expect(res.status).toBe(status)
    const said = await res.json() as { error: string; message: string }
    expect(said.error).toBe(error)
    return said.message
  }

  it('refuses the Haut-Rhin’s championship to a Bas-Rhin calendar, whoever sends it', async () => {
    const d1 = regions()
    expect(await refused(await (await as(d1, 'ga'))(body({ organizationId: 'agr-67', sector: '4' })), 'wrong_championship'))
      .toBe('Ce calendrier ne va pas dans « Championnat du Haut-Rhin » : il lui faut « Championnat du Bas-Rhin ».')
    expect(d1.count('divisions') + d1.count('teams') + d1.count('groups')).toBe(0)
  })

  it('refuses the adults’ championship to the youth’s calendar', async () => {
    const d1 = regions()
    expect(await refused(await (await as(d1, 'ga'))(body({ championship: 'Championnat Jeunes' })), 'wrong_championship'))
      .toContain('« Championnat Jeunes du Haut-Rhin »')
  })

  it('leaves the club’s senior team in its poule when its youth team of the same number comes in', async () => {
    const d1 = regions()
    d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('c-jeunes', 'Championnat Jeunes du Haut-Rhin', 'agr')")
    const landser = await as(d1, 'landser-admin')
    expect((await landser(body())).status).toBe(200)
    const [seniors] = d1.rows<{ id: string }>('SELECT id FROM groups')
    // The same sides, in the youth's: with or without the confirmation to move.
    const res = await landser(body({ competitionId: 'c-jeunes', championship: 'Championnat Jeunes', division: 'CADETS', moveTeams: true }))
    expect(await res.json()).toMatchObject({ created: { division: true, teams: 8 }, moved: { teams: 0, games: 0 } })
    expect(d1.count(`teams WHERE group_id = '${seniors.id}'`)).toBe(8)
  })

  it('refuses to double a division filed in the wrong championship, and takes it once put right', async () => {
    const d1 = regions()
    d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('c-bas', 'Championnat du Bas-Rhin', 'agr')")
    d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id, organization_id, sector) VALUES
      ('d-misfiled', 'phase-agr-27-1', 'Promotion Honneur', 1, 4, 0, 'c-haut', 'agr-67', '4')`)
    const ga = await as(d1, 'ga')
    const sent = body({ organizationId: 'agr-67', sector: '4', competitionId: 'c-bas' })
    expect(await refused(await ga(sent), 'misfiled_division', 409)).toContain('« Championnat du Haut-Rhin »')
    await refused(await ga({ ...sent, divisionId: 'd-misfiled' }), 'wrong_division')
    d1.exec("UPDATE divisions SET competition_id = 'c-bas' WHERE id = 'd-misfiled'")
    expect(await (await ga(sent)).json()).toMatchObject({ divisionId: 'd-misfiled' })
  })

  it('never fills a poule with another division’s teams of the same clubs and numbers', async () => {
    // A division filed in the wrong championship, doubled in the right one, then
    // put right: two « Promotion Honneur », each with its own Landser 1.
    const d1 = regions()
    d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('c-other', 'Championnat Vétérans', 'agr')")
    const landser = await as(d1, 'landser-admin')
    expect((await landser(body())).status).toBe(200)
    d1.exec("UPDATE divisions SET competition_id = 'c-other', organization_id = NULL")
    const second = await (await landser(body())).json() as { divisionId: string }
    d1.exec("UPDATE divisions SET competition_id = 'c-haut', organization_id = 'agr-68'")
    expect(d1.count('teams')).toBe(16)
    const again = await landser(body({ divisionId: second.divisionId, moveTeams: true }))
    expect(await again.json()).toMatchObject({ created: { teams: 0, games: 0 }, moved: { teams: 0, games: 0 } })
    for (const g of d1.rows<{ id: string; team_ids: string }>('SELECT id, team_ids FROM groups')) {
      expect(JSON.parse(g.team_ids)).toHaveLength(8)
      expect(d1.count(`teams WHERE group_id = '${g.id}'`)).toBe(8)
    }
    expect(d1.count('games')).toBe(56)
  })

  it('makes one again of teams an earlier import doubled in the poule, keeping what was entered', async () => {
    const d1 = regions()
    d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('c-other', 'Championnat Vétérans', 'agr')")
    const landser = await as(d1, 'landser-admin')
    const first = await (await landser(body())).json() as { groupId: string }
    d1.exec("UPDATE divisions SET competition_id = 'c-other', organization_id = NULL")
    const second = await (await landser(body())).json() as { groupId: string }
    d1.exec("UPDATE divisions SET competition_id = 'c-haut', organization_id = 'agr-68'")
    // What the import used to do: the first poule's teams and matches, moved in beside the second's.
    d1.exec(`UPDATE games SET match_day_id = (SELECT b.id FROM match_days a JOIN match_days b ON b.number = a.number AND b.group_id = '${second.groupId}'
       WHERE a.id = games.match_day_id) WHERE match_day_id IN (SELECT id FROM match_days WHERE group_id = '${first.groupId}')`)
    d1.exec(`UPDATE teams SET group_id = '${second.groupId}'`)
    d1.exec(`UPDATE groups SET team_ids = (SELECT json_group_array(id) FROM teams) WHERE id = '${second.groupId}'`)
    d1.exec(`UPDATE groups SET team_ids = '[]' WHERE id = '${first.groupId}'`)

    // One row has the captain and the score, the other the line-up and an answer.
    const mine = d1.rows<{ id: string }>(`SELECT id FROM teams WHERE club_id = '${LANDSER}' ORDER BY length(id)`)
    expect(mine).toHaveLength(2)
    const j1 = mine.map((t) => d1.rows<{ id: string }>(
      `SELECT g.id FROM games g JOIN match_days m ON m.id = g.match_day_id WHERE m.number = 1 AND '${t.id}' IN (g.home_team_id, g.away_team_id)`)[0].id)
    d1.exec(`UPDATE teams SET captain_id = 'landser-admin', player_ids = '["landser-admin"]' WHERE id = '${mine[0].id}'`)
    d1.exec(`UPDATE games SET home_score = 8, away_score = 6 WHERE id = '${j1[0]}'`)
    d1.exec(`INSERT INTO game_selections (game_id, team_id, player_ids) VALUES ('${j1[0]}', '${mine[0].id}', '[]'), ('${j1[1]}', '${mine[1].id}', '["landser-admin"]')`)
    d1.exec(`INSERT INTO game_availabilities (game_id, player_id, status) VALUES ('${j1[1]}', 'landser-admin', 'available')`)

    const again = await (await landser(body({ divisionId: undefined }))).json() as { groupId: string }
    expect(again).toMatchObject({ groupId: second.groupId, folded: { teams: 8, games: 28 }, created: { teams: 0, games: 0 }, moved: { teams: 0 } })
    expect(d1.count('teams')).toBe(8)
    expect(d1.count('games')).toBe(28)
    expect(JSON.parse(d1.rows<{ team_ids: string }>(`SELECT team_ids FROM groups WHERE id = '${second.groupId}'`)[0].team_ids)).toHaveLength(8)
    expect(d1.rows(`SELECT id, captain_id FROM teams WHERE club_id = '${LANDSER}'`)).toEqual([{ id: mine[0].id, captain_id: 'landser-admin' }])
    expect(d1.rows('SELECT game_id, team_id, player_ids FROM game_selections')).toEqual([{ game_id: j1[0], team_id: mine[0].id, player_ids: '["landser-admin"]' }])
    expect(d1.rows('SELECT game_id FROM game_availabilities')).toEqual([{ game_id: j1[0] }])
    expect(d1.count('games WHERE home_score = 8 AND away_score = 6')).toBe(1)
    // Put right once.
    expect(await (await landser(body())).json()).toMatchObject({ folded: { teams: 0, games: 0 }, created: { teams: 0, games: 0 } })
  })

  it('corrects how a division is played from its site, unless a score says it was played so', async () => {
    const d1 = regions()
    d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('c-bas', 'Championnat du Bas-Rhin', 'agr')")
    const ga = await as(d1, 'ga')
    const excellence = (extra: Record<string, unknown> = {}) =>
      body({ organizationId: 'agr-67', competitionId: 'c-bas', division: 'PROMOTION EXCELLENCE', playersPerGame: 6, ...extra })
    const format = () => d1.rows<{ n: number }>('SELECT players_per_game AS n FROM divisions')[0].n
    expect((await ga(excellence())).status).toBe(200)
    d1.exec('UPDATE divisions SET players_per_game = 4')
    // Not the format the site plays it in: nobody's to change here.
    await ga(excellence({ playersPerGame: 3 }))
    expect(format()).toBe(4)
    await ga(excellence())
    expect(format()).toBe(6)
    d1.exec('UPDATE divisions SET players_per_game = 4')
    d1.exec('UPDATE games SET home_score = 8, away_score = 6 WHERE id = (SELECT min(id) FROM games)')
    await ga(excellence())
    expect(format()).toBe(4)
  })

  it('holds a club admin to what the calendar says: its phase, their organisation, the clubs its numbers are', async () => {
    const d1 = regions()
    d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('c-bas', 'Championnat du Bas-Rhin', 'agr')")
    const landser = await as(d1, 'landser-admin')
    await refused(await landser(body({ seasonId: '27', phaseNumber: 2 })), 'wrong_phase')
    await refused(await landser(body({ seasonId: '26', phaseNumber: 1 })), 'wrong_phase')
    await refused(await landser(body({ organizationId: 'agr-67', competitionId: 'c-bas' })), 'wrong_organization')
    const swapped = body()
    // Kembs's number, attached to Rixheim.
    await refused(await landser({
      ...swapped, clubs: swapped.clubs.map((cl) => (cl.name === 'KEMBS ASL TT' ? { ...cl, clubId: RIXHEIM, number: '680021' } : cl)),
    }), 'wrong_club')
    expect(d1.count('divisions')).toBe(0)
    expect((await landser(body({ seasonId: '27', phaseNumber: 1 }))).status).toBe(200)
  })
})
