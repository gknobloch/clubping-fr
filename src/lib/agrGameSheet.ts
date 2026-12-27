// Who played an AGR rencontre, from the AGR's own match sheet (#846) —
// the AGR's twin of the FFTT's sheets (#807, #844). Shared by the web
// (@/lib/agrGameSheet), the app (@shared/lib/agrGameSheet) and the API, which
// relays it for the web; no DOM.
//
// The results pages (#831) name no player, but the site's consultation page
// does, in three steps — each the page's own:
//   1. the page without a form is a menu: one entry per rencontre of every
//      poule, carrying its selection form — the poule's (`secteur`, `phase`,
//      `championnat`, `division`, `poule`), plus `journee` and `rencontre`,
//      « 961-968 », home team then away;
//   2. that form, posted (`match=OUI`), answers with a hidden form
//      (`tableau_infos_du_match`, `match`, `MATCH_A_CONSULTER`) that the page
//      submits at once;
//   3. that form, posted back as it came, answers with the sheet: each side's
//      letters, names, rankings and AGR licences, then each game.
// The second form is the AGR's own row, PHP-serialised: it only ever goes
// back to the AGR as the AGR wrote it (`fetchAgrSheetDirect`), never through
// a browser — the API runs both steps itself.
//
// A player is found by their AGR licence first (`matchSheetPlayers`), which
// the FFTT's sheet does not print: the AGR spells some names otherwise
// (#733). The rules of an import are the FFTT's (#844), in ffttGameSheet.ts.

// The API imports this module to relay: nothing here may reach the DOM, so
// what an import does with the sheets is in agrSheetLineups.ts, beside the
// FFTT's code it shares (which does).

import { FIELD_PATTERNS, FORM_FIELDS, agrTeamName, cellText, cells, decodeEntities, type AgrPoolRef, type AgrTeamName } from './agrResults'
import { agrSiteUrl, type AgrSite } from './agrSites'
import type { FfttGameSheet, SheetGame, SheetPlayer } from './gameSheetTypes'

export const agrConsultationUrl = (site: AgrSite): string => agrSiteUrl(site, 'RESULTATS/RESULTATS-Championnat_consultation.php')

// ---------------------------------------------------------------------------
// The menu
// ---------------------------------------------------------------------------

/** A rencontre's selection, as the consultation menu posts it. */
export interface AgrSheetRef extends AgrPoolRef {
  journee: string
  /** « 961-968 »: the AGR's numbers of the home team, then the away team. */
  rencontre: string
}

/** A rencontre the menu lists, with the teams it names: « Baldersheim astt 1 contre Landser  asl 1 ». */
export interface AgrMenuRencontre {
  ref: AgrSheetRef
  home: AgrTeamName
  away: AgrTeamName
}

export const SHEET_FIELDS = [...FORM_FIELDS, 'journee', 'rencontre'] as const

/** Every rencontre the consultation menu lists, in its order. */
export function parseAgrSheetMenu(html: string): AgrMenuRencontre[] {
  const out: AgrMenuRencontre[] = []
  for (const m of html.matchAll(/<a\b[^>]*onClick="([^"]*form_selection\.rencontre[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const values: Partial<Record<string, string>> = {}
    for (const v of m[1].matchAll(/form_selection\.(\w+)\.value='([^']*)'/g)) values[v[1]] = cellText(v[2])
    const teams = cellText(m[2]).split(/\s+contre\s+/i)
    if (!SHEET_FIELDS.every((f) => values[f]) || teams.length !== 2) continue
    const ref = Object.fromEntries(SHEET_FIELDS.map((f) => [f, values[f]!])) as unknown as AgrSheetRef
    out.push({ ref, home: agrTeamName(teams[0]), away: agrTeamName(teams[1]) })
  }
  return out
}

/** Whether `value` is a selection our API may relay to the AGR: a poule's form, a journée, a pair of numbers. */
export function isAgrSheetRef(value: unknown): value is AgrSheetRef {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const patterns: Record<string, RegExp> = { ...FIELD_PATTERNS, journee: /^\d{1,2}$/, rencontre: /^\d{1,6}-\d{1,6}$/ }
  return SHEET_FIELDS.every((f) => typeof v[f] === 'string' && patterns[f].test(v[f] as string))
    && Object.keys(v).every((k) => (SHEET_FIELDS as readonly string[]).includes(k))
}

/** The POST body of a rencontre's selection (step 2). */
export function agrSheetSelectionBody(ref: AgrSheetRef): string {
  const body = new URLSearchParams()
  for (const f of SHEET_FIELDS) body.set(f, ref[f])
  body.set('match', 'OUI')
  return body.toString()
}

const attr = (tag: string, name: string) =>
  tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1] ?? tag.match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i'))?.[1]

/** An attribute as a browser reads it — a non-breaking space stays one: the AGR counts its bytes. */
const decodeAttr = (value: string) => decodeEntities(value.replace(/&nbsp;/g, '\u00a0'))

/**
 * A page's hidden form, as the body the page posts at once: its fields as the
 * AGR wrote them. The site answers a selection with one, and only the second
 * post gets the page itself (#846, #857). Null without that form, or without
 * the field that makes it one.
 */
export function agrHiddenFormBody(html: string, formName: string, requiredField: string): string | null {
  const form = html.match(new RegExp(`<form\\b[^>]*name="${formName}"[^>]*>([\\s\\S]*?)</form>`, 'i'))
  if (!form) return null
  const body = new URLSearchParams()
  for (const m of form[1].matchAll(/<input\b[^>]*>/gi)) {
    const name = attr(m[0], 'name')
    const value = attr(m[0], 'value')
    if (name && value !== undefined) body.set(name, decodeAttr(value))
  }
  return body.has(requiredField) ? body.toString() : null
}

/** The form a rencontre's selection is answered with; null when there is no such rencontre. */
export const agrSheetFormBody = (html: string): string | null =>
  agrHiddenFormBody(html, 'a_afficher', 'tableau_infos_du_match')

// ---------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------

const ABSENT = /^joueur\s+absent$/i
const HOME_LETTER = /^[A-F]$/
const AWAY_LETTER = /^[U-Z]$/
/** A double's code: « D1 », « D2 » where there are two, « DD » where there is one — three a side. */
const DOUBLE = /^D[D\d]$/
const ABSENT_PARTNER = 'Joueur absent'

/**
 * Read the sheet (step 3): its two teams, left then right (A–F, U–Z), each
 * side's players by letter — an absent player is no player — and each game
 * played. A game greyed out, 0 – 0, was never played: the rencontre was
 * decided. Null when no team is named, or no side has a player — a sheet
 * not entered yet.
 */
export function parseAgrGameSheet(html: string): FfttGameSheet | null {
  // The page carries a url-encoded copy of itself for its PDF: nothing in it
  // reads as a tag.
  const teams = [...html.matchAll(/<td\b[^>]*id="titre_equipes"[^>]*>([\s\S]*?)<\/td>/gi)]
    .map((m) => cellText(m[1]).replace(/^EQUIPE\s*:\s*/i, ''))
  if (teams.length < 2 || !teams[0] || !teams[1]) return null

  const a: SheetPlayer[] = []
  const b: SheetPlayer[] = []
  const lettersA = new Map<string, string>()
  const lettersB = new Map<string, string>()
  const games: SheetGame[] = []
  let score: { a: number; b: number } | null = null

  for (const m of html.matchAll(/<tr\b[^>]*id="(lettres_joueurs|Points)"[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const c = cells(m[2])
    if (m[1] === 'Points') {
      const n = c.slice(-2).map(Number)
      if (c.length >= 2 && n.every((x) => Number.isInteger(x))) score = { a: n[0], b: n[1] }
      continue
    }
    if (c.length === 9 && HOME_LETTER.test(c[0]) && AWAY_LETTER.test(c[5])) {
      for (const [letter, name, ranking, licence, players, letters] of [
        [c[0], c[1], c[2], c[3], a, lettersA],
        [c[5], c[6], c[7], c[8], b, lettersB],
      ] as const) {
        if (!name || ABSENT.test(name)) continue
        letters.set(letter, name)
        players.push({
          name, points: null,
          ...(/^\d+$/.test(licence) ? { licence } : {}),
          ...(ranking && ranking !== '---' ? { ranking } : {}),
        })
      }
    } else if (c.length === 6) {
      const winner = c[4] === '1' ? 'a' : c[5] === '1' ? 'b' : null
      if (!winner) continue
      const side = (letter: string, letters: Map<string, string>) => [letters.get(letter)].filter((n): n is string => !!n)
      if (HOME_LETTER.test(c[0]) && AWAY_LETTER.test(c[2])) {
        games.push({ a: side(c[0], lettersA), b: side(c[2], lettersB), winner })
      } else if (DOUBLE.test(c[0])) {
        // Both places are kept, an absent partner's too: one name alone would
        // read as a single, and count as one of that player's.
        const pair = (raw: string, letters: Map<string, string>) => {
          const names = raw.split(/\s*-\s*/).map((l) => letters.get(l.trim()))
          return names.some(Boolean) ? names.map((n) => n ?? ABSENT_PARTNER) : []
        }
        games.push({ a: pair(c[1], lettersA), b: pair(c[3], lettersB), winner })
      }
    }
  }
  if (!a.length && !b.length) return null
  return {
    a: { teamName: teams[0], score: score?.a ?? null, players: a },
    b: { teamName: teams[1], score: score?.b ?? null, players: b },
    games,
  }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/**
 * The consultation menu for `null`, a rencontre's sheet for its selection —
 * `''` when the AGR has no sheet for it, `null` when it did not answer.
 */
export type AgrSheetFetch = (ref: AgrSheetRef | null, site: AgrSite) => Promise<string | null>

/**
 * Fetch from the site directly — the app's way, and the API's when it relays
 * for the web: the menu, or a sheet's two steps, the second posting back
 * exactly what the first answered.
 */
export async function fetchAgrSheetDirect(
  ref: AgrSheetRef | null,
  site: AgrSite,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15000,
): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  const url = agrConsultationUrl(site)
  const post = (body: string) => fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: controller.signal,
  })
  try {
    if (!ref) {
      const res = await fetchImpl(url, { signal: controller.signal })
      return res.ok ? await res.text() : null
    }
    const selected = await post(agrSheetSelectionBody(ref))
    if (!selected.ok) return null
    const form = agrSheetFormBody(await selected.text())
    if (!form) return ''
    const sheet = await post(form)
    return sheet.ok ? await sheet.text() : null
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}
