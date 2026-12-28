// @vitest-environment node
//
// `node:sqlite`, every migration: `POST /groups/:id/published-games` (#840)
// reads the poule, its division, its competition and its teams — joins only a
// real database can check.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

// FCJ Bootzheim 4's poule: its calendar was imported for that team alone
// (#287), so Kembs 1 – Illzach 2 is not in it. Rixheim 4's captain imports
// the poule's results, and the rencontre with them.
async function world(federation: 'fftt' | 'agr' = 'fftt', organizationId: string | null = null) {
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
  // t3 is in the poule's composition only; t4 in another poule.
  d1.exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES
    ('g1', 'd1', 22, '["t1","t2","t3"]', 0), ('g2', 'd1', 23, '["t4"]', 0)`)
  d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id, default_day) VALUES
    ('t1', 'c1', 'phase-27-1', 4, 'g1', 'cap-rix', ''), ('t2', 'c2', 'phase-27-1', 1, 'g1', '', 'Vendredi'),
    ('t3', 'c3', 'phase-27-1', 2, '', '', ''), ('t4', 'c4', 'phase-27-1', 1, 'g2', 'cap-other', '')`)
  d1.exec("INSERT INTO match_days (id, group_id, number, date) VALUES ('md1', 'g1', 1, '2026-09-20')")
  d1.exec("INSERT INTO games (id, match_day_id, home_team_id, away_team_id, date) VALUES ('gm1', 'md1', 't1', 't2', '2026-09-20')")
  for (const id of ['cap-rix', 'cap-other', 'mate']) {
    d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
      await sessionKey(`token-${id}`), id, Date.now() + 3_600_000)
  }
  const post = (as: string, games: unknown[], groupId = 'g1') =>
    app.fetch(new Request(`http://localhost/api/groups/${groupId}/published-games`, {
      method: 'POST',
      headers: { Authorization: `Bearer token-${as}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ games }),
    }), { DB: d1.db })
  const games = () => d1.rows<{ id: string; match_day_id: string; home_team_id: string; date: string | null; game_id: string | null; source: string | null; home_score: number | null; away_score: number | null }>(
    'SELECT id, match_day_id, home_team_id, date, game_id, source, home_score, away_score FROM games ORDER BY id')
  const matchDays = () => d1.rows<{ id: string; number: number; date: string }>('SELECT id, number, date FROM match_days ORDER BY number')
  const forfeits = () => d1.rows<{ id: string; forfeit: string; penalty: number }>('SELECT id, forfeit, penalty FROM games WHERE forfeit IS NOT NULL')
  return { post, games, matchDays, forfeits }
}

const kembsIllzach = { round: 1, homeTeamId: 't2', awayTeamId: 't3', date: '2026-09-20', sourceGameId: '6490009', score: { home: 9, away: 5 } }

describe('POST /groups/:id/published-games (#840), on a migrated D1', () => {
  it('lets a captain of the poule add a rencontre it lacks, with its score, on its journée', async () => {
    const w = await world()
    const res = await w.post('cap-rix', [kembsIllzach])
    expect(res.status).toBe(200)
    const body = await res.json() as { games: { id: string; homeScore: number }[] }
    expect(body.games).toEqual([expect.objectContaining({ id: 'game-md1-t2-t3', matchDayId: 'md1', homeScore: 9, awayScore: 5, gameId: '6490009' })])
    // Moved back to Kembs 1's Friday, as an FFTT import does (#287).
    expect(w.games().find((g) => g.id === 'game-md1-t2-t3')).toEqual({
      id: 'game-md1-t2-t3', match_day_id: 'md1', home_team_id: 't2', date: '2026-09-18', game_id: '6490009',
      source: 'fftt', home_score: 9, away_score: 5,
    })
  })

  it('creates the journée the poule lacks, and is idempotent', async () => {
    const w = await world()
    const item = { ...kembsIllzach, round: 2, date: '2026-10-04' }
    expect((await w.post('cap-rix', [item])).status).toBe(200)
    expect((await w.post('cap-rix', [item, { ...item, homeTeamId: 't3', awayTeamId: 't2' }])).status).toBe(200)
    expect(w.matchDays()).toEqual([{ id: 'md1', number: 1, date: '2026-09-20' }, { id: 'md-g1-r2', number: 2, date: '2026-10-02' }])
    expect(w.games().filter((g) => g.match_day_id === 'md-g1-r2')).toHaveLength(1)
  })

  it("reads a date printed in the wrong year in the poule's season", async () => {
    const w = await world()
    expect((await w.post('cap-rix', [{ ...kembsIllzach, round: 2, date: '2026-05-22' }])).status).toBe(200)
    // 22 May 2027 is a Saturday; Kembs 1 hosts on Fridays.
    expect(w.matchDays()).toContainEqual({ id: 'md-g1-r2', number: 2, date: '2027-05-21' })
  })

  it('leaves a rencontre we hold alone, either way round', async () => {
    const w = await world()
    const res = await w.post('cap-rix', [{ ...kembsIllzach, homeTeamId: 't2', awayTeamId: 't1' }])
    expect(await res.json()).toMatchObject({ games: [] })
    expect(w.games()).toHaveLength(1)
  })

  it('takes a score as published, its total short of the division’s included, or none', async () => {
    const w = await world()
    expect((await w.post('cap-rix', [{ ...kembsIllzach, score: { home: 6, away: 3 } }])).status).toBe(200)
    expect(w.games().find((g) => g.id === 'game-md1-t2-t3')?.home_score).toBe(6)
    const none = await world()
    expect((await none.post('cap-rix', [{ ...kembsIllzach, score: null }])).status).toBe(200)
    expect(none.games().find((g) => g.id === 'game-md1-t2-t3')?.home_score).toBeNull()
  })

  it('refuses a team outside the poule, and a journée to create without a date', async () => {
    const w = await world()
    expect((await w.post('cap-rix', [{ ...kembsIllzach, awayTeamId: 't4' }])).status).toBe(400)
    expect((await w.post('cap-rix', [{ ...kembsIllzach, round: 3, date: null, sourceGameId: null }])).status).toBe(400)
    expect(w.games()).toHaveLength(1)
  })

  it('not a member who runs no team of it, nor a captain of another poule', async () => {
    const w = await world()
    expect((await w.post('mate', [kembsIllzach])).status).toBe(403)
    expect((await w.post('cap-other', [kembsIllzach])).status).toBe(403)
    expect(w.games()).toHaveLength(1)
  })

  it('only where the poule’s results are published: the AGR’s two départements, not elsewhere (#831, #858)', async () => {
    expect((await (await world('agr', 'agr-68')).post('cap-rix', [kembsIllzach])).status).toBe(200)
    expect((await (await world('agr', 'agr-67')).post('cap-rix', [kembsIllzach])).status).toBe(200)
    const elsewhere = await world('agr', null)
    expect((await elsewhere.post('cap-rix', [kembsIllzach])).status).toBe(403)
    expect(elsewhere.games()).toHaveLength(1)
  })

  it('keeps a forfeit, and refuses one its score contradicts (#858)', async () => {
    const w = await world('agr', 'agr-67')
    const res = await w.post('cap-rix', [{ ...kembsIllzach, score: { home: 14, away: 0, forfeit: 'away', penalty: true } }])
    expect(await res.json()).toMatchObject({ games: [{ homeScore: 14, awayScore: 0, forfeit: 'away', penalty: true }] })
    expect(w.forfeits()).toEqual([{ id: 'game-md1-t2-t3', forfeit: 'away', penalty: 1 }])
    expect((await w.post('cap-rix', [{ ...kembsIllzach, score: { home: 9, away: 5, forfeit: 'away' } }])).status).toBe(400)
  })
})
