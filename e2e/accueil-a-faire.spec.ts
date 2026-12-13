import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// #817 — « À faire » at the top of the accueil: what this member has to do,
// each row leading to the screen that fixes it, and nothing at all when there
// is nothing. In the mock, Rixheim's admin (user-2, who does not play) sees
// one unvalidated licence — Stéphane Lach's — and the licensees who never
// opened the app; Enzo Lotz, a player who runs no team, sees no card.

test.describe('Accueil « À faire » (#817)', () => {
  test('mène l’administrateur aux licences non validées, filtrées', async ({ page }) => {
    await loginAs(page, 'club.admin')
    await page.goto('/')

    const card = page.getByRole('region', { name: 'À faire' })
    await expect(card).toBeVisible()
    await card.getByRole('link', { name: /Une licence non validée par la FFTT/ }).click()

    await expect(page).toHaveURL(/\/joueurs\?suivi=licence$/)
    await expect(page.getByTestId('players-count')).toContainText('1 joueur')
    await expect(page.getByTestId('players-follow-up')).toHaveText('Licence non validée')
    await expect(page.getByRole('row').filter({ hasText: 'Stéphane Lach' })).toBeVisible()

    // « Effacer » gives the whole list back.
    await page.getByRole('button', { name: 'Effacer' }).click()
    await expect(page).toHaveURL(/\/joueurs$/)
    await expect(page.getByTestId('players-follow-up')).toHaveCount(0)
  })

  test('mène l’administrateur à qui n’a jamais ouvert l’application', async ({ page }) => {
    await loginAs(page, 'club.admin')
    await page.goto('/')

    const row = page.getByRole('region', { name: 'À faire' })
      .getByRole('link', { name: /licenciés n'ont jamais ouvert l'application/ })
    const count = Number((await row.innerText()).match(/(\d+) licenciés/)![1])
    await row.click()

    await expect(page).toHaveURL(/\/joueurs\?suivi=connexion$/)
    await expect(page.getByTestId('players-follow-up')).toHaveText('Jamais connectés')
    await expect(page.getByTestId('players-count')).toContainText(`${count} joueurs`)
    // Joris Szulc opened it today: not on this list.
    await expect(page.getByText('Joris Szulc')).toHaveCount(0)
  })

  test('ne montre rien à qui n’a rien à faire', async ({ page }) => {
    await loginAs(page, 'Lotz')
    await page.goto('/')

    await expect(page.getByText('Prochains matchs')).toBeVisible()
    await expect(page.getByRole('region', { name: 'À faire' })).toHaveCount(0)
    // The tile says whose answer it counts, and « Aucune » rather than « 0 matchs ».
    await expect(page.getByText('Dispo à donner')).toBeVisible()
  })
})
