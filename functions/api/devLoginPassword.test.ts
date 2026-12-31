// @vitest-environment node
// The password before a preview's dev login (#909): its database names real
// members, and its address is public.
import { describe, expect, it } from 'vitest'
import { authApp } from './auth'
import { migratedD1 } from './migratedD1.testkit'

const PASSWORD = 'mot de passe d’équipe'

function world(env: Record<string, unknown> = { DEV_LOGIN_ENABLED: 'true', DEV_LOGIN_PASSWORD: PASSWORD }) {
  const d1 = migratedD1()
  d1.exec("INSERT INTO people (id, first_name, last_name, email) VALUES ('p-lea', 'Léa', 'Dubois', 'membre-1@example.invalid')")
  d1.exec("INSERT INTO users (id, role, status, person_id) VALUES ('lea', 'player', 'active', 'p-lea')")
  const call = async (method: string, path: string, body?: unknown, ip = '192.0.2.1') => {
    const res = await authApp.fetch(new Request(`http://localhost${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { DB: d1.db, ...env })
    return { status: res.status, body: await res.json() as Record<string, unknown> }
  }
  return { ...d1, call }
}

describe('the dev login password (#909)', () => {
  it('asks for it before naming anybody', async () => {
    const w = world()
    expect(await w.call('GET', '/dev/users')).toEqual({ status: 401, body: { error: 'password_required' } })
    expect(await w.call('POST', '/dev/login', { userId: 'lea' })).toEqual({ status: 401, body: { error: 'password_required' } })
    expect(await w.call('POST', '/dev/users', { password: 'autre' })).toEqual({ status: 401, body: { error: 'wrong_password' } })
    expect(await w.call('POST', '/dev/login', { userId: 'lea', password: 'autre' })).toEqual({ status: 401, body: { error: 'wrong_password' } })
    // Not a string is not a password either.
    expect((await w.call('POST', '/dev/users', { password: { length: 1 } })).status).toBe(401)
  })

  it('lists and signs in with it', async () => {
    const w = world()
    const list = await w.call('POST', '/dev/users', { password: PASSWORD })
    expect(list.status).toBe(200)
    expect(list.body.users).toMatchObject([{ id: 'lea', firstName: 'Léa' }])
    const session = await w.call('POST', '/dev/login', { userId: 'lea', password: PASSWORD })
    expect(session.status).toBe(200)
    expect(session.body.token).toMatch(/^[0-9a-f]{64}$/)
  })

  it('is closed, not open, when nobody has set the password', async () => {
    const w = world({ DEV_LOGIN_ENABLED: 'true' })
    expect((await w.call('GET', '/dev/users')).status).toBe(404)
    expect((await w.call('POST', '/dev/users', { password: '' })).status).toBe(404)
    expect((await w.call('POST', '/dev/login', { userId: 'lea', password: 'undefined' })).status).toBe(404)
  })

  it('stops an address after ten tries, the right password included, for a quarter of an hour', async () => {
    const w = world()
    for (let i = 0; i < 10; i++) {
      expect((await w.call('POST', '/dev/users', { password: `essai ${i}` })).status).toBe(401)
    }
    expect((await w.call('POST', '/dev/users', { password: PASSWORD })).status).toBe(429)
    expect((await w.call('POST', '/dev/login', { userId: 'lea', password: PASSWORD })).status).toBe(429)
    // Somebody else is not kept out.
    expect((await w.call('POST', '/dev/users', { password: PASSWORD }, '192.0.2.2')).status).toBe(200)

    w.exec('UPDATE auth_otp SET expires_at = 1')
    expect((await w.call('POST', '/dev/users', { password: PASSWORD })).status).toBe(200)
  })

  it('counts only wrong ones: a success starts over', async () => {
    const w = world()
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 8; i++) await w.call('POST', '/dev/users', { password: 'non' })
      expect((await w.call('POST', '/dev/users', { password: PASSWORD })).status).toBe(200)
    }
  })

  it('does not count asking', async () => {
    const w = world()
    for (let i = 0; i < 20; i++) await w.call('GET', '/dev/users')
    expect((await w.call('POST', '/dev/users', { password: PASSWORD })).status).toBe(200)
  })
})

describe('the sign-in code is shown on a local machine only (#909)', () => {
  const ask = async (env: Record<string, unknown>) =>
    (await world(env).call('POST', '/email/request', { email: 'membre-1@example.invalid' })).body

  it('stays out of the answer everywhere else, with or without a mail key', async () => {
    expect(await ask({ DEV_LOGIN_ENABLED: 'true', DEV_LOGIN_PASSWORD: PASSWORD })).toEqual({ ok: true })
    expect(await ask({})).toEqual({ ok: true })
    expect((await ask({ DEV_LOGIN_ENABLED: 'open' })).devCode).toMatch(/^\d{6}$/)
  })
})
