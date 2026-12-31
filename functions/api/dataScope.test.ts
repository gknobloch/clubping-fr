// @vitest-environment node
//
// `node:sqlite`, every migration: what a member is sent, and what reading it
// costs, are both facts about the real schema.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import type { DataState } from '../../src/types'

// #889 — a launch loads the reader's clubs, their teams and all that is in
// their poules, whatever the number of clubs. Two things can go wrong: a
// screen that shows a row whose team was not sent, and a query that reads
// everybody's season to find one club's.

/**
 * Three poules: `ab` (Rixheim 1, Landser 1), `b` (Landser 2, Kembs 1) and `c`
 * (Kembs 2, Illzach 1). Each round is played, answered and composed.
 */
function world() {
  const d1 = migratedD1()
  const x = d1.exec
  x("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  x("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('p1', '27', 'Phase 1', 'Phase 1', 'active')")
  x("INSERT INTO divisions (id, phase_id, display_name, rank) VALUES ('d', 'p1', 'GE 1', 1)")
  for (const club of ['rixheim', 'landser', 'kembs', 'illzach']) {
    x('INSERT INTO clubs (id, affiliation_number, display_name) VALUES (?, ?, ?)', club, `n-${club}`, club)
    x("INSERT INTO club_addresses (id, club_id, label, street, postal_code, city) VALUES (?, ?, 'Salle', 'rue', '68', 'V')", `hall-${club}`, club)
    for (const n of [1, 2, 3]) {
      const id = `${club}-${n}`
      addMember(x, { id, firstName: id, clubId: club, email: `${id}@example.fr`, role: n === 3 ? 'club_admin' : 'player' })
      x("INSERT INTO player_phase_points (phase_id, player_id, points) VALUES ('p1', ?, 500)", id)
      x("INSERT INTO player_season_categories (season_id, player_id, category) VALUES ('27', ?, 'S')", id)
      x("INSERT INTO player_season_licences (season_id, player_id) VALUES ('27', ?)", id)
      x("INSERT INTO federation_licences (user_id, federation_id, number) VALUES (?, 'agr', ?)", id, id)
    }
  }
  const poule = (id: string, home: [string, number], away: [string, number]) => {
    const sides = [home, away].map(([club, n]) => ({ id: `team-${club}-${n}`, club, n }))
    x('INSERT INTO groups (id, division_id, number, team_ids) VALUES (?, ?, 1, ?)', id, 'd', JSON.stringify(sides.map((s) => s.id)))
    x("INSERT INTO match_days (id, group_id, number, date) VALUES (?, ?, 1, '2026-10-10')", `md-${id}`, id)
    x('INSERT INTO games (id, match_day_id, home_team_id, away_team_id) VALUES (?, ?, ?, ?)', `game-${id}`, `md-${id}`, sides[0].id, sides[1].id)
    for (const s of sides) {
      const player = `${s.club}-${s.n}`
      x("INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id, player_ids) VALUES (?, ?, 'p1', ?, ?, ?, ?)",
        s.id, s.club, s.n, id, player, JSON.stringify([player]))
      x("INSERT INTO game_availabilities (game_id, player_id, status) VALUES (?, ?, 'available')", `game-${id}`, player)
      x('INSERT INTO game_selections (game_id, team_id, player_ids) VALUES (?, ?, ?)', `game-${id}`, s.id, JSON.stringify([player]))
    }
  }
  poule('ab', ['rixheim', 1], ['landser', 1])
  poule('b', ['landser', 2], ['kembs', 1])
  poule('c', ['kembs', 2], ['illzach', 1])
  return d1
}
type World = ReturnType<typeof world>

async function load(d1: World, userId: string, query = '?scope=club', originId: string | null = null) {
  d1.exec('INSERT OR REPLACE INTO sessions (token, user_id, created_at, expires_at, origin_user_id) VALUES (?, ?, 0, ?, ?)',
    await sessionKey('t'), userId, Date.now() + 3_600_000, originId)
  const sent: { sql: string; params: unknown[] }[] = []
  const recorded = (sql: string, st: D1PreparedStatement, params: unknown[] = []): D1PreparedStatement => ({
    bind: (...p: unknown[]) => recorded(sql, st.bind(...p), p),
    all: () => { sent.push({ sql, params }); return st.all() },
    first: () => st.first(),
    run: () => st.run(),
  }) as unknown as D1PreparedStatement
  const db = { ...d1.db, prepare: (sql: string) => recorded(sql, d1.db.prepare(sql)) } as unknown as D1Database
  const res = await app.fetch(new Request(`http://localhost/api/data${query}`, { headers: { Authorization: 'Bearer t' } }), { DB: db })
  expect(res.status).toBe(200)
  return { data: await res.json() as DataState, sent }
}
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort()

/** Every id a row points at that the payload does not carry. */
function dangling(data: DataState): string[] {
  const has = (rows: { id: string }[]) => { const s = new Set(rows.map((r) => r.id)); return (id?: string | null) => !id || s.has(id) }
  const [team, player, club, group, round, game, user] =
    [data.teams, data.players, data.clubs, data.groups, data.matchDays, data.games, data.users].map(has)
  const missing: string[] = []
  const check = (what: string, ok: boolean) => { if (!ok) missing.push(what) }
  for (const t of data.teams) {
    check(`club ${t.clubId}`, club(t.clubId))
    check(`group ${t.groupId}`, group(t.groupId))
    for (const id of [t.captainId, ...t.playerIds ?? []]) check(`player ${id} of ${t.id}`, player(id))
  }
  for (const m of data.matchDays) check(`group ${m.groupId}`, group(m.groupId))
  for (const g of data.games) {
    check(`round ${g.matchDayId}`, round(g.matchDayId))
    check(`team ${g.homeTeamId}`, team(g.homeTeamId))
    check(`team ${g.awayTeamId}`, team(g.awayTeamId))
  }
  for (const a of data.gameAvailabilities) { check(`game ${a.gameId}`, game(a.gameId)); check(`player ${a.playerId}`, player(a.playerId)) }
  for (const s of data.gameSelections) {
    check(`game ${s.gameId}`, game(s.gameId))
    check(`team ${s.teamId}`, team(s.teamId))
    for (const id of s.playerIds) check(`player ${id}`, player(id))
  }
  for (const p of data.players) { check(`club ${p.clubId}`, club(p.clubId)); check(`user ${p.id}`, user(p.id)) }
  return missing
}

describe('GET /data?scope=club (#889)', () => {
  it('sends a member their club, their poules and who is in them — nothing beyond', async () => {
    const { data } = await load(world(), 'rixheim-1')
    expect(data.isPartial).toBe(true)
    expect(ids(data.teams)).toEqual(['team-landser-1', 'team-rixheim-1'])
    expect(ids(data.games)).toEqual(['game-ab'])
    expect(ids(data.groups)).toEqual(['ab'])
    expect(ids(data.clubs)).toEqual(['landser', 'rixheim'])
    // Their whole club, and of the opponents whoever plays there.
    expect(ids(data.players)).toEqual(['landser-1', 'rixheim-1', 'rixheim-2', 'rixheim-3'])
    expect(data.playerPhasePoints.map((p) => p.playerId).sort()).toEqual(ids(data.players))
    expect(data.playerSeasonCategories.map((p) => p.playerId).sort()).toEqual(ids(data.players))
    expect(data.playerSeasonLicences.map((p) => p.playerId).sort()).toEqual(ids(data.players))
    expect(data.players.every((p) => p.licences?.length === 1)).toBe(true)
    expect(data.clubs.every((c) => c.addresses.length === 1)).toBe(true)
    expect(data.gameAvailabilities).toHaveLength(2)
    expect(data.gameSelections).toHaveLength(2)
    // What every screen reads to name a phase or a division stays whole.
    expect(data.phases).toHaveLength(1)
    expect(data.divisions).toHaveLength(1)
  })

  it.each(['rixheim-1', 'landser-1', 'kembs-2', 'illzach-1'])('never points %s at a row it left out', async (member) => {
    expect(dangling((await load(world(), member)).data)).toEqual([])
  })

  it('says of each row exactly what the whole says', async () => {
    const d1 = world()
    d1.exec("UPDATE people SET phone = '0600000000'")
    const part = (await load(d1, 'landser-1')).data
    const whole = (await load(d1, 'landser-1', '')).data
    for (const key of ['teams', 'games', 'players', 'users', 'clubs', 'groups', 'matchDays'] as const) {
      const of = new Map((whole[key] as { id: string }[]).map((r) => [r.id, r]))
      for (const row of part[key] as { id: string }[]) expect(row).toEqual(of.get(row.id))
    }
  })

  it('sends an administrator every club and poule to choose among, their matches left out', async () => {
    const { data } = await load(world(), 'rixheim-3')
    expect(ids(data.clubs)).toEqual(['illzach', 'kembs', 'landser', 'rixheim'])
    expect(ids(data.groups)).toEqual(['ab', 'b', 'c'])
    expect(ids(data.games)).toEqual(['game-ab'])
  })

  it('covers every profile the session reaches, from whichever is open', async () => {
    const d1 = world()
    // Rixheim 1 also plays at Illzach, and Kembs 1 delegated to them.
    addMember(d1.exec, { id: 'second', firstName: 'x', clubId: 'illzach', personId: 'person-rixheim-1' })
    expect(ids((await load(d1, 'rixheim-1')).data.games)).toEqual(['game-ab', 'game-c'])
    d1.exec("INSERT INTO person_delegates (person_id, delegate_id, created_at) VALUES ('person-kembs-1', 'person-rixheim-1', 0)")
    const all = ['game-ab', 'game-b', 'game-c']
    expect(ids((await load(d1, 'rixheim-1')).data.games)).toEqual(all)
    expect(ids((await load(d1, 'kembs-1', '?scope=club', 'rixheim-1')).data.games)).toEqual(all)
  })

  it('carries a member’s other profiles, whose clubs their fiche names', async () => {
    const d1 = world()
    addMember(d1.exec, { id: 'elsewhere', firstName: 'x', clubId: 'illzach', personId: 'person-rixheim-2' })
    const { data } = await load(d1, 'rixheim-1')
    expect(ids(data.players)).toContain('elsewhere')
    expect(ids(data.clubs)).toContain('illzach')
  })

  it('adds the poule of a match asked for, for a link another club shared (#819)', async () => {
    const { data } = await load(world(), 'rixheim-1', '?scope=club&match=game-c')
    expect(ids(data.games)).toEqual(['game-ab', 'game-c'])
    expect(dangling(data)).toEqual([])
    expect(ids((await load(world(), 'rixheim-1', '?scope=club&match=nope')).data.games)).toEqual(['game-ab'])
  })

  it('keeps a match its team played in a poule it has left', async () => {
    const d1 = world()
    d1.exec("UPDATE teams SET group_id = 'b' WHERE id = 'team-rixheim-1'")
    expect(ids((await load(d1, 'rixheim-1')).data.games)).toEqual(['game-ab', 'game-b'])
  })

  it('sends each row once, whichever way it was found (#905)', async () => {
    const d1 = world()
    // A second profile in the same club, and a poule still naming a team that left it.
    addMember(d1.exec, { id: 'again', firstName: 'x', clubId: 'landser', personId: 'person-landser-1' })
    d1.exec("UPDATE teams SET group_id = 'c' WHERE id = 'team-kembs-1'")
    const { data } = await load(d1, 'landser-1')
    for (const rows of [data.teams, data.games, data.groups, data.matchDays, data.clubs, data.players, data.users]) {
      expect(ids(rows)).toEqual([...new Set(ids(rows))])
    }
    expect(data.playerPhasePoints).toHaveLength(new Set(data.playerPhasePoints.map((p) => p.playerId)).size)
    expect(ids(data.teams)).toContain('team-kembs-1')
  })

  it('sends everything to an installed app, a general admin, and a member of no club', async () => {
    const d1 = world()
    addMember(d1.exec, { id: 'ga', firstName: 'x', role: 'general_admin' })
    addMember(d1.exec, { id: 'loose', firstName: 'y' })
    for (const [who, query] of [['rixheim-1', ''], ['ga', '?scope=club'], ['loose', '?scope=club']]) {
      const { data } = await load(d1, who, query)
      expect(data).not.toHaveProperty('isPartial')
      expect(data.games).toHaveLength(3)
    }
  })

  it('never reads a table that grows with each club from end to end (#880)', async () => {
    const d1 = world()
    const { sent } = await load(d1, 'rixheim-1', '?scope=club&match=game-c')
    const growing = /^SCAN (teams|games|match_days|groups|users|people|clubs|club_addresses|club_channels|club_federations|game_\w+|player_\w+|federation_licences|trainings|training_\w+|member_\w+|[a-z]{1,2})( |$)/
    const scans = sent.flatMap(({ sql, params }) =>
      d1.rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params).map((r) => r.detail)
        .filter((step) => growing.test(step)).map((step) => `${step} — ${sql.slice(0, 80)}`))
    // The photos are read from the few there are (`queryPlans.test.ts`).
    expect(scans.filter((s) => !s.startsWith('SCAN a —'))).toEqual([])
  })
})
