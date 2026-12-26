// @vitest-environment node
//
// `node:sqlite`, every migration: who may write a poule's other fixtures is
// read through the journée, the poule, its division, its competition and the
// poule's teams — joins only a real database can check.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

// #806 — a poule's standings are computed from every fixture's score, so a
// captain of an FFTT poule may import the results of its other fixtures:
// Rixheim 4's captain writes Kembs 1 – Illzach 2. Not from another poule; at
// the AGR, only where a département publishes its results (#831, #858).
async function world(federation: 'fftt' | 'agr', organizationId: string | null = null) {
  const d1 = migratedD1()
  for (const [id, club] of [['cap-rix', 'c1'], ['cap-other', 'c4'], ['mate', 'c1']] as const) {
    addMember(d1.exec, { id, firstName: id, email: `${id}@example.fr`, clubId: club })
  }
  d1.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES
    ('c1', '', 'Rixheim', 0), ('c2', '', 'Kembs', 0), ('c3', '', 'Illzach', 0), ('c4', '', 'Habsheim', 0)`)
  d1.exec("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  d1.exec("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('phase-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active')")
  d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('comp', 'Championnat', ?)", federation)
  d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id, organization_id)
    VALUES ('d1', 'phase-27-1', 'GE 5', 1, 4, 0, 'comp', ?)`, organizationId)
  d1.exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES
    ('g1', 'd1', 22, '["t1","t2","t3"]', 0), ('g2', 'd1', 23, '["t4"]', 0)`)
  d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id) VALUES
    ('t1', 'c1', 'phase-27-1', 4, 'g1', 'cap-rix'), ('t2', 'c2', 'phase-27-1', 1, 'g1', ''),
    ('t3', 'c3', 'phase-27-1', 2, 'g1', ''), ('t4', 'c4', 'phase-27-1', 1, 'g2', 'cap-other')`)
  d1.exec("INSERT INTO match_days (id, group_id, number, date) VALUES ('md1', 'g1', 7, '2026-12-09')")
  d1.exec("INSERT INTO games (id, match_day_id, home_team_id, away_team_id) VALUES ('gm1', 'md1', 't2', 't3')")
  for (const id of ['cap-rix', 'cap-other', 'mate']) {
    d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
      await sessionKey(`token-${id}`), id, Date.now() + 3_600_000)
  }
  const post = (as: string) => app.fetch(new Request('http://localhost/api/games/gm1/score', {
    method: 'POST',
    headers: { Authorization: `Bearer token-${as}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ homeScore: 9, awayScore: 5 }),
  }), { DB: d1.db })
  const stored = () => d1.rows<{ home_score: number | null }>("SELECT home_score FROM games WHERE id = 'gm1'")[0].home_score
  return { post, stored }
}

describe('POST /games/:id/score — a poule’s other fixtures (#806), on a migrated D1', () => {
  it('lets a captain of the FFTT poule write them', async () => {
    const w = await world('fftt')
    expect((await w.post('cap-rix')).status).toBe(200)
    expect(w.stored()).toBe(9)
  })

  it('not a member who runs no team of it, nor a captain of another poule', async () => {
    const w = await world('fftt')
    expect((await w.post('mate')).status).toBe(403)
    expect((await w.post('cap-other')).status).toBe(403)
    expect(w.stored()).toBeNull()
  })

  it('lets a captain of an AGR poule write them, in either département: its results are published (#831, #858)', async () => {
    for (const org of ['agr-68', 'agr-67']) {
      const w = await world('agr', org)
      expect((await w.post('cap-rix')).status).toBe(200)
      expect(w.stored()).toBe(9)
    }
  })

  it('not in an AGR poule of no organisation: there a result is its own clubs’ to type', async () => {
    const w = await world('agr', null)
    expect((await w.post('cap-rix')).status).toBe(403)
    expect(w.stored()).toBeNull()
  })
})
