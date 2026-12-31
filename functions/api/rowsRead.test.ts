// @vitest-environment node
//
// A real D1, on this machine: rows read are what its free quota counts, five
// million a day for all members together, and past it the database answers
// nobody until midnight UTC.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { billedD1 } from './billedD1.testkit'
import { addMember, migratedD1 } from './migratedD1.testkit'
import { tokensByUser } from './notificationRoutes'
import type { DataState } from '../../src/types'

// #905 — a launch cost 12,000 rows in production where the whole database held
// 4,000, and the reminder's paired every phone with every member. Both gave
// the right answer, on a plan with nothing wrong to see.

const MEMBERS = 40
const TEAMS = 6
const POULE = 8
const ROUNDS = POULE - 1

/**
 * `clubs` clubs of 40 members and 6 teams, in poules of eight that each play
 * their seven rounds, the first two answered and composed. A phone for every
 * fourth member.
 */
function season(clubs: number) {
  const d1 = migratedD1()
  const x = d1.exec
  x("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  x("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('p1', '27', 'Phase 1', 'Phase 1', 'active')")
  x("INSERT INTO divisions (id, phase_id, display_name, rank) VALUES ('d', 'p1', 'GE 1', 1)")
  const squads = new Map<string, string[]>()
  const teams: string[] = []
  for (let c = 0; c < clubs; c++) {
    x('INSERT INTO clubs (id, affiliation_number, display_name) VALUES (?, ?, ?)', `c${c}`, `n${c}`, `Club ${c}`)
    x("INSERT INTO club_addresses (id, club_id, label, street, postal_code, city) VALUES (?, ?, 'Salle', 'rue', '68', 'V')", `h${c}`, `c${c}`)
    for (let m = 0; m < MEMBERS; m++) {
      const id = `c${c}-m${m}`
      addMember(x, { id, firstName: id, clubId: `c${c}`, role: m === 0 ? 'club_admin' : 'player' })
      x("INSERT INTO player_phase_points (phase_id, player_id, points) VALUES ('p1', ?, 500)", id)
      x("INSERT INTO player_season_categories (season_id, player_id, category) VALUES ('27', ?, 'S')", id)
      x("INSERT INTO player_season_licences (season_id, player_id) VALUES ('27', ?)", id)
      if (m % 4 === 0) x("INSERT INTO push_tokens (token, user_id, platform, created_at, last_seen_at) VALUES (?, ?, 'ios', 0, 0)", `phone-${id}`, id)
    }
  }
  // Every club's team 1 first, so a poule is eight different clubs.
  for (let t = 0; t < TEAMS; t++) for (let c = 0; c < clubs; c++) teams.push(`c${c}-t${t}`)
  for (let g = 0; g * POULE < teams.length; g++) {
    const sides = teams.slice(g * POULE, (g + 1) * POULE)
    x('INSERT INTO groups (id, division_id, number, team_ids) VALUES (?, ?, ?, ?)', `g${g}`, 'd', g + 1, JSON.stringify(sides))
    for (const id of sides) {
      const [club, t] = id.split('-t')
      const squad = [1, 2, 3, 4].map((n) => `${club}-m${Number(t) * 5 + n}`)
      squads.set(id, squad)
      x("INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id, player_ids) VALUES (?, ?, 'p1', ?, ?, ?, ?)",
        id, club, Number(t) + 1, `g${g}`, squad[0], JSON.stringify(squad))
    }
    for (let r = 0; r < ROUNDS; r++) {
      x("INSERT INTO match_days (id, group_id, number, date) VALUES (?, ?, ?, '2026-10-10')", `g${g}-r${r}`, `g${g}`, r + 1)
      // The circle method: the last side stays put, the others turn.
      const ring = sides.slice(0, ROUNDS).map((_, i, all) => all[(i + r) % ROUNDS])
      const order = [...ring, sides[ROUNDS]]
      for (let i = 0; i < POULE / 2; i++) {
        const [home, away] = [order[i], order[ROUNDS - i]]
        const game = `g${g}-r${r}-${i}`
        x('INSERT INTO games (id, match_day_id, home_team_id, away_team_id) VALUES (?, ?, ?, ?)', game, `g${g}-r${r}`, home, away)
        if (r > 1) continue
        for (const side of [home, away]) {
          for (const p of squads.get(side)!) x("INSERT INTO game_availabilities (game_id, player_id, status) VALUES (?, ?, 'available')", game, p)
          x('INSERT INTO game_selections (game_id, team_id, player_ids) VALUES (?, ?, ?)', game, side, JSON.stringify(squads.get(side)))
        }
      }
    }
  }
  return d1
}

describe.each([8, 32])('rows read, at %i clubs (#905)', (clubs) => {
  let d1: Awaited<ReturnType<typeof billedD1>>
  beforeAll(async () => {
    const world = season(clubs)
    for (const who of ['c0-m1', 'c0-m0']) {
      world.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
        await sessionKey(who), who, Date.now() + 3_600_000)
    }
    d1 = await billedD1(world)
  }, 60_000)
  afterAll(() => d1?.dispose())

  it.each([['a member', 'c0-m1'], ['an administrator', 'c0-m0']])('an opening, by %s', async (_, who) => {
    let data!: DataState
    const read = await d1.rowsRead(async () => {
      const res = await app.fetch(
        new Request('http://localhost/api/data?scope=club', { headers: { Authorization: `Bearer ${who}` } }), { DB: d1.db })
      expect(res.status).toBe(200)
      data = await res.json() as DataState
    })
    expect(data.isPartial).toBe(true)
    expect(data.games).toHaveLength(TEAMS * ROUNDS * POULE / 2)
    // About 4,300 at any number of clubs. Raising this is a decision: at 5,000,
    // the day's quota is a thousand openings.
    expect(read).toBeLessThan(5_000)
  })

  it('the phones of a reminder: so many rows each, not each times every member', async () => {
    const phones = clubs * MEMBERS / 4
    let devices!: Map<string, unknown[]>
    const read = await d1.rowsRead(async () => { devices = await tokensByUser(d1.db, 'match') })
    expect(devices.size).toBe(phones)
    expect(read).toBeLessThan(phones * 20)
  })

  it('the phones of one member, for an alert: the same few rows whoever else has one', async () => {
    let devices!: Map<string, unknown[]>
    const read = await d1.rowsRead(async () => { devices = await tokensByUser(d1.db, 'match', ['c0-m4']) })
    expect([...devices.keys()]).toEqual(['c0-m4'])
    expect(read).toBeLessThan(30)
  })
})
