// Shared domain logic — sharing a whole journée of a club (#783), as #747
// shares one match. Imported by the web app (@/lib/roundShare) and the mobile
// app (@shared/lib/roundShare). Free of any browser/RN/Node deps, like the
// rest of this folder.
import type { Club, Division, Game, Group, MatchDay, Team } from '../types'
import { divisionShortName } from './divisionNames'
import { faultLabel, formatScore, gameScore, outcomeFor, type GameOutcome, type GameScore } from './gameScore'
import { SHARE_ORIGIN, longDate } from './gameShare'
import { gameSchedule } from './matchdays'
import { getTeamName } from './teamName'

/** One match of the club on the journée, as the message and the flyer print it. */
export interface RoundShareGame {
  gameId: string
  /** The club's side of the fixture. */
  teamId: string
  /** The division, as named on its own (« GE Élite », « Promotion Honneur »). */
  division: string
  /** The same, as a badge names it (#716): « PH », « GE 7 ». */
  divisionShort: string
  /** Home first, as every match header writes it. */
  home: string
  away: string
  clubIsHome: boolean
  /** The day, when somebody confirmed one (#429) — else `week`. */
  date: string | null
  /** The receiving club's hour, `20h00`-style; empty when unknown. */
  time: string
  /** The week, for a fixture whose day nobody announced (#429, #649). */
  week: { start: string; end: string } | null
  /** The result, once somebody entered it (#793) — home first. */
  score: GameScore | null
  /** V / N / D for the club's team; null without a score. */
  outcome: GameOutcome | null
}

export interface RoundShare {
  clubName: string
  phaseId: string
  number: number
  games: RoundShareGame[]
}

/**
 * What a club plays on journée `number` of a phase: one entry per match of
 * its teams, in the order of the teams' numbers — the matrix's order, and the
 * order the phone's cards are built in (#552).
 *
 * A journée is per poule (#474): « Journée 5 » is as many `MatchDay` rows as
 * the club has poules, each team's being its own group's. The phase is part
 * of the key — the next phase numbers its journées from 1 again — and since a
 * phase belongs to one federation (#645), so is the federation: a club in two
 * shares one journée per federation, the one on screen.
 *
 * Two of the club's teams meeting each other is one match, listed once.
 */
export function roundShare({
  clubId, phaseId, number, teams, games, matchDays, groups, divisions, clubs,
}: {
  clubId: string
  phaseId: string
  number: number
  teams: Team[]
  games: Game[]
  matchDays: MatchDay[]
  groups: Group[]
  divisions: Division[]
  clubs: Club[]
}): RoundShare {
  const club = clubs.find((c) => c.id === clubId)
  const clubTeams = teams
    .filter((t) => t.clubId === clubId && t.phaseId === phaseId && !t.isArchived)
    .sort((a, b) => a.number - b.number)

  const divisionOfGroup = new Map(groups.map((g) => [g.id, divisions.find((d) => d.id === g.divisionId)]))
  const rounds = matchDays.filter(
    (m) => m.number === number && divisionOfGroup.get(m.groupId)?.phaseId === phaseId,
  )
  const roundIds = new Set(rounds.map((m) => m.id))
  const name = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : 'Équipe inconnue'
  }

  const seen = new Set<string>()
  const entries: RoundShareGame[] = []
  for (const team of clubTeams) {
    const own = games
      .filter((g) => roundIds.has(g.matchDayId) && (g.homeTeamId === team.id || g.awayTeamId === team.id))
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
    for (const game of own) {
      if (seen.has(game.id)) continue
      seen.add(game.id)
      const matchDay = rounds.find((m) => m.id === game.matchDayId)!
      const division = divisionOfGroup.get(matchDay.groupId)?.displayName ?? ''
      const slot = gameSchedule(game, matchDay, teams.find((t) => t.id === game.homeTeamId))
      entries.push({
        gameId: game.id,
        teamId: team.id,
        division,
        divisionShort: division ? divisionShortName(division) : '',
        home: name(game.homeTeamId),
        away: name(game.awayTeamId),
        clubIsHome: game.homeTeamId === team.id,
        date: slot.date,
        time: slot.date ? normalizeTime(slot.time) : '',
        week: slot.week,
        score: gameScore(game),
        outcome: (() => {
          const score = gameScore(game)
          return score ? outcomeFor(score, game.homeTeamId === team.id ? 'home' : 'away') : null
        })(),
      })
    }
  }
  return { clubName: club?.displayName ?? '', phaseId, number, games: entries }
}

/**
 * « 20h », « 20:00 », « 20h00 » — clubs and imports write an hour each their
 * own way. The flyer prints one: « 20h00 ». Anything else is kept as written.
 */
export function normalizeTime(time: string): string {
  const m = /^\s*(\d{1,2})\s*[hH:.]\s*(\d{2})?\s*$/.exec(time)
  if (!m) return time.trim()
  return `${Number(m[1])}h${m[2] ?? '00'}`
}

// ---------------------------------------------------------------------------
// The link
// ---------------------------------------------------------------------------

/**
 * The Journées screen on this journée — the deep link the accueil already
 * uses (#608). Not a path of its own like `/match/<id>` (#747): a journée has
 * no profile question to ask — the screen shows the club of whoever opens it —
 * and the universal links stay as they are, so no new binary is needed. In the
 * app the link opens the web, which signs in and comes back here (`returnPath`).
 */
export function roundSharePath({ phaseId, number }: { phaseId: string; number: number }): string {
  return `/journees?phase=${encodeURIComponent(phaseId)}&journee=${number}`
}

export function roundShareUrl(round: { phaseId: string; number: number }, origin: string = SHARE_ORIGIN): string {
  return `${origin.replace(/\/+$/, '')}${roundSharePath(round)}`
}

// ---------------------------------------------------------------------------
// The message
// ---------------------------------------------------------------------------

/** « Samedi 21 novembre à 16h00 », « Semaine du lundi 16 novembre », or nothing. */
export function roundGameWhen(game: Pick<RoundShareGame, 'date' | 'time' | 'week'>): string {
  const when = game.date
    ? `${longDate(game.date)}${game.time ? ` à ${game.time}` : ''}`
    : game.week
      ? `semaine du ${longDate(game.week.start)}`
      : ''
  return when && when.charAt(0).toUpperCase() + when.slice(1)
}

/**
 * The journée as text: the club and the journée, one bullet per match —
 * division, fixture home first, when, and which side the club is on — then
 * the link. Nothing for a journée without a match: the caller offers no
 * sharing then.
 */
export function roundShareMessage(round: RoundShare, url: string): string {
  const title = [round.clubName, `Journée ${round.number}`].filter(Boolean).join(' · ')
  const lines = round.games.map((g) => {
    const fixture = `${g.home} – ${g.away}`
    const head = g.division ? `${g.division} : ${fixture}` : fixture
    const when = roundGameWhen(g)
    const side = g.clubIsHome ? 'domicile' : 'extérieur'
    return `• ${head}${when ? ` — ${when}` : ''} (${side})`
  })
  return [title, ...lines, url].filter(Boolean).join('\n')
}

/**
 * What is shared about a journée (#793): its programme — when and where — or,
 * once played, its results.
 */
export type RoundShareKind = 'programme' | 'resultats'

/** Whether any match of the journée has a result yet. */
export function roundHasResults(round: RoundShare): boolean {
  return round.games.some((g) => g.score !== null)
}

/**
 * What the sheet opens on: the results as soon as there is one to share —
 * nobody posts the programme of a journée already played — else the programme.
 */
export function defaultRoundShareKind(round: RoundShare): RoundShareKind {
  return roundHasResults(round) ? 'resultats' : 'programme'
}

/** What each outcome reads as in the shared text: a glance, not a word. */
const OUTCOME_EMOJI: Record<GameOutcome, string> = { V: '💪', N: '🤝', D: '😕' }

/**
 * The journée's results as text (#793): a line per match — the fixture home
 * first, the score, and an emoji for what it means for the club
 * (« Anould 2 - PPA Rixheim 1 : 7-7 🤝 ») — then the link. No division: the
 * flyer carries it, and in a chat it only pushes the score further. A match
 * nobody has entered yet says so rather than vanishing: the list is the
 * club's whole journée either way.
 */
export function roundResultsMessage(round: RoundShare, url: string): string {
  const title = [round.clubName, `Résultats de la journée ${round.number}`].filter(Boolean).join(' · ')
  const lines = round.games.map((g) => {
    const fixture = `${g.home} - ${g.away}`
    const result = g.score
      ? `${g.score.home}-${g.score.away}${g.score.forfeit ? ` (${faultLabel(g.score)!.toLowerCase()})` : ''}${g.outcome ? ` ${OUTCOME_EMOJI[g.outcome]}` : ''}`
      : 'résultat à venir ⏳'
    return `• ${fixture} : ${result}`
  })
  return [title, ...lines, url].filter(Boolean).join('\n')
}

/** The message of either kind. */
export function roundMessage(round: RoundShare, kind: RoundShareKind, url: string): string {
  return kind === 'resultats' ? roundResultsMessage(round, url) : roundShareMessage(round, url)
}

// ---------------------------------------------------------------------------
// The flyer
// ---------------------------------------------------------------------------

const SHORT_WEEKDAYS = ['Dim.', 'Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.']
const SHORT_MONTHS = [
  'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin',
  'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.',
]

function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d, 12)
  return `${SHORT_WEEKDAYS[date.getDay()]} ${d} ${SHORT_MONTHS[m - 1]}`
}

/** « Sam. 21 nov. – 16h00 », « Sem. du 16 nov. » for a day nobody confirmed. */
export function flyerWhen(game: Pick<RoundShareGame, 'date' | 'time' | 'week'>): string {
  if (game.date) return `${shortDate(game.date)}${game.time ? ` – ${game.time}` : ''}`
  if (game.week) {
    const [, m, d] = game.week.start.split('-').map(Number)
    return `Sem. du ${d} ${SHORT_MONTHS[m - 1]}`
  }
  return ''
}

/** The flyer is a square of this many units: Instagram's, and WhatsApp's preview. */
export const FLYER_SIZE = 1080

/** Lines the flyer holds at full height; past it, rows shrink to fit (#783). */
export const FLYER_FULL_ROWS = 12

export type FlyerFont = 'display' | 'body'
export type FlyerWeight = 400 | 500 | 600 | 700 | 800

export interface FlyerSpan {
  text: string
  weight: FlyerWeight
  italic?: boolean
  color: string
}

/**
 * The flyer as a list of shapes in a FLYER_SIZE square, drawn in order — one
 * design, two small interpreters: a canvas on the web, react-native-svg in
 * the app. The layout and every size decision live here, so both draw the
 * same picture and the rules can be tested without either.
 */
export type FlyerShape =
  | { kind: 'background'; stops: { offset: number; color: string }[] }
  | { kind: 'path'; d: string; fill?: string; stroke?: string; strokeWidth?: number; opacity?: number;
      x?: number; y?: number; scale?: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; r: number; fill: string; stroke?: string }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: string; width: number }
  | {
      kind: 'text'
      x: number
      /** The baseline. */
      y: number
      anchor: 'start' | 'middle' | 'end'
      size: number
      font: FlyerFont
      spans: FlyerSpan[]
      /** Where an interpreter that can measure shrinks the line to fit. */
      maxWidth: number
    }
  | { kind: 'logo'; x: number; y: number; size: number }

export interface FlyerLayout {
  size: number
  shapes: FlyerShape[]
}

const INK = '#0f172a'
const INK_SOFT = '#334155'
const MUTED = '#64748b'
const GOLD = '#d4b483'
const PILL = '#f3e4cc'
const HOME_RED = '#d63a3a'
const AWAY_BLUE = '#2f7fd8'

// Material icons (Apache 2.0), on a 24-unit grid.
const HOME_ICON = 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z'
const AWAY_ICON =
  'M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z'

/**
 * Roughly how wide a line is, in font-size units per character. Neither the
 * app's SVG nor this module can measure text, so the layout fits lines on an
 * estimate, deliberately wide; the canvas measures and shrinks further only
 * if the estimate fell short.
 */
const CHAR_WIDTH: Record<FlyerWeight, number> = { 400: 0.5, 500: 0.51, 600: 0.53, 700: 0.55, 800: 0.6 }

export function estimateWidth(spans: Pick<FlyerSpan, 'text' | 'weight'>[], size: number): number {
  return spans.reduce((w, s) => w + s.text.length * CHAR_WIDTH[s.weight] * size, 0)
}

/** The largest size, at most `size`, at which the spans fit `maxWidth`. */
export function fitSize(spans: Pick<FlyerSpan, 'text' | 'weight'>[], size: number, maxWidth: number): number {
  const width = estimateWidth(spans, size)
  return width <= maxWidth ? size : Math.floor((size * maxWidth) / width)
}

/**
 * A club name as the example flyer sets it: its acronyms heavy (« PPA »), the
 * town lighter (« Rixheim »). A name without an acronym is heavy throughout.
 */
function clubNameSpans(name: string): FlyerSpan[] {
  const words = name.split(/\s+/).filter(Boolean)
  const isAcronym = (w: string) => w.length >= 2 && /^[A-Z0-9.&-]+$/.test(w) && /[A-Z]/.test(w)
  if (!words.some(isAcronym)) return [{ text: name, weight: 800, color: INK }]
  return words.map((w, i) => ({
    text: i < words.length - 1 ? `${w} ` : w,
    weight: isAcronym(w) ? 800 : 500,
    color: INK,
  }))
}

/**
 * The flyer of a journée (#783): the club — its logo beside the name when it
 * has one —, « Journée N », then a line per match: the division in a pill,
 * the fixture home first with the club's team in bold, the day and hour, and
 * a house or a plane for home or away.
 *
 * Twelve lines at full height, which is what a square holds under the header;
 * past twelve the rows shrink, the text with them, so every match stays on one
 * picture.
 */
function flyerFrame(round: RoundShare, title: string, hasLogo: boolean): FlyerShape[] {
  const S = FLYER_SIZE
  const shapes: FlyerShape[] = [
    { kind: 'background', stops: [
      { offset: 0, color: '#dbeafe' },
      { offset: 0.45, color: '#fdf4f5' },
      { offset: 1, color: '#dbeafe' },
    ] },
    // A swoosh across the top-left corner, and a wave along the bottom.
    { kind: 'path', d: `M0 ${S * 0.2} C ${S * 0.25} ${S * 0.08} ${S * 0.5} ${S * 0.02} ${S * 0.72} 0 L0 0 Z`,
      fill: '#ffffff', opacity: 0.55 },
    { kind: 'path', d: `M0 ${S * 0.93} C ${S * 0.3} ${S * 0.86} ${S * 0.65} ${S * 0.97} ${S} ${S * 0.88} L${S} ${S} L0 ${S} Z`,
      fill: '#bfdbfe', opacity: 0.6 },
  ]

  // --- Header --------------------------------------------------------------
  const margin = 70
  const logoSize = 136
  const logoGap = 28
  const nameSpans = clubNameSpans(round.clubName || 'Club')
  const nameMax = S - 2 * margin - (hasLogo ? logoSize + logoGap : 0)
  const nameSize = fitSize(nameSpans, 104, nameMax)
  const nameWidth = Math.min(estimateWidth(nameSpans, nameSize), nameMax)
  const headerWidth = nameWidth + (hasLogo ? logoSize + logoGap : 0)
  const headerLeft = (S - headerWidth) / 2
  const nameBaseline = 190
  if (hasLogo) {
    shapes.push({ kind: 'logo', x: headerLeft, y: nameBaseline - nameSize * 0.36 - logoSize / 2, size: logoSize })
  }
  shapes.push({
    kind: 'text', x: headerLeft + (hasLogo ? logoSize + logoGap : 0), y: nameBaseline, anchor: 'start',
    size: nameSize, font: 'display', spans: nameSpans, maxWidth: nameMax,
  })

  const journee: FlyerSpan[] = [{ text: title, weight: 800, color: INK }]
  const journeeY = 310
  // The title fits between the two rules: « Résultats Journée 12 » is wider
  // than « Journée 12 », and the rules give way before the text shrinks.
  const journeeSize = fitSize(journee, 72, S - 2 * margin)
  const journeeHalf = estimateWidth(journee, journeeSize) / 2
  shapes.push({ kind: 'text', x: S / 2, y: journeeY, anchor: 'middle', size: journeeSize, font: 'display', spans: journee, maxWidth: S - 2 * margin })
  const ruleY = journeeY - 24
  shapes.push(
    { kind: 'line', x1: Math.max(40, S / 2 - journeeHalf - 170), y1: ruleY, x2: S / 2 - journeeHalf - 36, y2: ruleY, stroke: GOLD, width: 4 },
    { kind: 'line', x1: S / 2 + journeeHalf + 36, y1: ruleY, x2: Math.min(S - 40, S / 2 + journeeHalf + 170), y2: ruleY, stroke: GOLD, width: 4 },
  )
  return shapes
}

/** The rows' band, under the header and above the footer: `count` rows of `rowH`. */
function flyerRows(count: number): { top: number; rowH: number; rowsBottom: number } {
  const top = 370
  const bottom = 1020
  const rowH = (bottom - top) / Math.max(count, FLYER_FULL_ROWS)
  return { top, rowH, rowsBottom: top + rowH * count }
}

const FOOTER: FlyerShape = {
  kind: 'text', x: FLYER_SIZE / 2, y: FLYER_SIZE - 22, anchor: 'middle', size: 22, font: 'body',
  spans: [{ text: 'clubping.fr', weight: 500, color: MUTED }], maxWidth: FLYER_SIZE,
}

/**
 * The flyer of a journée (#783): the club — its logo beside the name when it
 * has one —, « Journée N », then a line per match: the division in a pill,
 * the fixture home first with the club's team in bold, the day and hour, and
 * a house or a plane for home or away.
 *
 * Twelve lines at full height, which is what a square holds under the header;
 * past twelve the rows shrink, the text with them, so every match stays on one
 * picture.
 */
export function roundFlyerLayout(round: RoundShare, { hasLogo }: { hasLogo: boolean }): FlyerLayout {
  const S = FLYER_SIZE
  const shapes = flyerFrame(round, `Journée ${round.number}`, hasLogo)


  // --- Rows ----------------------------------------------------------------
  const count = round.games.length
  const { top, rowH, rowsBottom } = flyerRows(count)

  // The paddle sits under the rows, where the example has it — only while the
  // rows leave it room, never behind a line.
  if (rowsBottom < 840) shapes.push(...paddle(S))

  const pillX = 40
  const pillW = 196
  const fixtureX = pillX + pillW + 26
  const iconSize = rowH * 0.58
  const iconX = S - 44 - iconSize
  const whenRight = iconX - 14
  const whenSize = rowH * 0.4
  const whens = round.games.map(flyerWhen)
  const whenWidth = Math.max(0, ...whens.map((w) => estimateWidth([{ text: w, weight: 600 }], whenSize)))
  const fixtureMax = whenRight - whenWidth - 24 - fixtureX

  const fixtures = round.games.map((g): FlyerSpan[] => [
    { text: g.home, weight: g.clubIsHome ? 700 : 400, color: g.clubIsHome ? INK : INK_SOFT },
    { text: ' vs ', weight: 400, italic: true, color: MUTED },
    { text: g.away, weight: g.clubIsHome ? 400 : 700, color: g.clubIsHome ? INK_SOFT : INK },
  ])
  // One size for every line where it can be — a column of mixed sizes reads
  // as a mistake — but no line pulls the others below three quarters of full.
  const fullSize = rowH * 0.5
  const common = Math.max(
    fullSize * 0.75,
    Math.min(fullSize, ...fixtures.map((f) => fitSize(f, fullSize, fixtureMax))),
  )

  round.games.forEach((g, i) => {
    const y = top + i * rowH
    const cy = y + rowH / 2
    const pillH = rowH * 0.78
    shapes.push({ kind: 'rect', x: pillX, y: cy - pillH / 2, w: pillW, h: pillH, r: pillH / 2, fill: PILL })
    if (g.divisionShort) {
      const div: FlyerSpan[] = [{ text: g.divisionShort, weight: 700, italic: true, color: INK }]
      shapes.push({
        kind: 'text', x: pillX + pillW / 2, y: cy + rowH * 0.17, anchor: 'middle',
        size: fitSize(div, rowH * 0.46, pillW - 28), font: 'display', spans: div, maxWidth: pillW - 28,
      })
    }
    const size = Math.min(common, fitSize(fixtures[i], fullSize, fixtureMax))
    shapes.push({
      kind: 'text', x: fixtureX, y: cy + size * 0.35, anchor: 'start', size, font: 'body',
      spans: fixtures[i], maxWidth: fixtureMax,
    })
    if (whens[i]) {
      shapes.push({
        kind: 'text', x: whenRight, y: cy + whenSize * 0.35, anchor: 'end', size: whenSize, font: 'body',
        spans: [{ text: whens[i], weight: 600, italic: true, color: g.date ? INK_SOFT : MUTED }],
        maxWidth: whenWidth + 24,
      })
    }
    shapes.push({
      kind: 'path', d: g.clubIsHome ? HOME_ICON : AWAY_ICON, fill: g.clubIsHome ? HOME_RED : AWAY_BLUE,
      x: iconX, y: cy - iconSize / 2, scale: iconSize / 24,
    })
    if (i < count - 1) {
      shapes.push({ kind: 'line', x1: fixtureX, y1: y + rowH, x2: S - 40, y2: y + rowH, stroke: 'rgba(15,23,42,0.08)', width: 1.5 })
    }
  })

  shapes.push(FOOTER)
  return { size: S, shapes }
}


const OUTCOME_FILL: Record<GameOutcome, string> = { V: '#1f6f43', N: '#8a5a00', D: '#b42318' }

/**
 * The results flyer of a journée (#793) — the programme's frame, titled
 * « Résultats Journée N », and per match: the division in a pill, the home
 * team right-aligned against the score, the score in the middle, the visitors
 * after it, the club's team in bold either side; then a house or a plane, and
 * V / N / D in a disc for the club.
 *
 * A match without a result keeps its line, with a dash for a score and no
 * disc: the flyer is the club's whole journée, entered or not yet.
 */
export function roundResultsFlyerLayout(round: RoundShare, { hasLogo }: { hasLogo: boolean }): FlyerLayout {
  const S = FLYER_SIZE
  const shapes = flyerFrame(round, `Résultats Journée ${round.number}`, hasLogo)
  const count = round.games.length
  const { top, rowH } = flyerRows(count)

  const pillX = 40
  const pillW = 150
  const badgeSize = rowH * 0.64
  const badgeX = S - 40 - badgeSize
  const iconSize = rowH * 0.5
  const iconX = badgeX - 22 - iconSize
  const scoreX = 572
  const scoreHalf = 74
  const homeRight = scoreX - scoreHalf - 10
  const homeMax = homeRight - (pillX + pillW + 20)
  const awayLeft = scoreX + scoreHalf + 10
  const awayMax = iconX - 20 - awayLeft

  const nameSpans = (g: RoundShareGame, side: 'home' | 'away'): FlyerSpan[] => {
    const own = g.clubIsHome === (side === 'home')
    return [{ text: side === 'home' ? g.home : g.away, weight: own ? 700 : 400, color: own ? INK : INK_SOFT }]
  }
  // One size for every name where it can be, as on the programme; no name
  // pulls the others below three quarters of full.
  const fullSize = rowH * 0.42
  const fits = round.games.flatMap((g) => [
    fitSize(nameSpans(g, 'home'), fullSize, homeMax),
    fitSize(nameSpans(g, 'away'), fullSize, awayMax),
  ])
  const common = Math.max(fullSize * 0.75, Math.min(fullSize, ...fits))

  round.games.forEach((g, i) => {
    const y = top + i * rowH
    const cy = y + rowH / 2
    const pillH = rowH * 0.7
    shapes.push({ kind: 'rect', x: pillX, y: cy - pillH / 2, w: pillW, h: pillH, r: pillH / 2, fill: PILL })
    if (g.divisionShort) {
      const div: FlyerSpan[] = [{ text: g.divisionShort, weight: 700, color: INK }]
      const size = fitSize(div, rowH * 0.38, pillW - 24)
      shapes.push({
        kind: 'text', x: pillX + pillW / 2, y: cy + size * 0.35, anchor: 'middle',
        size, font: 'display', spans: div, maxWidth: pillW - 24,
      })
    }

    const home = nameSpans(g, 'home')
    const away = nameSpans(g, 'away')
    const homeSize = Math.min(common, fitSize(home, fullSize, homeMax))
    const awaySize = Math.min(common, fitSize(away, fullSize, awayMax))
    shapes.push(
      { kind: 'text', x: homeRight, y: cy + homeSize * 0.35, anchor: 'end', size: homeSize, font: 'body', spans: home, maxWidth: homeMax },
      { kind: 'text', x: awayLeft, y: cy + awaySize * 0.35, anchor: 'start', size: awaySize, font: 'body', spans: away, maxWidth: awayMax },
    )

    const score: FlyerSpan[] = g.score
      ? [{ text: formatScore(g.score), weight: 800, color: INK }]
      : [{ text: '–', weight: 600, color: MUTED }]
    const scoreSize = fitSize(score, rowH * 0.56, scoreHalf * 2)
    shapes.push({
      kind: 'text', x: scoreX, y: cy + scoreSize * 0.36, anchor: 'middle', size: scoreSize, font: 'display',
      spans: score, maxWidth: scoreHalf * 2,
    })

    shapes.push({
      kind: 'path', d: g.clubIsHome ? HOME_ICON : AWAY_ICON, fill: g.clubIsHome ? HOME_RED : AWAY_BLUE,
      x: iconX, y: cy - iconSize / 2, scale: iconSize / 24,
    })
    if (g.outcome) {
      shapes.push({
        kind: 'rect', x: badgeX, y: cy - badgeSize / 2, w: badgeSize, h: badgeSize, r: badgeSize / 2,
        fill: OUTCOME_FILL[g.outcome], stroke: '#ffffff',
      })
      const letter: FlyerSpan[] = [{ text: g.outcome, weight: 800, color: '#ffffff' }]
      const size = badgeSize * 0.5
      shapes.push({
        kind: 'text', x: badgeX + badgeSize / 2, y: cy + size * 0.36, anchor: 'middle', size, font: 'display',
        spans: letter, maxWidth: badgeSize,
      })
    }
    if (i < count - 1) {
      shapes.push({ kind: 'line', x1: pillX + pillW + 20, y1: y + rowH, x2: S - 40, y2: y + rowH, stroke: 'rgba(15,23,42,0.08)', width: 1.5 })
    }
  })

  shapes.push(FOOTER)
  return { size: S, shapes }
}

/** The flyer of either kind. */
export function roundFlyer(round: RoundShare, kind: RoundShareKind, opts: { hasLogo: boolean }): FlyerLayout {
  return kind === 'resultats' ? roundResultsFlyerLayout(round, opts) : roundFlyerLayout(round, opts)
}

/** A paddle and its ball, outlined, in the bottom-right corner. */
function paddle(S: number): FlyerShape[] {
  // The blade, slightly egg-shaped, its handle leaving it towards the
  // bottom-left; the ball resting against its lower edge.
  const blade = 'M10 -118 C 82 -112 122 -52 116 12 C 110 78 56 116 -6 112 C -72 108 -114 56 -110 -6 C -106 -70 -56 -122 10 -118 Z'
  const handle = 'M-62 70 L-26 102 L-118 196 C -128 206 -146 204 -152 190 C -156 180 -152 170 -146 164 Z'
  const at = { x: S - 200, y: S - 230, scale: 1 }
  return [
    { kind: 'path', d: handle, fill: '#ffffff', stroke: '#bfdbfe', strokeWidth: 6, opacity: 0.9, ...at },
    { kind: 'path', d: blade, fill: '#bfdbfe', stroke: '#ffffff', strokeWidth: 8, opacity: 0.85, ...at },
    { kind: 'path', d: 'M54 122 a 36 36 0 1 0 72 0 a 36 36 0 1 0 -72 0 Z', fill: '#ffffff', stroke: '#e2e8f0', strokeWidth: 2, ...at },
  ]
}
