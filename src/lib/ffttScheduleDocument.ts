// Parser for FFTT poule schedule documents (PDF/image import, #260).
//
// FFTT auto-generates one PDF per division/poule with a fixed layout: a
// header ("CHAMPIONNAT GRAND EST ELITE Poule 3" / "1ère phase 2026-2027"), an
// 8-team roster table (rank, name, team number within the club, default
// day/time, club affiliation number), then "Journée N" sections with 4
// match rows each (day/time, home team+number, "contre", away team+number,
// score or "-"). No LLM: this is a line-based regex parser targeting that
// known template, fed by either pdfScheduleText.ts (text-layer PDFs) or
// ocrScheduleText.ts (photographed/scanned images).

import { dateInSeason } from './seasonDates'

/** FFTT club affiliation numbers are 8 digits (league + department + club number). */
export const AFFILIATION_NUMBER_RE = /^\d{8}$/

export interface ParsedScheduleTeam {
  rank: number
  name: string
  number: number
  day: string
  /** Normalized "Hh MM", e.g. "16h00". */
  time: string
  affiliationNumber: string
  /** False when the trailing token isn't a plausible affiliation number — OCR's sharpest failure mode, flag for manual review rather than silently trusting it. */
  affiliationValid: boolean
}

export interface ParsedScheduleMatch {
  day: string
  time: string
  homeName: string
  homeNumber: number
  awayName: string
  awayNumber: number
  /** Raw trailing token(s): "-" when not yet played, otherwise free text (scores are never imported, see games/import). */
  score: string
  /**
   * This match's own resolved date (#271), set by the post-processing pass
   * below: the journée's fixed date, or (for a range journée) this match's
   * own day resolved within the range — never left as the range's shared
   * majority-vote date when a per-match resolution is available.
   */
  date: string | null
}

export interface ParsedScheduleJournee {
  number: number
  /** 'range' when the document only gives a week window ("du 14 au 20 septembre 2026") — clubs pick the exact date later. */
  dateType: 'fixed' | 'range'
  /** YYYY-MM-DD: the fixed date, or the range's start date. */
  date: string | null
  /** YYYY-MM-DD range end date; only set when dateType === 'range'. */
  rangeEndDate: string | null
  matches: ParsedScheduleMatch[]
}

export interface ParsedScheduleDocument {
  /** e.g. "CHAMPIONNAT GRAND EST ELITE" (the "Poule N" suffix is stripped into poolNumber). */
  divisionLabel: string
  poolNumber: number
  phaseLabel: string
  phaseNumber: number | null
  /** e.g. "2026-2027". */
  seasonLabel: string
  /** FFTT-aligned season id ("27"), or null when the header couldn't be read. */
  seasonId: string | null
  teams: ParsedScheduleTeam[]
  journees: ParsedScheduleJournee[]
  /** Non-fatal parse issues surfaced to the admin for manual review. */
  warnings: string[]
  /**
   * Issues that make the document unimportable (#299). A warning invites a
   * look; an error means the parse is provably wrong and importing it would
   * write bad data — the admin cannot override it, only fix the document.
   */
  errors: string[]
}

const DAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']
const DAY_RE_SRC = DAY_NAMES.join('|')

// Team numbers tolerate a trailing stray punctuation mark (`[.,']?`): a real
// OCR pass read "... ESTT 1' contre ..." and "... PPA 1. contre ..." for
// plain "1" — the apostrophe/period isn't part of the number, just noise
// tesseract occasionally appends to an isolated digit.
//
// They also tolerate an isolated "I", "l" or "|" standing in for the digit
// "1": a real OCR pass read "... contre RIXHEIM PPA I -" for plain "1" —
// those characters are visually near-identical to "1" in most fonts, a
// classic OCR confusion. normalizeTeamNumber() below converts them back.
const TEAM_NUMBER_RE_SRC = '(?:\\d{1,2}|[Il|])'

function normalizeTeamNumber(raw: string): number {
  return /^[il|]$/i.test(raw) ? 1 : Number(raw)
}

const ROSTER_RE = new RegExp(`^(\\d+)\\s+(.+?)\\s+(${TEAM_NUMBER_RE_SRC})[.,']?\\s+(${DAY_RE_SRC})\\s+(\\d{1,2}h\\d{0,2})\\s+(\\S+)$`)
// The journée number gets the same OCR tolerance as team numbers above, for
// the same reason and from a real document: a Poule 22 PDF came back as
// "Journée S : du 16 au 22 novembre 2026" — tesseract read the 5 as an S.
// With a digits-only pattern that header stopped being a header, so its four
// match rows silently appended to journée 4, which then held two rounds and
// dated the strays inside the wrong week (#298).
//
// Only the classic shape confusions, and only inside a line that already says
// "Journée … :" followed by something — narrow enough that no ordinary line
// can be mistaken for a header.
const JOURNEE_NUMBER_RE_SRC = '[0-9OoQIl|ZzSsGbTBgq]{1,2}'
const JOURNEE_RE = new RegExp(`^Journ[ée]e\\s+(${JOURNEE_NUMBER_RE_SRC})\\s*:\\s*(.+)$`, 'i')

const OCR_DIGITS: Record<string, string> = {
  O: '0', o: '0', Q: '0',
  I: '1', l: '1', '|': '1',
  Z: '2', z: '2',
  S: '5', s: '5',
  G: '6', b: '6',
  T: '7',
  B: '8',
  g: '9', q: '9',
}

/** "S" → 5, "1O" → 10; NaN when the token still isn't a number. */
function normalizeJourneeNumber(raw: string): number {
  return Number([...raw].map((ch) => OCR_DIGITS[ch] ?? ch).join(''))
}
// A real OCR pass inserted one or two stray standalone underscores between
// the home team's number and "contre" ("... BARR TT 4 _ contre ...", "...
// BARR TT 4 __ contre ...") — noise from a faint table rule or vertical
// separator, not part of either token.
const MATCH_RE = new RegExp(
  `^(${DAY_RE_SRC})\\s+(\\d{1,2}h\\d{0,2})\\s+(.+?)\\s+(${TEAM_NUMBER_RE_SRC})[.,']?\\s+(?:_+\\s+)?contre\\s+(.+?)\\s+(${TEAM_NUMBER_RE_SRC})[.,']?\\s+(.+)$`, 'i',
)
const RANGE_DATE_RE = /^du\s+(.+?)\s+au\s+(.+)$/i
const FIXED_DATE_RE = /^(\d{1,2})\s+(\S+)\s+(\d{4})$/
// The start of a range carries a month only when it differs from the end's
// ("du 28 sept au 04 octobre") — a same-month range just says "du 14 au 20".
const START_DATE_RE = /^(\d{1,2})(?:\s+(\S+))?$/
// Lenient on purpose: this line also has to survive OCR (photographed/scanned
// documents, see ocrScheduleText.ts), which routinely mangles spacing and
// punctuation without touching the letters/digits themselves.
const PHASE_SEASON_RE = /^(\d+)\D{0,6}phase\D{0,3}(\d{4})\D{1,3}(\d{4})$/i
const POOL_RE = /Poule\D{0,3}(\d+)/i

const MONTHS = [
  'janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre',
]

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

/** "septembre" → 9, "sept" → 9 (a real abbreviation, prefix of the full name), null when unreadable. */
function monthNumberFromLabel(label: string): number | null {
  const token = stripAccents(label.toLowerCase())
  if (token.length < 3) return null
  const idx = MONTHS.findIndex((m) => m.startsWith(token))
  return idx === -1 ? null : idx + 1
}

function parseFrenchDate(day: number, monthLabel: string, year: number): string | null {
  const month = monthNumberFromLabel(monthLabel)
  if (month === null || day < 1 || day > 31) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** "2026-05-22" → "22/05/2026". */
const frenchDate = (iso: string): string => iso.split('-').reverse().join('/')

const DAY_INDEX: Record<string, number> = {
  Dimanche: 0, Lundi: 1, Mardi: 2, Mercredi: 3, Jeudi: 4, Vendredi: 5, Samedi: 6,
}

/** The date within [startDate, endDate] (inclusive, YYYY-MM-DD) that falls on `dayName`, or null if none does. */
function dateForDayInRange(startDate: string, endDate: string, dayName: string): string | null {
  const target = DAY_INDEX[dayName]
  if (target === undefined) return null
  const end = new Date(`${endDate}T00:00:00Z`).getTime()
  const d = new Date(`${startDate}T00:00:00Z`)
  while (d.getTime() <= end) {
    if (d.getUTCDay() === target) return d.toISOString().slice(0, 10)
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return null
}

function normalizeLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** "16h" → "16h00", "19h30" stays as-is. */
function normalizeTime(t: string): string {
  const m = /^(\d{1,2})h(\d{0,2})$/.exec(t)
  if (!m) return t
  return `${m[1]}h${m[2] ? m[2].padStart(2, '0') : '00'}`
}

/**
 * "19 septembre 2026" (fixed) or "du 14 au 20 septembre 2026" / "du 28 sept
 * au 04 octobre 2026" (range — the start month may be abbreviated and/or
 * omit the year, which always belongs to the end date; a start month numerically
 * after the end month rolls the start year back, for a range spanning New Year's).
 */
function parseJourneeDate(text: string): { type: 'fixed' | 'range'; date: string; rangeEndDate: string | null } | null {
  const rangeM = RANGE_DATE_RE.exec(text)
  if (rangeM) {
    const endM = FIXED_DATE_RE.exec(normalizeLine(rangeM[2]))
    if (!endM) return null
    const endDate = parseFrenchDate(Number(endM[1]), endM[2], Number(endM[3]))
    if (!endDate) return null
    const startM = START_DATE_RE.exec(normalizeLine(rangeM[1]))
    if (!startM) return null
    // No explicit start month ("du 14 au 20 ...") means the same month as the end date.
    const startMonthLabel = startM[2] ?? endM[2]
    const endMonthNum = monthNumberFromLabel(endM[2])
    const startMonthNum = monthNumberFromLabel(startMonthLabel)
    let startYear = Number(endM[3])
    if (startM[2] && startMonthNum !== null && endMonthNum !== null && startMonthNum > endMonthNum) startYear -= 1
    const startDate = parseFrenchDate(Number(startM[1]), startMonthLabel, startYear)
    if (!startDate) return null
    return { type: 'range', date: startDate, rangeEndDate: endDate }
  }
  const fixedM = FIXED_DATE_RE.exec(text)
  if (fixedM) {
    const date = parseFrenchDate(Number(fixedM[1]), fixedM[2], Number(fixedM[3]))
    return date ? { type: 'fixed', date, rangeEndDate: null } : null
  }
  return null
}

/**
 * A template line that is not a match row and never was: the points column
 * the export prints under the last journée ("0" on its own, once per team),
 * and the "X joue toujours à domicile" note it adds for a club that hosts
 * every round. Both sit inside the journée block, so without this they are
 * reported as unreadable match rows — eight of them on a single page of a
 * real export, which buries the warnings that actually matter, exactly as
 * the "Edition du ..." footer would.
 */
const TEMPLATE_NOISE_RE = /^(?:[^\p{L}]+|.*joue toujours [aà] domicile.*)$/iu

/**
 * Split extracted lines into one section per poule, in document order.
 *
 * FFTT publishes every poule of a division in ONE file, one page each — the
 * real "GE 7 phase 1" export holds poules 42 to 45 — and the pages reach the
 * parser as a single line array, with nothing but a fresh "... Poule N"
 * header to mark the seam. Parsed whole, that file reads as one poule holding
 * four rounds of every journée number, the roster of its first page only, and
 * every other page's lines as unreadable match rows (#486). Each section is
 * its own calendar, mapped to its own division/group.
 *
 * A section starts at a header line and runs to the next one; anything before
 * the first header stays with it, since that is where the parser looks for
 * the header anyway. A line only counts as a header when it says "Poule N"
 * AND is none of the three row shapes the body is made of — a poule number
 * inside a roster or match row must never split a document in two.
 */
export function splitScheduleDocumentSections(rawLines: string[]): string[][] {
  const lines = rawLines.map(normalizeLine).filter(Boolean)
  const isHeader = (l: string) =>
    POOL_RE.test(l) && !JOURNEE_RE.test(l) && !MATCH_RE.test(l) && !ROSTER_RE.test(l)

  const sections: string[][] = []
  let current: string[] = []
  let currentHasHeader = false
  for (const line of lines) {
    const header = isHeader(line)
    if (header && currentHasHeader) { sections.push(current); current = [] }
    currentHasHeader = currentHasHeader || header
    current.push(line)
  }
  sections.push(current)
  return sections
}

/**
 * Parse an already-extracted array of text lines (from either a text-layer
 * PDF or OCR) into one schedule document. Hand it ONE poule's lines —
 * splitScheduleDocumentSections() above cuts a multi-poule export into those.
 * Returns `{ error }` only when the
 * header ("... Poule N") can't be located at all — every other issue is
 * reported as a non-fatal warning so the admin can still review/complete the
 * roster or journées manually before confirming the import.
 */
export function parseScheduleDocumentLines(rawLines: string[]): ParsedScheduleDocument | { error: string } {
  const lines = rawLines.map(normalizeLine).filter(Boolean)

  const headerIdx = lines.findIndex((l) => POOL_RE.test(l))
  if (headerIdx === -1) return { error: 'header_not_found' }
  const poolMatch = POOL_RE.exec(lines[headerIdx])!
  const poolNumber = Number(poolMatch[1])
  const divisionLabel = lines[headerIdx].slice(0, poolMatch.index).trim()

  const warnings: string[] = []
  const errors: string[] = []

  let phaseNumber: number | null = null
  let seasonLabel = ''
  let seasonId: string | null = null
  let phaseLabel = ''
  for (let i = headerIdx + 1; i < Math.min(headerIdx + 4, lines.length); i++) {
    const m = PHASE_SEASON_RE.exec(lines[i])
    if (m) {
      phaseNumber = Number(m[1])
      seasonLabel = `${m[2]}-${m[3]}`
      seasonId = String(Number(m[3]) - 2000)
      phaseLabel = lines[i]
      break
    }
  }
  if (phaseNumber === null) warnings.push("Phase/saison introuvable dans l'en-tête du document.")

  const firstJourneeIdx = lines.findIndex((l) => JOURNEE_RE.test(l))
  const rosterLines = lines.slice(headerIdx + 1, firstJourneeIdx === -1 ? lines.length : firstJourneeIdx)
  const teams: ParsedScheduleTeam[] = []
  for (const line of rosterLines) {
    const m = ROSTER_RE.exec(line)
    if (!m) continue // header phase/season line, blank separators, etc.
    const affiliationNumber = m[6]
    teams.push({
      rank: Number(m[1]),
      name: m[2].trim(),
      number: normalizeTeamNumber(m[3]),
      day: m[4],
      time: normalizeTime(m[5]),
      affiliationNumber,
      affiliationValid: AFFILIATION_NUMBER_RE.test(affiliationNumber),
    })
  }
  if (teams.length === 0) warnings.push('Aucune équipe détectée dans le tableau des équipes.')

  const journees: ParsedScheduleJournee[] = []
  if (firstJourneeIdx !== -1) {
    let current: ParsedScheduleJournee | null = null
    for (let i = firstJourneeIdx; i < lines.length; i++) {
      const line = lines[i]
      const jm = JOURNEE_RE.exec(line)
      if (jm) {
        const parsed = parseJourneeDate(jm[2].trim())
        if (!parsed) warnings.push(`Date de la journée ${jm[1]} illisible : "${jm[2].trim()}"`)
        current = {
          number: normalizeJourneeNumber(jm[1]),
          dateType: parsed?.type ?? 'fixed',
          date: parsed?.date ?? null,
          rangeEndDate: parsed?.rangeEndDate ?? null,
          matches: [],
        }
        journees.push(current)
        continue
      }
      if (!current) continue
      // The template's trailing "Edition du 15/07/2026" is not a match row;
      // warning about it every time only buries the warnings that matter.
      if (/^edition\s+du\b/i.test(line)) continue
      if (TEMPLATE_NOISE_RE.test(line)) continue
      const mm = MATCH_RE.exec(line)
      if (!mm) {
        warnings.push(`Ligne de match illisible (journée ${current.number}) : "${line}"`)
        continue
      }
      current.matches.push({
        day: mm[1],
        time: normalizeTime(mm[2]),
        homeName: mm[3].trim(),
        homeNumber: normalizeTeamNumber(mm[4]),
        awayName: mm[5].trim(),
        awayNumber: normalizeTeamNumber(mm[6]),
        score: mm[7].trim(),
        date: null,
      })
    }
  } else {
    warnings.push('Aucune journée détectée dans le document.')
  }

  // A journée printed with a year outside the document's own season gets the
  // season's year, and says so — before the matches' days are resolved, which
  // read the weekday off the full date. Only while most journées do fit: when
  // they don't, the header's season is the likelier misread, and moving every
  // date to it would spread the error.
  const dated = journees.filter((j) => j.date)
  const misdated = dated.filter((j) => dateInSeason(j.date!, seasonId) !== j.date
    || (j.rangeEndDate && dateInSeason(j.rangeEndDate, seasonId) !== j.rangeEndDate))
  if (misdated.length * 2 < dated.length) {
    for (const j of misdated) {
      const printed = j.date!
      j.date = dateInSeason(printed, seasonId)
      if (j.rangeEndDate) j.rangeEndDate = dateInSeason(j.rangeEndDate, seasonId)
      warnings.push(
        `Journée ${j.number} : le document indique ${frenchDate(printed)}, hors de la saison ${seasonLabel}. ` +
        `Date lue comme ${frenchDate(j.date)}.`,
      )
    }
  } else if (misdated.length > 0) {
    warnings.push(`Les dates du document ne correspondent pas à la saison ${seasonLabel} de son en-tête : à vérifier.`)
  }

  // Every match ends up with its own resolved date (#271). For a fixed-date
  // journée, that's simply the journée's date — the document states one day
  // for the whole round. For a range journée ("du 14 au 20 septembre 2026"),
  // each match's own day (Samedi, Lundi, ...) is that team's actual home
  // day, echoed from the roster, and different teams within the same poule
  // often play on different days (one team's home day can be a Sunday while
  // the rest play Saturday) — resolve each match's day within the window
  // individually. The journée's own `date` is still set too (as the
  // majority-resolved day, falling back to the fallback used when a specific
  // match's day can't be resolved) since match_days keeps a derived date for
  // grouping/display, but it no longer overrides a match's own resolution.
  for (const j of journees) {
    if (j.dateType === 'fixed') {
      for (const m of j.matches) m.date = j.date
      continue
    }
    if (!j.date || !j.rangeEndDate || j.matches.length === 0) continue
    const perMatch = j.matches.map((m) => dateForDayInRange(j.date!, j.rangeEndDate!, m.day))
    const counts = new Map<string, number>()
    for (const d of perMatch) if (d) counts.set(d, (counts.get(d) ?? 0) + 1)
    let best: string | null = null
    let bestCount = 0
    for (const [d, count] of counts) {
      if (count > bestCount) { best = d; bestCount = count }
    }
    j.date = best ?? j.date
    j.matches.forEach((m, i) => { m.date = perMatch[i] ?? best ?? j.date })
  }

  // Sanity checks on the assembled journées (#298).
  //
  // A "Journée N" header lost while extracting text from the document is
  // invisible otherwise: its match rows simply append to the journée still
  // open, which then holds two rounds' fixtures and resolves the strays inside
  // the WRONG week. That happened on a real Poule 22 import — J5's four
  // matches landed in J4, dated inside 2-8 November instead of 16-22 — and
  // raised nothing at all, because every line parsed perfectly well as a match
  // of J4.
  //
  // Two cheap invariants catch it: a team plays at most once per journée, and
  // journée numbers run consecutively.
  const normalizeName = (n: string) => stripAccents(n.toLowerCase()).replace(/[^a-z0-9]+/g, '')
  for (const j of journees) {
    const seen = new Map<string, number>()
    for (const m of j.matches) {
      for (const key of [
        `${normalizeName(m.homeName)}|${m.homeNumber}`,
        `${normalizeName(m.awayName)}|${m.awayNumber}`,
      ]) seen.set(key, (seen.get(key) ?? 0) + 1)
    }
    const repeated = [...seen.values()].filter((n) => n > 1).length
    if (repeated > 0) {
      // A team plays once per journée, always — so this is not a judgement
      // call the admin can make, it is a proven mis-parse. Almost certainly a
      // lost "Journée N" header whose fixtures fell into the previous round.
      errors.push(
        `Journée ${j.number} : ${repeated} équipe(s) y jouent plusieurs fois, ce qui est ` +
        "impossible. L'en-tête d'une journée a probablement été perdu à la lecture du " +
        'document et ses matchs rattachés à celle-ci. Ce fichier ne peut pas être importé.',
      )
    }
  }
  const numbers = journees.map((j) => j.number)
  const highest = numbers.length ? Math.max(...numbers) : 0
  for (let n = 1; n < highest; n++) {
    if (!numbers.includes(n)) warnings.push(`Journée ${n} absente du document.`)
  }

  return { divisionLabel, poolNumber, phaseLabel, phaseNumber, seasonLabel, seasonId, teams, journees, warnings, errors }
}

/**
 * Loose word-overlap score (0..1) between a parsed division label and an
 * existing division's display name — no two labels for the same division are
 * ever identical text (one comes from this calendar PDF template, the other
 * from whatever the division was originally named/imported as), so this is
 * only ever a *suggestion* pre-filling the admin's mapping dropdown, never an
 * authoritative match.
 */
export function divisionLabelScore(label: string, displayName: string): number {
  const words = (s: string) => new Set(
    stripAccents(s.toLowerCase()).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean),
  )
  const a = words(label)
  const b = words(displayName)
  if (a.size === 0 || b.size === 0) return 0
  let common = 0
  for (const w of a) if (b.has(w)) common++
  return common / Math.max(a.size, b.size)
}
