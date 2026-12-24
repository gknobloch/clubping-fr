import { expect, test, type Page, type Route } from '@playwright/test'
import { agrPage } from '../src/lib/__fixtures__/agrDirectory'

// #857 — a club of the AGR's Haut-Rhin imports its players, then a calendar,
// off the federation's site: no file to find. There is no backend here: the
// relay and what an import writes run on a migrated SQLite
// (functions/api/agrDirectoryRelay.test.ts, federationSchedules.test.ts).

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function signIn(page: Page, { site = true } = {}) {
  const clubId = 'club-agr-680036'
  const user = { id: 'lea', role: 'club_admin', isPlayer: false, firstName: 'Léa', lastName: 'Dubois', email: 'lea@example.fr', clubId }
  const gregory = {
    id: 'greg', firstName: 'Gregory', lastName: 'Dupont', licenseNumber: '', phone: '', status: 'active', clubId,
    licences: [{ federationId: 'agr', number: '351101' }],
  }
  const data = {
    ...Object.fromEntries([
      'divisions', 'competitionGroups', 'groups', 'teams', 'playerPhasePoints', 'playerSeasonCategories', 'playerSeasonLicences',
      'memberGroups', 'trainings', 'trainingSessions', 'trainingAvailabilities', 'matchDays', 'games', 'gameAvailabilities', 'gameSelections',
    ].map((k) => [k, []])),
    clubs: [{
      id: clubId, displayName: 'Landser ASL', isArchived: false, channels: [], affiliationNumber: '',
      addresses: [{ id: 'a', label: 'Salle', street: '', postalCode: '', city: 'Landser', isDefault: true }],
      affiliations: [{ federationId: 'agr', affiliationNumber: '680036', organizationId: 'agr-68' }],
    }],
    users: [user, { ...gregory, role: 'player', isPlayer: true }], players: [gregory],
    federations: [{ id: 'fftt', shortName: 'FFTT', displayName: 'FFTT', isImported: true }, { id: 'agr', shortName: 'AGR', displayName: 'AGR', isImported: false }],
    organizations: [{ id: 'agr-68', type: 'Committee', identifier: '68', name: 'Haut-Rhin', federationId: 'agr' }],
    competitions: [{ id: 'c', displayName: 'Championnat du Haut-Rhin', categories: [], federationId: 'agr', sortOrder: 0, isArchived: false }],
    seasons: [{ id: '27', displayName: '2026/2027', status: 'active' }],
    phases: [{ id: 'phase-agr-27-1', seasonId: '27', name: 'Phase 1', displayName: '2026/2027 Phase 1', status: 'active', federationId: 'agr' }],
  }
  const sent: { schedule?: Record<string, unknown> } = {}
  await page.route('**/api/**', (r) => json(r, { ok: true }))
  await page.route('**/api/auth/me', (r) => json(r, { user, profiles: [] }))
  await page.route('**/api/data', (r) => json(r, data))
  await page.route('**/api/agr-directory', (r) =>
    (site ? json(r, { html: agrPage(r.request().postDataJSON()) }) : json(r, { error: 'unreachable' }, 502)))
  await page.route('**/api/federation-schedules/import', (r) => {
    sent.schedule = r.request().postDataJSON()
    return json(r, { ok: true, created: { division: true, group: true, clubs: 3, teams: 4, matchDays: 2, games: 4 }, updatedGames: 0 })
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
      const phase = dialog.getByRole('button', { name: 'Landser ASL 2 — phase 1' })
      if (name === 'téléphone') expect((await phase.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await phase.click()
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
      await expect(dialog.getByRole('button', { name: 'Landser ASL 1 — phase 1' })).toBeVisible()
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
