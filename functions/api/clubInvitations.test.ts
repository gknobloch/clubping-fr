// @vitest-environment node
//
// `node:sqlite`: accepting an invitation writes a club, its affiliations, its
// hall, a person and a profile in one batch — whether they land together, once,
// and in the right tables is a question for the real schema.
import { describe, expect, it, vi } from 'vitest'
import { app } from './[[path]]'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import { AGR_PLAYERS, AGR_PLAYERS_STEP } from '../../src/lib/__fixtures__/agrDirectory'

const FFTT = { clubName: 'VALMONT TT', ffttNumber: '06680901', people: [{ email: 'Lea@example.fr', firstName: 'Léa', lastName: 'Dubois' }] }
const AGR = {
  clubName: 'BEAUVAL T.T.', agrNumber: '680902', organizationId: 'agr-68', people: [{ email: 'paul@example.fr' }],
  venue: { label: 'Salle des fêtes', street: '1 rue du Stade', postalCode: '10000', city: 'Beauval' },
}

async function world() {
  const d1 = migratedD1()
  addMember(d1.exec, { id: 'ga', firstName: 'Jade', email: 'jade@example.fr', role: 'general_admin' })
  addMember(d1.exec, { id: 'someone', firstName: 'Hugo', email: 'hugo@example.fr' })
  for (const id of ['ga', 'someone']) {
    d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
      await sessionKey(`token-${id}`), id, Date.now() + 3_600_000)
  }
  const call = async (path: string, body?: unknown, as?: string, env: Record<string, string> = {}, method = body === undefined ? 'GET' : 'POST') => {
    const res = await app.fetch(new Request(`http://localhost/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: `Bearer token-${as}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { DB: d1.db, DEV_LOGIN_ENABLED: 'open', ...env })
    return { status: res.status, body: (await res.json()) as Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  /** One invitation; `token` is the first person's. */
  const invite = async (line: object) => {
    const r = (await call('/club-invitations', { invitations: [line] }, 'ga')).body.results[0]
    return { ...r, token: r.links?.[0].token, tokens: r.links?.map((l: { token: string }) => l.token) }
  }
  const accept = async (token: string, who: object) => {
    const code = (await call('/invitations/code', { token })).body.devCode
    return call('/invitations/accept', { token, code, ...who })
  }
  const remove = (id: string, as?: string) => call(`/club-invitations/${id}`, undefined, as, {}, 'DELETE')
  return { ...d1, call, invite, accept, remove }
}
const LEA = { firstName: 'Léa', lastName: 'Dubois' }
const PAUL = { firstName: 'Paul', lastName: 'Simon' }

describe('creating invitations (#852)', () => {
  it('is the general admin’s alone', async () => {
    const w = await world()
    for (const [path, body] of [['/club-invitations', undefined], ['/club-invitations', { invitations: [FFTT] }], ['/club-invitations/x/revoke', {}]] as const) {
      expect((await w.call(path, body, 'someone')).status).toBe(403)
      expect((await w.call(path, body)).status).toBe(401)
    }
    expect(w.rows('SELECT id FROM club_invitations')).toEqual([])
  })

  it('answers line by line, and stores no link', async () => {
    const w = await world()
    const { results } = (await w.call('/club-invitations', { invitations: [FFTT, { ...FFTT }, { clubName: 'X', people: [] }, AGR] }, 'ga')).body
    expect(results.map((r: { ok: boolean; reason?: string }) => r.reason ?? r.ok)).toEqual([true, 'already_invited', 'missing_number', true])
    const [{ token_hash }] = w.rows<{ token_hash: string }>("SELECT token_hash FROM club_invitees WHERE email = 'Lea@example.fr'")
    expect(token_hash).not.toBe(results[0].links[0].token)
    const list = (await w.call('/club-invitations', undefined, 'ga')).body
    expect(JSON.stringify(list)).not.toContain(results[0].links[0].token)
    expect(list.invitations).toHaveLength(2)
  })

  it('refuses a club with two records until they are merged', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-fftt-06680901', '06680901', 'Valmont', 0), ('club-agr-680901', '', 'Valmont ASL', 0)")
    w.exec("INSERT INTO club_federations (club_id, federation_id, affiliation_number) VALUES ('club-agr-680901', 'agr', '680901')")
    expect(await w.invite({ ...FFTT, agrNumber: '680901' })).toMatchObject({ ok: false, reason: 'duplicate_clubs' })
  })

  it('is e-mailed on request, each person their own link and only theirs', async () => {
    const w = await world()
    const { id, tokens: [lea, paul] } = await w.invite({ ...FFTT, people: [...FFTT.people, { email: 'paul@example.fr' }] })
    const other = await w.invite(AGR)
    const people = async () => (await w.call('/club-invitations', undefined, 'ga')).body.invitations.find((i: { id: string }) => i.id === id).people
    expect((await people()).map((p: { emailedAt?: string }) => p.emailedAt)).toEqual([undefined, undefined])
    const path = `/club-invitations/${id}/send`
    const link = (token: string) => `Bonjour,\nhttp://localhost/invitation/${token}`
    expect((await w.call(path, { token: lea, message: link(lea) }, 'someone')).status).toBe(403)
    // No link in it, the other person's, or a token of another club's.
    for (const bad of [{ token: lea, message: 'Bonjour' }, { token: lea, message: link(paul) }, { token: other.token, message: link(other.token) }]) {
      expect((await w.call(path, bad, 'ga')).status).toBe(400)
    }

    const posted: Array<Record<string, unknown>> = []
    const answer = { ok: false }
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(init.body as string))
      return new Response('{}', { status: answer.ok ? 200 : 500 })
    })
    try {
      const env = { RESEND_API_KEY: 'test' }
      expect((await w.call(path, { token: lea, message: link(lea) }, 'ga', env)).body).toMatchObject({ error: 'send_failed' })
      expect((await people())[0].emailedAt).toBeUndefined()
      answer.ok = true
      posted.length = 0
      for (const token of [lea, paul]) expect((await w.call(path, { token, message: link(token) }, 'ga', env)).body).toEqual({ ok: true })
    } finally {
      vi.unstubAllGlobals()
    }
    expect(posted.map((m) => m.to).flat()).toEqual(['Lea@example.fr', 'paul@example.fr'])
    expect(posted[0]).toMatchObject({ subject: 'Club Ping : une invitation pour Valmont TT', reply_to: 'jade@example.fr' })
    expect(posted.map((m) => m.text)).toEqual([link(lea), link(paul)])
    expect((await people()).every((p: { emailedAt?: string }) => p.emailedAt)).toBe(true)
    // A new link has not been sent to anybody.
    await w.call(`/club-invitations/${id}/renew`, {}, 'ga')
    expect((await people())[0].emailedAt).toBeUndefined()
  })

  it('a renewed link replaces the old one; a revoked one is dead', async () => {
    const w = await world()
    const { id, token } = await w.invite(FFTT)
    const next = (await w.call(`/club-invitations/${id}/renew`, {}, 'ga')).body.links[0].token
    expect((await w.call('/invitations/open', { token })).status).toBe(404)
    expect((await w.call('/invitations/open', { token: next })).body).toMatchObject({ status: 'opened', clubName: 'Valmont TT' })
    await w.call(`/club-invitations/${id}/revoke`, {}, 'ga')
    expect((await w.call('/invitations/code', { token: next })).status).toBe(410)
  })

  it('a revoked or expired one can be deleted, with its people — no other (#907)', async () => {
    const w = await world()
    const { id, token } = await w.invite(FFTT)
    const kept = () => w.rows('SELECT id FROM club_invitations').length
    expect((await w.remove(id, 'ga')).body).toMatchObject({ error: 'not_deletable' })
    await w.call(`/club-invitations/${id}/revoke`, {}, 'ga')
    expect((await w.remove(id, 'someone')).status).toBe(403)
    expect((await w.remove(id)).status).toBe(401)
    expect(kept()).toBe(1)
    expect((await w.remove(id, 'ga')).status).toBe(200)
    expect(kept()).toBe(0)
    expect(w.rows('SELECT id FROM club_invitees')).toEqual([])
    expect((await w.call('/invitations/open', { token })).status).toBe(404)
    // Twice is once: another window may have done it.
    expect((await w.remove(id, 'ga')).status).toBe(200)

    const late = await w.invite(FFTT)
    w.exec('UPDATE club_invitations SET expires_at = 1')
    expect((await w.remove(late.id, 'ga')).status).toBe(200)

    const no = await w.invite(FFTT)
    await w.call('/invitations/decline', { token: no.token, reason: '' })
    expect((await w.remove(no.id, 'ga')).status).toBe(409)
    w.exec("UPDATE club_invitations SET status = 'accepted', expires_at = 1")
    expect((await w.remove(no.id, 'ga')).status).toBe(409)
    expect(kept()).toBe(1)
  })
})

describe('accepting one (#852)', () => {
  it('creates an FFTT club, its administrator and a session, once', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    expect((await w.call('/invitations/open', { token })).body).toMatchObject({
      status: 'opened', hasAdmin: false, federations: [{ id: 'fftt', number: '06680901' }], email: 'L•••@example.fr',
    })
    const done = await w.accept(token, { ...LEA, licences: { fftt: '681234' } })
    expect(done.status).toBe(200)
    expect(done.body.user).toMatchObject({ role: 'club_admin', clubId: 'club-fftt-06680901' })
    expect(w.rows("SELECT affiliation_number, display_name FROM clubs WHERE id = 'club-fftt-06680901'"))
      .toEqual([{ affiliation_number: '06680901', display_name: 'Valmont TT' }])
    expect(w.rows("SELECT is_player, license_number, first_name, email FROM profiles WHERE club_id = 'club-fftt-06680901'"))
      .toEqual([{ is_player: 1, license_number: '681234', first_name: 'Léa', email: 'Lea@example.fr' }])
    expect(w.rows('SELECT club_id FROM club_first_steps')).toEqual([{ club_id: 'club-fftt-06680901' }])
    expect((await w.call('/invitations/code', { token })).body.error).toBe('accepted')
  })

  it('creates an AGR club with its name, its organisation and its hall', async () => {
    const w = await world()
    const { token } = await w.invite(AGR)
    expect((await w.accept(token, { ...PAUL, licences: { agr: '857901', fftt: '681299' } })).status).toBe(200)
    expect(w.rows("SELECT affiliation_number, name, organization_id FROM club_federations WHERE club_id = 'club-agr-680902'"))
      .toEqual([{ affiliation_number: '680902', name: 'BEAUVAL T.T.', organization_id: 'agr-68' }])
    expect(w.rows("SELECT city, is_default FROM club_addresses WHERE club_id = 'club-agr-680902'")).toEqual([{ city: 'Beauval', is_default: 1 }])
    expect(w.rows('SELECT federation_id, number FROM federation_licences')).toEqual([{ federation_id: 'agr', number: '857901' }])
    expect(w.rows("SELECT license_number FROM users WHERE role = 'club_admin'")).toEqual([{ license_number: '' }])
  })

  it('fills only the blanks of a club that exists', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-fftt-06680901', '06680901', 'Les Amis de Valmont', 0)")
    w.exec("INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default) VALUES ('a', 'club-fftt-06680901', 'La salle', '', '', 'Valmont', 1)")
    const { token } = await w.invite({ ...FFTT, agrNumber: '680901', organizationId: 'agr-68', venue: AGR.venue })
    expect((await w.accept(token, LEA)).status).toBe(200)
    expect(w.rows("SELECT display_name FROM clubs WHERE id = 'club-fftt-06680901'")).toEqual([{ display_name: 'Les Amis de Valmont' }])
    expect(w.rows("SELECT id FROM club_addresses WHERE club_id = 'club-fftt-06680901'")).toEqual([{ id: 'a' }])
    expect(w.rows("SELECT affiliation_number FROM club_federations WHERE club_id = 'club-fftt-06680901'")).toEqual([{ affiliation_number: '680901' }])
  })

  it('gives a club of the AGR its FFTT name, unless somebody named it', async () => {
    const both = { ...FFTT, agrNumber: '680901', organizationId: 'agr-68' }
    for (const [ours, after] of [['Valmont ASL', 'Valmont TT'], ['Les Amis de Valmont', 'Les Amis de Valmont']]) {
      const w = await world()
      w.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-agr-680901', '', '${ours}', 0)`)
      w.exec("INSERT INTO club_federations (club_id, federation_id, affiliation_number, name) VALUES ('club-agr-680901', 'agr', '680901', 'VALMONT ASL')")
      expect((await w.accept((await w.invite(both)).token, LEA)).status).toBe(200)
      expect(w.rows("SELECT display_name, affiliation_number FROM clubs WHERE id = 'club-agr-680901'"))
        .toEqual([{ display_name: after, affiliation_number: '06680901' }])
    }
  })

  it('adds an administrator to a club that has one, without first steps', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-fftt-06680901', '06680901', 'Valmont TT', 0)")
    addMember(w.exec, { id: 'boss', firstName: 'Inès', email: 'ines@example.fr', clubId: 'club-fftt-06680901', role: 'club_admin' })
    const { token } = await w.invite(FFTT)
    expect((await w.call('/invitations/open', { token })).body.hasAdmin).toBe(true)
    expect((await w.accept(token, LEA)).status).toBe(200)
    expect(w.rows("SELECT id FROM users WHERE role = 'club_admin'")).toHaveLength(2)
    expect(w.rows('SELECT club_id FROM club_first_steps')).toEqual([])
  })

  it('gives a person known elsewhere one more profile, and promotes one known here', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('other', '', 'Autre', 0), ('club-agr-680902', '', 'Beauval', 0)")
    addMember(w.exec, { id: 'lea-other', firstName: 'Lea', lastName: 'DUBOIS', email: 'lea@example.fr', clubId: 'other' })
    addMember(w.exec, { id: 'paul-here', firstName: 'Paul', lastName: 'Simon', email: 'paul@example.fr', clubId: 'club-agr-680902' })
    await w.accept((await w.invite(FFTT)).token, LEA)
    expect(w.rows("SELECT club_id, role FROM users WHERE person_id = 'person-lea-other' ORDER BY club_id"))
      .toEqual([{ club_id: 'club-fftt-06680901', role: 'club_admin' }, { club_id: 'other', role: 'player' }])
    await w.accept((await w.invite(AGR)).token, PAUL)
    expect(w.rows("SELECT id, role FROM users WHERE club_id = 'club-agr-680902'")).toEqual([{ id: 'paul-here', role: 'club_admin' }])
  })

  it('refuses an address that is somebody else’s, and writes nothing', async () => {
    const w = await world()
    const { token } = await w.invite({ ...FFTT, people: [{ email: 'hugo@example.fr' }] })
    expect((await w.accept(token, LEA)).body.error).toBe('address_taken')
    expect(w.rows("SELECT id FROM clubs WHERE id = 'club-fftt-06680901'")).toEqual([])
    expect(w.rows('SELECT status FROM club_invitations')).toEqual([{ status: 'sent' }])
  })

  it('needs the code sent to the person the link is for, and gives no name before it', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    const opened = (await w.call('/invitations/open', { token })).body
    expect(JSON.stringify(opened)).not.toMatch(/Dubois|Lea@/)
    const { devCode } = (await w.call('/invitations/code', { token })).body
    const wrong = devCode === '000000' ? '111111' : '000000'
    expect((await w.call('/invitations/licences', { token, code: wrong })).status).toBe(401)
    for (let i = 0; i < 4; i++) {
      expect((await w.call('/invitations/verify', { token, code: wrong })).status).toBe(401)
    }
    // Five wrong ones burn the right one too.
    expect((await w.call('/invitations/verify', { token, code: devCode })).status).toBe(401)
    expect((await w.call('/invitations/accept', { token, code: devCode, ...LEA })).status).toBe(401)
    for (let i = 0; i < 9; i++) expect((await w.call('/invitations/code', { token })).status).toBe(200)
    expect((await w.call('/invitations/code', { token })).status).toBe(429)
  })

  it('knows who the link is for: the name on record, else the invitation’s', async () => {
    const w = await world()
    const verify = async (token: string) => {
      const code = (await w.call('/invitations/code', { token })).body.devCode
      return (await w.call('/invitations/verify', { token, code })).body
    }
    expect(await verify((await w.invite(FFTT)).token)).toEqual({ ok: true, known: false, ...LEA })
    addMember(w.exec, { id: 'paul', firstName: 'Paul', lastName: 'SIMON', email: 'paul@example.fr' })
    const { token } = await w.invite({ ...AGR, people: [{ email: 'paul@example.fr', firstName: 'P.', lastName: 'S.' }] })
    expect(await verify(token)).toEqual({ ok: true, known: true, firstName: 'Paul', lastName: 'SIMON' })
  })

  it('lists the club’s licensees to whoever proved the address: ours, and the AGR’s', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-agr-680036', '', 'Landser', 0)")
    addMember(w.exec, { id: 'paul', firstName: 'Paul', lastName: 'Simon', clubId: 'club-agr-680036' })
    w.exec("INSERT INTO federation_licences (user_id, federation_id, number) VALUES ('paul', 'agr', '999001')")
    const { token } = await w.invite({ ...AGR, clubName: 'LANDSER ASL', agrNumber: '680036' })
    const code = (await w.call('/invitations/code', { token })).body.devCode
    const asked: string[] = []
    const answer = { up: true }
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      asked.push(`${url} ${init.body}`)
      return answer.up ? new Response(String(init.body).includes('result_tab_joueurs') ? AGR_PLAYERS : AGR_PLAYERS_STEP) : new Response('', { status: 503 })
    })
    try {
      const { licences: { agr: licences } } = (await w.call('/invitations/licences', { token, code })).body
      expect(licences[0]).toEqual({ number: '999001', firstName: 'Paul', lastName: 'Simon' })
      expect(licences.length).toBeGreaterThan(1)
      expect(asked[0]).toBe('https://agr-tt.fr/agrtt68/AGR/ANNUAIRES/Clubs-Liste_des_joueurs.php club=680036')
      answer.up = false
      expect((await w.call('/invitations/licences', { token, code })).body).toEqual({ licences: { agr: [licences[0]] }, unread: true })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  const BOTH = { ...FFTT, agrNumber: '680901', organizationId: 'agr-68' }

  it('a club in both federations takes a licence of each, both or either', async () => {
    const w = await world()
    const { tokens: [lea, paul] } = await w.invite({ ...BOTH, people: TWO.people })
    expect((await w.accept(lea, { ...LEA, licences: { fftt: '681234', agr: '857901' } })).status).toBe(200)
    // The AGR's correspondent, who has no FFTT licence to give.
    expect((await w.accept(paul, { ...PAUL, licences: { fftt: '', agr: '857902' } })).status).toBe(200)
    expect(w.rows(`SELECT p.first_name, p.is_player, p.license_number, f.number AS agr FROM profiles p
      JOIN federation_licences f ON f.user_id = p.id AND f.federation_id = 'agr' ORDER BY p.first_name`)).toEqual([
      { first_name: 'Léa', is_player: 1, license_number: '681234', agr: '857901' },
      { first_name: 'Paul', is_player: 1, license_number: '', agr: '857902' },
    ])
  })

  it('takes a licence of long ago, four digits long, and refuses what is none', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    expect((await w.accept(token, { ...LEA, licences: { fftt: 'Dubois' } })).body.error).toBe('invalid_licence')
    expect((await w.accept(token, { ...LEA, licences: { fftt: '6832' } })).status).toBe(200)
    expect(w.rows("SELECT license_number FROM users WHERE role = 'club_admin'")).toEqual([{ license_number: '6832' }])
  })

  it('either licence finds an imported player, and two people’s are refused', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-fftt-06680901', '06680901', 'Valmont', 0)")
    addMember(w.exec, { id: 'lea', ...LEA, clubId: 'club-fftt-06680901' })
    addMember(w.exec, { id: 'hugo', firstName: 'Hugo', lastName: 'Morel', clubId: 'club-fftt-06680901' })
    w.exec("INSERT INTO federation_licences (user_id, federation_id, number) VALUES ('lea', 'agr', '857901')")
    w.exec("UPDATE users SET license_number = '681299' WHERE id = 'hugo'")
    const { token } = await w.invite(BOTH)
    expect((await w.accept(token, { ...LEA, licences: { fftt: '681299', agr: '857901' } })).body.error).toBe('licence_taken')
    expect((await w.accept(token, { ...LEA, licences: { fftt: '681234', agr: '857901' } })).status).toBe(200)
    expect(w.rows("SELECT role, license_number FROM users WHERE id = 'lea'")).toEqual([{ role: 'club_admin', license_number: '681234' }])
  })

  it('expires', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    w.exec('UPDATE club_invitations SET expires_at = 1')
    expect((await w.call('/invitations/open', { token })).body.status).toBe('expired')
    expect((await w.call('/invitations/code', { token })).status).toBe(410)
  })

  const TWO = { ...FFTT, people: [...FFTT.people, { email: 'paul@example.fr', firstName: 'Paul', lastName: 'Simon' }] }

  it('two people invited are two administrators, each by their own link', async () => {
    const w = await world()
    const { id, tokens: [lea, paul] } = await w.invite(TWO)
    expect((await w.accept(lea, LEA)).status).toBe(200)
    // The club is in; Paul's link still opens, Léa's does not.
    expect((await w.call('/invitations/open', { token: lea })).body.status).toBe('accepted')
    expect((await w.call('/invitations/open', { token: paul })).body).toMatchObject({ status: 'opened', hasAdmin: true })
    const listed = async () => (await w.call('/club-invitations', undefined, 'ga')).body.invitations[0]
    expect(await listed()).toMatchObject({ status: 'accepted', people: [{ acceptedAt: expect.any(String) }, {}] })
    expect((await listed()).people[1]).not.toHaveProperty('acceptedAt')

    const done = await w.accept(paul, { ...PAUL, licences: { fftt: '681235' } })
    expect(done.body.user).toMatchObject({ role: 'club_admin', firstName: 'Paul', clubId: 'club-fftt-06680901' })
    expect(w.rows("SELECT first_name, email FROM profiles WHERE role = 'club_admin' ORDER BY first_name"))
      .toEqual([{ first_name: 'Léa', email: 'Lea@example.fr' }, { first_name: 'Paul', email: 'paul@example.fr' }])
    expect(w.rows('SELECT club_id FROM club_first_steps')).toHaveLength(1)
    expect((await w.call(`/club-invitations/${id}/renew`, {}, 'ga')).body.error).toBe('accepted')
  })

  describe('one side of a club of two federations (#877)', () => {
    const CLUB = 'club-fftt-06680901'
    const SIDES = {
      ...FFTT, agrNumber: '680901', agrName: 'VALMONT ASL', organizationId: 'agr-68',
      people: [{ ...FFTT.people[0], federations: ['fftt'] }, { email: 'paul@example.fr', firstName: 'Paul', lastName: 'Simon', federations: ['agr', 'nope'] }],
    }
    const scopes = (w: Awaited<ReturnType<typeof world>>) =>
      w.rows("SELECT first_name AS who, admin_federations AS scope FROM profiles WHERE role = 'club_admin' ORDER BY first_name")
    const steps = (w: Awaited<ReturnType<typeof world>>) => w.rows('SELECT done_federations AS put_away, done_at FROM club_first_steps')

    it('each administers theirs, and both have its first steps', async () => {
      const w = await world()
      const { tokens: [lea, paul] } = await w.invite(SIDES)
      expect((await w.call('/club-invitations', undefined, 'ga')).body.invitations[0].people.map((p: { federations?: string[] }) => p.federations))
        .toEqual([['fftt'], ['agr']])
      expect((await w.call('/invitations/open', { token: lea })).body).toMatchObject({ administers: ['fftt'], setsUp: true })
      const done = await w.accept(lea, LEA)
      expect(done.body.user).toMatchObject({ role: 'club_admin', adminFederations: ['fftt'] })
      expect((await w.call('/invitations/open', { token: paul })).body).toMatchObject({ administers: ['agr'], hasAdmin: true, setsUp: true })
      expect((await w.accept(paul, PAUL)).status).toBe(200)
      expect(scopes(w)).toEqual([{ who: 'Léa', scope: '["fftt"]' }, { who: 'Paul', scope: '["agr"]' }])
      expect(steps(w)).toEqual([{ put_away: null, done_at: null }])
    })

    it('one person for both runs the whole club', async () => {
      const w = await world()
      const { token } = await w.invite({ ...SIDES, people: [{ ...FFTT.people[0], federations: ['agr', 'fftt'] }] })
      expect((await w.call('/invitations/open', { token })).body).not.toHaveProperty('administers')
      await w.accept(token, LEA)
      expect(scopes(w)).toEqual([{ who: 'Léa', scope: null }])
    })

    it('the AGR joining a club run for the FFTT leaves its administrator there', async () => {
      const w = await world()
      w.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('${CLUB}', '06680901', 'Valmont TT', 0)`)
      w.exec(`INSERT INTO club_first_steps (club_id, started_at, done_at) VALUES ('${CLUB}', 1, 2)`)
      addMember(w.exec, { id: 'boss', firstName: 'Inès', email: 'ines@example.fr', clubId: CLUB, role: 'club_admin' })
      const { token } = await w.invite({ ...SIDES, people: [SIDES.people[1]] })
      expect((await w.accept(token, PAUL)).status).toBe(200)
      expect(scopes(w)).toEqual([{ who: 'Inès', scope: '["fftt"]' }, { who: 'Paul', scope: '["agr"]' }])
      // Her steps stay put away; his begin.
      expect(steps(w)).toEqual([{ put_away: '["fftt"]', done_at: null }])
    })

    it('an administrator invited for the other side runs both', async () => {
      const w = await world()
      w.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('${CLUB}', '06680901', 'Valmont TT', 0)`)
      addMember(w.exec, { id: 'boss', firstName: 'Paul', lastName: 'Simon', email: 'paul@example.fr', clubId: CLUB, role: 'club_admin' })
      const { token } = await w.invite({ ...SIDES, people: [SIDES.people[1]] })
      expect((await w.accept(token, PAUL)).status).toBe(200)
      expect(scopes(w)).toEqual([{ who: 'Paul', scope: null }])
    })
  })

  it('two people accepting at the same moment both get in', async () => {
    const w = await world()
    const { tokens } = await w.invite(TWO)
    const codes = await Promise.all(tokens.map(async (token: string) => (await w.call('/invitations/code', { token })).body.devCode))
    const both = await Promise.all([LEA, PAUL].map((who, i) => w.call('/invitations/accept', { token: tokens[i], code: codes[i], ...who })))
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(w.rows("SELECT id FROM users WHERE role = 'club_admin' AND club_id = 'club-fftt-06680901'")).toHaveLength(2)
    expect(w.rows("SELECT id FROM clubs WHERE id = 'club-fftt-06680901'")).toHaveLength(1)
  })

  it('one correspondent with two addresses is one administrator', async () => {
    const w = await world()
    const { tokens } = await w.invite(TWO)
    await w.accept(tokens[0], LEA)
    expect((await w.accept(tokens[1], { firstName: 'Lea', lastName: 'DUBOIS' })).body.error).toBe('already_yours')
    expect(w.rows("SELECT id FROM users WHERE role = 'club_admin'")).toHaveLength(1)
  })

  it('one accepted: the other’s link is renewed or closed alone', async () => {
    const w = await world()
    const { id, tokens } = await w.invite(TWO)
    await w.accept(tokens[0], LEA)
    const { links } = (await w.call(`/club-invitations/${id}/renew`, {}, 'ga')).body
    expect(links.map((l: { email: string }) => l.email)).toEqual(['paul@example.fr'])
    expect((await w.call('/invitations/open', { token: tokens[1] })).status).toBe(404)
    expect((await w.call('/invitations/open', { token: links[0].token })).body.status).toBe('opened')
    await w.call(`/club-invitations/${id}/revoke`, {}, 'ga')
    expect((await w.call('/invitations/open', { token: links[0].token })).body.status).toBe('expired')
    expect(w.rows('SELECT status FROM club_invitations')).toEqual([{ status: 'accepted' }])
  })

  it('two clicks landing together make one administrator', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    const { devCode } = (await w.call('/invitations/code', { token })).body
    const body = { token, code: devCode, ...LEA }
    const both = await Promise.all([w.call('/invitations/accept', body), w.call('/invitations/accept', body)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(w.rows("SELECT id FROM users WHERE role = 'club_admin'")).toHaveLength(1)
  })
})

describe('declining one (#852)', () => {
  const TWO = { ...FFTT, people: [...FFTT.people, { email: 'paul@example.fr', firstName: 'Paul', lastName: 'Simon' }] }

  it('keeps the club, the reason and who said no, and asks before inviting again', async () => {
    const w = await world()
    const { tokens: [lea, paul] } = await w.invite(TWO)
    expect((await w.call('/invitations/decline', { token: lea, reason: 'Nous avons déjà un outil' })).status).toBe(200)
    expect(w.rows('SELECT status, declined_email, decline_reason FROM club_invitations')).toEqual([
      { status: 'declined', declined_email: 'Lea@example.fr', decline_reason: 'Nous avons déjà un outil' },
    ])
    expect(w.rows('SELECT DISTINCT email, first_name, last_name FROM club_invitees')).toEqual([{ email: '', first_name: '', last_name: '' }])
    expect((await w.call('/invitations/code', { token: paul })).body.error).toBe('declined')
    expect((await w.call('/club-invitations', undefined, 'ga')).body.invitations[0].people).toEqual([])
    expect(await w.invite(FFTT)).toMatchObject({ ok: false, reason: 'do_not_contact' })
    expect(await w.invite({ ...FFTT, override: true })).toMatchObject({ ok: true })
  })

  it('once the club is in, a no is that person’s alone', async () => {
    const w = await world()
    const { tokens: [lea, paul] } = await w.invite(TWO)
    await w.accept(lea, LEA)
    expect((await w.call('/invitations/decline', { token: lea })).body.error).toBe('accepted')
    expect((await w.call('/invitations/decline', { token: paul })).status).toBe(200)
    expect(w.rows('SELECT status, declined_email FROM club_invitations')).toEqual([{ status: 'accepted', declined_email: null }])
    expect(w.rows('SELECT email FROM club_invitees')).toEqual([{ email: 'Lea@example.fr' }])
  })
})

describe('0084, on invitations made before it', () => {
  it('keeps the link already given for the first address', () => {
    const dir = join(__dirname, '..', '..', 'migrations')
    const sqlite = new DatabaseSync(':memory:')
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    const run = (f: string) => sqlite.exec(readFileSync(join(dir, f), 'utf8'))
    files.filter((f) => f < '0084').forEach(run)
    sqlite.exec(`INSERT INTO club_invitations (id, token_hash, club_name, emails, status, created_at, expires_at, emailed_at) VALUES
      ('a', 'ha', 'VALMONT TT', '["lea@example.fr","paul@example.fr"]', 'opened', 1, 9, 5), ('b', 'hb', 'BEAUVAL', '[]', 'declined', 1, 9, NULL)`)
    run('0084_club_invitees.sql')
    const rows = sqlite.prepare('SELECT id, email, token_hash, emailed_at, accepted_at FROM club_invitees ORDER BY position').all() as Array<Record<string, unknown>>
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { id: 'a-1', email: 'lea@example.fr', token_hash: 'ha', emailed_at: 5, accepted_at: null },
      { id: 'a-2', email: 'paul@example.fr', token_hash: expect.stringMatching(/^[0-9a-f]{64}$/), emailed_at: 5, accepted_at: null },
    ])
    expect(sqlite.prepare('SELECT count(*) AS n FROM club_invitations').get()).toEqual({ n: 2 })
  })
})

describe('the first steps (#852)', () => {
  it('are shown to the club’s administrators, and marked by them alone', async () => {
    const w = await world()
    await w.accept((await w.invite(FFTT)).token, LEA)
    const path = '/clubs/club-fftt-06680901/first-steps'
    expect((await w.call(path, { mark: 'checked' }, 'someone')).status).toBe(403)
    expect((await w.call(path, { mark: 'nope' }, 'ga')).status).toBe(400)
    expect((await w.call(path, { mark: 'checked' }, 'ga')).status).toBe(200)
    expect((await w.call('/data', undefined, 'ga')).body.clubFirstSteps)
      .toEqual([{ clubId: 'club-fftt-06680901', checked: true, shared: false, done: false }])
    expect((await w.call('/data', undefined, 'someone')).body.clubFirstSteps).toEqual([])
  })
})
