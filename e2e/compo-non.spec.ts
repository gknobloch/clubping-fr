import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// #816 — a player who answered « Non » can still be fielded (a yes may have come
// by text or at the table), but the line-up must say so, and whoever may
// answer for them can record the confirmation, which turns the answer to « Oui ».
//
// In the mock, Quentin Colle (p2-player-2) captains team 1, is in the line-up of
// its next match (g1-8), and answered « Non » there.

const COLLE = 'Quentin Colle'
const MATCH = '/journees/g1-8?equipe=team-1'

test.describe('Composition : un joueur qui a répondu « Non » (#816)', () => {
  test('le dit sur l’écran du match, et laisse confirmer sa présence', async ({ page }) => {
    // Grégory Canaque administers the club: he may answer for Quentin.
    await loginAs(page, 'Canaque')
    await page.goto(MATCH)

    const warning = page.getByRole('alert', { name: /a répondu « Non »/ })
    await expect(warning).toHaveAccessibleName(`${COLLE} est dans la composition mais a répondu « Non ».`)
    await expect(warning).toHaveText(' · ⚠ 1 « Non »')

    // Who it is reads on his row — and the confirmation is its OUI.
    const row = page.getByRole('listitem').filter({ hasText: COLLE })
    await expect(row).toContainText('⚠ Sélectionné')
    await row.getByRole('button', { name: 'OUI' }).click()
    await expect(warning).toHaveCount(0)
    await expect(row).not.toContainText('⚠')
  })

  test('demande en l’alignant, et l’aligne quelle que soit la réponse', async ({ page }) => {
    await loginAs(page, 'Canaque')
    await page.goto(MATCH)

    await page.getByRole('button', { name: /Composer l’équipe|Composer l'équipe/ }).click()
    const sheet = page.getByRole('dialog').first()

    // Take him off, then back on: putting him on is what asks.
    const row = sheet.getByRole('button', { name: new RegExp(COLLE) })
    await row.click()
    await row.click()

    const question = page.getByRole('dialog', { name: `${COLLE} a répondu « Non »` })
    await expect(question).toBeVisible()
    await question.getByRole('button', { name: 'Laisser « Non »' }).click()
    await expect(question).toHaveCount(0)

    await expect(sheet.getByRole('status')).toContainText(`${COLLE} est dans la composition mais a répondu « Non ».`)
    await sheet.getByRole('button', { name: 'Enregistrer' }).click()

    await expect(page.getByRole('alert', { name: /a répondu « Non »/ })).toBeVisible()
  })
})

test.describe('Composition : depuis un téléphone (#816)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('l’avertissement laisse « Composer l’équipe » à l’écran', async ({ page }) => {
    await loginAs(page, 'Canaque')
    await page.goto(MATCH)
    await expect(page.getByRole('alert', { name: /a répondu « Non »/ })).toBeVisible()
    // The licence banner (#488) is on this match too: the warning must not
    // add a second row of height under it.
    await expect(page.getByRole('button', { name: /Composer l’équipe|Composer l'équipe/ })).toBeInViewport()
    // The sheet, from the warning, records the confirmation too.
    await page.getByRole('button', { name: /Composer l’équipe|Composer l'équipe/ }).click()
    const sheet = page.getByRole('dialog').first()
    await sheet.getByRole('status').getByRole('button', { name: /Présence confirmée/ }).click()
    await expect(sheet.getByRole('status')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(page.getByRole('alert', { name: /a répondu « Non »/ })).toHaveCount(0)
  })
})
