// FFTT games (calendar) import (#231), dafunker XML transport — replaces the
// apiv2 GraphQL transport, which turned out unreliable. Fetched from the
// browser like the other FFTT/dafunker imports (ffttClient.ts, ffttClub.ts):
// FFTT/dafunker block Cloudflare's egress IPs.
//
// Unlike apiv2's old GraphQL pools query, xml_result_equ.php only returns one pool
// at a time — `D1` alone (no `cx_poule`) always returns just the division's
// first pool, never the whole division (confirmed empirically; an earlier
// draft of this file assumed otherwise). Reaching a specific pool requires
// its dafunker-space id as `cx_poule`, which only ever aligns with local
// Group.id for groups created by the original teams-import flow (#229) — see
// selectPoolForGroup in ffttGames.ts for the other two id-space origins.
//
// xml_equipe.php resolves that id-space gap authoritatively: given a club's
// FFTT affiliation number (which every local Club already carries), it lists
// every one of that club's teams together with the exact (D1, cx_poule) pair
// for their division/poule — no guessing needed. Fetching is therefore
// three-tier (see fetchGamesPreview in DataContext.tsx): look up cx_poule via
// xml_equipe.php using an affiliation number from one of the group's own
// teams (correct whenever available); else try `cx_poule=<Group.id>`
// directly (correct for #229-origin groups); else list the division's pools
// on smartping (#853) and read each one here with its id as `cx_poule`. dafunker validates that `cx_poule` actually belongs
// to the given `D1` (a mismatched pair returns an empty `<liste/>`, not
// another division's data), so a wrong guess only ever comes back empty —
// never a false positive.
//
// Sources:
//   GET https://fftt.dafunker.com/v1/proxy/xml_result_equ.php?force=1&D1=<FFTT division id>[&cx_poule=<dafunker pool id>]
//     <liste><tour><libelle>Poule 9 - tour n°1 du 20/09/2026</libelle>
//       <equa/><equb/><scorea/><scoreb/>
//       <lien><![CDATA[renc_id=6491248&is_retour=0&phase=1&res_1=&res_2=
//         &equip_1=ETIVAL+4&equip_2=ROSENAU+TT++2&equip_id1=1075&equip_id2=2017
//         &clubnum_1=06880123&clubnum_2=06680125]]></lien>
//       <dateprevue>20/09/2026</dateprevue><datereelle>20/09/2026</datereelle>
//     </tour>...</liste>
//   GET https://fftt.dafunker.com/v1/proxy/xml_equipe.php?force=1&numclu=<affiliation number>
//     <liste><equipe><idepr/><libepr/><idequipe/><libequipe>RIXHEIM PPA 1 - Phase 1</libequipe>
//       <libdivision>GE Elite P1 Poule 3</libdivision>
//       <liendivision><![CDATA[cx_poule=1502291&D1=234142&organisme_pere=14]]></liendivision>
//     </equipe>...</liste>
//     (dafunker's own site calls a same-purpose JSON endpoint at
//     /v1/club/<affiliation>/equipes, but it sends no CORS header and can't
//     be fetched from the browser; this /v1/proxy/ XML twin does.)
// The XML declares encoding="ISO-8859-1" but the body is actually UTF-8
// (confirmed by inspecting raw bytes); the browser's default UTF-8 text
// decoding is correct as-is. The calendar import ignores scores; the results
// (#804) are read from this same endpoint by ffttResults.ts.

import { teamNumberFromName, type FfttMatch, type FfttMatchTeam, type FfttPool } from './ffttGames'
import type { DafunkerEquipe } from './ffttTeams'

const RESULTS_URL = 'https://fftt.dafunker.com/v1/proxy/xml_result_equ.php'
const SHEET_URL = 'https://fftt.dafunker.com/v1/proxy/xml_chp_renc.php'
const EQUIPE_URL = 'https://fftt.dafunker.com/v1/proxy/xml_equipe.php'

/**
 * The dafunker results URL for a division's schedule. Without `cxPoule`,
 * this only returns the division's first pool — pass it (the pool's
 * dafunker-space id) to target a specific pool.
 */
export function dafunkerResultsUrl(divisionId: string, cxPoule?: string): string {
  const safeDivision = divisionId.replace(/\D/g, '') || '0'
  const safePool = cxPoule?.replace(/\D/g, '')
  return `${RESULTS_URL}?force=1&D1=${safeDivision}` + (safePool ? `&cx_poule=${safePool}` : '')
}

/** The dafunker URL of a poule's own standings: each team's points, and its `pf` (ffttFaults.ts). */
export function dafunkerRankingUrl(divisionId: string, cxPoule: string): string {
  return `${dafunkerResultsUrl(divisionId, cxPoule)}&action=classement`
}

/** The dafunker URL of a rencontre's sheet, from its FFTT match id. */
export function dafunkerGameSheetUrl(rencId: string): string {
  return `${SHEET_URL}?renc_id=${rencId.replace(/\D/g, '') || '0'}`
}

/** The dafunker URL listing a club's teams, each with their division/poule (D1, cx_poule). */
export function dafunkerClubTeamsUrl(affiliationNumber: string): string {
  const safe = affiliationNumber.replace(/[^0-9A-Za-z]/g, '')
  return `${EQUIPE_URL}?force=1&numclu=${safe}`
}

/** One of a club's teams' division/poule, resolved to dafunker's own ids. */
export interface DafunkerClubTeamPool {
  divisionId: string
  cxPoule: string
  poolNumber: number | null
}

const POULE_NUMBER_RE = /Poule\s+(\d+)/i

/** The `<equipe>` elements of an xml_equipe.php response, as text (#853: the teams import reads them too). */
export function parseDafunkerEquipesXml(xml: string): DafunkerEquipe[] {
  const doc = new DOMParser().parseFromString(unwrapCdata(xml), 'application/xml')
  if (doc.querySelector('parsererror')) return []
  return Array.from(doc.querySelectorAll('equipe')).map((eq) => ({
    idepr: text(eq, 'idepr'),
    libepr: text(eq, 'libepr'),
    idequipe: text(eq, 'idequipe'),
    libequipe: text(eq, 'libequipe'),
    libdivision: text(eq, 'libdivision'),
    liendivision: text(eq, 'liendivision'),
  }))
}

/** Parse an xml_equipe.php response into each team's (D1, cx_poule, poule number). */
export function parseDafunkerClubTeamsXml(xml: string): DafunkerClubTeamPool[] {
  return parseDafunkerEquipesXml(xml).flatMap((eq) => {
    const params = new URLSearchParams(eq.liendivision)
    const divisionId = params.get('D1')
    const cxPoule = params.get('cx_poule')
    if (!divisionId || !cxPoule) return []
    const poolNumber = eq.libdivision.match(POULE_NUMBER_RE)
    return [{ divisionId, cxPoule, poolNumber: poolNumber ? Number(poolNumber[1]) : null }]
  })
}

const LIBELLE_RE = /Poule\s+(\d+)\s*-\s*tour\s*n[°o]\s*(\d+)/i

/**
 * Unescape `<![CDATA[...]]>` sections into plain escaped XML text before
 * parsing. Real browsers' DOMParser handles CDATA natively, but this keeps
 * parsing robust to XML-parser quirks (e.g. happy-dom, used by the test
 * suite, fails to parse the whole document once it hits a CDATA section).
 */
function unwrapCdata(xml: string): string {
  return xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) =>
    inner.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  )
}

/** "20/09/2026" → "2026-09-20"; empty string when unparseable. */
function parseFrenchDate(raw: string): string {
  const m = raw.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ''
}

function text(node: ParentNode, tag: string): string {
  return node.querySelector(tag)?.textContent?.trim() ?? ''
}

function parseTeam(side: '1' | '2', params: URLSearchParams): FfttMatchTeam | null {
  const teamId = params.get(`equip_id${side}`)
  const rawName = params.get(`equip_${side}`)
  if (!teamId || !rawName) return null
  const teamName = rawName.replace(/\s+/g, ' ').trim()
  return {
    teamId,
    teamName,
    teamNumber: teamNumberFromName(teamName),
    clubIdentifier: params.get(`clubnum_${side}`) ?? '',
    // dafunker's results endpoint doesn't carry a club display name; the API
    // already falls back to deriving one from the team name when creating a
    // club (functions/api/[[path]].ts).
    clubName: '',
  }
}

/** Parse one <tour> element, or null when unusable (malformed libelle/CDATA/date). */
function parseTour(tour: Element): { poolNumber: number; match: FfttMatch } | null {
  const lm = text(tour, 'libelle').match(LIBELLE_RE)
  if (!lm) return null

  const params = new URLSearchParams(text(tour, 'lien'))
  const rencId = params.get('renc_id')
  const home = parseTeam('1', params)
  const away = parseTeam('2', params)
  if (!rencId || !home || !away) return null

  const date = parseFrenchDate(text(tour, 'datereelle')) || parseFrenchDate(text(tour, 'dateprevue'))
  if (!date) return null

  return { poolNumber: Number(lm[1]), match: { id: rencId, round: Number(lm[2]), date, home, away } }
}

/**
 * Parse an xml_result_equ.php response — one pool's worth of tours, or the
 * division's first pool when `cx_poule` was omitted — into FfttPools, grouped
 * by poule number (there's normally only one, but grouping is harmless if a
 * response ever mixes pools). The pool id is synthesized from the poule
 * number since this endpoint carries no separate numeric pool id; it's only
 * used within this fetch's own matching pass (selectPoolForGroup), so that's
 * safe.
 */
export function parseDafunkerResultsXml(xml: string): FfttPool[] {
  const doc = new DOMParser().parseFromString(unwrapCdata(xml), 'application/xml')
  if (doc.querySelector('parsererror')) return []

  const byPool = new Map<number, FfttMatch[]>()
  for (const tour of Array.from(doc.querySelectorAll('tour'))) {
    const parsed = parseTour(tour)
    if (!parsed) continue
    const list = byPool.get(parsed.poolNumber) ?? []
    list.push(parsed.match)
    byPool.set(parsed.poolNumber, list)
  }

  return [...byPool.entries()]
    .sort(([a], [b]) => a - b)
    .map(([poolNumber, matches]) => ({
      id: String(poolNumber),
      poolNumber,
      matches: matches.sort((a, b) => a.round - b.round || a.id.localeCompare(b.id, undefined, { numeric: true })),
    }))
}
