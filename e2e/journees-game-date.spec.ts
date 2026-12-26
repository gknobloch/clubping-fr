import { test, expect } from '@playwright/test'
import { loginAs, shortDateLabel } from './helpers'

// Mock game g1-8 is dated two days after its journée (both relative to today
// since #393), so the label has to be computed the way the app formats it.
const g18Date = shortDateLabel(16)

// #292: /api/data never sent games.date, so every client-side game.date was
// undefined and the journée header fell back to match_days.date — the MIN
// across the round. A Sunday fixture in a mostly-Saturday journée showed the
// Saturday instead. Mock game g1-8 carries a date of its own, distinct from
// its journée's, so the two never coincide.
test.describe('Journées — a game shows its own date', () => {
  test('the header uses the game’s own date and time', async ({ page }) => {
    await loginAs(page, 'club.admin')
    await page.goto('/journees')

    // Only the game carries this date; its journée is dated relative to today.
    // `visible: true` matters since #306: the mobile card list renders the same
    // string and sits earlier in the DOM, hidden behind `md:hidden`, so a plain
    // .first() would resolve to it and never be visible at this width.
    await expect(page.getByText(g18Date).filter({ visible: true }).first()).toBeVisible()
    await expect(page.getByText(/9h30/).filter({ visible: true }).first()).toBeVisible()
  })
})

// #294: a slot agreed between clubs is marked, and an away fixture is not the
// visiting club's to reschedule.
test.describe('Journées — provenance and who may reschedule', () => {
  test('a manually agreed slot is flagged', async ({ page }) => {
    await loginAs(page, 'club.admin')
    await page.goto('/journees')
    await expect(page.getByText('Modifié manuellement').first()).toBeAttached()
  })

  test('a club admin may reschedule a home fixture; an away one only changes sides', async ({ page }) => {
    await loginAs(page, 'club.admin')
    await page.goto('/journees')

    // Every match header opens the match window (#793). PPA Rixheim 1's J8
    // (g1-8) is at home: the window offers « Modifier le match », which
    // opens the slot editor.
    await page.getByRole('button').filter({ hasText: g18Date }).click()
    const window = page.getByRole('dialog', { name: 'Détails du match' })
    await window.getByRole('button', { name: 'Modifier le match' }).click()
    await expect(window).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Modifier le match' })).toBeVisible()
    await page.keyboard.press('Escape')

    // J6 and J7 are away (opp-moussey-1 / opp-anould-2 are the home clubs):
    // the form opens on who receives, the slot closed until it is « Domicile ».
    for (const opponent of ['Moussey 1', 'Anould 2']) {
      await page.getByRole('button').filter({ hasText: opponent }).filter({ visible: true }).first().click()
      const away = page.getByRole('dialog', { name: 'Détails du match' })
      await expect(away).toBeVisible()
      await away.getByRole('button', { name: 'Modifier le match' }).click()
      await expect(page.getByLabel('Heure')).toBeDisabled()
      await page.getByRole('button', { name: 'Domicile' }).click()
      await expect(page.getByLabel('Heure')).toBeEnabled()
      await page.getByRole('button', { name: 'Annuler' }).click()
    }
  })
})
