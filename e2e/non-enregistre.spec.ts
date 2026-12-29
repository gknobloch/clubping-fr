import { test, expect, type Page } from '@playwright/test'
import {
  mockClubs, mockDivisions, mockGames, mockGroups, mockMatchDays, mockPhases, mockPlayers, mockSeasons, mockTeams, mockUsers,
} from '../src/mock/data'
import { loginAs } from './helpers'

// #884 — an answer the server never took read as given, until the next load
// took it away without a word.
test.describe('Une réponse qui n’a pas été enregistrée', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  /** An API holding one answer, whose writes fail until `up`. */
  async function api(page: Page) {
    const server = { up: false, offline: false, status: 503, saved: [] as unknown[] }
    await page.route('**/api/data*', (route) => server.offline ? route.abort() : route.fulfill({
      json: {
        seasons: mockSeasons, phases: mockPhases, divisions: mockDivisions, clubs: mockClubs, groups: mockGroups,
        teams: mockTeams, players: mockPlayers, playerPhasePoints: [], matchDays: mockMatchDays, games: mockGames,
        gameAvailabilities: server.saved, gameSelections: [], users: mockUsers,
      },
    }))
    await page.route('**/api/game-availabilities/set', (route) => {
      if (!server.up) return route.fulfill({ status: server.status, json: { error: 'x' } })
      server.saved = [route.request().postDataJSON()]
      return route.fulfill({ json: { ok: true } })
    })
    return server
  }
  const answer = (page: Page) => page.getByRole('region', { name: 'Prochains matchs' })
    .getByRole('group', { name: 'Ma disponibilité' }).getByRole('button', { name: 'OUI' })

  test('le dit, et « Réessayer » l’enregistre', async ({ page }) => {
    const server = await api(page)
    await loginAs(page, 'lotz')
    await answer(page).click()
    const notice = page.getByRole('alert')
    await expect(notice).toContainText('Non enregistré : disponibilité')
    await expect(notice).toContainText('Le serveur ne répond pas.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    server.up = true
    await notice.getByRole('button', { name: 'Réessayer' }).click()
    await expect(notice).toHaveCount(0)
    await expect(page.getByText('Aucune', { exact: true })).toBeVisible()
    expect(server.saved).toHaveLength(1)
  })

  test('« Recharger » montre ce qui est vraiment enregistré', async ({ page }) => {
    const server = await api(page)
    server.status = 403
    await loginAs(page, 'lotz')
    await answer(page).click()
    const notice = page.getByRole('alert')
    await expect(notice).toContainText('Vous n’avez pas le droit')
    await expect(notice.getByRole('button', { name: 'Réessayer' })).toHaveCount(0)
    await notice.getByRole('button', { name: 'Recharger' }).click()
    await expect(notice).toHaveCount(0)
    await expect(page.getByText('1 match', { exact: true })).toBeVisible()
  })

  // Neither button could reach the server: the notice would have stayed over
  // the foot of every sheet for as long as the hall had no signal.
  test('sans réseau, « Recharger » revient aux dernières données connues', async ({ page }) => {
    const server = await api(page)
    await loginAs(page, 'lotz')
    server.offline = true
    await answer(page).click()
    const notice = page.getByRole('alert')
    await notice.getByRole('button', { name: 'Recharger' }).click()
    await expect(notice).toHaveCount(0)
    await expect(page.getByText('1 match', { exact: true })).toBeVisible()
  })
})
