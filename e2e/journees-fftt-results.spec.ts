import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// « Résultats FFTT » (#804): the results the FFTT publishes, fetched from the
// browser (dafunker, as for the calendar) and reviewed before being written,
// beside the score typed on a match. The mock data's PPA Rixheim 1 (team-1)
// plays GE 1 poule 1 (division 198609); its journée 1 is at Etival.
const CLUB_TEAMS =
  '<?xml version="1.0" encoding="ISO-8859-1"?><liste><equipe>' +
  '<libequipe>RIXHEIM PPA 1 - Phase 1</libequipe><libdivision>GE 1 Phase 1 Poule 1</libdivision>' +
  '<liendivision><![CDATA[cx_poule=4242&D1=198609&organisme_pere=14]]></liendivision></equipe></liste>'

// The sheet of that rencontre (#807): Rixheim printed as side A, as the real
// one was — the sheet does not put the home side first.
const SHEET =
  '<?xml version="1.0" encoding="ISO-8859-1"?><liste>' +
  '<resultat><equa>RIXHEIM PPA 1</equa><equb>ETIVAL 1</equb><resa>10</resa><resb>4</resb></resultat>' +
  ['CANAQUE Gregory', 'COLLE Quentin', 'LOTZ Enzo', 'INCONNU Paul'].map((name, i) =>
    `<joueur><xja>${name}</xja><xca>M 1500pts</xca><xjb>ETIVAL Joueur${i}</xjb><xcb>M 1400pts</xcb></joueur>`).join('') +
  '</liste>'

const RESULTS =
  '<?xml version="1.0" encoding="ISO-8859-1"?><liste>' +
  '<tour><libelle>Poule 1 - tour n°1 du 27/09/2025</libelle>' +
  '<equa>ETIVAL 1</equa><equb>RIXHEIM PPA 1</equb><scorea>4</scorea><scoreb>10</scoreb>' +
  '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1&res_1=4&res_2=10&equip_1=ETIVAL+1&equip_2=RIXHEIM+PPA+1' +
  '&equip_id1=9001&equip_id2=9002&clubnum_1=06880123&clubnum_2=06680011]]></lien>' +
  '<dateprevue>27/09/2025</dateprevue><datereelle>27/09/2025</datereelle></tour>' +
  '</liste>'

test.describe('Journées — Résultats FFTT (#804)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/fftt.dafunker.com/**', (route) => {
      const url = route.request().url()
      const body = url.includes('xml_chp_renc.php') ? SHEET
        : url.includes('xml_equipe.php') ? CLUB_TEAMS
          : url.includes('cx_poule=4242') ? RESULTS
            : '<liste/>'
      return route.fulfill({ body, contentType: 'text/xml' })
    })
    await loginAs(page, 'club.admin')
  })

  test('reviews the published results, then writes them', async ({ page }) => {
    await page.goto('/journees')
    await page.getByRole('button', { name: 'Résultats FFTT' }).click()

    const dialog = page.getByRole('dialog', { name: 'Résultats FFTT' })
    await expect(dialog.getByText('1 résultat à ajouter')).toBeVisible()
    await expect(dialog.getByText('4 – 10')).toBeVisible()

    await dialog.getByRole('button', { name: 'Importer 1 résultat' }).click()
    await expect(dialog.getByRole('status')).toHaveText('1 résultat importé.')
  })

  test('reads who played from the sheet, and takes it as the line-up (#807)', async ({ page }) => {
    await page.goto('/journees/g1-1?equipe=team-1')
    const played = page.getByRole('region', { name: 'Qui a joué' })
    await played.getByRole('button', { name: 'Voir la feuille de la FFTT' }).click()

    await expect(played.getByText('LOTZ Enzo')).toBeVisible()
    await expect(played.getByText(/A joué sans être dans la composition/)).toBeVisible()
    await expect(played.getByText(/Personne au club sous ce nom : INCONNU Paul/)).toBeVisible()

    await played.getByRole('button', { name: 'Mettre la composition à jour' }).click()
    await expect(played.getByText('Composition mise à jour d’après la feuille.')).toBeVisible()
  })
})
