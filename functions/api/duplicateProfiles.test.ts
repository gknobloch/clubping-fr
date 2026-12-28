// @vitest-environment node
//
// `node:sqlite`: whether a profile was ever used is a question asked of ten
// tables, two of them through JSON arrays — so it runs against the real schema.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

// #733 — Vincent is Rambeau to the FFTT at Rixheim and Rambeaux to the AGR at
// Landser. « Ajouter à un autre club » from Landser left a third Vincent at
// Rixheim, under the FFTT number the first one already held.

const RIXHEIM = 'club-fftt-06680011'
const LANDSER = 'club-agr-680036'

function world() {
  const d1 = migratedD1()
  d1.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES
    ('${RIXHEIM}', '06680011', 'Rixheim PPA', 0), ('${LANDSER}', '', 'ASL Landser', 0)`)
  addMember(d1.exec, { id: 'vincent-rix', firstName: 'Vincent', lastName: 'Rambeau', email: 'v@example.fr', clubId: RIXHEIM })
  d1.exec("UPDATE users SET license_number = '6815464' WHERE id = 'vincent-rix'")
  addMember(d1.exec, { id: 'vincent-lan', firstName: 'Vincent', lastName: 'Rambeaux', clubId: LANDSER })
  addMember(d1.exec, { id: 'ga', firstName: 'Jade', email: 'jade@example.fr', clubId: null, role: 'general_admin' })
  return d1
}

async function as(d1: ReturnType<typeof world>, userId: string) {
  const token = `token-${userId}`
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey(token), userId, Date.now() + 3_600_000)
  return (path: string, method: string, body?: unknown) =>
    app.fetch(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      { DB: d1.db },
    )
}

describe('a licence already held in the receiving club (#733)', () => {
  it('refuses a second Rixheim profile under 6815464, and names the first', async () => {
    const d1 = world()
    const ga = await as(d1, 'ga')
    const res = await ga('/players/vincent-lan/profiles', 'POST', { clubId: RIXHEIM, licenseNumber: '6815464' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'licence_taken', id: 'vincent-rix' })
    expect(d1.rows(`SELECT id FROM users WHERE club_id = '${RIXHEIM}'`)).toEqual([{ id: 'vincent-rix' }])
  })

  it('refuses another federation’s licence held there too', async () => {
    const d1 = world()
    d1.exec("INSERT INTO federation_licences (user_id, federation_id, number) VALUES ('vincent-lan', 'agr', '857907')")
    addMember(d1.exec, { id: 'other', firstName: 'Paul', clubId: RIXHEIM })
    const ga = await as(d1, 'ga')
    const res = await ga('/players/other/profiles', 'POST', { clubId: LANDSER, licences: [{ federationId: 'agr', number: '857907' }] })
    expect(await res.json()).toMatchObject({ error: 'licence_taken', id: 'vincent-lan' })
  })
})

// #852 — a club's own list says a licensee of another club is now theirs.
describe('a licensee who changed club', () => {
  const KEMBS = 'club-fftt-06680140'
  function transferWorld() {
    const d1 = world()
    d1.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('${KEMBS}', '06680140', 'Kembs TT', 0)`)
    for (const id of [KEMBS, LANDSER]) d1.exec(`INSERT INTO club_federations (club_id, federation_id, affiliation_number) VALUES ('${id}', 'agr', '')`)
    addMember(d1.exec, { id: 'kembs-admin', firstName: 'Lou', clubId: KEMBS, role: 'club_admin' })
    return d1
  }
  const users = (d1: ReturnType<typeof world>) => Object.fromEntries(d1.rows<{ id: string; status: string; license_number: string; club_id: string }>(
    'SELECT id, status, license_number, club_id FROM users').map((u) => [u.id, `${u.club_id} ${u.status} ${u.license_number}`.trim()]))
  const body = { id: 'minted', clubId: KEMBS, licenseNumber: '6815464', transfer: 'fftt' }

  it('gets a profile here on the same person, and the one they leave is archived', async () => {
    const d1 = transferWorld()
    const admin = await as(d1, 'kembs-admin')
    expect(await (await admin('/players/vincent-rix/profiles', 'POST', body)).json()).toMatchObject({ ok: true, id: 'minted', effect: 'archived' })
    expect(users(d1)).toMatchObject({ minted: `${KEMBS} active 6815464`, 'vincent-rix': `${RIXHEIM} archived 6815464` })
    expect(d1.rows("SELECT person_id FROM users WHERE id = 'minted'")).toEqual([{ person_id: 'person-vincent-rix' }])
  })

  it('leaves an administrator, or who plays another federation there, their profile without the licence', async () => {
    const d1 = transferWorld()
    d1.exec("UPDATE users SET role = 'club_admin' WHERE id = 'vincent-rix'")
    const admin = await as(d1, 'kembs-admin')
    expect((await admin('/players/vincent-rix/profiles', 'POST', body)).status).toBe(200)
    expect(users(d1)['vincent-rix']).toBe(`${RIXHEIM} active`)
    // The AGR licence goes the other way; the FFTT one Kembs plays under stays.
    d1.exec("INSERT INTO federation_licences (user_id, federation_id, number) VALUES ('minted', 'agr', '351100')")
    const ga = await as(d1, 'ga')
    const res = await ga('/players/minted/profiles', 'POST', { clubId: LANDSER, licences: [{ federationId: 'agr', number: '351100' }], transfer: 'agr' })
    const { id } = await res.json() as { id: string }
    expect(users(d1)).toMatchObject({ minted: `${KEMBS} active 6815464`, [id]: `${LANDSER} active` })
    expect(d1.rows('SELECT user_id, number FROM federation_licences')).toEqual([{ user_id: id, number: '351100' }])
  })

  it('takes up again the profile they had, when they come back', async () => {
    const d1 = transferWorld()
    const admin = await as(d1, 'kembs-admin')
    await admin('/players/vincent-rix/profiles', 'POST', body)
    addMember(d1.exec, { id: 'rix-admin', firstName: 'Zoé', clubId: RIXHEIM, role: 'club_admin' })
    const back = await (await as(d1, 'rix-admin'))('/players/minted/profiles', 'POST', { ...body, id: 'vincent-rix', clubId: RIXHEIM })
    expect(await back.json()).toMatchObject({ ok: true, id: 'vincent-rix', effect: 'archived' })
    expect(users(d1)).toMatchObject({ minted: `${KEMBS} archived 6815464`, 'vincent-rix': `${RIXHEIM} active 6815464` })
  })

  it('touches nobody on a licence they do not hold, a federation the club is not in, or another club’s say', async () => {
    const d1 = transferWorld()
    const before = users(d1)
    const admin = await as(d1, 'kembs-admin')
    expect(await (await admin('/players/vincent-rix/profiles', 'POST', { ...body, licenseNumber: '1' })).json()).toMatchObject({ error: 'not_held' })
    expect((await admin('/players/vincent-rix/profiles', 'POST', { ...body, clubId: LANDSER })).status).toBe(403)
    expect((await (await as(d1, 'ga'))('/players/vincent-rix/profiles', 'POST', { ...body, clubId: LANDSER })).status).toBe(400)
    expect(users(d1)).toEqual(before)
  })
})

describe('deleting a profile nobody used (#733)', () => {
  it('deletes the profile, and its person when it was their only one', async () => {
    const d1 = world()
    const ga = await as(d1, 'ga')
    expect((await ga('/players/vincent-lan', 'DELETE')).status).toBe(200)
    expect(d1.rows("SELECT id FROM users WHERE id = 'vincent-lan'")).toEqual([])
    expect(d1.rows("SELECT id FROM people WHERE id = 'person-vincent-lan'")).toEqual([])
  })

  it('keeps the person when another profile is theirs', async () => {
    const d1 = world()
    addMember(d1.exec, { id: 'vincent-lan-2', firstName: 'Vincent', lastName: 'Rambeaux', clubId: RIXHEIM, personId: 'person-vincent-lan' })
    const ga = await as(d1, 'ga')
    expect((await ga('/players/vincent-lan-2', 'DELETE')).status).toBe(200)
    expect(d1.rows("SELECT id FROM people WHERE id = 'person-vincent-lan'")).toHaveLength(1)
  })

  it('refuses a profile with a past: signed in, in a roster, or answered', async () => {
    const d1 = world()
    const ga = await as(d1, 'ga')
    d1.exec("UPDATE users SET last_seen_at = 1 WHERE id = 'vincent-rix'")
    expect(await (await ga('/players/vincent-rix', 'DELETE')).json()).toMatchObject({ error: 'in_use' })
    d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, player_ids) VALUES ('t', '${LANDSER}', 'p', 1, 'g', '["vincent-lan"]')`)
    expect((await ga('/players/vincent-lan', 'DELETE')).status).toBe(409)
    expect(d1.rows("SELECT id FROM users WHERE id = 'vincent-lan'")).toHaveLength(1)
  })

  it('is the general admin’s alone', async () => {
    const d1 = world()
    addMember(d1.exec, { id: 'ca', firstName: 'Lou', clubId: LANDSER, role: 'club_admin' })
    const ca = await as(d1, 'ca')
    expect((await ca('/players/vincent-lan', 'DELETE')).status).toBe(403)
  })
})
