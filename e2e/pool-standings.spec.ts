import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// The poule's standings (#806), computed from the scores we hold: on the
// team page and from Journées, with the FFTT's results a click away. The
// mock data's PPA Rixheim 1 (team-1) plays GE 1 poule 1 (division 198609).
const CLUB_TEAMS =
  '<?xml version="1.0" encoding="ISO-8859-1"?><liste><equipe>' +
  '<libequipe>RIXHEIM PPA 1 - Phase 1</libequipe><libdivision>GE 1 Phase 1 Poule 1</libdivision>' +
  '<liendivision><![CDATA[cx_poule=4242&D1=198609&organisme_pere=14]]></liendivision></equipe></liste>'

const RESULTS =
  '<?xml version="1.0" encoding="ISO-8859-1"?><liste>' +
  '<tour><libelle>Poule 1 - tour n°1 du 27/09/2025</libelle>' +
  '<equa>ETIVAL 1</equa><equb>RIXHEIM PPA 1</equb><scorea>4</scorea><scoreb>10</scoreb>' +
  '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1&res_1=4&res_2=10&equip_1=ETIVAL+1&equip_2=RIXHEIM+PPA+1' +
  '&equip_id1=9001&equip_id2=9002&clubnum_1=06880123&clubnum_2=06680011]]></lien></tour>' +
  '</liste>'

test.describe('Classement de la poule (#806)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/fftt.dafunker.com/**', (route) => {
      const url = route.request().url()
      const body = url.includes('xml_equipe.php') ? CLUB_TEAMS
        : url.includes('cx_poule=4242') ? RESULTS
          : '<liste/>'
      return route.fulfill({ body, contentType: 'text/xml' })
    })
    await loginAs(page, 'club.admin')
  })

  test('on the team page, imports the results and ranks the poule from them', async ({ page }) => {
    await page.goto('/equipes/team-1')
    const standings = page.getByRole('region', { name: /^Classement/ })
    await expect(standings.getByRole('row')).toHaveCount(9)
    await expect(standings.getByText(/rencontres jouées n’ont pas encore de résultat/)).toBeVisible()

    await standings.getByRole('button', { name: 'Résultats FFTT' }).click()
    const dialog = page.getByRole('dialog', { name: 'Résultats FFTT' })
    await dialog.getByRole('button', { name: 'Importer 1 résultat' }).click()
    await dialog.getByRole('button', { name: 'Fermer' }).click()

    const first = standings.getByRole('row').nth(1)
    await expect(first).toContainText('PPA Rixheim 1')
    await expect(first).toContainText('10 – 4')
    await expect(first).toHaveAttribute('aria-current', 'true')
  })

  test('from Journées, one table per poule the club plays', async ({ page }) => {
    await page.goto('/journees')
    await page.getByRole('button', { name: 'Classement' }).click()
    const dialog = page.getByRole('dialog', { name: 'Classement' })
    await expect(dialog.getByRole('region', { name: /PPA Rixheim 1/ })).toBeVisible()
  })
})
