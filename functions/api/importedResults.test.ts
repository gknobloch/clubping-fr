// @vitest-environment node
//
// `node:sqlite`, every migration: whether a poule's results are published is
// read through joins, and the lock is partly in the upserts themselves.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

// #866 — once a result or a line-up is imported, nobody changes it by hand.
async function world(federation: 'fftt' | 'agr' = 'fftt') {
  const d1 = migratedD1()
  addMember(d1.exec, { id: 'cap', firstName: 'Ana', email: 'ana@example.fr', clubId: 'c1' })
  addMember(d1.exec, { id: 'ga', firstName: 'Jade', email: 'jade@example.fr', clubId: null, role: 'general_admin' })
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('c1', '', 'Rixheim', 0), ('c2', '', 'Kembs', 0)")
  d1.exec("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  d1.exec("INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('phase-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active')")
  d1.exec("INSERT INTO competitions (id, display_name, federation_id) VALUES ('comp', 'Championnat', ?)", federation)
  d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id)
    VALUES ('d1', 'phase-27-1', 'GE 5', 1, 4, 0, 'comp')`)
  d1.exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES ('g1', 'd1', 22, '["t1","t2"]', 0)`)
  d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id) VALUES
    ('t1', 'c1', 'phase-27-1', 4, 'g1', 'cap'), ('t2', 'c2', 'phase-27-1', 1, 'g1', '')`)
  d1.exec("INSERT INTO match_days (id, group_id, number, date) VALUES ('md1', 'g1', 7, '2026-12-09')")
  d1.exec("INSERT INTO games (id, match_day_id, home_team_id, away_team_id) VALUES ('gm1', 'md1', 't1', 't2')")
  for (const id of ['cap', 'ga']) {
    d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
      await sessionKey(`token-${id}`), id, Date.now() + 3_600_000)
  }
  const send = (path: string, body: object, as = 'cap') => app.fetch(new Request(`http://localhost/api${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer token-${as}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), { DB: d1.db })
  return {
    send,
    score: (homeScore: number | null, awayScore: number | null, imported = false, as = 'cap') =>
      send('/games/gm1/score', { homeScore, awayScore, imported }, as),
    lineup: (playerIds: string[], imported = false, as = 'cap', sheetSide?: string) =>
      send('/game-selections/set', { gameId: 'gm1', teamId: 't1', playerIds, imported, sheetSide }, as),
    batch: (playerIds: string[]) =>
      send('/game-selections/batch', { updates: [{ gameId: 'gm1', teamId: 't1', playerIds }] }),
    storedScore: () => d1.rows("SELECT home_score, away_score, score_imported FROM games WHERE id = 'gm1'")[0],
    sheetSide: () => (d1.rows('SELECT sheet_side FROM game_selections')[0] as { sheet_side: string | null }).sheet_side,
    storedLineup: () => d1.rows('SELECT player_ids, imported FROM game_selections')[0],
  }
}

describe('an imported result (#866), on a migrated D1', () => {
  it('refuses a score typed over it and a clearing, a general admin’s included, and gives the one held', async () => {
    const w = await world()
    expect((await w.score(9, 5, true)).status).toBe(200)
    for (const res of [await w.score(8, 6), await w.score(null, null), await w.score(8, 6, false, 'ga')]) {
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'score_imported', homeScore: 9, awayScore: 5, scoreImported: true })
    }
    // The same score is no change, and does not unlock it.
    expect((await w.score(9, 5)).status).toBe(200)
    expect(w.storedScore()).toEqual({ home_score: 9, away_score: 5, score_imported: 1 })
  })

  it('takes over a typed score, and gives way to another import', async () => {
    const w = await world()
    expect((await w.score(8, 6)).status).toBe(200)
    expect((await w.score(7, 7)).status).toBe(200)
    expect((await w.score(9, 5, true)).status).toBe(200)
    expect((await w.score(10, 4, true)).status).toBe(200)
    expect(w.storedScore()).toEqual({ home_score: 10, away_score: 4, score_imported: 1 })
  })

  it('locks an imported forfeit with its score (#858)', async () => {
    const w = await world()
    const post = (body: object) => w.send('/games/gm1/score', { homeScore: 14, awayScore: 0, ...body })
    expect((await post({ forfeit: 'away', imported: true })).status).toBe(200)
    // An older app sends the score alone: no change, and the forfeit stays.
    expect((await post({})).status).toBe(200)
    const res = await w.send('/games/gm1/score', { homeScore: 8, awayScore: 6 })
    expect(await res.json()).toEqual({ error: 'score_imported', homeScore: 14, awayScore: 0, forfeit: 'away', scoreImported: true })
  })

  it('is never locked in a poule whose results nobody publishes', async () => {
    const w = await world('agr')
    expect((await w.score(9, 5, true)).status).toBe(200)
    expect((await w.score(8, 6)).status).toBe(200)
    expect(w.storedScore()).toEqual({ home_score: 8, away_score: 6, score_imported: 0 })
  })
})

describe('an imported line-up (#866), on a migrated D1', () => {
  it('refuses a change by hand, one by one, in a batch, or emptied', async () => {
    const w = await world()
    expect((await w.lineup(['a', 'b'])).status).toBe(200)
    expect((await w.lineup(['a', 'c'], true)).status).toBe(200)
    const res = await w.lineup(['a', 'b'])
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'lineup_imported', playerIds: ['a', 'c'] })
    expect((await w.lineup([], false, 'ga')).status).toBe(409)
    expect((await w.batch(['b'])).status).toBe(409)
    expect((await w.batch([])).status).toBe(409)
    // The same line-up is no change; another order is one (#869).
    expect((await w.lineup(['a', 'c'])).status).toBe(200)
    expect((await w.lineup(['c', 'a'])).status).toBe(409)
    expect(w.storedLineup()).toEqual({ player_ids: '["a","c"]', imported: 1 })
  })

  it('gives way to another import', async () => {
    const w = await world()
    await w.lineup(['a'], true)
    expect((await w.lineup(['b'], true)).status).toBe(200)
    expect(w.storedLineup()).toEqual({ player_ids: '["b"]', imported: 1 })
  })

  it('is never locked in a poule whose sheets nobody publishes', async () => {
    const w = await world('agr')
    await w.lineup(['a'], true)
    expect((await w.lineup(['b'])).status).toBe(200)
    expect(w.storedLineup()).toEqual({ player_ids: '["b"]', imported: 0 })
  })
})

describe('a line-up’s order and letters (#869), on a migrated D1', () => {
  it('are kept, and the letters survive a line-up composed again', async () => {
    const w = await world()
    await w.lineup(['b', 'a'], false, 'cap', 'away')
    expect(w.storedLineup()).toEqual({ player_ids: '["b","a"]', imported: 0 })
    expect(w.sheetSide()).toBe('away')
    await w.lineup(['b', 'c'])
    expect(w.sheetSide()).toBe('away')
    await w.batch(['c'])
    expect(w.sheetSide()).toBe('away')
    await w.lineup(['c'], false, 'cap', 'nord')
    expect(w.sheetSide()).toBe('away')
  })

  it('are the official sheet’s once imported', async () => {
    const w = await world()
    await w.lineup(['a', 'b'], false, 'cap', 'away')
    expect((await w.lineup(['b', 'a'], true, 'cap', 'home')).status).toBe(200)
    const res = await w.lineup(['b', 'a'], false, 'cap', 'away')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'lineup_imported', playerIds: ['b', 'a'], sheetSide: 'home' })
    expect(w.sheetSide()).toBe('home')
  })
})
