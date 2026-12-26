// @vitest-environment node
//
// `node:sqlite`: what is asserted is what a client is SENT, read through the
// `profiles` view and `federation_licences` — a stub would agree with anything.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import type { Player, User } from '../../src/types'

// #870 — personal data is shared inside a club, never across clubs: address,
// phone, birth, licence numbers. The name and the team stay everyone's.

function world() {
  const d1 = migratedD1()
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name) VALUES ('club-a', '1', 'Rixheim')")
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name) VALUES ('club-b', '2', 'Landser')")
  addMember(d1.exec, { id: 'player-a', firstName: 'Ana', email: 'ana@example.fr', clubId: 'club-a' })
  addMember(d1.exec, { id: 'mate-a', firstName: 'Marc', email: 'marc@example.fr', clubId: 'club-a' })
  addMember(d1.exec, { id: 'admin-a', firstName: 'Claire', email: 'claire@example.fr', clubId: 'club-a', role: 'club_admin' })
  addMember(d1.exec, { id: 'player-b', firstName: 'Bob', email: 'bob@example.fr', clubId: 'club-b' })
  addMember(d1.exec, { id: 'g-a', firstName: 'Gilles', email: 'g@example.fr', clubId: 'club-a', personId: 'person-g' })
  addMember(d1.exec, { id: 'g-b', firstName: 'Gilles', email: 'g@example.fr', clubId: 'club-b', personId: 'person-g' })
  addMember(d1.exec, { id: 'loose-1', firstName: 'Lou', email: 'lou@example.fr', clubId: null })
  addMember(d1.exec, { id: 'loose-2', firstName: 'Max', email: 'max@example.fr', clubId: null })
  addMember(d1.exec, { id: 'ga', firstName: 'Jade', email: 'jade@example.fr', clubId: null, role: 'general_admin' })
  d1.exec("UPDATE people SET phone = '0600000000', birth_date = '01/01/1990', birth_place = 'Mulhouse'")
  d1.exec("UPDATE users SET license_number = 'L-' || id")
  d1.exec("INSERT INTO federation_licences (user_id, federation_id, number) SELECT id, 'agr', 'AGR-' || id FROM users")
  return d1
}
type World = ReturnType<typeof world>

async function as(d1: World, userId: string) {
  const token = `token-${userId}`
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey(token), userId, Date.now() + 3_600_000)
  return (path: string, method = 'GET', body?: unknown) =>
    app.fetch(new Request(`http://localhost/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { DB: d1.db })
}

async function dataFor(d1: World, userId: string) {
  const res = await (await as(d1, userId))('/data')
  expect(res.status).toBe(200)
  return (await res.json()) as { players: Player[]; users: User[] }
}

/** Every personal value the payload carries about `id`, from both projections. */
function personal(data: { players: Player[]; users: User[] }, id: string) {
  return [data.players, data.users].flatMap((list) => {
    const m = list.find((x) => x.id === id)
    if (!m) throw new Error(`${id} is missing: the member itself must still be listed`)
    return [m.email, m.phone, m.birthDate, m.birthPlace, m.licenseNumber, ...(m.licences ?? []).map((l) => l.number)]
  }).filter(Boolean)
}

const ALL = 12

describe('GET /api/data — personal data stays in the club (#870)', () => {
  it.each(['player-a', 'admin-a'])('sends %s their club’s, and nothing of another club’s', async (viewer) => {
    const data = await dataFor(world(), viewer)
    expect(personal(data, 'mate-a')).toHaveLength(ALL)
    expect(personal(data, 'player-b')).toEqual([])
  })

  it('still lists the others by name, club and person, in the shape installed apps expect', async () => {
    const data = await dataFor(world(), 'player-a')
    expect(data.players.find((p) => p.id === 'player-b')).toMatchObject({
      firstName: 'Bob', clubId: 'club-b', personId: 'person-player-b',
      phone: '', licenseNumber: '', licences: [],
    })
  })

  it('sends a person their own other profile, but not its club-mates', async () => {
    const data = await dataFor(world(), 'g-a')
    expect(personal(data, 'g-b')).toHaveLength(ALL)
    expect(personal(data, 'player-b')).toEqual([])
  })

  it('does not make a club of the members who have none', async () => {
    const data = await dataFor(world(), 'loose-1')
    expect(personal(data, 'loose-1')).toHaveLength(ALL)
    expect(personal(data, 'loose-2')).toEqual([])
  })

  it('sends a general admin everyone', async () => {
    const data = await dataFor(world(), 'ga')
    expect(personal(data, 'mate-a')).toHaveLength(ALL)
    expect(personal(data, 'player-b')).toHaveLength(ALL)
  })
})

describe('an address already taken (#870)', () => {
  const take = async (viewer: string, email: string) => {
    const d1 = world()
    const res = await (await as(d1, viewer))(`/players/mate-a`, 'PATCH', { email })
    expect(res.status).toBe(409)
    return ((await res.json()) as { message: string }).message
  }
  it('names its owner inside the club only', async () => {
    expect(await take('admin-a', 'ana@example.fr')).toContain('Ana')
    const elsewhere = await take('admin-a', 'bob@example.fr')
    expect(elsewhere).not.toContain('Bob')
    expect(elsewhere).toContain('autre personne')
    expect(await take('ga', 'bob@example.fr')).toContain('Bob')
  })
})

describe('what a club learns by adding someone, or a delegate (#870)', () => {
  it('answers a new profile with the contact details, now one of the club’s', async () => {
    const d1 = world()
    const res = await (await as(d1, 'admin-a'))('/players/player-b/profiles', 'POST', { clubId: 'club-a', licenseNumber: '9' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ contact: { phone: '0600000000', email: 'bob@example.fr' } })
  })

  it('refuses a new profile in a club that is not theirs, and says nothing of the person', async () => {
    const d1 = world()
    const res = await (await as(d1, 'player-a'))('/players/player-b/profiles', 'POST', { clubId: 'club-a' })
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain('bob@')
  })

  it('shows a club admin a delegate from elsewhere without their address; the person sees it', async () => {
    const d1 = world()
    d1.exec("INSERT INTO person_delegates (person_id, delegate_id, created_at) VALUES ('person-mate-a', 'person-player-b', 0)")
    d1.exec("INSERT INTO person_delegates (person_id, delegate_id, created_at) VALUES ('person-mate-a', 'person-player-a', 0)")
    const read = async (viewer: string) =>
      JSON.stringify(await (await (await as(d1, viewer))('/people/person-mate-a/delegations')).json())
    const admin = await read('admin-a')
    expect(admin).toContain('Bob')
    expect(admin).not.toContain('bob@example.fr')
    expect(admin).toContain('ana@example.fr')
    expect(await read('mate-a')).toContain('bob@example.fr')
  })
})
