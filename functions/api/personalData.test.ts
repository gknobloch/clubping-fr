// @vitest-environment node
//
// `node:sqlite`: what is asserted is what a client is SENT, read through the
// `profiles` view and `federation_licences` — a stub would agree with anything.
import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import type { Club, Player, Team, User } from '../../src/types'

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

describe('GET /api/data — a club’s channels and WhatsApp links (#870)', () => {
  const links = async (viewer: string) => {
    const d1 = world()
    for (const club of ['club-a', 'club-b']) {
      d1.exec(`INSERT INTO club_channels (id, club_id, type, link, sort_order) VALUES ('ch-${club}', '${club}', 'whatsapp', 'https://chat/${club}', 0)`)
      d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, whatsapp_link, player_ids)
        VALUES ('t-${club}', '${club}', 'ph', 1, 'g', 'https://team/${club}', '[]')`)
    }
    const data = (await (await (await as(d1, viewer))('/data')).json()) as { clubs: Club[]; teams: Team[] }
    expect(data.teams).toHaveLength(2)
    return [...data.clubs.flatMap((c) => c.channels.map((ch) => ch.link)), ...data.teams.flatMap((t) => t.whatsappLink ?? [])]
  }
  it('go to its own members, and to a general admin', async () => {
    expect(await links('player-a')).toEqual(['https://chat/club-a', 'https://team/club-a'])
    expect(await links('loose-1')).toEqual([])
    expect(await links('ga')).toHaveLength(4)
  })
})

describe('whom a list names in other clubs (#870)', () => {
  const ask = async (viewer: string, licences: unknown, federationId = 'fftt', club = 'club-a') =>
    (await as(world(), viewer))(`/clubs/${club}/licence-holders`, 'POST', { federationId, licences })

  it('says who holds a number the list carries, and of the rest only the federation', async () => {
    const res = await ask('admin-a', [{ licence: 'L-player-b', firstName: 'Robert', lastName: 'X' }])
    expect(await res.json()).toEqual({ holders: [{
      id: 'player-b', licences: [{ federationId: 'fftt', number: 'L-player-b' }, { federationId: 'agr', number: null }],
    }] })
  })

  it('knows somebody by their name without telling their number, and names nobody else', async () => {
    const d1 = world()
    const [{ last_name }] = d1.rows<{ last_name: string }>("SELECT last_name FROM profiles WHERE id = 'player-b'")
    const res = await (await as(d1, 'admin-a'))('/clubs/club-a/licence-holders', 'POST',
      { federationId: 'fftt', licences: [{ licence: '777', firstName: 'Bob', lastName: last_name }, { licence: 'L-mate-a' }, null] })
    const text = await res.text()
    expect(JSON.parse(text).holders.map((h: { id: string }) => h.id)).toEqual(['player-b'])
    expect(text).not.toContain('L-player-b')
  })

  it('answers the club’s own administrator only', async () => {
    expect((await ask('player-a', [])).status).toBe(403)
    expect((await ask('admin-a', [], 'fftt', 'club-b')).status).toBe(403)
    expect((await ask('admin-a', 'all')).status).toBe(400)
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

  it('takes in the club’s own licensees only: a licence, in a federation it plays', async () => {
    const d1 = world()
    const admin = await as(d1, 'admin-a')
    for (const body of [{}, { licenseNumber: ' ' }, { licences: [{ federationId: 'agr', number: '9' }] }]) {
      const res = await admin('/players/player-b/profiles', 'POST', { clubId: 'club-a', ...body })
      expect(res.status).toBe(409)
      const text = await res.text()
      expect(text).toContain('licence_required')
      expect(text).not.toContain('bob@')
    }
    expect((await (await as(d1, 'ga'))('/players/player-b/profiles', 'POST', { clubId: 'club-a' })).status).toBe(200)
  })

  it('answers a transfer with the contact details, and what became of them over there', async () => {
    const res = await (await as(world(), 'admin-a'))('/players/player-b/profiles', 'POST',
      { clubId: 'club-a', licenseNumber: 'L-player-b', transfer: 'fftt' })
    expect(await res.json()).toMatchObject({ effect: 'archived', contact: { email: 'bob@example.fr' } })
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
