import { test, expect } from '@playwright/test'
import { loginAs } from './helpers'

// Every rencontre of the poule by journée, and who played it (#865). The mock
// data's PPA Rixheim 1 (team-1) plays GE 1 poule 1 (division 198609).
const CLUB_TEAMS =
  '<liste><equipe><libequipe>RIXHEIM PPA 1 - Phase 1</libequipe><libdivision>GE 1 Phase 1 Poule 1</libdivision>' +
  '<liendivision><![CDATA[cx_poule=4242&D1=198609&organisme_pere=14]]></liendivision></equipe></liste>'

const RESULTS =
  '<liste><tour><libelle>Poule 1 - tour n°1 du 27/09/2025</libelle>' +
  '<equa>ETIVAL 1</equa><equb>RIXHEIM PPA 1</equb><scorea>4</scorea><scoreb>10</scoreb>' +
  '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1&res_1=4&res_2=10&equip_1=ETIVAL+1&equip_2=RIXHEIM+PPA+1' +
  '&equip_id1=9001&equip_id2=9002&clubnum_1=06880123&clubnum_2=06680011]]></lien></tour></liste>'

const NAMES = [['DUPONT Jean-Sebastien', 'CANAQUE Gregory'], ['MARTIN Luc', 'COLLE Quentin'], ['PETIT Marc', 'LOTZ Enzo'], ['ROUX Jean', 'LACH Stephane']]
const SHEET =
  '<liste><resultat><equa>ETIVAL 1</equa><equb>RIXHEIM PPA 1</equb><resa>4</resa><resb>10</resb></resultat>' +
  NAMES.map(([a, b]) => `<joueur><xja>${a}</xja><xca>M 1500pts</xca><xjb>${b}</xjb><xcb>M 1600pts</xcb></joueur>`).join('') +
  NAMES.map(([a, b], i) => `<partie><ja>${a}</ja><scorea>${i ? '-' : 1}</scorea><jb>${b}</jb><scoreb>${i ? 1 : '-'}</scoreb></partie>`).join('') +
  `<partie><ja>${NAMES[0][0]} et ${NAMES[1][0]}</ja><scorea>-</scorea><jb>${NAMES[0][1]} et ${NAMES[1][1]}</jb><scoreb>1</scoreb></partie></liste>`

test('Rencontres de la poule : une journée à la fois, et la feuille d’une rencontre jouée', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.route('**/fftt.dafunker.com/**', (route) => {
    const url = route.request().url()
    const body = url.includes('xml_chp_renc.php') ? SHEET
      : url.includes('xml_equipe.php') ? CLUB_TEAMS
        : url.includes('cx_poule=4242') ? RESULTS : '<liste/>'
    return route.fulfill({ body, contentType: 'text/xml' })
  })
  await loginAs(page, 'club.admin')
  await page.goto('/equipes/team-1')

  const pool = page.getByRole('region', { name: 'Rencontres de la poule' })
  const previous = pool.getByRole('button', { name: 'Journée précédente' })
  while (await previous.isEnabled()) await previous.click()
  await expect(pool.getByText('Journée 1', { exact: true })).toBeVisible()

  await pool.getByRole('button', { name: /Etival 1.*Rixheim 1/ }).click()
  const games = pool.getByRole('list', { name: 'Parties' })
  await expect(games.getByRole('listitem')).toHaveCount(5)
  await expect(games.getByRole('listitem').first()).toContainText('DUPONT Jean-Sebastien (gagné)')
  // The match had no result: its sheet brings it (#865).
  await expect(pool.getByRole('button', { name: /Etival 1.*4.*Rixheim 1.*10/ })).toBeVisible()
  // Nothing sticks out of a phone's width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
