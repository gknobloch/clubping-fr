// @vitest-environment node
//
// #877 — an administrator of a club's FFTT side has no business with its AGR
// side. Judged through the phase of what is written, so on the real schema: a
// join against the wrong column would let them in, or keep everybody out.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

const CLUB = 'club-fftt-06680901'

async function world() {
  const d1 = migratedD1()
  const { exec } = d1
  exec("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  exec(`INSERT INTO phases (id, season_id, name, display_name, status, federation_id) VALUES
    ('phase-27-1', '27', 'Phase 1', 'x', 'active', 'fftt'), ('phase-agr-27-1', '27', 'Phase 1', 'x', 'active', 'agr')`)
  exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES
    ('${CLUB}', '06680901', 'Valmont TT', 0), ('club-agr-680902', '', 'Beauval', 0)`)
  exec(`INSERT INTO club_federations (club_id, federation_id, affiliation_number) VALUES
    ('${CLUB}', 'agr', '680901'), ('club-agr-680902', 'agr', '680902')`)
  exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived) VALUES
    ('d-f', 'phase-27-1', 'GE 4', 1, 4, 0), ('d-a', 'phase-agr-27-1', 'Honneur', 1, 4, 0)`)
  exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES
    ('g-f', 'd-f', 1, '["t-f","o-f"]', 0), ('g-a', 'd-a', 1, '["t-a","o-a"]', 0)`)
  exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, captain_id) VALUES
    ('t-f', '${CLUB}', 'phase-27-1', 1, 'g-f', ''), ('o-f', 'club-agr-680902', 'phase-27-1', 1, 'g-f', ''),
    ('t-a', '${CLUB}', 'phase-agr-27-1', 1, 'g-a', 'hugo'), ('o-a', 'club-agr-680902', 'phase-agr-27-1', 1, 'g-a', '')`)
  exec("INSERT INTO match_days (id, group_id, number, date) VALUES ('m-f', 'g-f', 1, '2026-10-02'), ('m-a', 'g-a', 1, '2026-10-02')")
  exec(`INSERT INTO games (id, match_day_id, home_team_id, away_team_id) VALUES
    ('x-f', 'm-f', 't-f', 'o-f'), ('x-a', 'm-a', 't-a', 'o-a')`)

  addMember(exec, { id: 'ga', firstName: 'Jade', role: 'general_admin' })
  for (const [id, scope, licence] of [
    ['fiona', '["fftt"]', '681'], ['ariel', '["agr"]', null], ['wanda', null, null], ['hugo', null, null],
  ] as const) {
    addMember(exec, { id, firstName: id, clubId: CLUB, role: id === 'hugo' ? 'player' : 'club_admin' })
    exec('UPDATE users SET admin_federations = ?, license_number = ? WHERE id = ?', scope, licence, id)
  }
  // Hugo captains the AGR team, and has only that licence.
  exec("INSERT INTO federation_licences (user_id, federation_id, number) VALUES ('hugo', 'agr', '857')")
  for (const id of ['ga', 'fiona', 'ariel', 'wanda', 'hugo']) {
    exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)', await sessionKey(`token-${id}`), id, Date.now() + 3_600_000)
  }
  const call = async (as: string, method: string, path: string, body?: unknown) => {
    const res = await app.fetch(new Request(`http://localhost/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer token-${as}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { DB: d1.db })
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const scopeOf = (id: string) => d1.rows<{ role: string; s: string | null }>('SELECT role, admin_federations AS s FROM users WHERE id = ?', id)[0]
  return { ...d1, call, scopeOf }
}

describe('an administrator of one federation (#877)', () => {
  // The two sides of one club, the same requests: each is let in on their own.
  const requests = (side: 'f' | 'a') => [
    ['PATCH', `/teams/t-${side}`, { color: '#112233' }],
    ['PATCH', `/games/x-${side}`, { date: '2026-10-05' }],
    ['POST', `/games/x-${side}/score`, { homeScore: 8, awayScore: 6 }],
    ['POST', '/match-days', { id: `m2-${side}`, groupId: `g-${side}`, number: 2, date: '2026-10-09' }],
    ['POST', '/teams/batch', { updates: [{ id: `t-${side}`, playerIds: ['hugo'] }] }],
    ['DELETE', `/teams/t-${side}`, undefined],
  ] as const

  it('writes on its side of the club, and not on the other', async () => {
    for (const [who, own, other] of [['fiona', 'f', 'a'], ['ariel', 'a', 'f']] as const) {
      const w = await world()
      for (const [method, path, body] of requests(other)) {
        expect([who, method, path, (await w.call(who, method, path, body)).status]).toEqual([who, method, path, 403])
      }
      for (const [method, path, body] of requests(own)) {
        expect([who, method, path, (await w.call(who, method, path, body)).status]).toEqual([who, method, path, 200])
      }
      expect(w.rows('SELECT id FROM teams WHERE club_id = ?', CLUB)).toEqual([{ id: `t-${other}` }])
    }
  })

  it('stays captain of their own team in the other one', async () => {
    const w = await world()
    w.exec("UPDATE teams SET captain_id = 'fiona' WHERE id = 't-a'")
    expect((await w.call('fiona', 'POST', '/games/x-a/score', { homeScore: 8, awayScore: 6 })).status).toBe(200)
    expect((await w.call('fiona', 'PATCH', '/teams/t-a', { groupId: 'g-f' })).status).toBe(403)
  })

  it('writes the licence of their federation, and only their own licensees', async () => {
    const w = await world()
    // Hugo is the AGR's: not Fiona's to correct.
    expect((await w.call('fiona', 'PATCH', '/players/hugo', { phone: '0102030405' })).status).toBe(403)
    expect((await w.call('ariel', 'PATCH', '/players/hugo', { phone: '0102030405' })).status).toBe(200)
    w.exec("UPDATE users SET license_number = '682' WHERE id = 'hugo'")
    const held = { licenseNumber: '682', licences: [{ federationId: 'agr', number: '857' }] }
    // The form sends every licence: only the one that moves is judged.
    expect((await w.call('fiona', 'PATCH', '/players/hugo', { ...held, licenseNumber: '683' })).status).toBe(200)
    expect((await w.call('fiona', 'PATCH', '/players/hugo', { licenseNumber: '683', licences: [] })).status).toBe(403)
    // Archiving him would take him from the AGR too.
    expect((await w.call('fiona', 'PATCH', '/players/hugo', { status: 'archived' })).status).toBe(403)
    expect((await w.call('wanda', 'PATCH', '/players/hugo', { status: 'archived' })).status).toBe(200)
  })

  it('takes in a member the other side alone knew, with the licence of theirs', async () => {
    for (const licenceFirst of [true, false]) {
      const w = await world()
      const licence = () => w.call('fiona', 'PATCH', '/players/hugo', { licenseNumber: '683' })
      // An import sends these without waiting: either may land first.
      const values = async () => [
        await w.call('fiona', 'POST', '/player-phase-points/batch', { updates: [{ phaseId: 'phase-27-1', playerId: 'hugo', points: '812' }] }),
        await w.call('fiona', 'POST', '/player-season-categories/batch', { updates: [{ seasonId: '27', playerId: 'hugo', category: 'S' }] }),
      ]
      const results = licenceFirst ? [await licence(), ...await values()] : [...await values(), await licence()]
      expect(results.map((r) => r.status)).toEqual([200, 200, 200])
      expect(w.rows('SELECT license_number AS n FROM users WHERE id = ?', 'hugo')).toEqual([{ n: '683' }])
      expect(w.rows('SELECT number FROM federation_licences WHERE user_id = ?', 'hugo')).toEqual([{ number: '857' }])
    }
    const w = await world()
    // The other way round; and never the licence or the points of a side not theirs.
    expect((await w.call('ariel', 'PATCH', '/players/fiona', { licenseNumber: '9' })).status).toBe(403)
    expect((await w.call('ariel', 'POST', '/player-phase-points/batch', { updates: [{ phaseId: 'phase-27-1', playerId: 'fiona', points: '9' }] })).status).toBe(403)
    expect((await w.call('ariel', 'POST', '/player-season-categories/batch', { updates: [{ seasonId: '27', playerId: 'fiona', category: 'S' }] })).status).toBe(403)
    // By hand, the form sends both numbers: the other side's as it was.
    const form = { licenseNumber: '681', licences: [{ federationId: 'agr', number: '858' }] }
    expect((await w.call('ariel', 'PATCH', '/players/fiona', { ...form, licenseNumber: '682' })).status).toBe(403)
    expect((await w.call('ariel', 'PATCH', '/players/fiona', form)).status).toBe(200)
  })

  it('still runs what belongs to the club', async () => {
    const w = await world()
    expect((await w.call('fiona', 'PATCH', `/clubs/${CLUB}`, { displayName: 'Valmont' })).status).toBe(200)
    expect((await w.call('fiona', 'PUT', `/clubs/${CLUB}/affiliations/agr`, { affiliationNumber: '680999' })).status).toBe(403)
    expect((await w.call('fiona', 'DELETE', `/clubs/${CLUB}/affiliations/agr`)).status).toBe(403)
    expect(w.rows('SELECT affiliation_number FROM club_federations WHERE club_id = ?', CLUB)).toEqual([{ affiliation_number: '680901' }])
  })
})

describe('appointing for one federation (#877)', () => {
  const admins = `/clubs/${CLUB}/admins`

  it('gives the side asked for, to whoever runs it', async () => {
    const w = await world()
    expect((await w.call('fiona', 'POST', admins, { userId: 'hugo', federationId: 'agr' })).status).toBe(403)
    expect((await w.call('fiona', 'POST', admins, { userId: 'hugo', federationId: 'fftt' })).status).toBe(200)
    expect(w.scopeOf('hugo')).toEqual({ role: 'club_admin', s: '["fftt"]' })
    // The other side too, and the scope is no longer written down.
    expect((await w.call('ariel', 'POST', admins, { userId: 'hugo', federationId: 'agr' })).status).toBe(200)
    expect(w.scopeOf('hugo')).toEqual({ role: 'club_admin', s: null })
    expect((await w.call('ga', 'POST', admins, { userId: 'hugo', federationId: 'nope' })).status).toBe(400)
  })

  it('named without a federation, as an older app does, it is the caller’s own', async () => {
    const w = await world()
    expect((await w.call('fiona', 'POST', admins, { userId: 'hugo' })).status).toBe(200)
    expect(w.scopeOf('hugo').s).toBe('["fftt"]')
  })

  it('takes one side away, then the role with the last of them', async () => {
    const w = await world()
    expect((await w.call('fiona', 'DELETE', `${admins}/wanda?federation=agr`)).status).toBe(403)
    expect((await w.call('ariel', 'DELETE', `${admins}/wanda?federation=agr`)).status).toBe(200)
    expect(w.scopeOf('wanda')).toEqual({ role: 'club_admin', s: '["fftt"]' })
    expect((await w.call('fiona', 'DELETE', `${admins}/wanda?federation=fftt`)).status).toBe(200)
    expect(w.scopeOf('wanda')).toEqual({ role: 'player', s: null })
  })

  it('says each one’s scope with the club', async () => {
    const w = await world()
    const { users } = (await w.call('fiona', 'GET', '/data')).body as { users: Array<{ id: string; adminFederations?: string[] }> }
    expect(users.find((u) => u.id === 'fiona')?.adminFederations).toEqual(['fftt'])
    expect(users.find((u) => u.id === 'wanda')).not.toHaveProperty('adminFederations')
    expect((await w.call('fiona', 'GET', '/auth/me')).body.user.adminFederations).toEqual(['fftt'])
  })

  it('two records merged give nobody the other’s side', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-fftt-06680902', '06680902', 'Beauval TT', 0)")
    addMember(w.exec, { id: 'paul', firstName: 'Paul', clubId: 'club-fftt-06680902', role: 'club_admin' })
    addMember(w.exec, { id: 'lea', firstName: 'Léa', clubId: 'club-agr-680902', role: 'club_admin' })
    w.exec("DELETE FROM teams WHERE club_id = 'club-agr-680902'")
    expect((await w.call('ga', 'POST', '/clubs/club-agr-680902/merge-into', { targetId: 'club-fftt-06680902' })).status).toBe(200)
    expect([w.scopeOf('paul').s, w.scopeOf('lea').s]).toEqual(['["fftt"]', '["agr"]'])
  })
})
