// @vitest-environment node
//
// `node:sqlite`, every migration: how a query is answered is a fact about the
// schema it meets, so it is asked of the real one.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

// #880 — D1 bills every row a query READS, not the ones it returns, and the
// free quota is a daily one: past it, the database stops answering everybody.
// A lookup without an index gives the right answer and costs the whole table,
// which no other test can see.

type D1 = ReturnType<typeof migratedD1>
const plan = (d1: D1, sql: string, ...params: unknown[]) =>
  d1.rows<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params).map((r) => r.detail)

/** The same database, keeping the SQL a route sends it. */
function recording(d1: D1) {
  const sent: string[] = []
  const db = { ...d1.db, prepare: (sql: string) => { sent.push(sql); return d1.db.prepare(sql) } } as unknown as D1Database
  return { db, sent }
}

function world() {
  const d1 = migratedD1()
  d1.exec(`INSERT INTO phases (id, season_id, name, display_name, status) VALUES
    ('now', 's', 'Phase 1', 'Phase 1', 'active'), ('before', 's', 'Phase 2', 'Phase 2', 'archived')`)
  addMember(d1.exec, { id: 'cap', firstName: 'Camille', clubId: 'club-a' })
  addMember(d1.exec, { id: 'plain', firstName: 'Paul', clubId: 'club-a' })
  const team = (id: string, phase: string, number: number, captain: string, archived = 0) =>
    d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id, is_archived)
             VALUES (?, 'club-a', ?, ?, 'g', ?, ?)`, id, phase, number, captain, archived)
  team('t1', 'now', 5, 'cap')
  team('t2', 'now', 2, 'cap')
  team('t3', 'before', 7, 'cap')
  team('t4', 'now', 8, 'cap', 1)
  team('t5', 'now', 1, '')
  return d1
}

describe('lookups use an index (#880)', () => {
  it.each([
    ['teams', 'group_id'], ['teams', 'club_id'], ['teams', 'phase_id'],
    ['games', 'match_day_id'], ['games', 'home_team_id'], ['games', 'away_team_id'],
    ['match_days', 'group_id'], ['groups', 'division_id'], ['divisions', 'phase_id'],
    ['users', 'club_id'], ['error_reports', 'key'],
  ])('%s by %s', (table, column) => {
    const steps = plan(migratedD1(), `SELECT * FROM ${table} WHERE ${column} = ?`, 'x')
    expect(steps).toEqual([expect.stringMatching(new RegExp(`^SEARCH ${table} USING INDEX`))])
  })
})

describe('the preview picker (#345, #880)', () => {
  it('reads the teams once, not once per member', async () => {
    const d1 = world()
    const { db, sent } = recording(d1)
    const res = await app.fetch(new Request('http://localhost/api/auth/dev/users'), { DB: db, DEV_LOGIN_ENABLED: 'open' })
    expect(res.status).toBe(200)

    const sql = sent.find((s) => s.includes('captain_team_numbers'))!
    expect(plan(d1, sql).join('\n')).not.toContain('CORRELATED')
  })

  it('names the teams captained in the active phase, and nobody else’s', async () => {
    const res = await app.fetch(new Request('http://localhost/api/auth/dev/users'), { DB: world().db, DEV_LOGIN_ENABLED: 'open' })
    const { users } = await res.json() as { users: Array<{ id: string; captainOf?: number[] }> }
    expect(users.map((u) => u.id).sort()).toEqual(['cap', 'plain'])
    expect(users.find((u) => u.id === 'cap')?.captainOf).toEqual([2, 5])
    expect(users.find((u) => u.id === 'plain')).not.toHaveProperty('captainOf')
  })
})

describe('GET /data', () => {
  it('looks for photos from the photos, never by scanning the members', async () => {
    const d1 = world()
    d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
      await sessionKey('t'), 'cap', Date.now() + 3_600_000)
    const { db, sent } = recording(d1)
    const res = await app.fetch(
      new Request('http://localhost/api/data', { headers: { Authorization: 'Bearer t' } }), { DB: db })
    expect(res.status).toBe(200)

    const steps = plan(d1, sent.find((s) => s.includes('user_avatars'))!)
    expect(steps.filter((s) => s.startsWith('SCAN'))).toEqual(['SCAN a'])
  })
})
