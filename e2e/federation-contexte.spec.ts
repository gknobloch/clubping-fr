import { expect, test, type Page } from '@playwright/test'

// #852 — a club of two federations: the one picked holds from screen to
// screen, and after opening a team, until the member picks the other.

const CLUB = 'club-fftt-06680901'
const EMPTY = [
  'competitionGroups', 'playerPhasePoints', 'playerSeasonCategories', 'playerSeasonLicences', 'memberGroups', 'trainings',
  'trainingSessions', 'trainingAvailabilities', 'gameAvailabilities', 'gameSelections', 'organizations', 'games',
]

async function signIn(page: Page, over: Record<string, unknown> = {}, held: Record<string, unknown> = {}) {
  const user = { id: 'lea', role: 'club_admin', isPlayer: false, firstName: 'Léa', lastName: 'Dubois', email: 'lea@example.fr', clubId: CLUB, ...over }
  const of = (fed: string) => (fed === 'agr' ? 'phase-agr-27-1' : 'phase-27-1')
  const feds = ['fftt', 'agr']
  const data = {
    ...Object.fromEntries(EMPTY.map((k) => [k, []])),
    clubs: [{ id: CLUB, displayName: 'Valmont TT', isArchived: false, addresses: [], channels: [], affiliationNumber: '06680901', affiliations: [{ federationId: 'agr', affiliationNumber: '680901' }] }],
    users: [user],
    players: [
      { id: 'noe', firstName: 'Noé', lastName: 'Bertin', licenseNumber: '6890001', licences: [{ federationId: 'agr', number: '901' }] },
      { id: 'max', firstName: 'Max', lastName: 'Colin', licenseNumber: '6890002' },
    ].map((p) => ({ ...p, clubId: CLUB, status: 'active', phone: '' })),
    federations: [{ id: 'fftt', shortName: 'FFTT', displayName: 'FFTT', isImported: true }, { id: 'agr', shortName: 'AGR', displayName: 'AGR', isImported: false }],
    competitions: feds.map((f) => ({ id: `c-${f}`, displayName: `Championnat ${f}`, categories: [], federationId: f, sortOrder: 0, isArchived: false })),
    seasons: [{ id: '27', displayName: '2026/2027', status: 'active' }],
    phases: feds.map((f) => ({ id: of(f), seasonId: '27', name: 'Phase 1', displayName: '2026/2027 Phase 1', status: 'active', federationId: f })),
    divisions: feds.map((f) => ({ id: `d-${f}`, phaseId: of(f), competitionId: `c-${f}`, displayName: f === 'agr' ? 'Excellence' : 'GE 5', rank: 1, playersPerGame: 4, isArchived: false })),
    groups: feds.map((f) => ({ id: `g-${f}`, divisionId: `d-${f}`, number: 1, teamIds: [`t-${f}`], isArchived: false })),
    teams: feds.map((f) => ({
      id: `t-${f}`, clubId: CLUB, phaseId: of(f), number: 1, divisionId: `d-${f}`, groupId: `g-${f}`, gameLocationId: '', defaultDay: '', defaultTime: '',
      captainId: '', playerIds: ['noe'], isArchived: false,
    })),
    matchDays: feds.map((f) => ({ id: `m-${f}`, groupId: `g-${f}`, number: 1, date: '2026-10-03' })),
    ...held,
  }
  await page.route('**/api/**', (r) => r.fulfill({ json: { ok: true } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user, profiles: [] } }))
  await page.route('**/api/data*', (r) => r.fulfill({ json: data }))
  await page.addInitScript(() => localStorage.setItem('pp-club-session', 'session'))
}

test('la fédération choisie suit d’un écran à l’autre, jusqu’à la suivante', async ({ page }) => {
  await signIn(page)
  const chosen = (name: string) => expect(page.getByRole('radio', { name })).toBeChecked()
  const nav = (name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click()

  await page.goto('/equipes')
  await chosen('FFTT')
  await page.getByRole('radio', { name: 'AGR' }).click()

  // A team opened, and back.
  await page.getByRole('link', { name: /Valmont TT 1/ }).click()
  await expect(page).toHaveURL('/equipes/t-agr')
  await page.getByRole('link', { name: /Équipes/ }).last().click()
  await expect(page).toHaveURL('/equipes')
  await chosen('AGR')
  await expect(page.getByText('Excellence').first()).toBeVisible()

  // Another screen, and a reload.
  await nav('Journées')
  await expect(page).toHaveURL(/\/journees/)
  await chosen('AGR')
  await page.reload()
  await chosen('AGR')

  // The other one, from here on.
  await page.getByRole('radio', { name: 'FFTT' }).click()
  await nav('Équipes')
  await chosen('FFTT')
  await expect(page.getByText('GE 5').first()).toBeVisible()
})

test('la phase choisie suit aussi, des Équipes aux Journées et à la fiche équipe', async ({ page }) => {
  const phase = (n: number, status: string) => ({
    id: `phase-27-${n}`, seasonId: '27', name: `Phase ${n}`, displayName: `2026/2027 Phase ${n}`, status, federationId: 'fftt',
  })
  const team = (n: number, id = `t-p${n}`, clubId = CLUB) => ({
    id, clubId, phaseId: `phase-27-${n}`, number: 1, divisionId: `d-${n}`, groupId: `g-${n}`, gameLocationId: '',
    defaultDay: '', defaultTime: '', captainId: '', playerIds: ['noe'], isArchived: false,
  })
  // A team's own page only pages through phases that have a calendar.
  await signIn(page, {}, {
    phases: [phase(1, 'archived'), phase(2, 'active')],
    divisions: [1, 2].map((n) => ({ id: `d-${n}`, phaseId: `phase-27-${n}`, competitionId: 'c-fftt', displayName: 'GE 5', rank: 1, playersPerGame: 4, isArchived: false })),
    groups: [1, 2].map((n) => ({ id: `g-${n}`, divisionId: `d-${n}`, number: 1, teamIds: [`t-p${n}`, `o-${n}`], isArchived: false })),
    teams: [1, 2].flatMap((n) => [team(n), team(n, `o-${n}`, 'club-other')]),
    matchDays: [1, 2].map((n) => ({ id: `m-${n}`, groupId: `g-${n}`, number: 1, date: n === 1 ? '2026-10-03' : '2027-01-16' })),
    games: [1, 2].map((n) => ({ id: `gm-${n}`, matchDayId: `m-${n}`, homeTeamId: `t-p${n}`, awayTeamId: `o-${n}` })),
  })
  const shows = (n: number) => expect(page.getByText(`Saison 2026/2027 Phase ${n}`).filter({ visible: true }).first()).toBeVisible()
  const nav = (name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click()

  await page.goto('/equipes')
  await shows(2)
  await page.getByRole('button', { name: 'Phase précédente' }).click()
  await shows(1)
  await nav('Journées')
  await expect(page).toHaveURL(/\/journees/)
  await shows(1)
  await page.reload()
  await shows(1)

  // Paged on a team's own page, it holds for the lists after it.
  await nav('Équipes')
  await page.getByRole('link', { name: /Valmont TT 1/ }).click()
  await expect(page).toHaveURL('/equipes/t-p1')
  await page.getByRole('button', { name: 'Phase suivante' }).click()
  await page.getByRole('link', { name: /Équipes/ }).last().click()
  await shows(2)
})

test('une équipe ouverte par un lien donne sa fédération aux écrans suivants', async ({ page }) => {
  await signIn(page)
  await page.goto('/equipes/t-agr')
  await expect(page.getByRole('heading', { name: 'Valmont TT 1' })).toBeVisible()
  await page.getByRole('navigation').getByRole('link', { name: 'Journées', exact: true }).click()
  await expect(page.getByRole('radio', { name: 'AGR' })).toBeChecked()
})

test('la liste des joueurs, une fiche et une équipe suivent la même fédération', async ({ page }) => {
  await signIn(page)
  await page.goto('/joueurs')
  await expect(page.getByRole('radio', { name: 'Tous' })).toBeChecked()
  await expect(page.getByRole('link', { name: /Max Colin/ })).toBeVisible()

  await page.getByRole('radio', { name: 'AGR' }).click()
  await expect(page.getByRole('link', { name: /Max Colin/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Importer la liste AGR' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Importer depuis la FFTT' })).toHaveCount(0)

  // One « Phase 1 », not one of each side by side.
  await page.getByRole('link', { name: /Noé Bertin/ }).click()
  await expect(page.getByRole('radio', { name: 'AGR' })).toBeChecked()
  const phase = page.getByRole('heading', { name: 'Saison 2026/2027 Phase 1' })
  await expect(phase).toHaveCount(1)
  await page.getByRole('radio', { name: 'FFTT' }).click()
  await expect(phase).toHaveCount(1)

  // The team says whose it is.
  await page.getByRole('link', { name: 'Valmont TT 1' }).click()
  await expect(page).toHaveURL('/equipes/t-fftt')
  await expect(page.getByTestId('federation-tag')).toHaveText('FFTT')
  await page.getByRole('link', { name: 'Joueurs', exact: true }).click()
  await expect(page.getByRole('radio', { name: 'FFTT' })).toBeChecked()
})

// #877 — somebody who runs the FFTT's side of a club has nothing to do on its
// AGR side, and no switch to it.
test('un administrateur pour la FFTT seulement n’a pas l’autre côté du club', async ({ page }) => {
  await signIn(page, { adminFederations: ['fftt'] })
  await page.goto('/equipes')
  await expect(page.getByText('GE 5').first()).toBeVisible()
  await expect(page.getByRole('radio', { name: 'AGR' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Importer depuis la FFTT' })).toBeVisible()
  await page.goto('/joueurs')
  await expect(page.getByRole('link', { name: /Max Colin/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Importer la liste AGR' })).toHaveCount(0)
  // A team of the other side opened by a link reads as it does for a member.
  await page.goto('/equipes/t-agr')
  await expect(page.getByRole('heading', { name: 'Valmont TT 1' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Modifier/ })).toHaveCount(0)
})

test('la page du club nomme les administrateurs d’une fédération à la fois', async ({ page }) => {
  await signIn(page)
  await page.goto('/club')
  const admins = page.getByRole('region', { name: 'Administrateurs FFTT' })
  await expect(admins.getByText('Léa Dubois')).toBeVisible()
  await page.getByRole('radio', { name: 'AGR' }).click()
  const theirs = page.getByRole('region', { name: 'Administrateurs AGR' })
  await expect(theirs.getByText('1 / 5')).toBeVisible()
  await theirs.getByRole('button', { name: '+ Désigner un membre' }).click()
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith(`/clubs/${CLUB}/admins`) && r.method() === 'POST'),
    page.getByRole('dialog').getByRole('button', { name: /Max Colin/ }).click(),
  ])
  expect(request.postDataJSON()).toEqual({ userId: 'max', federationId: 'agr' })
})
