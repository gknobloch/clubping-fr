import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// A licensee with no team this phase (#818). Jordan Pesenti plays at Rixheim
// and is on no roster of the mock data's active phase.
test.describe('Licencié sans équipe', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'Pesenti')
  })

  test("l'accueil le dit, et mène aux journées du club", async ({ page }) => {
    const note = page.getByTestId('accueil-no-team')
    await expect(note).toContainText("Vous n'êtes dans aucune équipe cette phase")
    await expect(page.getByText('Saison en cours')).toHaveCount(0)

    await note.getByRole('link', { name: 'Journées du club' }).click()
    await expect(page).toHaveURL(/\/journees/)
  })

  // Its table sorts members into a group: the admins' work, not the member's.
  test('la page Club ne lui montre pas les Compétitions', async ({ page }) => {
    await page.goto('/club')
    await expect(page.getByRole('heading', { name: 'Groupes' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Compétitions' })).toHaveCount(0)
  })
})
