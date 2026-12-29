import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// #887 — a page that breaks says so, tells us, and leaves the menu around it.
test('une page qui plante le dit, le signale, et laisse le menu', async ({ page }) => {
  const reports: Array<Record<string, unknown>> = []
  await page.route('**/api/error-reports', async (route) => {
    reports.push(route.request().postDataJSON())
    await route.fulfill({ status: 204 })
  })
  await loginAs(page, 'lotz')

  // The players page sorts names: break that, for this page alone.
  await page.evaluate(() => {
    const sort = Array.prototype.sort
    Array.prototype.sort = function (...args) {
      if (new Error().stack?.includes('PlayersPage')) throw new Error('panne de test')
      return sort.apply(this, args)
    }
  })
  await page.getByRole('link', { name: 'Joueurs', exact: true }).first().click()

  await expect(page.getByRole('alert')).toContainText('Quelque chose s’est mal passé')
  await expect.poll(() => reports.length).toBeGreaterThan(0)
  expect(reports[0]).toMatchObject({ platform: 'web', screen: '/joueurs', message: 'panne de test' })

  // The menu still works, and the next page is drawn.
  await page.getByRole('link', { name: 'Équipes', exact: true }).first().click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})
