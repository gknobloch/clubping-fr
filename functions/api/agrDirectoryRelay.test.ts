// @vitest-environment node
//
// #857 — the AGR's directory and calendars, relayed for the web as
// its results are (#831). A named page and nothing else: the forms the AGR
// answers with are posted back by the API, never one a browser sent.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import { AGR_PAGES } from '../../src/lib/agrDirectory'
import { agrSiteUrl } from '../../src/lib/agrSites'
import { AGR_CLUBS, AGR_PLAYERS, AGR_PLAYERS_STEP } from '../../src/lib/__fixtures__/agrDirectory'

async function relay() {
  const d1 = migratedD1()
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('landser', '', 'Landser ASL', 0)")
  addMember(d1.exec, { id: 'lou', firstName: 'Lou', email: 'lou@example.fr', clubId: 'landser', role: 'club_admin' })
  addMember(d1.exec, { id: 'max', firstName: 'Max', email: 'max@example.fr', clubId: 'landser' })
  for (const id of ['lou', 'max']) {
    d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
      await sessionKey(`token-${id}`), id, Date.now() + 3_600_000)
  }
  return (body: unknown, token: string | null = 'token-lou') => app.fetch(new Request('http://localhost/api/agr-directory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }), { DB: d1.db })
}

describe('POST /agr-directory (#857)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('hands back a page, running the second step itself', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      new Response(!init?.body ? AGR_CLUBS : String(init.body).includes('result_tab_joueurs') ? AGR_PLAYERS : AGR_PLAYERS_STEP))
    vi.stubGlobal('fetch', fetchMock)
    const post = await relay()
    expect(await (await post({ page: 'clubs' })).json()).toEqual({ html: AGR_CLUBS })
    expect(await (await post({ page: 'players', club: '680036' })).json()).toEqual({ html: AGR_PLAYERS })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      agrSiteUrl('68', AGR_PAGES.clubs), agrSiteUrl('68', AGR_PAGES.players), agrSiteUrl('68', AGR_PAGES.players),
    ])
    // #858: the Bas-Rhin's, when the page says so — a page from before does not.
    await post({ page: 'clubs', site: '67' })
    expect(fetchMock.mock.calls[3][0]).toBe(agrSiteUrl('67', AGR_PAGES.clubs))
  })

  it('says 502 when the AGR does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network') }))
    expect((await (await relay())({ page: 'clubs' })).status).toBe(502)
  })

  it('relays nothing else, and to administrators only', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const post = await relay()
    for (const body of [{}, null, { page: 'clubs', site: '69' }, { page: 'clubs', site: 'https://example.fr' }, { page: 'https://example.fr' }, { page: 'players', club: '680036', result_tab_joueurs: 'a:0:{}' }]) {
      expect((await post(body)).status).toBe(400)
    }
    expect((await post({ page: 'clubs' }, 'token-max')).status).toBe(403)
    expect((await post({ page: 'clubs' }, null)).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
