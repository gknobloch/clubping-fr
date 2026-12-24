// @vitest-environment node
//
// #831 — the AGR's results pages send no CORS header, so the API
// relays them for the web. One address, one form shape, and a session.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import { agrResultsUrl } from '../../src/lib/agrResults'

const pool = { secteur: '99', phase: '1', championnat: 'MESSIEURS', division: 'EXCELLENCE', poule: 'A' }

async function relay() {
  const d1 = migratedD1()
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('landser', '', 'Landser ASL', 0)")
  addMember(d1.exec, { id: 'lou', firstName: 'Lou', email: 'lou@example.fr', clubId: 'landser' })
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey('token-lou'), 'lou', Date.now() + 3_600_000)
  return (body: unknown, token: string | null = 'token-lou') => app.fetch(new Request('http://localhost/api/agr-results', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }), { DB: d1.db })
}

describe('POST /agr-results (#831)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('posts a poule’s form to the AGR and hands back its page', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>Journée 1</html>'))
    vi.stubGlobal('fetch', fetchMock)
    const res = await (await relay())({ pool })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ html: '<html>Journée 1</html>' })
    expect(fetchMock).toHaveBeenCalledWith(agrResultsUrl('68'), expect.objectContaining({
      method: 'POST', body: 'secteur=99&phase=1&championnat=MESSIEURS&division=EXCELLENCE&poule=A&soumettre=OUI',
    }))
  })

  it('reads the menu for no poule', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>menu</html>'))
    vi.stubGlobal('fetch', fetchMock)
    expect((await (await relay())({ pool: null })).status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith(agrResultsUrl('68'), expect.not.objectContaining({ method: 'POST' }))
    // #858: the other site when the page names it.
    expect((await (await relay())({ pool: null, site: '67' })).status).toBe(200)
    expect(fetchMock).toHaveBeenLastCalledWith(agrResultsUrl('67'), expect.anything())
  })

  it('says 502 when the AGR does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network') }))
    expect((await (await relay())({ pool })).status).toBe(502)
  })

  it('relays nothing but a poule’s form — no other field, no other value', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const post = await relay()
    for (const body of [{ pool: { ...pool, url: 'https://example.org' } }, { pool: { ...pool, division: 'x&y=1' } }, { pool, site: '69' }, {}]) {
      expect((await post(body)).status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('wants a session', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await (await relay())({ pool }, null)).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
