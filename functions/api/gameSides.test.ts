// @vitest-environment node
//
// `node:sqlite`, every migration: the swap is decided in the UPDATE itself.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

// A match whose two sides swap: the clubs exchanged their legs (#861).
async function world() {
  const d1 = migratedD1()
  addMember(d1.exec, { id: 'adm', firstName: 'Ana', email: 'ana@example.fr', clubId: 'c2', role: 'club_admin' })
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('c1', '', 'Rixheim', 0), ('c2', '', 'Kembs', 0)")
  d1.exec("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  d1.exec("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('ph', '27', 'Phase 1', 'Phase 1', 'active')")
  d1.exec("INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived) VALUES ('d1', 'ph', 'GE 5', 1, 4, 0)")
  d1.exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES ('g1', 'd1', 1, '["t1","t2"]', 0)`)
  d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id) VALUES
    ('t1', 'c1', 'ph', 4, 'g1', ''), ('t2', 'c2', 'ph', 1, 'g1', '')`)
  d1.exec("INSERT INTO match_days (id, group_id, number, date) VALUES ('md1', 'g1', 7, '2026-12-09')")
  d1.exec("INSERT INTO games (id, match_day_id, home_team_id, away_team_id, home_score, away_score) VALUES ('gm1', 'md1', 't1', 't2', 9, 5)")
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey('token-adm'), 'adm', Date.now() + 3_600_000)
  const patch = (body: object) => app.fetch(new Request('http://localhost/api/games/gm1', {
    method: 'PATCH',
    headers: { Authorization: 'Bearer token-adm', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), { DB: d1.db })
  return { exec: d1.exec, rows: d1.rows, patch, stored: () => d1.rows("SELECT home_team_id, home_score, away_score, source FROM games WHERE id = 'gm1'")[0] as { source: unknown } }
}

describe('PATCH /games/:id — swapping the sides', () => {
  it('carries the result with its teams, once, for either club’s administrator', async () => {
    const w = await world()
    const before = w.stored().source
    const swapped = { home_team_id: 't2', home_score: 5, away_score: 9, source: before }
    expect((await w.patch({ homeTeamId: 't2', awayTeamId: 't1' })).status).toBe(200)
    expect(w.stored()).toEqual(swapped)
    // Sent again, nothing is left to swap.
    await w.patch({ homeTeamId: 't2', awayTeamId: 't1' })
    expect(w.stored()).toEqual(swapped)
  })

  it('carries a forfeit with the team that gave it (#858)', async () => {
    const w = await world()
    w.exec("UPDATE games SET home_score = 14, away_score = 0, forfeit = 'away'")
    await w.patch({ homeTeamId: 't2', awayTeamId: 't1' })
    await w.patch({ homeTeamId: 't2', awayTeamId: 't1' })
    expect(w.rows('SELECT home_score, away_score, forfeit FROM games')).toEqual([{ home_score: 0, away_score: 14, forfeit: 'home' }])
  })
})
