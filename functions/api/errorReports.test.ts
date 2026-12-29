// @vitest-environment node
//
// `node:sqlite`, every migration: the counting and the caps are SQL.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { EMAILS_PER_DAY, NEW_ERRORS_PER_DAY, recordErrorReport } from './errorReports'
import { addMember, migratedD1 } from './migratedD1.testkit'
import type { ErrorReport } from '../../src/lib/errorReports'

// #887 — somebody hears of an error, once a day and not once per member.

const DAY = 86_400_000
const NOW = Date.UTC(2027, 0, 5, 18)
const report = (over: Partial<ErrorReport> = {}): ErrorReport => ({
  platform: 'ios', source: 'screen', screen: 'match/[gameId]', message: 'x is undefined',
  version: '1.13.0', device: 'iOS 27.1', stack: 'at MatchDetail', ...over,
})

let mail: ReturnType<typeof vi.fn>
beforeEach(() => {
  mail = vi.fn(async () => new Response('{}'))
  vi.stubGlobal('fetch', mail)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const sent = () => mail.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as { to: string[]; subject: string; text: string })

function world() {
  const d1 = migratedD1()
  const env = { DB: d1.db, RESEND_API_KEY: 'k' }
  const post = (body: unknown) => app.fetch(new Request('http://localhost/api/error-reports', {
    method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
  }), env)
  return { ...d1, env, post, rows: () => d1.rows<{ message: string; seen_count: number; emailed_at: number | null }>('SELECT * FROM error_reports') }
}

describe('recordErrorReport', () => {
  it('writes to the contact address, with what is needed to look into it', async () => {
    const { env } = world()
    await recordErrorReport(env, report(), NOW)
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({
      to: ['clubping@leskno.fr'], subject: '[Club Ping] Erreur — App iPhone / iPad 1.13.0, match/[gameId]',
    })
    expect(sent()[0].text).toMatch(/x is undefined[^]*iOS 27\.1[^]*première fois[^]*at MatchDetail/)
  })

  it('counts the same error, and says so again only the next day', async () => {
    const { env, rows } = world()
    await recordErrorReport(env, report(), NOW)
    await recordErrorReport(env, report({ version: '1.13.1' }), NOW + 1000)
    expect(sent()).toHaveLength(1)
    await recordErrorReport(env, report(), NOW + DAY + 1)
    expect(sent()).toHaveLength(2)
    expect(sent()[1].text).toContain('Vue 3 fois depuis le 5 janvier 2027')
    expect(rows()).toHaveLength(1)
  })

  it('never takes the whole day’s e-mails: sign-in codes use the same ones', async () => {
    const { env, rows } = world()
    for (let i = 0; i < EMAILS_PER_DAY + 3; i++) {
      await recordErrorReport(env, report({ screen: `écran ${String.fromCharCode(97 + i)}` }), NOW)
    }
    expect(sent()).toHaveLength(EMAILS_PER_DAY)
    expect(rows()).toHaveLength(EMAILS_PER_DAY + 3)
  })

  it('takes so many new errors a day, and still counts the known ones', async () => {
    const d1 = world()
    d1.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${NEW_ERRORS_PER_DAY})
      INSERT INTO error_reports (key, platform, source, screen, message, first_seen_at, last_seen_at, emailed_at)
      SELECT 'k' || i, 'web', 'screen', '/', 'm', ${NOW}, ${NOW}, ${NOW} FROM n`)
    await recordErrorReport(d1.env, report(), NOW + 1)
    expect(d1.rows()).toHaveLength(NEW_ERRORS_PER_DAY)
  })

  it('forgets what has not been seen for 90 days', async () => {
    const { env, rows } = world()
    await recordErrorReport(env, report({ message: 'old' }), NOW - 91 * DAY)
    await recordErrorReport(env, report({ message: 'new' }), NOW)
    expect(rows().map((r) => r.message)).toEqual(['new'])
  })

  it('tries again when the e-mail did not leave, and never throws', async () => {
    const { env, rows } = world()
    mail.mockResolvedValueOnce(new Response('no', { status: 500 }))
    await recordErrorReport(env, report(), NOW)
    expect(rows()[0].emailed_at).toBeNull()
    await recordErrorReport(env, report(), NOW + 1000)
    expect(rows()[0].emailed_at).toBe(NOW + 1000)
    await expect(recordErrorReport({ DB: null as never }, report())).resolves.toBeUndefined()
  })
})

describe('POST /api/error-reports', () => {
  it('needs no session, and scrubs what a client left in', async () => {
    const { post, rows } = world()
    expect((await post(report({ message: 'no camille@example.fr' }))).status).toBe(204)
    expect(rows()[0].message).toBe('no [e-mail]')
  })
  it('refuses what is not a report, too long, or speaking for the server', async () => {
    const { post, rows } = world()
    expect((await post('not json')).status).toBe(400)
    expect((await post(report({ platform: 'server', source: 'server' }))).status).toBe(400)
    expect((await post('x'.repeat(40_000))).status).toBe(413)
    expect(rows()).toHaveLength(0)
  })
})

describe('the API’s own errors', () => {
  it('answer 500 as before, and are reported under their route, not their address', async () => {
    const d1 = world()
    addMember(d1.exec, { id: 'admin', firstName: 'A', clubId: null, role: 'general_admin' })
    d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)', await sessionKey('t'), 'admin', Date.now() + DAY)
    d1.exec('DROP TABLE club_channels')
    const res = await app.fetch(new Request('http://localhost/api/clubs/club-secret/channels', {
      method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'c', type: 'website', link: 'https://x.fr' }),
    }), d1.env)
    expect(res.status).toBe(500)
    expect(sent()).toHaveLength(1)
    expect(sent()[0].subject).toMatch(/Serveur, POST \/api\/clubs\/:\w+\/channels$/)
    expect(sent()[0].text).toMatch(/no such table: club_channels/)
    expect(sent()[0].text).not.toContain('club-secret')
  })
})
