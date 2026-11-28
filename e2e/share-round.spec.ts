import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// #783: « Partager la journée » — the text, the link, and a flyer drawn on a
// real canvas, which no unit test has.
test.describe('Journées — partager la journée', () => {
  test('a member shares the club’s matches of a journée, as text, link or flyer', async ({ page }) => {
    await loginAs(page, 'club.admin')
    await page.goto('/journees')

    await page.getByRole('button', { name: 'Partager la journée' }).click()
    const dialog = page.getByRole('dialog', { name: 'Partager la journée' })
    await expect(dialog).toBeVisible()

    // The text names the club and the journée, a bullet per match.
    const preview = dialog.getByTestId('share-round-message')
    await expect(preview).toContainText(/^PPA Rixheim · Journée \d+/)
    await expect(preview).toContainText('• ')

    // WhatsApp gets the text and its link to this journée.
    const href = await dialog.getByRole('link', { name: /Envoyer sur WhatsApp/ }).getAttribute('href')
    expect(decodeURIComponent(href ?? '')).toMatch(/\/journees\?phase=[^&]+&journee=\d+$/)

    // The flyer is drawn — a square PNG of the layout's size.
    const flyer = dialog.getByTestId('share-round-flyer')
    await expect(flyer).toBeVisible()
    const size = await flyer.evaluate(async (img: HTMLImageElement) => {
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    })
    expect(size).toEqual([1080, 1080])

    const download = page.waitForEvent('download')
    await dialog.getByTestId('share-round-download').click()
    expect((await download).suggestedFilename()).toMatch(/^journee-\d+\.png$/)
  })
})
