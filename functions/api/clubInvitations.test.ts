// @vitest-environment node
//
// `node:sqlite`: accepting an invitation writes a club, its affiliations, its
// hall, a person and a profile in one batch — whether they land together, once,
// and in the right tables is a question for the real schema.
import { describe, expect, it, vi } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'

const FFTT = { clubName: 'VALMONT TT', ffttNumber: '06680901', emails: ['Lea@example.fr'] }
const AGR = {
  clubName: 'BEAUVAL T.T.', agrNumber: '680902', organizationId: 'agr-68', emails: ['paul@example.fr'],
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
  const call = async (path: string, body?: unknown, as?: string, env: Record<string, string> = {}) => {
    const res = await app.fetch(new Request(`http://localhost/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: `Bearer token-${as}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { DB: d1.db, ...env })
    return { status: res.status, body: (await res.json()) as Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const invite = async (line: object) =>
    (await call('/club-invitations', { invitations: [line] }, 'ga')).body.results[0]
  const accept = async (token: string, email: string, who: object) => {
    const code = (await call('/invitations/code', { token, email })).body.devCode
    return call('/invitations/accept', { token, email, code, ...who })
  }
  return { ...d1, call, invite, accept }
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
    const { results } = (await w.call('/club-invitations', { invitations: [FFTT, { ...FFTT }, { clubName: 'X', emails: [] }, AGR] }, 'ga')).body
    expect(results.map((r: { ok: boolean; reason?: string }) => r.reason ?? r.ok)).toEqual([true, 'already_invited', 'missing_number', true])
    const [{ token_hash }] = w.rows<{ token_hash: string }>("SELECT token_hash FROM club_invitations WHERE fftt_number != ''")
    expect(token_hash).not.toBe(results[0].token)
    const list = (await w.call('/club-invitations', undefined, 'ga')).body
    expect(JSON.stringify(list)).not.toContain(results[0].token)
    expect(list.invitations).toHaveLength(2)
  })

  it('refuses a club with two records until they are merged', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-fftt-06680901', '06680901', 'Valmont', 0), ('club-agr-680901', '', 'Valmont ASL', 0)")
    w.exec("INSERT INTO club_federations (club_id, federation_id, affiliation_number) VALUES ('club-agr-680901', 'agr', '680901')")
    expect(await w.invite({ ...FFTT, agrNumber: '680901' })).toMatchObject({ ok: false, reason: 'duplicate_clubs' })
  })

  it('is e-mailed on request, to the invited addresses, with its own link', async () => {
    const w = await world()
    const { id, token } = await w.invite({ ...FFTT, emails: ['lea@example.fr', 'club@example.fr'] })
    const other = await w.invite(AGR)
    const emailedAt = async () => (await w.call('/club-invitations', undefined, 'ga')).body.invitations.find((i: { id: string }) => i.id === id).emailedAt
    expect(await emailedAt()).toBeUndefined()
    const path = `/club-invitations/${id}/send`
    const message = `Bonjour,\nhttp://localhost/invitation/${token}`
    expect((await w.call(path, { token, message }, 'someone')).status).toBe(403)
    // No link in it, another club's link, or a token that is not this invitation's.
    for (const bad of [{ token, message: 'Bonjour' }, { token, message: `http://localhost/invitation/${other.token}` }, { token: other.token, message }]) {
      expect((await w.call(path, bad, 'ga')).status).toBe(400)
    }
    expect(await emailedAt()).toBeUndefined()

    const posted: Array<Record<string, unknown>> = []
    const answer = { ok: true }
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(init.body as string))
      return new Response('{}', { status: answer.ok ? 200 : 500 })
    })
    try {
      const env = { RESEND_API_KEY: 'test' }
      answer.ok = false
      expect((await w.call(path, { token, message }, 'ga', env)).body).toMatchObject({ error: 'send_failed' })
      expect(await emailedAt()).toBeUndefined()
      answer.ok = true
      posted.length = 0
      expect((await w.call(path, { token, message }, 'ga', env)).body).toEqual({ ok: true, sent: 2, failed: 0 })
    } finally {
      vi.unstubAllGlobals()
    }
    expect(posted.map((m) => m.to).flat()).toEqual(['lea@example.fr', 'club@example.fr'])
    expect(posted[0]).toMatchObject({ subject: 'Club Ping : une invitation pour Valmont TT', reply_to: 'jade@example.fr' })
    expect(posted[0].text).toContain(token)
    expect(await emailedAt()).toBeTruthy()
    // A new link has not been sent to anybody.
    await w.call(`/club-invitations/${id}/renew`, {}, 'ga')
    expect(await emailedAt()).toBeUndefined()
  })

  it('a renewed link replaces the old one; a revoked one is dead', async () => {
    const w = await world()
    const { id, token } = await w.invite(FFTT)
    const next = (await w.call(`/club-invitations/${id}/renew`, {}, 'ga')).body.token
    expect((await w.call('/invitations/open', { token })).status).toBe(404)
    expect((await w.call('/invitations/open', { token: next })).body).toMatchObject({ status: 'opened', clubName: 'Valmont TT' })
    await w.call(`/club-invitations/${id}/revoke`, {}, 'ga')
    expect((await w.call('/invitations/code', { token: next, email: 'lea@example.fr' })).status).toBe(410)
  })
})

describe('accepting one (#852)', () => {
  it('creates an FFTT club, its administrator and a session, once', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    expect((await w.call('/invitations/open', { token })).body).toMatchObject({
      status: 'opened', hasAdmin: false, federations: [{ id: 'fftt', number: '06680901' }],
    })
    const done = await w.accept(token, 'lea@example.fr', { ...LEA, licence: '681234' })
    expect(done.status).toBe(200)
    expect(done.body.user).toMatchObject({ role: 'club_admin', clubId: 'club-fftt-06680901' })
    expect(w.rows("SELECT affiliation_number, display_name FROM clubs WHERE id = 'club-fftt-06680901'"))
      .toEqual([{ affiliation_number: '06680901', display_name: 'Valmont TT' }])
    expect(w.rows("SELECT is_player, license_number, first_name, email FROM profiles WHERE club_id = 'club-fftt-06680901'"))
      .toEqual([{ is_player: 1, license_number: '681234', first_name: 'Léa', email: 'lea@example.fr' }])
    expect(w.rows('SELECT club_id FROM club_first_steps')).toEqual([{ club_id: 'club-fftt-06680901' }])
    expect((await w.call('/invitations/code', { token, email: 'lea@example.fr' })).body.error).toBe('accepted')
  })

  it('creates an AGR club with its name, its organisation and its hall', async () => {
    const w = await world()
    const { token } = await w.invite(AGR)
    expect((await w.accept(token, 'paul@example.fr', { ...PAUL, licence: '857901' })).status).toBe(200)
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
    expect((await w.accept(token, 'lea@example.fr', LEA)).status).toBe(200)
    expect(w.rows("SELECT display_name FROM clubs WHERE id = 'club-fftt-06680901'")).toEqual([{ display_name: 'Les Amis de Valmont' }])
    expect(w.rows("SELECT id FROM club_addresses WHERE club_id = 'club-fftt-06680901'")).toEqual([{ id: 'a' }])
    expect(w.rows("SELECT affiliation_number FROM club_federations WHERE club_id = 'club-fftt-06680901'")).toEqual([{ affiliation_number: '680901' }])
  })

  it('adds an administrator to a club that has one, without first steps', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('club-fftt-06680901', '06680901', 'Valmont TT', 0)")
    addMember(w.exec, { id: 'boss', firstName: 'Inès', email: 'ines@example.fr', clubId: 'club-fftt-06680901', role: 'club_admin' })
    const { token } = await w.invite(FFTT)
    expect((await w.call('/invitations/open', { token })).body.hasAdmin).toBe(true)
    expect((await w.accept(token, 'lea@example.fr', LEA)).status).toBe(200)
    expect(w.rows("SELECT id FROM users WHERE role = 'club_admin'")).toHaveLength(2)
    expect(w.rows('SELECT club_id FROM club_first_steps')).toEqual([])
  })

  it('gives a person known elsewhere one more profile, and promotes one known here', async () => {
    const w = await world()
    w.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('other', '', 'Autre', 0), ('club-agr-680902', '', 'Beauval', 0)")
    addMember(w.exec, { id: 'lea-other', firstName: 'Lea', lastName: 'DUBOIS', email: 'lea@example.fr', clubId: 'other' })
    addMember(w.exec, { id: 'paul-here', firstName: 'Paul', lastName: 'Simon', email: 'paul@example.fr', clubId: 'club-agr-680902' })
    await w.accept((await w.invite(FFTT)).token, 'lea@example.fr', LEA)
    expect(w.rows("SELECT club_id, role FROM users WHERE person_id = 'person-lea-other' ORDER BY club_id"))
      .toEqual([{ club_id: 'club-fftt-06680901', role: 'club_admin' }, { club_id: 'other', role: 'player' }])
    await w.accept((await w.invite(AGR)).token, 'paul@example.fr', PAUL)
    expect(w.rows("SELECT id, role FROM users WHERE club_id = 'club-agr-680902'")).toEqual([{ id: 'paul-here', role: 'club_admin' }])
  })

  it('refuses an address that is somebody else’s, and writes nothing', async () => {
    const w = await world()
    const { token } = await w.invite({ ...FFTT, emails: ['hugo@example.fr'] })
    expect((await w.accept(token, 'hugo@example.fr', LEA)).body.error).toBe('address_taken')
    expect(w.rows("SELECT id FROM clubs WHERE id = 'club-fftt-06680901'")).toEqual([])
    expect(w.rows('SELECT status FROM club_invitations')).toEqual([{ status: 'sent' }])
  })

  it('needs an invited address and its code', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    expect((await w.call('/invitations/code', { token, email: 'hugo@example.fr' })).body.error).toBe('not_invited')
    const { devCode } = (await w.call('/invitations/code', { token, email: 'LEA@example.fr' })).body
    const wrong = devCode === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) {
      expect((await w.call('/invitations/verify', { token, email: 'lea@example.fr', code: wrong })).status).toBe(401)
    }
    // Five wrong ones burn the right one too.
    expect((await w.call('/invitations/verify', { token, email: 'lea@example.fr', code: devCode })).status).toBe(401)
    expect((await w.call('/invitations/accept', { token, email: 'lea@example.fr', code: devCode, ...LEA })).status).toBe(401)
    for (let i = 0; i < 9; i++) await w.call('/invitations/code', { token, email: 'hugo@example.fr' })
    expect((await w.call('/invitations/code', { token, email: 'lea@example.fr' })).status).toBe(429)
  })

  it('expires', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    w.exec('UPDATE club_invitations SET expires_at = 1')
    expect((await w.call('/invitations/open', { token })).body.status).toBe('expired')
    expect((await w.call('/invitations/code', { token, email: 'lea@example.fr' })).status).toBe(410)
  })

  it('two clicks landing together make one administrator', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    const { devCode } = (await w.call('/invitations/code', { token, email: 'lea@example.fr' })).body
    const body = { token, email: 'lea@example.fr', code: devCode, ...LEA }
    const both = await Promise.all([w.call('/invitations/accept', body), w.call('/invitations/accept', body)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(w.rows("SELECT id FROM users WHERE role = 'club_admin'")).toHaveLength(1)
  })
})

describe('declining one (#852)', () => {
  it('keeps the club and the reason, not the addresses, and asks before inviting again', async () => {
    const w = await world()
    const { token } = await w.invite(FFTT)
    expect((await w.call('/invitations/decline', { token, email: 'lea@example.fr', reason: 'Nous avons déjà un outil' })).status).toBe(200)
    expect(w.rows('SELECT status, emails, declined_email, decline_reason FROM club_invitations')).toEqual([
      { status: 'declined', emails: '[]', declined_email: 'lea@example.fr', decline_reason: 'Nous avons déjà un outil' },
    ])
    expect((await w.call('/invitations/code', { token, email: 'lea@example.fr' })).body.error).toBe('declined')
    expect(await w.invite(FFTT)).toMatchObject({ ok: false, reason: 'do_not_contact' })
    expect(await w.invite({ ...FFTT, override: true })).toMatchObject({ ok: true })
  })
})

describe('the first steps (#852)', () => {
  it('are shown to the club’s administrators, and marked by them alone', async () => {
    const w = await world()
    await w.accept((await w.invite(FFTT)).token, 'lea@example.fr', LEA)
    const path = '/clubs/club-fftt-06680901/first-steps'
    expect((await w.call(path, { mark: 'checked' }, 'someone')).status).toBe(403)
    expect((await w.call(path, { mark: 'nope' }, 'ga')).status).toBe(400)
    expect((await w.call(path, { mark: 'checked' }, 'ga')).status).toBe(200)
    expect((await w.call('/data', undefined, 'ga')).body.clubFirstSteps)
      .toEqual([{ clubId: 'club-fftt-06680901', checked: true, shared: false, done: false }])
    expect((await w.call('/data', undefined, 'someone')).body.clubFirstSteps).toEqual([])
  })
})
