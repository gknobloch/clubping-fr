import { expect, test, type Page, type Route } from '@playwright/test'
import { loginAs } from './helpers'

// #852 — a club invited by a link. There is no backend here: the API's own
// rules run on a migrated SQLite (functions/api/clubInvitations.test.ts); this
// is the page's half, from the link to the first steps, and the general
// admin's list.

const TOKEN = 'a'.repeat(64)
const FFTT = { id: 'fftt', number: '06680901' }
const AGR = { id: 'agr', number: '680901' }

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** The API as one invitation meets it; `sent` collects what the page posts. */
async function mockInvitation(page: Page, federations: Array<typeof FFTT>, hasAdmin = false, licences: Record<string, unknown[]> = {}, played: { clubs?: unknown[] } & Record<string, unknown[]> = {}, side: { administers?: string[]; setsUp?: boolean } = {}) {
  const sent: Record<string, Record<string, unknown>> = {}
  let signedIn = false
  const clubId = federations[0].id === 'fftt' ? 'club-fftt-06680901' : 'club-agr-680901'
  const user = { id: 'user-lea', role: 'club_admin', isPlayer: false, firstName: 'Léa', lastName: 'Dubois', email: 'lea@example.fr', clubId }
  const affiliations = federations.filter((f) => f.id === 'agr').map((f) => ({ federationId: 'agr', affiliationNumber: f.number }))
  const club = {
    id: clubId, displayName: 'Valmont TT', isArchived: false, addresses: [], channels: [],
    affiliationNumber: federations[0].id === 'fftt' ? FFTT.number : '', affiliations,
  }
  const empty = Object.fromEntries([
    'divisions', 'competitions', 'competitionGroups', 'groups', 'teams', 'players', 'playerPhasePoints',
    'playerSeasonCategories', 'playerSeasonLicences', 'memberGroups', 'trainings', 'trainingSessions',
    'trainingAvailabilities', 'matchDays', 'games', 'gameAvailabilities', 'gameSelections',
  ].map((k) => [k, []]))
  await page.route('**/api/auth/me', (r) => json(r, signedIn ? { user, profiles: [] } : {}, signedIn ? 200 : 401))
  await page.route('**/api/data*', (r) => (signedIn
    ? json(r, {
      ...empty, ...played, clubs: [club, ...played.clubs ?? []], users: [user],
      federations: [{ id: 'fftt', shortName: 'FFTT', name: 'FFTT' }, { id: 'agr', shortName: 'AGR', name: 'AGR' }],
      seasons: [{ id: '27', displayName: '2026/2027', status: 'active' }],
      phases: [{ id: 'phase-27-1', seasonId: '27', name: 'phase1', displayName: 'Phase 1', status: 'active' }],
      clubFirstSteps: hasAdmin ? [] : [{ clubId, checked: false, shared: false, done: false }],
    })
    : json(r, { error: 'unauthorized' }, 401)))
  await page.route('**/api/clubs/*/first-steps', (r) => json(r, { ok: true }))
  // The hall, read by the browser from FFTT: not here.
  await page.route('**/xml_club_detail.php**', (r) => r.fulfill({ status: 503 }))
  await page.route('**/xml_licence_b.php**', (r) => r.fulfill({ contentType: 'text/xml', body: '<liste/>' }))
  await page.route('**/api/invitations/*', (r) => {
    const step = r.request().url().split('/').pop()!
    const body = r.request().postDataJSON() as Record<string, unknown>
    sent[step] = body
    if (step === 'open') return json(r, { status: 'opened', clubName: 'Valmont TT', federations, hasAdmin, setsUp: !hasAdmin, ...side, email: 'l•••@example.fr' })
    if (step === 'licences') return json(r, { licences })
    if (step === 'accept') {
      signedIn = true
      return json(r, { token: 'session', user, profiles: [] })
    }
    return json(r, { ok: true, known: false, firstName: 'Léa', lastName: 'Dubois' })
  })
  return sent
}

/** From the link to the name: no address typed, and the name is already there. */
async function proveAddress(page: Page) {
  await page.goto(`/invitation/${TOKEN}`)
  await expect(page.getByText('Valmont TT', { exact: true })).toBeVisible()
  await expect(page.getByText('l•••@example.fr')).toBeVisible()
  await page.getByRole('button', { name: 'Recevoir un code' }).click()
  await page.getByLabel('Code reçu par e-mail').fill('123456')
  await page.getByRole('button', { name: 'Continuer' }).click()
  await expect(page.getByLabel('Prénom')).toHaveValue('Léa')
  await expect(page.getByLabel('Nom', { exact: true })).toHaveValue('Dubois')
}

async function acceptInvitation(page: Page) {
  await proveAddress(page)
  await page.getByRole('button', { name: 'Je confirme' }).click()
}

const CASES = [
  { name: 'un club de la FFTT', federations: [FFTT], numbers: 'FFTT n° 06680901', says: /^FFTT : la liste/, silent: 'AGR' },
  { name: 'un club de l’AGR seule', federations: [AGR], numbers: 'AGR n° 680901', says: /^AGR : la liste du club/, silent: 'FFTT' },
  { name: 'un club des deux', federations: [FFTT, AGR], numbers: 'FFTT n° 06680901 · AGR n° 680901', says: /^FFTT : .* ; AGR : /, silent: null },
]

test.describe('Invitation d’un club (#852)', () => {
  for (const c of CASES) {
    test(`du lien aux premiers pas — ${c.name}`, async ({ page }) => {
      const sent = await mockInvitation(page, c.federations)
      await page.goto(`/invitation/${TOKEN}`)
      await expect(page.getByText(c.numbers)).toBeVisible()
      await expect(page.getByText(/pour la FFTT comme pour l’AGR : ses licenciés/)).toHaveCount(c.federations.length > 1 ? 1 : 0)
      await acceptInvitation(page)

      await expect(page).toHaveURL('/premiers-pas')
      expect(sent.accept).toMatchObject({ token: TOKEN, code: '123456', firstName: 'Léa', lastName: 'Dubois' })
      expect(sent.accept.licences).toEqual(Object.fromEntries(c.federations.map((f) => [f.id, ''])))
      const members = page.getByTestId('first-step-members')
      await expect(members.getByText(c.says)).toBeVisible()
      if (c.silent) await expect(members).not.toContainText(c.silent)

      // A step a person vouches for; then the club and the accueil count what is left.
      await page.getByRole('button', { name: 'La fiche est à jour' }).click()
      await expect(page.getByTestId('first-step-club').getByText('fait')).toBeAttached()
    })
  }

  test('un club des deux, invité pour l’AGR seule (#877)', async ({ page }) => {
    await mockInvitation(page, [FFTT, AGR], true, {}, {}, { administers: ['agr'], setsUp: true })
    await page.goto(`/invitation/${TOKEN}`)
    await expect(page.getByText(/votre club sur Club Ping pour l’AGR : ses licenciés/)).toBeVisible()
    await expect(page.getByText(/a un administrateur\. Vous le deviendrez aussi/)).toBeVisible()
    await proveAddress(page)
    await expect(page.getByText('Je confirme vouloir administrer Valmont TT pour l’AGR sur Club Ping.')).toBeVisible()
    await page.getByRole('button', { name: 'Je confirme' }).click()
    // Somebody runs the FFTT's side; this one is still to set up.
    await expect(page).toHaveURL('/premiers-pas')
  })

  test('ce qui reste se lit sur l’accueil et sur le club', async ({ page }) => {
    await mockInvitation(page, [FFTT])
    await acceptInvitation(page)
    await expect(page).toHaveURL('/premiers-pas')
    // Nothing played yet: the results are not even mentioned.
    await expect(page.getByTestId('first-step-results')).toHaveCount(0)
    await page.goto('/club')
    await expect(page.getByRole('link', { name: /Premiers pas.*Il reste 5 étapes/ })).toBeVisible()
    await page.goto('/')
    await page.getByRole('link', { name: /Premiers pas du club/ }).click()
    await expect(page).toHaveURL('/premiers-pas')
    await page.getByRole('button', { name: 'Ne plus afficher ces étapes' }).click()
    await expect(page).toHaveURL('/club')
    await expect(page.getByRole('link', { name: /Premiers pas/ })).toHaveCount(0)
  })

  test('les résultats déjà là s’importent des premiers pas, sans compter dans ce qui reste', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    const team = (id: string, clubId: string) => ({
      id, clubId, phaseId: 'phase-27-1', number: 1, divisionId: '198609', groupId: 'g', gameLocationId: '', defaultDay: '', defaultTime: '',
      captainId: '', playerIds: [], isArchived: false,
    })
    await mockInvitation(page, [FFTT], false, {}, {
      clubs: [{ id: 'club-fftt-06680902', displayName: 'Beauval TT', isArchived: false, addresses: [], channels: [], affiliationNumber: '06680902', affiliations: [] }],
      divisions: [{ id: '198609', phaseId: 'phase-27-1', displayName: 'GE 1', rank: 1, playersPerGame: 4, isArchived: false }],
      groups: [{ id: 'g', divisionId: '198609', number: 1, teamIds: ['t1', 't2'], isArchived: false }],
      teams: [team('t1', 'club-fftt-06680901'), team('t2', 'club-fftt-06680902')],
      matchDays: [{ id: 'md', groupId: 'g', number: 1, date: '2025-09-27' }],
      games: [{ id: 'gm', matchDayId: 'md', homeTeamId: 't2', awayTeamId: 't1', date: '2025-09-27' }],
      players: [{ id: 'gael', firstName: 'Gaël', lastName: 'Martin', licenseNumber: '681234', phone: '', status: 'active', clubId: 'club-fftt-06680901' }],
      playerSeasonLicences: [{ seasonId: '27', playerId: 'gael' }],
    })
    await page.route('**/api/games/gm/score', (r) => json(r, { ok: true }))
    await page.route('**/api/game-selections/set', (r) => json(r, { ok: true }))
    const xml = (body: string) => `<?xml version="1.0"?><liste>${body}</liste>`
    await page.route('**/fftt.dafunker.com/**', (r) => {
      const url = r.request().url()
      return r.fulfill({ contentType: 'text/xml', body: url.includes('xml_chp_renc.php')
        ? xml('<resultat><equa>BEAUVAL TT 1</equa><equb>VALMONT TT 1</equb></resultat><joueur><xja>DURAND Luc</xja><xca>M 900pts</xca><xjb>MARTIN Gael</xjb><xcb>M 950pts</xcb></joueur>')
        : url.includes('xml_equipe.php')
          ? xml('<equipe><libequipe>VALMONT TT 1 - Phase 1</libequipe><libdivision>GE 1 Phase 1 Poule 1</libdivision><liendivision><![CDATA[cx_poule=4242&D1=198609&organisme_pere=14]]></liendivision></equipe>')
          : url.includes('cx_poule=4242')
            ? xml('<tour><libelle>Poule 1 - tour n°1 du 27/09/2025</libelle><equa>BEAUVAL TT 1</equa><equb>VALMONT TT 1</equb><scorea>4</scorea><scoreb>10</scoreb>'
              + '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1&res_1=4&res_2=10&equip_1=BEAUVAL+TT+1&equip_2=VALMONT+TT+1&equip_id1=9001&equip_id2=9002&clubnum_1=06680902&clubnum_2=06680901]]></lien>'
              + '<dateprevue>27/09/2025</dateprevue><datereelle>27/09/2025</datereelle></tour>')
            : xml('') })
    })
    await acceptInvitation(page)
    const step = page.getByTestId('first-step-results')
    await expect(step).toContainText('facultatif')
    await expect(page.getByText(/^Cinq étapes/)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await step.getByRole('button', { name: 'Importer les résultats FFTT' }).click()
    const dialog = page.getByRole('dialog', { name: 'Résultats FFTT' })
    await expect(dialog.getByRole('region', { name: 'Compositions à remplir' })).toContainText('Gaël Martin')
    // In no team, and one match played: offered to the team, not ticked.
    await expect(dialog.getByRole('region', { name: 'Joueurs sans équipe' })
      .getByRole('checkbox', { name: "Gaël Martin : 1 match · Ajouter à l'équipe 1" })).not.toBeChecked()
    await dialog.getByRole('button', { name: 'Importer 1 résultat et 1 composition' }).click()
    await expect(dialog.getByRole('status')).toContainText('1 résultat importé.')
    await dialog.getByRole('button', { name: 'Fermer' }).click()
    await expect(step).toContainText('ont leur score et leur composition')
    // The members' step is done, their list having been imported (#883); the results never counted.
    await page.goto('/club')
    await expect(page.getByRole('link', { name: /Premiers pas.*Il reste 4 étapes/ })).toBeVisible()
  })

  test('un club déjà administré le dit, et mène à sa page', async ({ page }) => {
    await mockInvitation(page, [FFTT], true)
    await page.goto(`/invitation/${TOKEN}`)
    await expect(page.getByText('Ce club est déjà sur Club Ping et a un administrateur.')).toBeVisible()
    await acceptInvitation(page)
    await expect(page).toHaveURL('/club')
  })

  test('la licence se trouve au nom de la personne, dans la liste FFTT du club', async ({ page }) => {
    const sent = await mockInvitation(page, [FFTT])
    let club = ''
    await page.route('**/xml_licence_b.php**', (r) => {
      club = new URL(r.request().url()).searchParams.get('club') ?? ''
      return r.fulfill({ contentType: 'text/xml', body: `<liste>
        <licence><licence>681234</licence><nom>DUBOIS</nom><prenom>Lea</prenom></licence>
        <licence><licence>681235</licence><nom>DUBOIS</nom><prenom>Paul</prenom></licence></liste>` })
    })
    await proveAddress(page)
    await expect(page.getByLabel(/N° de licence FFTT/)).toHaveValue('681234')
    await expect(page.getByText(/Trouvé à votre nom/)).toBeVisible()
    expect(club).toBe('06680901')
    await page.getByRole('button', { name: 'Je confirme' }).click()
    await expect(page).toHaveURL('/premiers-pas')
    expect(sent.accept.licences).toEqual({ fftt: '681234' })
  })

  test('un nom qui ne correspond pas tout à fait est une question', async ({ page }) => {
    const sent = await mockInvitation(page, [AGR], false, {
      agr: [{ number: '857901', firstName: 'Léa-Marie', lastName: 'Dubois' }, { number: '857902', firstName: 'Hugo', lastName: 'Morel' }],
    })
    await proveAddress(page)
    await expect(page.getByLabel(/N° de licence AGR/)).toHaveValue('')
    const list = page.getByRole('list', { name: 'Êtes-vous dans la liste de l’AGR ?' })
    await expect(list.getByRole('button')).toHaveCount(1)
    await list.getByRole('button', { name: /Léa-Marie Dubois/ }).click()
    await expect(page.getByLabel(/N° de licence AGR/)).toHaveValue('857901')
    await page.getByRole('button', { name: 'Je confirme' }).click()
    await expect(page).toHaveURL('/premiers-pas')
    expect(sent.accept).toMatchObject({ licences: { agr: '857901' }, firstName: 'Léa-Marie', lastName: 'Dubois' })
  })

  test('un club des deux fédérations : une licence de chacune, chacune dans sa liste', async ({ page }) => {
    const sent = await mockInvitation(page, [FFTT, AGR], false, { fftt: [], agr: [{ number: '857901', firstName: 'Léa', lastName: 'DUBOIS' }] })
    await proveAddress(page)
    // Known to the AGR alone: her number goes there, and nothing is made up for the FFTT.
    await expect(page.getByLabel(/N° de licence AGR/)).toHaveValue('857901')
    await expect(page.getByLabel(/N° de licence FFTT/)).toHaveValue('')
    await page.getByRole('button', { name: 'Je confirme' }).click()
    await expect(page).toHaveURL('/premiers-pas')
    expect(sent.accept.licences).toEqual({ fftt: '', agr: '857901' })
  })

  test('« Ne plus me contacter » s’enregistre avec son motif, sans code', async ({ page }) => {
    const sent = await mockInvitation(page, [FFTT])
    await page.goto(`/invitation/${TOKEN}`)
    await page.getByRole('button', { name: 'Ne plus me contacter' }).click()
    await page.getByLabel('Nous avons déjà un outil').check()
    await page.getByRole('button', { name: 'Confirmer : ne plus me contacter' }).click()
    await expect(page.getByText('Valmont TT ne recevra plus d’invitation')).toBeVisible()
    expect(sent.decline).toEqual({ token: TOKEN, reason: 'Nous avons déjà un outil' })
    expect(sent.code).toBeUndefined()
  })
})

/** One link per person, as the API answers a club. */
const linksFor = (club: Record<string, unknown>, i: number) =>
  (club.people as Array<{ email: string }>).map((p, n) => ({ email: p.email, token: String(i + n).repeat(64) }))

test.describe('Inviter des clubs, côté administrateur général (#852)', () => {
  test('deux personnes d’un club : chacune son lien, et chacune sa réponse', async ({ page }) => {
    const invitation = {
      id: 'inv-2', clubName: 'BEAUVAL TT', ffttNumber: '06680902', agrNumber: '', agrName: '', organizationId: '',
      status: 'accepted', createdAt: '2026-12-01T10:00:00Z', expiresAt: '2099-02-01T10:00:00Z', decidedAt: '2026-12-05T10:00:00Z',
      people: [
        { email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois', emailedAt: '2026-12-01T10:00:00Z', acceptedAt: '2026-12-05T10:00:00Z' },
        { email: 'paul@example.fr', firstName: 'Paul', lastName: 'Simon', emailedAt: '2026-12-02T10:00:00Z' },
      ],
    }
    await page.route('**/api/onboarding/requests', (r) => json(r, { requests: [] }))
    await page.route('**/api/club-invitations', (r) => json(r, { invitations: [invitation] }))
    await page.route('**/api/club-invitations/inv-2/renew', (r) => json(r, { ok: true, links: [{ email: 'paul@example.fr', token: TOKEN }] }))
    await loginAs(page, 'admin@example.com')
    await page.goto('/demandes')
    const row = page.getByTestId('invitation-inv-2')
    await expect(row).toContainText('Acceptée')
    await expect(row).toContainText('Léa Dubois · lea@example.fr · acceptée le 5 décembre 2026')
    await expect(row).toContainText('Paul Simon · paul@example.fr · envoyée par e-mail le 2 décembre 2026')

    // Only Paul is left to answer: his link alone is made again.
    await row.getByRole('button', { name: 'Actions — BEAUVAL TT' }).click()
    await page.getByRole('menuitem', { name: 'Refaire le lien' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Refaire le lien' }).click()
    const dialog = page.getByRole('dialog', { name: 'Nouveau lien' })
    await expect(dialog.getByText('Paul Simon · paul@example.fr')).toBeVisible()
    await expect(dialog.getByText(`/invitation/${TOKEN}`)).toBeVisible()
  })

  test('un refus se lit sur /demandes, et le CSV ne le réinvite que si on le coche', async ({ page }) => {
    const invitation = {
      id: 'inv-1', clubName: 'BEAUVAL TT', ffttNumber: '06680902', agrNumber: '', agrName: '', organizationId: '',
      people: [], status: 'declined', createdAt: '2026-12-01T10:00:00Z', expiresAt: '2027-02-01T10:00:00Z',
      decidedAt: '2026-12-05T10:00:00Z', declineReason: 'Nous avons déjà un outil',
    }
    let created: Array<Record<string, unknown>> = []
    await page.route('**/api/onboarding/requests', (r) => json(r, { requests: [] }))
    await page.route('**/api/club-invitations', (r) => {
      if (r.request().method() === 'GET') return json(r, { invitations: [invitation] })
      created = (r.request().postDataJSON() as { invitations: Array<Record<string, unknown>> }).invitations
      return json(r, { results: created.map((d, i) => ({ ok: true, id: `n-${i}`, links: linksFor(d, i) })) })
    })
    await loginAs(page, 'admin@example.com')
    await page.goto('/demandes')
    const row = page.getByTestId('invitation-inv-1')
    await expect(row).toContainText('Refusée')
    await expect(row).toContainText('Ne plus contacter — le 5 décembre 2026 : « Nous avons déjà un outil »')

    await page.getByRole('button', { name: 'Inviter depuis un CSV' }).click()
    await page.getByLabel('Fichier CSV').setInputFiles({
      name: 'clubs.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Club;N° FFTT;N° AGR;Correspondant;Emails\nVALMONT TT;06680901;;Léa Dubois;lea@example.fr\nBEAUVAL TT;06680902;;;b@example.fr\nSANS ADRESSE;06680903;;;\n'),
    })
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Ce club a demandé à ne plus être contacté.')).toBeVisible()
    await expect(dialog.getByText('Aucune adresse e-mail valide.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Créer le lien' }).click()
    await expect(dialog.getByText(`/invitation/${'0'.repeat(64)}`)).toBeVisible()
    // The refusal was not ticked; the correspondent's name goes with their address.
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({
      clubName: 'VALMONT TT', ffttNumber: '06680901', people: [{ email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois' }],
    })

    // Making the link sent nothing; sending is its own button.
    let mail: Record<string, string> = {}
    await page.route('**/api/club-invitations/*/send', (r) => {
      mail = r.request().postDataJSON()
      return json(r, { ok: true })
    })
    await expect(dialog.getByRole('button', { name: 'Copier le message' })).toBeVisible()
    // This admin has no name on file: the message asks for one before it leaves.
    await expect(dialog.getByRole('alert')).toContainText('[votre nom]')
    const message = dialog.getByLabel('Message de l’invitation')
    await message.fill((await message.inputValue()).replaceAll('[votre nom]', 'Jade Morel'))
    await dialog.getByRole('button', { name: 'Envoyer l’invitation' }).click()
    await expect(dialog.getByText('Envoyée à lea@example.fr')).toBeVisible()
    expect(mail.token).toBe('0'.repeat(64))
    expect(mail.message).toMatch(/^Bonjour Léa,/)
    expect(mail.message).toContain(`/invitation/${'0'.repeat(64)}`)
  })

  test('une invitation révoquée se supprime (#907)', async ({ page }) => {
    const invitation = {
      id: 'inv-1', clubName: 'Beauval TT', ffttNumber: '06680902', agrNumber: '', agrName: '', organizationId: '',
      people: [{ email: 'b@example.fr', firstName: '', lastName: '' }], status: 'revoked',
      createdAt: '2026-12-01T10:00:00Z', expiresAt: '2027-02-01T10:00:00Z', decidedAt: '2026-12-05T10:00:00Z',
    }
    let invitations = [invitation]
    await page.route('**/api/onboarding/requests', (r) => json(r, { requests: [] }))
    await page.route('**/api/club-invitations', (r) => json(r, { invitations }))
    await page.route('**/api/club-invitations/inv-1', (r) => {
      if (r.request().method() === 'DELETE') invitations = []
      return json(r, { ok: true })
    })
    await loginAs(page, 'admin@example.com')
    await page.goto('/demandes')
    await page.getByRole('button', { name: 'Actions — Beauval TT' }).click()
    await page.getByRole('menuitem', { name: 'Supprimer' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click()
    await expect(page.getByTestId('invitation-inv-1')).toHaveCount(0)
  })

  test('plusieurs liens s’emportent aussi en CSV', async ({ page }) => {
    await page.route('**/api/onboarding/requests', (r) => json(r, { requests: [] }))
    await page.route('**/api/club-invitations', (r) => json(r, r.request().method() === 'GET'
      ? { invitations: [] } : { results: [0, 1].map((i) => ({ ok: true, id: `n-${i}`, links: [{ email: 'x@example.fr', token: String(i).repeat(64) }] })) }))
    await loginAs(page, 'admin@example.com')
    await page.goto('/demandes')
    await page.getByRole('button', { name: 'Inviter depuis un CSV' }).click()
    await page.getByLabel('Fichier CSV').setInputFiles({
      name: 'clubs.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Club;N° FFTT;N° AGR;Correspondant;Emails\nVALMONT TT;06680901;;Léa Dubois;lea@example.fr\nBEAUVAL TT;06680902;;;b@example.fr\n'),
    })
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Créer 2 liens' }).click()
    await expect(dialog.getByRole('button', { name: 'Envoyer les 2 invitations' })).toBeVisible()
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Télécharger le CSV' }).click()
    expect((await download).suggestedFilename()).toBe('invitations-club-ping.csv')
  })

  test('un club se cherche à la FFTT, et son correspondant remplit l’adresse', async ({ page }) => {
    let created: Array<Record<string, unknown>> = []
    let asked = ''
    await page.route('**/api/onboarding/requests', (r) => json(r, { requests: [] }))
    await page.route('**/api/club-invitations', (r) => {
      if (r.request().method() === 'GET') return json(r, { invitations: [] })
      created = (r.request().postDataJSON() as { invitations: Array<Record<string, unknown>> }).invitations
      return json(r, { results: [{ ok: true, id: 'n-0', links: [{ email: 'lea@example.fr', token: TOKEN }] }] })
    })
    await page.route('**/xml_club_b.php**', (r) => {
      asked = new URL(r.request().url()).searchParams.get('ville') ?? ''
      return r.fulfill({ contentType: 'text/xml', body: `<liste>
        <club><numero>06680901</numero><nom>VALMONT-SUR-LAC TT</nom></club>
        <club><numero>06680904</numero><nom>VALMONT PPC</nom></club></liste>` })
    })
    await page.route('**/xml_club_detail.php**', (r) => r.fulfill({ contentType: 'text/xml', body: `<liste><club>
      <numero>06680901</numero><nom>VALMONT-SUR-LAC TT</nom><nomsalle>Salle du Lac</nomsalle>
      <adressesalle1>1 rue du Lac</adressesalle1><codepsalle>68999</codepsalle><villesalle>VALMONT</villesalle>
      <nomcor>DUBOIS</nomcor><prenomcor>Léa</prenomcor><mailcor>lea@example.fr</mailcor></club></liste>` }))
    await loginAs(page, 'admin@example.com')
    await page.goto('/demandes')
    await page.getByRole('button', { name: 'Inviter un club' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Rechercher un club').fill('lac valmont')
    await dialog.getByLabel('Rechercher un club').press('Enter')
    await expect(dialog.getByRole('list', { name: 'Clubs trouvés' }).getByRole('checkbox')).toHaveCount(1)
    expect(asked).toBe('valmont')
    await dialog.getByRole('checkbox', { name: /Valmont-sur-Lac TT.*FFTT 06680901/ }).check()
    await expect(dialog.getByLabel('N° FFTT')).toHaveValue('06680901')
    await expect(dialog.getByLabel('Adresse e-mail')).toHaveValue('lea@example.fr')
    await expect(dialog.getByText('Adresse publiée par la FFTT. Correspondant : Léa Dubois.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Créer le lien' }).click()
    await expect(dialog.getByText(`/invitation/${TOKEN}`)).toBeVisible()
    expect(created[0]).toMatchObject({
      clubName: 'Valmont-sur-Lac TT', ffttNumber: '06680901', people: [{ email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois' }],
      venue: { label: 'Salle du Lac', street: '1 rue du Lac', postalCode: '68999', city: 'Valmont' },
    })
  })

  test('deux fédérations : cocher un club le coche dans l’autre, et invite les deux correspondants', async ({ page }) => {
    let created: Array<Record<string, unknown>> = []
    let agrContact = 'Léa DUBOIS'
    await page.route('**/api/onboarding/requests', (r) => json(r, { requests: [] }))
    await page.route('**/api/club-invitations', (r) => {
      if (r.request().method() === 'GET') return json(r, { invitations: [] })
      created = (r.request().postDataJSON() as { invitations: Array<Record<string, unknown>> }).invitations
      return json(r, { results: [{ ok: true, id: 'n-0', links: [{ email: 'lea@example.fr', token: TOKEN }] }] })
    })
    const club = '<numero>06680901</numero><nom>VALMONT TT</nom>'
    await page.route('**/xml_club_b.php**', (r) => r.fulfill({ contentType: 'text/xml', body: `<liste><club>${club}</club></liste>` }))
    await page.route('**/xml_club_detail.php**', (r) => r.fulfill({ contentType: 'text/xml', body: `<liste><club>${club}
      <nomcor>DUBOIS</nomcor><prenomcor>Léa</prenomcor><mailcor>lea@example.fr</mailcor></club></liste>` }))
    await page.route('**/api/agr-directory', (r) => {
      const asked = r.request().postDataJSON() as { page: string; site?: string }
      const html = asked.page === 'clubs' ? (asked.site === '67' ? '' : '<option value="680901">VALMONT ASL</option>')
        : `CLUB : </span>VALMONT ASL ( 680901 )<BR><span>Correspondant : </span>${agrContact}<BR>
          <textarea name="correspondant_club_infos">${agrContact === 'Léa DUBOIS' ? 'lea@example.fr' : 'paul@example.fr'}</textarea>`
      return json(r, { html })
    })
    await loginAs(page, 'admin@example.com')
    await page.goto('/demandes')
    const dialog = page.getByRole('dialog')
    const pick = async () => {
      await page.getByRole('button', { name: 'Inviter un club' }).click()
      await dialog.getByLabel('Rechercher un club').fill('valmont')
      await dialog.getByLabel('Rechercher un club').press('Enter')
      await agr.check()
    }
    const agr = dialog.getByRole('checkbox', { name: /Valmont ASL.*AGR 680901/ })
    const fftt = dialog.getByRole('checkbox', { name: /Valmont TT.*FFTT 06680901/ })
    await pick()
    await expect(fftt).toBeChecked()
    await expect(dialog.getByLabel('Nom du club')).toHaveValue('Valmont TT')
    await expect(dialog.getByLabel('Adresse e-mail')).toHaveValue('lea@example.fr')
    await dialog.getByRole('button', { name: 'Créer le lien' }).click()
    await expect(dialog.getByText(`/invitation/${TOKEN}`)).toBeVisible()
    expect(created[0]).toMatchObject({ clubName: 'Valmont TT', ffttNumber: '06680901', agrNumber: '680901', people: [{ email: 'lea@example.fr' }] })

    agrContact = 'Paul MOREL'
    await page.reload()
    await pick()
    await expect(dialog.getByText('Correspondants : Léa Dubois (FFTT), Paul Morel (AGR).')).toBeVisible()
    await expect(dialog.getByLabel('Adresse e-mail 2')).toHaveValue('paul@example.fr')
    // Each for the federation that names them (#877).
    await expect(dialog.getByRole('group', { name: 'Administre 2' }).getByRole('checkbox', { name: 'AGR' })).toBeChecked()
    await expect(dialog.getByRole('group', { name: 'Administre 2' }).getByRole('checkbox', { name: 'FFTT' })).not.toBeChecked()

    // Two clubs after all: one of them unticked, and nothing asks again.
    await agr.uncheck()
    await expect(dialog.getByLabel('N° AGR')).toHaveValue('')
    await expect(dialog.getByLabel('Adresse e-mail')).toHaveValue('lea@example.fr')
    await expect(dialog.getByText(/à l’AGR \?/)).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Créer le lien' }).click()
    await expect.poll(() => created[0]).toMatchObject({ ffttNumber: '06680901', agrNumber: '', people: [{ email: 'lea@example.fr' }] })
  })
})
