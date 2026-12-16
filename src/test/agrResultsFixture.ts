// The AGR Haut-Rhin's site answering for the mock data's GE 1 poule 1
// (division 198609, group-1) as if it were an AGR poule (#831, #846), as the
// web reads it: through our API's relays, `/api/agr-results` for the results
// pages and `/api/agr-sheet` for the consultation menu and the match sheets.
// The pages are reduced to what the readers look at; the real ones are in
// src/lib/__fixtures__.
import { vi } from 'vitest'
import type { AgrSheetRef } from '@/lib/agrGameSheet'

const POOL = "document.form_selection.secteur.value='99';document.form_selection.phase.value='1';" +
  "document.form_selection.championnat.value='MESSIEURS';document.form_selection.division.value='GE 1';" +
  "document.form_selection.poule.value='A';"

/** The results menu: one link, to GE 1 poule A of phase 1. */
export const AGR_RESULTS_MENU = `<ul><li><a onClick="${POOL}document.form_selection.submit();">A</a></li></ul>`

export interface AgrRencontre {
  round: number
  /** The AGR's numbers, home then away: « 961-968 ». */
  rencontre: string
  home: string
  away: string
  score?: [number, number]
}

/** The poule's results page: its rencontres by journée, « 7 - 7 » or « --- ». */
export function agrResultsPage(rencontres: AgrRencontre[]): string {
  return [...new Set(rencontres.map((r) => r.round))].map((round) =>
    `<table><tr><td id="cellule_titre_RESULTATS_Details">1ère Phase&nbsp;-&nbsp;<B>Journée ${round}</B></td></tr>` +
    rencontres.filter((r) => r.round === round).map((r) =>
      `<tr id="cellule_donnees_RESULTATS_Details"><td>${r.home}</td><td>${r.away}</td>` +
      `<td>${r.score ? `${r.score[0]} - ${r.score[1]}` : '---'}</td></tr>`).join('') + '</table>').join('')
}

/** The consultation menu: one entry per rencontre. */
export function agrSheetMenu(rencontres: AgrRencontre[]): string {
  return rencontres.map((r) =>
    `<li><a onClick="${POOL}document.form_selection.journee.value='${r.round}';` +
    `document.form_selection.rencontre.value='${r.rencontre}';document.form_selection.submit();">` +
    `${r.home} contre ${r.away}</a></li>`).join('')
}

type SheetSide = { team: string; players: [name: string, licence: string][] }

/** A rencontre's sheet: the left side lettered A–D, the right U–X; a blank name is « Joueur absent ». */
export function agrSheet(left: SheetSide, right: SheetSide): string {
  const row = (i: number) => {
    const [an, al] = left.players[i] ?? ['Joueur absent', '---']
    const [bn, bl] = right.players[i] ?? ['Joueur absent', '---']
    return `<tr id="lettres_joueurs"><td>${'ABCD'[i]}</td><td>${an}</td><td>50</td><td>${al}</td><td></td>` +
      `<td>${'UVWX'[i]}</td><td>${bn}</td><td>50</td><td>${bl}</td></tr>`
  }
  return `<table><tr><td id="titre_equipes">EQUIPE : ${left.team}</td><td></td><td id="titre_equipes">EQUIPE : ${right.team}</td></tr></table>` +
    `<table>${[0, 1, 2, 3].map(row).join('')}</table>`
}

/**
 * `fetch` answering both relays: `results` for a poule's page, `sheets` by
 * rencontre (`''` — no sheet — for any other). `null` for a site that does
 * not answer.
 */
export function stubAgr(rencontres: AgrRencontre[] | null, sheets: Record<string, string> = {}) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (!rencontres) return json({ error: 'unreachable' }, 502)
    const body = JSON.parse(String(init?.body ?? '{}')) as { pool?: unknown; rencontre?: AgrSheetRef | null }
    if (u.endsWith('/api/agr-results')) {
      return json({ html: body.pool ? agrResultsPage(rencontres) : AGR_RESULTS_MENU })
    }
    if (u.endsWith('/api/agr-sheet')) {
      return json({ html: body.rencontre ? sheets[body.rencontre.rencontre] ?? '' : agrSheetMenu(rencontres) })
    }
    return new Response('', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
