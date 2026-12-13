import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// #819 — `/journees/<id>` without `?equipe=` answered « Match introuvable » for
// a match that exists. In the mock, g1-1 is Étival 1 (home) against Rixheim's
// team 1, which Quentin Colle captains: the screen opens on his side, away.

test.describe('Écran du match sans ?equipe= (#819)', () => {
  test('ouvre le côté du membre qui regarde, et le dit dans l’URL', async ({ page }) => {
    await loginAs(page, 'colle')
    await page.goto('/journees/g1-1')

    await expect(page).toHaveURL(/\/journees\/g1-1\?equipe=team-1$/)
    await expect(page.getByText('Match introuvable.')).toHaveCount(0)
    await expect(page.getByRole('listitem').filter({ hasText: 'Quentin Colle' }).first()).toBeVisible()
  })

  test('une équipe qui n’est pas du match ne casse pas le lien', async ({ page }) => {
    await loginAs(page, 'colle')
    await page.goto('/journees/g1-1?equipe=team-7')
    await expect(page).toHaveURL(/\?equipe=team-1$/)
  })

  test('« Match introuvable » reste pour une rencontre qui n’existe pas', async ({ page }) => {
    await loginAs(page, 'colle')
    await page.goto('/journees/pas-un-match')
    await expect(page.getByText('Match introuvable.')).toBeVisible()
  })
})
