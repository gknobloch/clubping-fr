import { expect, test, type Page, type Route } from '@playwright/test'
import { agr67Page } from '../src/lib/__fixtures__/agrBasRhin'
import { agrPage } from '../src/lib/__fixtures__/agrDirectory'

// #857 — a club of the AGR's Haut-Rhin imports its players, then a calendar,
// off the federation's site: no file to find. There is no backend here: the
// relay and what an import writes run on a migrated SQLite
// (functions/api/agrDirectoryRelay.test.ts, federationSchedules.test.ts).

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const HAUT_RHIN = { id: 'club-agr-680036', name: 'Landser ASL', number: '680036', organizationId: 'agr-68', championship: 'Championnat du Haut-Rhin' }
const BAS_RHIN = { id: 'club-agr-670901', name: 'Bremmelbach Etoile', number: '670901', organizationId: 'agr-67', championship: 'Championnat du Bas-Rhin' }

async function signIn(page: Page, { site = true, club = HAUT_RHIN, divisions = [] as object[], role = 'club_admin', phases = [1] } = {}) {
  const clubId = club.id
  const user = { id: 'lea', role, isPlayer: false, firstName: 'Léa', lastName: 'Dubois', email: 'lea@example.fr', ...(role === 'club_admin' ? { clubId } : {}) }
  const gregory = {
    id: 'greg', firstName: 'Gregory', lastName: 'Dupont', licenseNumber: '', phone: '', status: 'active', clubId,
    licences: [{ federationId: 'agr', number: '351101' }],
  }
  const data = {
    ...Object.fromEntries([
      'competitionGroups', 'groups', 'teams', 'playerPhasePoints', 'playerSeasonCategories', 'playerSeasonLicences',
      'memberGroups', 'trainings', 'trainingSessions', 'trainingAvailabilities', 'matchDays', 'games', 'gameAvailabilities', 'gameSelections',
    ].map((k) => [k, []])),
    divisions,
    clubs: [{
      id: clubId, displayName: club.name, isArchived: false, channels: [], affiliationNumber: '',
      addresses: [{ id: 'a', label: 'Salle', street: '', postalCode: '', city: 'Landser', isDefault: true }],
      affiliations: [{ federationId: 'agr', affiliationNumber: club.number, organizationId: club.organizationId }],
    }],
    users: [user, { ...gregory, role: 'player', isPlayer: true }], players: [gregory],
    federations: [{ id: 'fftt', shortName: 'FFTT', displayName: 'FFTT', isImported: true }, { id: 'agr', shortName: 'AGR', displayName: 'AGR', isImported: false }],
    organizations: [['68', 'Haut-Rhin'], ['67', 'Bas-Rhin']]
      .map(([identifier, name]) => ({ id: `agr-${identifier}`, type: 'Committee', identifier, name, federationId: 'agr' })),
    competitions: [{ id: 'c', displayName: club.championship, categories: [], federationId: 'agr', sortOrder: 0, isArchived: false }],
    seasons: [{ id: '27', displayName: '2026/2027', status: 'active' }],
    phases: phases.map((n) => ({
      id: `phase-agr-27-${n}`, seasonId: '27', name: `Phase ${n}`, displayName: `2026/2027 Phase ${n}`, status: n === 1 ? 'active' : 'upcoming', federationId: 'agr',
    })),
  }
  const sent: { schedule?: Record<string, unknown>; division?: Record<string, unknown> } = {}
  await page.route('**/api/**', (r) => json(r, { ok: true }))
  await page.route('**/api/auth/me', (r) => json(r, { user, profiles: [] }))
  // A launch gets the club's part; the import asks for every club's (#889).
  await page.route('**/api/data*', (r) =>
    json(r, r.request().url().includes('scope=club') ? { ...data, isPartial: true } : data))
  await page.route('**/api/agr-directory', (r) => {
    const ref = r.request().postDataJSON() as { page: string; site: string }
    return site ? json(r, { html: ref.site === '67' ? agr67Page(ref) : agrPage(ref) }) : json(r, { error: 'unreachable' }, 502)
  })
  await page.route('**/api/federation-schedules/import', (r) => {
    sent.schedule = r.request().postDataJSON()
    return json(r, { ok: true, created: { division: true, group: true, clubs: 3, teams: 4, matchDays: 2, games: 4 }, updatedGames: 0 })
  })
  await page.route('**/api/divisions/*', (r) => {
    sent.division = r.request().postDataJSON()
    return json(r, { ok: true })
  })
  await page.addInitScript(() => localStorage.setItem('pp-club-session', 'session'))
  return sent
}

test.describe('Importer depuis le site de l’AGR (#857)', () => {
  test('la liste des joueurs se lit à l’ouverture', async ({ page }) => {
    await signIn(page)
    await page.goto('/joueurs')
    await page.getByRole('button', { name: 'Importer la liste AGR' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('3 licences')).toBeVisible()
    const summary = dialog.getByRole('region', { name: 'Résumé de l’import' })
    await expect(summary.getByText('2 nouveaux joueurs')).toBeVisible()
    await expect(summary.getByText('1 joueur mis à jour')).toBeVisible()
    await dialog.getByRole('button', { name: 'Importer la sélection' }).click()
    await expect(dialog.getByText('2 joueurs créés · 1 mis à jour.')).toBeVisible()
  })

  for (const [name, viewport] of [['ordinateur', { width: 1280, height: 800 }], ['téléphone', { width: 375, height: 700 }]] as const) {
    test(`le calendrier d’une équipe, avec son capitaine publié — ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      const sent = await signIn(page)
      await page.goto('/equipes')
      await page.getByRole('button', { name: 'Importer un calendrier' }).click()
      const dialog = page.getByRole('dialog')
      const phase = dialog.getByRole('checkbox', { name: 'Landser ASL 2, Promotion Honneur · Poule A — phase 1' })
      if (name === 'téléphone') expect((await phase.locator('xpath=..').boundingBox())!.height).toBeGreaterThanOrEqual(44)
      // A phase nobody created here takes no calendar.
      await expect(dialog.getByRole('checkbox', { name: 'Toutes les équipes — phase 2' })).toBeDisabled()
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await phase.check()
      await dialog.getByRole('button', { name: 'Vérifier le calendrier' }).click()
      await expect(dialog.getByText('Promotion Honneur · Poule A · Phase 1')).toBeVisible()
      await expect(dialog.getByLabel('Capitaine — Landser ASL 2')).toHaveValue('greg')
      // Two published players the club has not imported yet: named, not dropped.
      await expect(dialog.getByText(/Pas encore dans le club : MARTIN Lucas, BERNARD Jean pierre/)).toBeVisible()
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
      await expect(dialog.getByText(/Poule créée/)).toBeVisible()
      expect(sent.schedule).toMatchObject({ division: 'Promotion Honneur', poolNumber: 1, captains: [{ number: 2, playerId: 'greg' }] })
      // On to the next team, without leaving.
      await dialog.getByRole('button', { name: 'Importer un autre calendrier' }).click()
      await expect(dialog.getByRole('checkbox', { name: 'Landser ASL 1, Excellence · Poule A — phase 1' })).toBeVisible()
    })

    test(`toutes les équipes d’une phase en une fois (#852) — ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await signIn(page)
      const divisions: unknown[] = []
      await page.route('**/api/agr-directory', (r) => {
        const ref = r.request().postDataJSON() as { page: string; division?: string }
        const html = agrPage(ref)
        return json(r, { html: ref.page === 'calendar' && ref.division === 'EXCELLENCE'
          ? html.replace('PROMOTION HONNEUR', 'EXCELLENCE').replace(/LANDSER {2}ASL 2/g, 'LANDSER  ASL 1') : html })
      })
      await page.route('**/api/federation-schedules/import', (r) => {
        divisions.push(r.request().postDataJSON().division)
        return json(r, { ok: true, created: { division: true, group: true, clubs: 3, teams: 4, matchDays: 2, games: 4 }, updatedGames: 0 })
      })
      await page.goto('/equipes')
      await page.getByRole('button', { name: 'Importer un calendrier' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('checkbox', { name: 'Toutes les équipes — phase 1' }).check()
      await dialog.getByRole('button', { name: 'Vérifier 2 calendriers' }).click()
      const honneur = dialog.getByRole('region', { name: 'Promotion Honneur · Poule A · Phase 1' })
      await expect(honneur.getByText('Prêt')).toBeVisible()
      await expect(dialog.getByRole('region', { name: 'Excellence · Poule A · Phase 1' })).toBeVisible()
      await honneur.getByRole('button', { name: 'Vérifier' }).click()
      await expect(honneur.getByLabel('Capitaine — Landser ASL 2')).toBeVisible()
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await dialog.getByRole('button', { name: 'Importer 2 poules' }).click()
      await expect(dialog.getByText(/Poule créée/)).toHaveCount(2)
      expect(divisions.sort()).toEqual(['Excellence', 'Promotion Honneur'])
    })

    test(`une poule et sa phase retour se vérifient une seule fois (#852) — ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await signIn(page, { phases: [1, 2] })
      const imported: { phaseId: string; captains: unknown }[] = []
      await page.route('**/api/agr-directory', (r) => {
        const ref = r.request().postDataJSON() as { page: string; phase?: string }
        const html = agrPage(ref)
        return json(r, { html: ref.page === 'calendar' && ref.phase === '3' ? html?.replace('1&egrave;re Phase', '2&egrave;me Phase') : html })
      })
      await page.route('**/api/federation-schedules/import', (r) => {
        const { phaseId, captains } = r.request().postDataJSON()
        imported.push({ phaseId, captains })
        return json(r, { ok: true, created: { division: true, group: true, clubs: 3, teams: 4, matchDays: 2, games: 4 }, updatedGames: 0 })
      })
      await page.goto('/equipes')
      await page.getByRole('button', { name: 'Importer un calendrier' }).click()
      const dialog = page.getByRole('dialog')
      for (const n of [1, 2]) await dialog.getByRole('checkbox', { name: `Landser ASL 2, Promotion Honneur · Poule A — phase ${n}` }).check()
      await dialog.getByRole('button', { name: 'Vérifier 2 calendriers' }).click()
      await expect(dialog.getByText('Promotion Honneur · Poule A · Phases 1 et 2')).toBeVisible()
      await expect(dialog.getByLabel('Compétition')).toHaveCount(1)
      await expect(dialog.getByLabel('Capitaine — Landser ASL 2')).toHaveValue('greg')
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
      await expect(dialog.getByText(/^Phase [12] — Poule créée/)).toHaveCount(2)
      const captains = [{ club: 'LANDSER ASL', number: 2, playerId: 'greg' }]
      expect(imported).toEqual([{ phaseId: 'phase-agr-27-1', captains }, { phaseId: 'phase-agr-27-2', captains }])
    })
  }

  test('le site ne répond pas : le PDF reste', async ({ page }) => {
    await signIn(page, { site: false })
    await page.goto('/equipes')
    await page.getByRole('button', { name: 'Importer un calendrier' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/Le site de l’AGR ne répond pas/)).toBeVisible()
    await expect(dialog.getByText('Ou choisir le PDF du calendrier…')).toBeVisible()
  })
})

// #858 — the Bas-Rhin's site: a division per sector, ententes, its own formats.
test.describe('Le Bas-Rhin (#858)', () => {
  const promotion = (id: string, over: object) => ({
    id, phaseId: 'phase-agr-27-1', displayName: 'Promotion Honneur', rank: 1, playersPerGame: 4, isArchived: false,
    competitionId: 'c', organizationId: 'agr-67', ...over,
  })

  for (const [name, viewport] of [['ordinateur', { width: 1280, height: 800 }], ['téléphone', { width: 375, height: 700 }]] as const) {
    test(`le calendrier de l’entente du club, dans la division de son secteur — ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      const sent = await signIn(page, {
        club: BAS_RHIN, divisions: [promotion('strasbourg', { sector: '2' }), promotion('haguenau', { sector: '4', rank: 2, scoreTotal: 18 })],
      })
      await page.goto('/equipes')
      await page.getByRole('button', { name: 'Importer un calendrier' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('checkbox', { name: 'Bremmelbach Etoile 1, Promotion Honneur · Poule A — phase 1' }).check()
      await dialog.getByRole('button', { name: 'Vérifier le calendrier' }).click()
      await expect(dialog.getByText('Promotion Honneur · Poule A · Phase 1 · Haguenau - Wissembourg')).toBeVisible()
      await expect(dialog.getByLabel('Division')).toHaveValue('haguenau')
      await expect(dialog.getByLabel('Joueurs par rencontre').locator('option:checked')).toHaveText('4 (18 parties)')
      await expect(dialog.getByLabel('ENT. SOULTZ S/F/BREMMELBACH')).toHaveValue(BAS_RHIN.id)
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
      await expect(dialog.getByRole('button', { name: 'Importer un autre calendrier' })).toBeVisible()
      expect(sent.schedule).toMatchObject({ divisionId: 'haguenau', organizationId: 'agr-67', sector: '4', scoreTotal: 18 })
    })
  }

  test('sans championnat du Bas-Rhin, rien ne va dans celui du Haut-Rhin (#852)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    const sent = await signIn(page, { club: { ...BAS_RHIN, championship: 'Championnat du Haut-Rhin' } })
    await page.goto('/equipes')
    await page.getByRole('button', { name: 'Importer un calendrier' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/Non proposés : Promotion Honneur 1, Division I 2\. L’application n’a pas de « Championnat du Bas-Rhin »/)).toBeVisible()
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(sent.schedule).toBeUndefined()
  })

  test('Divisions dit le secteur, et le corrige', async ({ page }) => {
    const sent = await signIn(page, { club: BAS_RHIN, role: 'general_admin', divisions: [promotion('strasbourg', { sector: '2' })] })
    await page.goto('/divisions')
    await page.getByRole('radio', { name: 'AGR' }).click()
    await expect(page.getByText('Promotion Honneur · Strasbourg')).toBeVisible()
    await page.getByRole('button', { name: 'Modifier' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Secteur').selectOption('Haguenau - Wissembourg')
    await dialog.getByLabel('Parties par rencontre').selectOption('18')
    await dialog.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(page.getByText('Promotion Honneur · Haguenau - Wissembourg')).toBeVisible()
    expect(sent.division).toMatchObject({ sector: '4', scoreTotal: 18 })
  })
})
