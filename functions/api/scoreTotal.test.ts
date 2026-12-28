// @vitest-environment node
//
// `node:sqlite`, every migration: the total is read through the journée,
// the poule and the division, a join only a real database can check.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

// #801 — a result adds up to the games its division plays. The route reads
// the division through the journée and the poule: a join that a fake would
// record happily whatever its columns, so it runs on every migration here.

async function world(playersPerGame: number, scoreTotal: number | null = null) {
  const d1 = migratedD1()
  addMember(d1.exec, { id: 'ga', firstName: 'Jade', email: 'jade@example.fr', clubId: null, role: 'general_admin' })
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('c1', '', 'Rixheim', 0), ('c2', '', 'Kembs', 0)")
  d1.exec("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  d1.exec("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('phase-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active')")
  d1.exec('INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, score_total) VALUES (?, ?, ?, 1, ?, 0, ?)',
    'd1', 'phase-27-1', 'GE 5', playersPerGame, scoreTotal)
  d1.exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES ('g1', 'd1', 22, '["t1","t2"]', 0)`)
  d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id) VALUES
    ('t1', 'c1', 'phase-27-1', 4, 'g1'), ('t2', 'c2', 'phase-27-1', 1, 'g1')`)
  d1.exec("INSERT INTO match_days (id, group_id, number, date) VALUES ('md1', 'g1', 7, '2026-12-09')")
  d1.exec("INSERT INTO games (id, match_day_id, home_team_id, away_team_id) VALUES ('gm1', 'md1', 't1', 't2')")
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey('token-ga'), 'ga', Date.now() + 3_600_000)
  const post = (homeScore: number | null, awayScore: number | null, extra: object = {}) => app.fetch(new Request('http://localhost/api/games/gm1/score', {
    method: 'POST',
    headers: { Authorization: 'Bearer token-ga', 'Content-Type': 'application/json' },
    body: JSON.stringify({ homeScore, awayScore, ...extra }),
  }), { DB: d1.db })
  const stored = () => d1.rows<{ home_score: number | null; away_score: number | null }>(
    "SELECT home_score, away_score FROM games WHERE id = 'gm1'")[0]
  const forfeit = () => d1.rows<{ forfeit: string | null }>("SELECT forfeit FROM games WHERE id = 'gm1'")[0].forfeit
  const data = async () => (await (await app.fetch(new Request('http://localhost/api/data', {
    headers: { Authorization: 'Bearer token-ga' },
  }), { DB: d1.db })).json() as { games: Record<string, unknown>[]; divisions: Record<string, unknown>[] })
  return { post, stored, forfeit, data }
}

describe('POST /games/:id/score — the total (#801), on a migrated D1', () => {
  it('takes a result that adds up to the division’s games', async () => {
    const w = await world(4)
    expect((await w.post(3, 11)).status).toBe(200)
    expect(w.stored()).toEqual({ home_score: 3, away_score: 11 })
  })

  it('refuses one that does not, and keeps what was there', async () => {
    const w = await world(3)
    expect((await w.post(6, 4)).status).toBe(200)
    const res = await w.post(6, 3)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'score_total', total: 10 })
    expect(w.stored()).toEqual({ home_score: 6, away_score: 4 })
  })

  it('takes a published one as it is, and still refuses it typed', async () => {
    const w = await world(3)
    expect((await w.post(6, 3)).status).toBe(400)
    expect((await w.post(6, 3, { imported: true })).status).toBe(200)
    expect(w.stored()).toEqual({ home_score: 6, away_score: 3 })
  })

  it('fills a blank from a match sheet, and never replaces a result (#865)', async () => {
    const w = await world(4)
    expect((await w.post(8, 6, { onlyIfEmpty: true })).status).toBe(200)
    expect(w.stored()).toEqual({ home_score: 8, away_score: 6 })
    // The same score again is no conflict.
    expect((await w.post(8, 6, { onlyIfEmpty: true })).status).toBe(200)
    const res = await w.post(9, 5, { onlyIfEmpty: true })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'has_score', homeScore: 8, awayScore: 6, scoreImported: true })
    expect(w.stored()).toEqual({ home_score: 8, away_score: 6 })
  })

  it('clears a result', async () => {
    const w = await world(6)
    await w.post(12, 8)
    expect((await w.post(null, null)).status).toBe(200)
    expect(w.stored()).toEqual({ home_score: null, away_score: null })
  })

  it('goes by the division’s own total where its players do not say it (#858)', async () => {
    // A Promotion Honneur of the Bas-Rhin: four a side, eighteen parties.
    const w = await world(4, 18)
    expect((await w.post(10, 8)).status).toBe(200)
    expect(await (await w.post(8, 6)).json()).toEqual({ error: 'score_total', total: 18 })
    expect((await w.data()).divisions[0]).toMatchObject({ playersPerGame: 4, scoreTotal: 18 })
  })
})

// #858 — a forfeit gives the side at fault no point, which 14–0 alone does not say.
describe('POST /games/:id/score — a forfeit', () => {
  it('keeps the side that forfeited, and hands it back', async () => {
    const w = await world(4)
    expect((await w.post(14, 0, { forfeit: 'away' })).status).toBe(200)
    expect(w.forfeit()).toBe('away')
    expect((await w.data()).games[0]).toMatchObject({ homeScore: 14, awayScore: 0, forfeit: 'away' })
  })

  it('or lost by penalty, which goes when the score does', async () => {
    const w = await world(4)
    await w.post(0, 14, { forfeit: 'home', penalty: true })
    expect((await w.data()).games[0]).toMatchObject({ awayScore: 14, forfeit: 'home', penalty: true })
    // A forfeit is not one, and a match played is neither.
    await w.post(0, 14, { forfeit: 'home' })
    expect((await w.data()).games[0]).not.toHaveProperty('penalty')
    await w.post(9, 5, { penalty: true })
    expect((await w.data()).games[0]).not.toHaveProperty('penalty')
  })

  it('only of a side with nothing, against a whole match', async () => {
    const w = await world(4)
    for (const [home, away, side] of [[14, 0, 'home'], [10, 4, 'away'], [14, 0, 'nobody']] as const) {
      expect((await w.post(home, away, { forfeit: side })).status, `${home}-${away} ${side}`).toBe(400)
    }
    expect((await w.post(13, 0, { forfeit: 'away' })).status).toBe(400)
    expect(w.stored()).toEqual({ home_score: null, away_score: null })
  })

  it('goes with the result it was: a score typed over it, or none', async () => {
    const w = await world(4)
    await w.post(14, 0, { forfeit: 'away' })
    await w.post(9, 5)
    expect(w.forfeit()).toBeNull()
    await w.post(0, 14, { forfeit: 'home' })
    await w.post(null, null)
    expect(w.forfeit()).toBeNull()
    expect((await w.data()).games[0]).not.toHaveProperty('forfeit')
  })
})
