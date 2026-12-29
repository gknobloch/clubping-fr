// What a results import does with the AGR's match sheets (#846): find each
// played rencontre of a team the viewer runs in the consultation menu, read
// its sheet, and lay it against our line-up — the FFTT's rules (#844),
// through the same `sheetLineupLines`. And one game's sheet, for the match
// screen's « Qui a joué » (#848), oriented the same way. Reading the site is
// agrGameSheet.ts; this half is apart because the FFTT's code it shares
// reaches the DOM, and the API imports the other.

import type { Club, Game, Group, MatchDay, Team } from '../types'
import { agrSiteOf, type AgrSite } from './agrSites'
import { AGR_FEDERATION_ID } from './federations'
import { FORM_FIELDS, agrMenus, agrPoolRefsFor, matchAgrFixtures, type AgrDivision, type AgrFixtureMatch, type AgrResultFixture } from './agrResults'
import { parseAgrGameSheet, parseAgrSheetMenu, type AgrMenuRencontre, type AgrSheetFetch, type AgrSheetRef } from './agrGameSheet'
import {
  orientGameSheet, sheetLineupLines,
  type GameSheetOf, type PlayedGameFetch, type SheetLineupData, type SheetLineupLine,
} from './ffttGameSheet'

/** Sheets fetched at once: two requests each, and the AGR is one small server. */
const SHEET_CONCURRENCY = 4

/** A game with the AGR rencontre its results were matched to (`matchAgrFixtures`), and its poule. */
export type AgrSheetFixture = AgrFixtureMatch & { groupId: string }

/** What it takes to find our games in the AGR's menu. */
export type AgrSheetRefData = {
  groups: Pick<Group, 'id' | 'number' | 'divisionId'>[]
  divisions: AgrDivision[]
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
  games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId'>[]
  teams: Pick<Team, 'id' | 'clubId' | 'number' | 'groupId'>[]
  clubs: Pick<Club, 'id' | 'displayName' | 'affiliations' | 'isArchived'>[]
}

type AgrSheetData = SheetLineupData & AgrSheetRefData & {
  teams: (SheetLineupData['teams'][number] & Pick<Team, 'number' | 'groupId'>)[]
}

/** Where a game's sheet is, and the menu's teams it is oriented by. */
type SheetRef = { ref: AgrSheetRef; site: AgrSite; rencontre: AgrMenuRencontre; flipped: boolean }

/** A fetched sheet in our game's order, or null when it is no sheet of this rencontre. */
function orientedSheet(html: string, where: SheetRef) {
  const sheet = parseAgrGameSheet(html)
  return sheet && orientGameSheet(sheet,
    { home: { teamName: where.rencontre.home.name }, away: { teamName: where.rencontre.away.name } }, where.flipped)
}

/** The consultation menu of each site these poules are on; null when none answered. */
function sheetMenus(groupIds: readonly string[], data: AgrSheetRefData, fetchSheet: AgrSheetFetch) {
  const siteOf = (groupId: string) => {
    const group = data.groups.find((g) => g.id === groupId)
    return agrSiteOf(data.divisions.find((d) => d.id === group?.divisionId)?.organizationId)
  }
  return agrMenus(groupIds.map(siteOf), (site) => fetchSheet(null, site), parseAgrSheetMenu)
}

/**
 * Where each played game's sheet is: its poule's rencontres in its site's menu,
 * matched onto our games the way results are — by club name and number —
 * each with the teams the menu names, which the sheet is oriented by.
 */
function sheetRefs(
  groupIds: Iterable<string>,
  menus: ReadonlyMap<AgrSite, AgrMenuRencontre[]>,
  data: AgrSheetRefData,
): Map<string, SheetRef> {
  const poolsOf = new Map([...menus].map(([site, menu]) => [
    site, [...new Map(menu.map((r) => [FORM_FIELDS.map((f) => r.ref[f]).join('|'), r.ref])).values()],
  ]))
  const out = new Map<string, SheetRef>()
  for (const groupId of new Set(groupIds)) {
    const group = data.groups.find((g) => g.id === groupId)
    const division = group ? data.divisions.find((d) => d.id === group.divisionId) : undefined
    const site = agrSiteOf(division?.organizationId)
    const pools = group && division && site ? agrPoolRefsFor(division, group, poolsOf.get(site) ?? []) : []
    const entries = (site && menus.get(site) || []).filter((r) => pools.some((pool) => FORM_FIELDS.every((f) => r.ref[f] === pool[f])))
    if (!site || entries.length === 0) continue
    const asFixtures = new Map<AgrResultFixture, AgrMenuRencontre>(entries.map((r) => [
      { phase: Number(r.ref.phase), round: Number(r.ref.journee), home: r.home, away: r.away, score: null }, r,
    ]))
    for (const m of matchAgrFixtures([...asFixtures.keys()], { ...data, groupId })) {
      const rencontre = asFixtures.get(m.fixture)!
      out.set(m.gameId, { ref: rencontre.ref, site, rencontre, flipped: m.flipped })
    }
  }
  return out
}

/**
 * The AGR sheets of the played fixtures with a side the viewer manages,
 * against our line-ups (`sheetLineupLines`). `unread` names the games whose
 * sheet could not be read — all of them, when the menu did not come.
 */
export async function fetchAgrSheetLineups(
  fixtures: AgrSheetFixture[],
  data: AgrSheetData,
  manages: (teamId: string) => boolean,
  fetchSheet: AgrSheetFetch,
): Promise<{ lines: SheetLineupLine[]; unread: string[] }> {
  const ours = fixtures.filter((f) => {
    const game = data.games.find((g) => g.id === f.gameId)
    return !!f.fixture.score && !!game && (manages(game.homeTeamId) || manages(game.awayTeamId))
  })
  if (!ours.length) return { lines: [], unread: [] }
  const menus = await sheetMenus(ours.map((f) => f.groupId), data, fetchSheet)
  if (!menus) return { lines: [], unread: ours.map((f) => f.gameId) }
  const refs = sheetRefs(ours.map((f) => f.groupId), menus, data)

  const queue = ours.filter((f) => refs.has(f.gameId))
  const sheets: GameSheetOf[] = []
  const unread: string[] = []
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const where = refs.get(next.gameId)!
      const html = await fetchSheet(where.ref, where.site).catch(() => null)
      if (html === null) { unread.push(next.gameId); continue }
      const played = orientedSheet(html, where)
      if (played) sheets.push({ gameId: next.gameId, played, licenceFederation: AGR_FEDERATION_ID })
    }
  }
  await Promise.all(Array.from({ length: SHEET_CONCURRENCY }, worker))
  return { lines: sheetLineupLines(sheets, data, manages), unread }
}

/**
 * One game's AGR sheet, for « Qui a joué » (#848): its rencontre found in the
 * consultation menu the way an import finds it, then the sheet. The menu
 * lists rencontres before they are played; their sheet comes back empty, or
 * without a form (`''`), which is « not yet published ».
 */
export async function fetchAgrPlayedGame(
  game: Pick<Game, 'id'>,
  groupId: string,
  data: AgrSheetRefData,
  fetchSheet: AgrSheetFetch,
): Promise<PlayedGameFetch> {
  const menus = await sheetMenus([groupId], data, fetchSheet)
  if (!menus) return { state: 'unreachable' }
  const where = sheetRefs([groupId], menus, data).get(game.id)
  if (!where) return { state: 'not_found' }
  const html = await fetchSheet(where.ref, where.site).catch(() => null)
  if (html === null) return { state: 'unreachable' }
  if (!parseAgrGameSheet(html)) return { state: 'not_played' }
  const played = orientedSheet(html, where)
  return played ? { state: 'found', played } : { state: 'not_found' }
}
