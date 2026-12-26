// Who played a rencontre, from the FFTT's sheet (#807). Shared by the web
// (@/lib/ffttGameSheet) and the app (@shared/lib/ffttGameSheet), so it has no
// DOM, like the results it builds on (#804).
//
// dafunker serves the sheet of a played rencontre from its FFTT match id
// alone: xml_chp_renc.php?renc_id=…, the `lien` of xml_result_equ.php cut
// down to its first parameter. What it carries decides how it is read:
//   - each side's players by NAME and points only — « LOTZ Enzo »,
//     « M 1607pts » — never a licence number, so a player is found among the
//     club's members by name (`sheetNameKey`), and two of the same name are a
//     question, never a guess;
//   - its A side is not the home side: Illzach 2 receiving Rixheim 1 came
//     back with Rixheim as A. The sides are told apart by team name.
//
// Like a result (#804), the sheet only ever PROPOSES: the line-up is the
// captain's, and is rewritten only when they ask, through the line-up route
// (`mayManageTeam`). It matters beyond the screen: the brûlage counts
// line-ups (#651), so one that does not say who played skews the journées
// after it.

import type { Club, Division, Game, Group, MatchDay, Player, Team } from '../types'
import { parseFlatXmlRecords } from './ffttPlayers'
import { licenceOf } from './licences'
import { sameOrder } from './importedResults'
import type { SheetSide } from './matchSheet'
import type { FfttGameSheet, SheetGame, SheetPlayer, SheetSide as PrintedSide } from './gameSheetTypes'
import { fetchFfttResultFixtures, ffttResultsTargets, matchFfttFixtures, type FfttResultFixture } from './ffttResults'

const SHEET_URL = 'https://fftt.dafunker.com/v1/proxy/xml_chp_renc.php'

/** The dafunker URL of a rencontre's sheet, from its FFTT match id. */
export function dafunkerGameSheetUrl(rencId: string): string {
  return `${SHEET_URL}?renc_id=${rencId.replace(/\D/g, '') || '0'}`
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export type { FfttGameSheet, SheetGame, SheetPlayer } from './gameSheetTypes'

/** The scanner does not know CDATA; dafunker wraps some leaves in it. */
function unwrapCdata(xml: string): string {
  return xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) =>
    inner.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  )
}

const POINTS_RE = /(\d+)\s*pts/i

function points(raw: string | undefined): number | null {
  const m = (raw ?? '').match(POINTS_RE)
  return m ? Number(m[1]) : null
}

function count(raw: string | undefined): number | null {
  const t = (raw ?? '').trim()
  return /^\d{1,2}$/.test(t) ? Number(t) : null
}

/** « CANAQUE Gregory et COLLE Quentin » → both names; a single stays one. */
function names(raw: string | undefined): string[] {
  return (raw ?? '').split(/\s+et\s+/).map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/**
 * Parse an xml_chp_renc.php response. `null` for a sheet with no players —
 * a rencontre not played yet, or a forfeit, both of which dafunker answers
 * with a header and nothing under it.
 */
export function parseFfttGameSheet(xml: string): FfttGameSheet | null {
  const clean = unwrapCdata(xml)
  const result = parseFlatXmlRecords(clean, 'resultat')[0]
  if (!result) return null
  const a: PrintedSide = { teamName: tidy(result.equa), score: count(result.resa), players: [] }
  const b: PrintedSide = { teamName: tidy(result.equb), score: count(result.resb), players: [] }
  for (const row of parseFlatXmlRecords(clean, 'joueur')) {
    const nameA = tidy(row.xja)
    const nameB = tidy(row.xjb)
    if (nameA) a.players.push({ name: nameA, points: points(row.xca) })
    if (nameB) b.players.push({ name: nameB, points: points(row.xcb) })
  }
  if (a.players.length === 0 && b.players.length === 0) return null
  const games = parseFlatXmlRecords(clean, 'partie').map((row): SheetGame => ({
    a: names(row.ja),
    b: names(row.jb),
    winner: (row.scorea ?? '').trim() === '1' ? 'a' : (row.scoreb ?? '').trim() === '1' ? 'b' : null,
  }))
  return { a, b, games }
}

const tidy = (raw: string | undefined) => (raw ?? '').replace(/\s+/g, ' ').trim()

// ---------------------------------------------------------------------------
// Home and away
// ---------------------------------------------------------------------------

export interface PlayedPlayer extends SheetPlayer {
  /** Singles won and played: a double says nothing of one player. */
  wins: number
  singles: number
}

export interface PlayedSide {
  teamName: string
  score: number | null
  /** In the order of their letters. */
  players: PlayedPlayer[]
  /** Whose letters they play under: the sheet's A side is `home`, whoever receives (#869). */
  letters: SheetSide
}

/** One game of the rencontre, in our order: a single (one name a side) or a double. */
export interface PlayedPartie {
  home: string[]
  away: string[]
  winner: 'home' | 'away' | null
}

/** The sheet in our game's order: home and away as we hold them. */
export interface PlayedGame {
  home: PlayedSide
  away: PlayedSide
  /** Every game played, in the sheet's order (#865). */
  parties: PlayedPartie[]
}

/** Team names compared as the FFTT writes them twice: case, accents and spacing apart. */
const teamKey = (name: string) =>
  name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()

function played(side: PrintedSide, games: SheetGame[], letter: 'a' | 'b'): PlayedSide {
  return {
    teamName: side.teamName,
    score: side.score,
    letters: letter === 'a' ? 'home' : 'away',
    players: side.players.map((p) => {
      const singles = games.filter((g) => g[letter].length === 1 && g[letter][0] === p.name)
      return { ...p, singles: singles.length, wins: singles.filter((g) => g.winner === letter).length }
    }),
  }
}

/**
 * Turn the sheet to our game's order. Its A side is whichever team the FFTT
 * names first, so it is told by name against the calendar's rencontre; and a
 * game we hold the other way round (`flipped`) swaps once more. `null` when
 * neither of the sheet's teams is the rencontre's — not this match's sheet.
 */
export function orientGameSheet(
  sheet: FfttGameSheet,
  fixture: { home: { teamName: string }; away: { teamName: string } },
  flipped: boolean,
): PlayedGame | null {
  const home = teamKey(fixture.home.teamName)
  const away = teamKey(fixture.away.teamName)
  const a = teamKey(sheet.a.teamName)
  const b = teamKey(sheet.b.teamName)
  let aIsHome: boolean
  if (a === home || b === away) aIsHome = true
  else if (a === away || b === home) aIsHome = false
  else return null
  const sideA = played(sheet.a, sheet.games, 'a')
  const sideB = played(sheet.b, sheet.games, 'b')
  const homeIsA = aIsHome !== flipped
  return {
    home: homeIsA ? sideA : sideB,
    away: homeIsA ? sideB : sideA,
    // A game with nobody named on either side says nothing.
    parties: sheet.games.filter((g) => g.a.length || g.b.length).map((g) => ({
      home: homeIsA ? g.a : g.b,
      away: homeIsA ? g.b : g.a,
      winner: g.winner && ((g.winner === 'a') === homeIsA ? 'home' : 'away'),
    })),
  }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export type PlayedGameFetch =
  | { state: 'unreachable' | 'not_found' | 'not_played' }
  | { state: 'found'; played: PlayedGame }

/**
 * The sheet of one of our games: its rencontre found in its poule, the way
 * results are (#804) — which also gives the FFTT's team names the sheet is
 * oriented by — then the sheet itself.
 */
export async function fetchPlayedGame(
  game: Pick<Game, 'id' | 'matchDayId'>,
  groupId: string,
  data: {
    groups: Group[]
    divisions: Pick<Division, 'id' | 'phaseId'>[]
    matchDays: Pick<MatchDay, 'id' | 'groupId' | 'number'>[]
    games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId' | 'gameId'>[]
    teams: Pick<Team, 'id' | 'clubId' | 'number' | 'phaseId' | 'groupId'>[]
    clubs: Pick<Club, 'id' | 'affiliationNumber'>[]
  },
  fetchText: (url: string) => Promise<string | null>,
): Promise<PlayedGameFetch> {
  const targets = ffttResultsTargets([groupId], data)
  const byGroup = await fetchFfttResultFixtures(targets, fetchText)
  if (!byGroup) return { state: 'unreachable' }
  const group = data.groups.find((g) => g.id === groupId)
  const phaseId = data.divisions.find((d) => d.id === group?.divisionId)?.phaseId
  if (!phaseId) return { state: 'not_found' }
  const match = matchFfttFixtures(byGroup.get(groupId) ?? [], { ...data, groupId, phaseId })
    .find((m) => m.gameId === game.id)
  if (!match) return { state: 'not_found' }
  if (!match.fixture.score) return { state: 'not_played' }
  const xml = await fetchText(dafunkerGameSheetUrl(match.fixture.rencId))
  if (xml === null) return { state: 'unreachable' }
  const sheet = parseFfttGameSheet(xml)
  if (!sheet) return { state: 'not_played' }
  const oriented = orientGameSheet(sheet, match.fixture, match.flipped)
  return oriented ? { state: 'found', played: oriented } : { state: 'not_found' }
}

// ---------------------------------------------------------------------------
// The sheet against the line-up
// ---------------------------------------------------------------------------

/**
 * A name as a key that ignores order, case, accents and hyphens: the sheet
 * prints « DA COSTA Agathe », the club holds Agathe / Da Costa.
 */
export function sheetNameKey(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .split(/[^a-z]+/).filter(Boolean).sort().join(' ')
}

export interface SheetPlayerMatch extends PlayedPlayer {
  /** The club member it is; null when none, or more than one, has that name. */
  playerId: string | null
  /** More than one member of the club has this name: a question for the captain. */
  ambiguous: boolean
}

/** A member as a sheet's player is looked for: by name, and by licence where the sheet prints one. */
export type SheetMember = Pick<Player, 'id' | 'firstName' | 'lastName'> & Partial<Pick<Player, 'licenseNumber' | 'licences'>>

const licenceKey = (n: string) => n.replace(/\D/g, '').replace(/^0+/, '')

/**
 * Each of a side's players among the club's members. A licence the sheet
 * prints (the AGR's, #846) is the member who holds it in `licenceFederation`
 * — the AGR writes « Rambeaux » where the FFTT wrote « Rambeau » (#733), and
 * a licence does not care. Otherwise, or when no member holds it, by name.
 * Two members of one name are told apart only by the line-up or the squad
 * holding exactly one of them (`prefer`); otherwise the line stays a
 * question.
 */
export function matchSheetPlayers(
  side: PlayedSide,
  members: SheetMember[],
  prefer: ReadonlySet<string> = new Set(),
  licenceFederation?: string,
): SheetPlayerMatch[] {
  return side.players.map((p) => {
    const licence = p.licence ? licenceKey(p.licence) : ''
    if (licence && licenceFederation) {
      const holders = members.filter((m) => licenceKey(licenceOf(m, licenceFederation)) === licence)
      if (holders.length === 1) return { ...p, playerId: holders[0].id, ambiguous: false }
    }
    const key = sheetNameKey(p.name)
    const same = members.filter((m) => sheetNameKey(`${m.firstName} ${m.lastName}`) === key)
    const preferred = same.filter((m) => prefer.has(m.id))
    const pick = same.length === 1 ? same[0] : preferred.length === 1 ? preferred[0] : undefined
    return { ...p, playerId: pick?.id ?? null, ambiguous: !pick && same.length > 1 }
  })
}

export interface LineupCheck {
  /** Who the sheet says played, as club members. */
  playedIds: string[]
  /** On the sheet, not in the line-up. */
  missing: string[]
  /** In the line-up, not on the sheet. */
  extra: string[]
  /** Names on the sheet no member of the club answers to (or several do). */
  unknown: SheetPlayerMatch[]
  /** The line-up says exactly who played. */
  agrees: boolean
}

export function checkLineup(matches: SheetPlayerMatch[], selection: string[]): LineupCheck {
  const playedIds = matches.flatMap((m) => (m.playerId ? [m.playerId] : []))
  const picked = new Set(selection)
  const playedSet = new Set(playedIds)
  const missing = playedIds.filter((id) => !picked.has(id))
  const extra = selection.filter((id) => !playedSet.has(id))
  const unknown = matches.filter((m) => !m.playerId)
  return { playedIds, missing, extra, unknown, agrees: missing.length === 0 && extra.length === 0 && unknown.length === 0 }
}

// ---------------------------------------------------------------------------
// The sheets of a whole import (#844)
// ---------------------------------------------------------------------------
//
// The results import (#804, #840) already holds every played rencontre of a
// poule matched to our games, with its FFTT id: the sheet of each says who
// played, and a phase imported in one go otherwise leaves every line-up
// empty — the « Planning de la phase » at 0/7, the brûlage counting nothing.
// The rule is the results' (#804): a blank fills, a different line-up is
// shown and replaced only when asked, and names no member answers to are
// said, never guessed. Only the sides the viewer manages: the line-up of the
// club across the table is that club's.

/** Sheets fetched at once: a poule's season is a few dozen, dafunker is one server. */
const SHEET_CONCURRENCY = 4

/** A game with the FFTT rencontre it was matched to (`matchFfttFixtures`). */
export interface SheetFixture {
  gameId: string
  fixture: FfttResultFixture
  flipped: boolean
}

/**
 * The sheets of the played fixtures, oriented on our games. A sheet the FFTT
 * does not serve (not published yet, or no side recognised) is simply absent;
 * one dafunker did not answer for is counted in `unreachable`.
 */
export async function fetchGameSheets(
  fixtures: SheetFixture[],
  fetchText: (url: string) => Promise<string | null>,
): Promise<{ sheets: { gameId: string; played: PlayedGame }[]; unreachable: number }> {
  const queue = fixtures.filter((f) => f.fixture.score)
  const sheets: { gameId: string; played: PlayedGame }[] = []
  let unreachable = 0
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      let xml: string | null
      try {
        xml = await fetchText(dafunkerGameSheetUrl(next.fixture.rencId))
      } catch {
        xml = null
      }
      if (xml === null) { unreachable++; continue }
      const sheet = parseFfttGameSheet(xml)
      const oriented = sheet && orientGameSheet(sheet, next.fixture, next.flipped)
      if (oriented) sheets.push({ gameId: next.gameId, played: oriented })
    }
  }
  await Promise.all(Array.from({ length: SHEET_CONCURRENCY }, worker))
  return { sheets, unreachable }
}

/**
 * - `new`: the line-up is empty, the sheet fills it;
 * - `same`: it already names everyone the sheet does;
 * - `differs`: it names someone else — replaced only when asked;
 * - `unmatched`: no name on the sheet is a member of the club.
 */
export type SheetLineupStatus = 'new' | 'same' | 'differs' | 'unmatched'

export interface SheetLineupLine {
  gameId: string
  teamId: string
  /** Who the sheet says played, as members of the team's club. */
  playedIds: string[]
  /** The line-up we hold. */
  current: string[]
  /** Names on the sheet no member answers to, or several do. */
  unknown: SheetPlayerMatch[]
  status: SheetLineupStatus
  /** The line-up we hold already came from a sheet (#866). */
  imported?: boolean
  /** The letters the sheet gives this side (#869). */
  letters: SheetSide
  /** The same players, on other lines or under other letters than the sheet's (#869). */
  reorders: boolean
}

export interface SheetLineupData {
  games: Pick<Game, 'id' | 'homeTeamId' | 'awayTeamId'>[]
  teams: Pick<Team, 'id' | 'clubId' | 'playerIds'>[]
  players: (SheetMember & Pick<Player, 'clubId'>)[]
  gameSelections: { gameId: string; teamId: string; playerIds: string[]; imported?: boolean; sheetSide?: SheetSide }[]
}

/** A sheet, oriented on one of our games. */
export interface GameSheetOf {
  gameId: string
  played: PlayedGame
  /** The federation whose licences the sheet prints (the AGR's), if any. */
  licenceFederation?: string
}

/** Each sheet against the line-ups of the sides `manages` admits. */
export function sheetLineupLines(
  sheets: GameSheetOf[],
  data: SheetLineupData,
  manages: (teamId: string) => boolean,
): SheetLineupLine[] {
  return sheets.flatMap(({ gameId, played: sides, licenceFederation }) => {
    const game = data.games.find((g) => g.id === gameId)
    if (!game) return []
    return ([[game.homeTeamId, sides.home, 'home'], [game.awayTeamId, sides.away, 'away']] as const).flatMap(([teamId, side, at]) => {
      const team = data.teams.find((t) => t.id === teamId)
      if (!team || !manages(team.id)) return []
      const held = data.gameSelections.find((s) => s.gameId === gameId && s.teamId === teamId)
      const current = held?.playerIds ?? []
      const members = data.players.filter((p) => p.clubId === team.clubId)
      const matches = matchSheetPlayers(side, members, new Set([...current, ...team.playerIds]), licenceFederation)
      const check = checkLineup(matches, current)
      // The extras of a line-up may be the very names the sheet prints and no
      // member answers to: as many extras as unknown names is not a difference
      // the sheet can settle.
      const status: SheetLineupStatus = check.playedIds.length === 0
        ? 'unmatched'
        : current.length === 0
          ? 'new'
          : check.missing.length === 0 && check.extra.length <= check.unknown.length
            ? 'same'
            : 'differs'
      return [{
        gameId, teamId, playedIds: check.playedIds, current, unknown: check.unknown, status,
        letters: side.letters,
        reorders: status === 'same' && check.unknown.length === 0
          && (!sameOrder(current, check.playedIds) || (held?.sheetSide ?? at) !== side.letters),
        ...(held?.imported ? { imported: true } : {}),
      }]
    })
  })
}

/**
 * The sheets of the fixtures with a side the viewer manages, against our
 * line-ups. `unreachable` counts the sheets dafunker did not answer for.
 */
export async function fetchSheetLineups(
  fixtures: SheetFixture[],
  data: SheetLineupData,
  manages: (teamId: string) => boolean,
  fetchText: (url: string) => Promise<string | null>,
): Promise<{ lines: SheetLineupLine[]; unreachable: number }> {
  const ours = fixtures.filter((f) => {
    const game = data.games.find((g) => g.id === f.gameId)
    return !!game && (manages(game.homeTeamId) || manages(game.awayTeamId))
  })
  if (!ours.length) return { lines: [], unreachable: 0 }
  const { sheets, unreachable } = await fetchGameSheets(ours, fetchText)
  return { lines: sheetLineupLines(sheets, data, manages), unreachable }
}

/** The line-ups an import would write by default: only the empty ones. */
export function sheetLineupsToWrite(lines: SheetLineupLine[], replace: boolean): SheetLineupLine[] {
  return lines.filter((l) => l.status === 'new' || (replace && l.status === 'differs'))
}

/**
 * Whether a line-up written from the sheet is the sheet's whole (#866), hence
 * locked: not while a name on it is nobody's we know, which has to be
 * completed by hand.
 */
export function isWholeSheet(line: Pick<SheetLineupLine, 'unknown'>): boolean {
  return line.unknown.length === 0
}

/**
 * The line-ups a whole sheet confirms: written again, in its order and under
 * its letters (#869), to mark them imported — and one already imported only
 * when the sheet now says another order.
 */
export function sheetLineupsToConfirm(lines: SheetLineupLine[]): SheetLineupLine[] {
  return lines.filter(confirmsLineup)
}

export function confirmsLineup(line: SheetLineupLine): boolean {
  return line.status === 'same' && isWholeSheet(line) && (!line.imported || line.reorders)
}
