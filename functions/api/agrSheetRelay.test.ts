// @vitest-environment node
//
// #846 — the AGR's match sheets, relayed for the web as its results
// pages are (#831). The sheet takes two posts, and the second carries a
// PHP-serialised row: it is the AGR's own answer, posted back by the API —
// never one a browser sent.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { app } from './[[path]]'
import { sessionKey } from './auth'
import { addMember, migratedD1 } from './migratedD1.testkit'
import { agrConsultationUrl, agrSheetFormBody } from '../../src/lib/agrGameSheet'
import { AGR_SHEET_EXCELLENCE_A_J1, AGR_SHEET_SELECTION } from '../../src/lib/__fixtures__/agrGameSheets'

const rencontre = {
  secteur: '99', phase: '1', championnat: 'MESSIEURS', division: 'EXCELLENCE', poule: 'A', journee: '1', rencontre: '961-968',
}

async function relay() {
  const d1 = migratedD1()
  d1.exec("INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('landser', '', 'Landser ASL', 0)")
  addMember(d1.exec, { id: 'lou', firstName: 'Lou', email: 'lou@example.fr', clubId: 'landser' })
  d1.exec('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)',
    await sessionKey('token-lou'), 'lou', Date.now() + 3_600_000)
  return (body: unknown, token: string | null = 'token-lou') => app.fetch(new Request('http://localhost/api/agr-sheet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }), { DB: d1.db })
}

describe('POST /agr-sheet (#846)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('runs both steps itself, posting back the form the AGR answered with, and hands back the sheet', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      new Response(String(init?.body).includes('MATCH_A_CONSULTER') ? AGR_SHEET_EXCELLENCE_A_J1 : AGR_SHEET_SELECTION))
    vi.stubGlobal('fetch', fetchMock)
    const res = await (await relay())({ rencontre })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ html: AGR_SHEET_EXCELLENCE_A_J1 })
    expect(fetchMock).toHaveBeenNthCalledWith(1, agrConsultationUrl('68'), expect.objectContaining({
      method: 'POST',
      body: 'secteur=99&phase=1&championnat=MESSIEURS&division=EXCELLENCE&poule=A&journee=1&rencontre=961-968&match=OUI',
    }))
    expect(fetchMock).toHaveBeenNthCalledWith(2, agrConsultationUrl('68'), expect.objectContaining({
      method: 'POST', body: agrSheetFormBody(AGR_SHEET_SELECTION),
    }))
  })

  it('reads the menu for no rencontre', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>menu</html>'))
    vi.stubGlobal('fetch', fetchMock)
    const res = await (await relay())({ rencontre: null })
    expect(await res.json()).toEqual({ html: '<html>menu</html>' })
    expect(fetchMock).toHaveBeenCalledWith(agrConsultationUrl('68'), expect.not.objectContaining({ method: 'POST' }))
  })

  it('says « no sheet » as an empty page, and 502 when the AGR does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html></html>')))
    expect(await (await (await relay())({ rencontre })).json()).toEqual({ html: '' })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network') }))
    expect((await (await relay())({ rencontre })).status).toBe(502)
  })

  it('relays nothing but a selection — never a serialised row from the browser', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const post = await relay()
    for (const body of [
      { rencontre: { ...rencontre, tableau_infos_du_match: 'a:1:{i:0;s:1:"x";}' } },
      { rencontre: { ...rencontre, rencontre: '961-968&MATCH_A_CONSULTER=OUI' } },
      { rencontre: { ...rencontre, division: 'x&y=1' } },
      { rencontre, site: '69' },
      {},
    ]) {
      expect((await post(body)).status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('wants a session', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await (await relay())({ rencontre }, null)).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
