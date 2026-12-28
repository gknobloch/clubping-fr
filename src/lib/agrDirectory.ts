// The AGR's directory and calendars, read off its sites (#857, #858): their
// clubs — number, hall, correspondent —, a club's teams and players, and each
// poule's calendar, which until now came in as PDFs (#647, #648). Shared by the
// web (@/lib/agrDirectory), the app (@shared/lib/agrDirectory) and the API,
// which relays the pages for the web: no DOM here, as in agrResults.ts.
//
// What a page says is handed to the readers the PDFs already have: a player
// list and a calendar are turned into the lines their PDF prints, so there is
// one parser, one review and one import for both.
//
// Two of the pages answer a selection with a hidden form the browser posts at
// once. One carries PHP-serialised data, so both steps run here, in the app or
// in the API: that form only ever goes back to the AGR as the AGR wrote it.
//
// A player's own page (`Joueurs-Consultation.php`) also prints a birth date.
// It is not read: nothing here needs it.
//
// Two sites, one application (agrSites.ts): every page is asked of the club's,
// or of the one chosen. The Bas-Rhin's divisions repeat from sector to sector.

import type { Address, Club, Division, Game, Group, MatchDay, Phase } from '../types'
import { UNNAMED_HALL } from './address'
import { agrHiddenFormBody } from './agrGameSheet'
import { isAgrPlayerList, parseAgrPlayerListLines, type AgrPlayerList } from './agrPlayerList'
import {
  AGR_SITE_ORGANIZATIONS, agrSectorCode, agrSectorName, agrSiteOfAffiliation, agrSiteUrl, matchAgrDivision,
  type AgrSite,
} from './agrSites'
import {
  FIELD_PATTERNS, FORM_FIELDS, agrTeamName, cellText, cells, decodeEntities,
  type AgrPoolRef, type AgrTeamName,
} from './agrResults'
import { parseAgrScheduleLines, poolNumberOfLetter, type AgrScheduleDocument } from './agrScheduleDocument'
import { divisionNameKey } from './divisionNames'
import { AGR_FEDERATION_ID, clubAffiliations } from './federations'
import { matchFederationClub } from './federationClubMatch'
import { normalizeFfttName } from './ffttNames'
import { ffttPhaseIdForName } from './ffttPhases'

/** The pages' addresses, on either site. */
export const AGR_PAGES = {
  clubs: 'ANNUAIRES/Clubs-Consultation.php',
  teams: 'ANNUAIRES/Equipes-Consultation.php',
  players: 'ANNUAIRES/Clubs-Liste_des_joueurs.php',
  calendars: 'CALENDRIERS/CHAMP-Consultation.php',
} as const

// ---------------------------------------------------------------------------
// Which page
// ---------------------------------------------------------------------------

/** A page of the site, named by numbers and short names only: what our API may be asked to relay. */
export type AgrDirectoryRef =
  /** Every club, with its number. */
  | { page: 'clubs' }
  /** One club: its hall and its correspondent. */
  | { page: 'club'; club: string }
  /** A club's teams, their division and poule. */
  | { page: 'teams'; club: string }
  /** One of its teams: captain and registered players. */
  | { page: 'team'; club: string; team: string }
  /** A club's players, with their licence and classement. */
  | { page: 'players'; club: string }
  /** Every poule with a calendar. */
  | { page: 'calendars' }
  /** A poule's calendar for a phase, both as the menu writes them. */
  | ({ page: 'calendar' } & AgrPoolRef)

/** « 680036 », or an entente's « ENT-680039-680072- ». */
const CLUB_PATTERN = /^(?:\d{6}|ENT(?:-\d{6}){2,4}-)$/
const REF_PATTERNS: Record<AgrDirectoryRef['page'], Record<string, RegExp>> = {
  clubs: {},
  club: { club: CLUB_PATTERN },
  teams: { club: CLUB_PATTERN },
  team: { club: CLUB_PATTERN, team: /^\d{1,6}$/ },
  players: { club: CLUB_PATTERN },
  calendars: {},
  calendar: { ...FIELD_PATTERNS },
}

/** Whether `value` names a page our API may relay: one of these, with these fields and no other. */
export function isAgrDirectoryRef(value: unknown): value is AgrDirectoryRef {
  if (!value || typeof value !== 'object') return false
  const { page, ...fields } = value as Record<string, unknown>
  if (typeof page !== 'string' || !Object.prototype.hasOwnProperty.call(REF_PATTERNS, page)) return false
  const patterns = REF_PATTERNS[page as AgrDirectoryRef['page']]
  return Object.keys(fields).length === Object.keys(patterns).length
    && Object.entries(patterns).every(([k, re]) => typeof fields[k] === 'string' && re.test(fields[k] as string))
}

/** What a page takes: its address, its form, and the hidden form it may answer with. */
function requestFor(ref: AgrDirectoryRef): {
  path: string; form?: Record<string, string>; then?: { form: string; field: string }
} {
  switch (ref.page) {
    case 'clubs': return { path: AGR_PAGES.clubs }
    case 'club': return { path: AGR_PAGES.clubs, form: { club: ref.club } }
    case 'teams': return { path: AGR_PAGES.teams, form: { numero_club: ref.club } }
    case 'team': return { path: AGR_PAGES.teams, form: { equipe_details: ref.team, numero_club: ref.club, numero_equipe: '' } }
    case 'players': return {
      path: AGR_PAGES.players, form: { club: ref.club }, then: { form: 'form_calcul', field: 'result_tab_joueurs' },
    }
    case 'calendars': return { path: AGR_PAGES.calendars }
    case 'calendar': return {
      path: AGR_PAGES.calendars,
      form: {
        numero_secteur: ref.secteur, phase: ref.phase, championnat: ref.championnat, division: ref.division, poule: ref.poule,
      },
      then: { form: 'form_renvoi', field: 'consultation' },
    }
  }
}

/** A page of a site; `''` when the AGR has none for it, null when it did not answer. */
export type AgrDirectoryFetch = (ref: AgrDirectoryRef, site: AgrSite) => Promise<string | null>

/** Fetch from the site directly — the app's way, and the API's when it relays for the web. */
export async function fetchAgrDirectoryDirect(
  ref: AgrDirectoryRef,
  site: AgrSite,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15000,
): Promise<string | null> {
  const { path, form, then } = requestFor(ref)
  const url = agrSiteUrl(site, path)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  const ask = async (body?: string) => {
    const res = await fetchImpl(url, body === undefined ? { signal: controller.signal } : {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    })
    return res.ok ? await res.text() : null
  }
  try {
    const html = await ask(form && new URLSearchParams(form).toString())
    if (html === null || !then) return html
    const next = agrHiddenFormBody(html, then.form, then.field)
    return next ? await ask(next) : ''
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

// ---------------------------------------------------------------------------
// Clubs
// ---------------------------------------------------------------------------

export interface AgrDirectoryClub {
  /** What the site's forms take: the number, or an entente's « ENT-…- ». */
  value: string
  /** The affiliation number; empty for an entente, which is no club. */
  number: string
  /** As the AGR prints it: « LANDSER ASL ». */
  name: string
}

export function parseAgrClubs(html: string): AgrDirectoryClub[] {
  return [...html.matchAll(/<option\b[^>]*value=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi)].flatMap((m) => {
    const value = m[1].trim()
    const name = cellText(m[2])
    return CLUB_PATTERN.test(value) && name ? [{ value, number: /^\d+$/.test(value) ? value : '', name }] : []
  })
}

type NamedClub = Pick<Club, 'id' | 'displayName' | 'affiliationNumber' | 'affiliations' | 'isArchived'>

/** The site a club of ours is on; the Haut-Rhin's when nothing says. */
const siteOfClub = (club: NamedClub): AgrSite =>
  agrSiteOfAffiliation(clubAffiliations(club as Club).find((a) => a.federationId === AGR_FEDERATION_ID)) ?? '68'

/**
 * A club of ours in the directory: by its AGR number, else by its name. A
 * number the AGR does not know is one mistyped here, so the name still gets a
 * say — when it can only mean one club.
 */
export function agrDirectoryClubFor(club: NamedClub, directory: readonly AgrDirectoryClub[]): AgrDirectoryClub | undefined {
  const agr = clubAffiliations(club as Club).find((a) => a.federationId === AGR_FEDERATION_ID)
  const byNumber = agr?.affiliationNumber ? directory.find((d) => d.number === agr.affiliationNumber) : undefined
  if (byNumber) return byNumber
  const live = { ...club, isArchived: false }
  const named = directory.filter((d) => d.number && matchFederationClub(d.name, [live], AGR_FEDERATION_ID))
  return named.length === 1 ? named[0] : undefined
}

/** The directory's number for a name a calendar prints; empty for an entente or an unknown name. */
export function agrNumberOfName(name: string, directory: readonly AgrDirectoryClub[]): string {
  const k = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
  return directory.find((d) => k(d.name) === k(name))?.number ?? ''
}

export interface AgrClubRecord {
  number: string
  name: string
  correspondent: string
  emails: string[]
  /** Its hall, when the page gives a town. */
  venue: Omit<Address, 'id' | 'isDefault'> | null
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi

export function parseAgrClub(html: string): AgrClubRecord | null {
  const after = (label: string) => html.match(new RegExp(`${label}\\s*:\\s*</span>([\\s\\S]*?)<(?:br|hr)\\b`, 'i'))?.[1] ?? ''
  const title = /^(.*\S)\s*\(\s*(\d+)\s*\)$/.exec(cellText(after('CLUB')))
  if (!title) return null
  const infos = decodeEntities(html.match(/<textarea\b[^>]*correspondant_club_infos[^>]*>([\s\S]*?)<\/textarea>/i)?.[1] ?? '')
  const halls = html.match(/Salles\s*:\s*<\/span>\s*<div\b[^>]*>([\s\S]*?)<hr\b/i)?.[1] ?? ''
  return {
    number: title[2],
    name: title[1],
    correspondent: cellText(after('Correspondant')),
    emails: [...new Set((infos.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase()))],
    venue: agrVenue(decodeEntities(halls.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''))),
  }
}

/** The days a hall is open: « (Ma-Je-Ve) », « (Lu à Ve) » — on a line of their own, or after the town. */
const DAYS_RE = /\((?:équipe[^)]*|(?:Lu|Ma|Me|Je|Ve|Sa|Di)\b[^)]*)\)/gi
const PHONE_RE = /^t[ée]l\b/i
const STREET_RE = /\d|\b(?:rue|route|place|avenue|av|chemin|boulevard|bd|allée|impasse|quai|faubourg)\b/i
/** A line typed in capitals reads like the FFTT's; anything else was written by someone. */
const spelled = (line: string) => (/\p{Ll}/u.test(line) ? line
  : normalizeFfttName(line).replace(/\b(?:RUE|Rue)\b/, 'rue').replace(/^rue/, 'Rue'))
/** A town, always: « BUHL » is no abbreviation, and « St-LOUIS » only half typed. */
const townName = (town: string) => {
  const name = normalizeFfttName(town)
  return /\p{Ll}/u.test(name) ? name : name.charAt(0) + name.slice(1).toLowerCase()
}

/**
 * A club's hall, out of the free text its page holds:
 *
 *   Salle Communale
 *   Rue du Stade
 *   LANDSER
 *
 *   (Ma-Je-Ve)
 *
 * The first line names it, the last of the block is its town, what lies between
 * is its street — or more of its name — and a hint in brackets is neither. Some
 * clubs have two halls: the first is the one listed first. Null without a town.
 */
export function agrVenue(text: string): AgrClubRecord['venue'] {
  const lines = text.split('\n').map((l) => l.replace(DAYS_RE, '').replace(/\s+/g, ' ').trim())
    .map((l) => (PHONE_RE.test(l) || /^\(.*\)$/.test(l) ? null : l)).filter((l): l is string => l !== null)
  const blocks = lines.join('\n').split(/\n{2,}/).map((b) => b.split('\n').filter(Boolean)).filter((b) => b.length > 0)
  // A name, a blank line, then its town.
  const block = blocks[0]?.length === 1 && blocks[1] ? [...blocks[0], ...blocks[1]] : blocks[0]
  if (!block || block.length < 2) return null
  const town = /^(?:(\d{5})\s+)?(\D+)$/.exec(block[block.length - 1])
  if (!town) return null
  const between = block.slice(1, -1)
  const street = between.filter((l) => STREET_RE.test(l) && !/^salle\b/i.test(l))
  const name = [block[0], ...between.filter((l) => !street.includes(l))].map(spelled)
  return {
    label: name.join(' – ') || UNNAMED_HALL,
    street: street.map(spelled).join(', '),
    postalCode: town[1] ?? '',
    city: townName(town[2].trim()),
  }
}

/**
 * The directory's clubs a search is after, by number or by what `matches` reads (#857). An entente
 * is no club to find.
 */
export const searchAgrDirectory = (
  directory: readonly AgrDirectoryClub[], number: string | null, matches: (club: AgrDirectoryClub) => boolean,
): AgrDirectoryClub[] => directory.filter((d) => d.number && (number ? d.number === number : matches(d)))

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

export interface AgrDirectoryTeam {
  /** The AGR's own number for it, which its page is asked by. */
  id: string
  team: AgrTeamName
  /** « MESSIEURS », « JEUNES »: a club numbers its teams in each (#855). */
  championnat: string
  division: string
  poule: string
  /**
   * The club's own sector, by code: which « Division 1 » a team plays in, in
   * the Bas-Rhin (#858). Absent in the Haut-Rhin, which has one.
   */
  sector?: string
  /** The entente it is engaged through, which its calendar names instead: « ENT. SOULTZ S/F/BREMMELBACH ». */
  entente?: string
}

/** « BREMMELBACH ETOILE 1 ( engagée à travers l'ENTENTE : ENT. … ) » */
const ENTENTE_RE = /^(.*?)\s*\(\s*engag[ée]e? [^:]*ENTENTE\s*:\s*(.+?)\s*\)$/i

export function parseAgrTeams(html: string): AgrDirectoryTeam[] {
  const out: AgrDirectoryTeam[] = []
  const sector = agrSectorCode(/\(\s*Secteur\s+([^()]+?)\s*\)/i.exec(cellText(html))?.[1] ?? '')
  for (const m of html.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const team = m[0].match(/Equipe\s*:\s*<\/b>([\s\S]*?)<br/i)?.[1]
    const where = /^Championnat\s+(\S.*?)\s+-\s+(.+?)\s+-\s+([A-Z])$/i
      .exec(cellText(m[0].match(/Comp[ée]tition\s*:\s*<\/b>([\s\S]*?)<\/td>/i)?.[1] ?? ''))
    const id = m[0].match(/name="equipe_details"\s+value="(\d+)"/i)?.[1]
    if (team && where && id) {
      const name = cellText(team)
      const [, own, entente] = ENTENTE_RE.exec(name) ?? [null, name, undefined]
      out.push({
        ...(agrSectorName(sector) ? { sector } : {}), ...(entente ? { entente } : {}),
        id, team: agrTeamName(own), championnat: where[1].toUpperCase(),
        division: where[2].toUpperCase(), poule: where[3].toUpperCase(),
      })
    }
  }
  return out
}

/** A person of a team's page, by the AGR licence that finds them among our members. */
export interface AgrTeamMember { name: string; licence: string }

/** A team's captain and registered players (« titulaires »), from its own page. */
export function parseAgrTeamMembers(html: string): { captain: AgrTeamMember | null; titulaires: AgrTeamMember[] } {
  const at = html.search(/Capitaine\s*:/i)
  const [captain = '', ...rest] = (at < 0 ? '' : html.slice(at)).split(/Titulaires\s*:/i)
  const people = (part: string): AgrTeamMember[] =>
    [...cellText(part.replace(/&nbsp;?/gi, ' ')).matchAll(/([^():]+?)\s*(?:\([^()]*\)\s*)?\(\s*licence\s*:\s*(\d+)\s*\)/gi)]
      .map((m) => ({ name: m[1].trim(), licence: m[2] }))
  return { captain: people(captain)[0] ?? null, titulaires: people(rest.join(' ')) }
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

/** A club's player list, in the lines its PDF prints, through the PDF's parser (#648). */
export function parseAgrPlayersPage(html: string, club: AgrDirectoryClub): AgrPlayerList | { error: string } {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => cells(m[1])).filter((c) => c.length === 3)
  const lines = [club.name, `( ${club.number} )`, ...rows.map((c) => c.join(' '))]
  return isAgrPlayerList(lines) ? parseAgrPlayerListLines(lines) : { error: 'Aucun joueur lu dans cette liste.' }
}

export type AgrPlayersFetch =
  /** `otherNumber`: the AGR's number for the club, when ours says another — found by its name. */
  | { ok: true; list: AgrPlayerList; otherNumber?: string }
  | { ok: false; message: string }

/** A club's player list off the site: its entry in the directory, then its list. */
export async function fetchAgrPlayers(club: NamedClub, fetchPage: AgrDirectoryFetch): Promise<AgrPlayersFetch> {
  const site = siteOfClub(club)
  const directory = await fetchPage({ page: 'clubs' }, site)
  const entry = directory === null ? undefined : agrDirectoryClubFor(club, parseAgrClubs(directory))
  if (directory !== null && !entry) return { ok: false, message: 'Le site de l’AGR ne connaît pas ce club.' }
  const html = entry ? await fetchPage({ page: 'players', club: entry.value }, site) : null
  if (html === null) return { ok: false, message: 'Le site de l’AGR ne répond pas.' }
  const list = parseAgrPlayersPage(html, entry!)
  if ('error' in list) return { ok: false, message: list.error }
  const ours = clubAffiliations(club as Club).find((a) => a.federationId === AGR_FEDERATION_ID)?.affiliationNumber
  return { ok: true, list, ...(ours && ours !== entry!.number ? { otherNumber: entry!.number } : {}) }
}

// ---------------------------------------------------------------------------
// Calendars
// ---------------------------------------------------------------------------

/** A calendar the menu lists. Its `phase` is the site's own (« 3 » is phase 2), so the number is read beside it. */
export interface AgrCalendarEntry { ref: AgrPoolRef; phaseNumber: number }

const MENU_RE = /(\d+)\s*(?:ère|ere|ème|eme|e)\s+phase|onClick="([^"]*form_selection\.submit[^"]*)"/gi

export function parseAgrCalendarMenu(html: string): AgrCalendarEntry[] {
  const out: AgrCalendarEntry[] = []
  // In document order: a phase's heading, then its poules.
  let phaseNumber = 0
  for (const m of html.replace(/&egrave;/g, 'è').matchAll(MENU_RE)) {
    if (m[1]) { phaseNumber = Number(m[1]); continue }
    const values: Record<string, string> = {}
    for (const v of m[2].matchAll(/form_selection\.(\w+)\.value='([^']*)'/g)) values[v[1]] = decodeEntities(v[2])
    const ref = { ...values, secteur: values.numero_secteur } as unknown as AgrPoolRef
    if (!phaseNumber || !FORM_FIELDS.every((f) => FIELD_PATTERNS[f].test(ref[f] ?? '')) || ref.poule === '999') continue
    out.push({
      phaseNumber,
      ref: { secteur: ref.secteur, phase: ref.phase, championnat: ref.championnat, division: ref.division, poule: ref.poule },
    })
  }
  return out
}

/**
 * A team's calendars, a phase each. Where several sectors play that division
 * (#858), its club's own; a division the whole département plays has one.
 */
export function calendarsOfTeam(team: AgrDirectoryTeam, menu: readonly AgrCalendarEntry[]): AgrCalendarEntry[] {
  const named = menu.filter(({ ref }) => ref.championnat === team.championnat
    && divisionNameKey(ref.division) === divisionNameKey(team.division))
  const sectors = new Set(named.map((e) => e.ref.secteur))
  return named.filter(({ ref }) => ref.poule === team.poule && (sectors.size < 2 || !team.sector || ref.secteur === team.sector))
}

/** « Promotion Honneur »: a division the site prints in capitals, as people write it. */
export const agrDivisionName = (name: string): string =>
  name.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, sep: string, first: string) => sep + first.toUpperCase())

const DAY_RE = /^(?:Lun|Mar|Mer|Jeu|Ven|Sam|Dim)\.? \d{2}-\d{2}-(\d{4})$/i
/** A team with nobody to play that journée: no club, and no rencontre. */
const BYE_RE = /^REL[ÂA]CHE$/i

/**
 * A poule's calendar, in the lines its PDF prints, through the PDF's parser
 * (#647). The page names no season: its dates do — from July, it is the next
 * year's. A bye is dropped, not « unread »: there is nothing to type in later.
 */
export function parseAgrCalendarPage(html: string): AgrScheduleDocument | { error: string } {
  const head = /CHAMPIONNAT : (.+?) - (.+?) - poule ([A-Z]) SECTEUR : (.+?) - (\d+) ?(?:ère|ere|ème|eme|e) Phase/i.exec(cellText(html))
  if (!head) return { error: 'Ce calendrier n’est pas publié sur le site de l’AGR.' }
  const body: string[] = []
  const undated: string[] = []
  let seasonEndYear = 0
  for (const m of html.matchAll(/(Journée\s+\d+)|<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    if (m[1]) { body.push(m[1].replace(/\s+/g, ' ')); continue }
    // The site leaves the time's cell open: split on the tags' starts.
    const row = m[2].split(/<td\b[^>]*>/i).slice(1).map(cellText)
    if (row.length !== 4 || row.slice(2).some((side) => BYE_RE.test(side))) continue
    const date = DAY_RE.exec(row[0])
    // A rencontre without a date is said, never dropped in silence.
    if (!date) { undated.push(`${row[2]} – ${row[3]} (sans date)`); continue }
    if (!seasonEndYear) seasonEndYear = Number(date[1]) + (Number(row[0].slice(-7, -5)) >= 7 ? 1 : 0)
    body.push(row.join(' '))
  }
  if (!seasonEndYear) return { error: 'Ce calendrier n’a pas encore de dates.' }
  const notes = decodeEntities(html.match(/<textarea\b[^>]*name="commentaires"[^>]*>([\s\S]*?)<\/textarea>/i)?.[1] ?? '')
  const doc = parseAgrScheduleLines([
    `Championnat ${head[1]}`, `${agrDivisionName(head[2])} - poule ${head[3]}`, `Secteur ${head[4]}`,
    `Saison ${seasonEndYear - 1}-${seasonEndYear} - Calendrier de ${head[5]}${head[5] === '1' ? 'ère' : 'ème'} Phase`,
    ...body, ...notes.split('\n'),
  ])
  return 'error' in doc ? doc : { ...doc, unread: [...doc.unread, ...undated] }
}

/** Whether we already hold a calendar: its poule, in the season being played, with a rencontre a calendar dated. */
export function isCalendarImported(entry: AgrCalendarEntry, data: {
  phases: readonly Phase[]
  /** The season's id the site is on: the active one. */
  seasonId: string | undefined
  site: AgrSite
  divisions: readonly Division[]
  groups: ReadonlyArray<Pick<Group, 'id' | 'divisionId' | 'number'>>
  matchDays: ReadonlyArray<Pick<MatchDay, 'id' | 'groupId'>>
  games: ReadonlyArray<Pick<Game, 'matchDayId' | 'date'>>
}): boolean {
  const phase = data.phases.find((p) => p.federationId === AGR_FEDERATION_ID && p.seasonId === data.seasonId
    && ffttPhaseIdForName(p.name) === String(entry.phaseNumber))
  // A division whose sector is not known is no proof of this one's.
  const division = phase && matchAgrDivision(entry.ref.division,
    { organizationId: AGR_SITE_ORGANIZATIONS[data.site], sector: entry.ref.secteur },
    data.divisions.filter((d) => d.phaseId === phase.id && !d.isArchived)
      // One filed under no organisation is from before there were two.
      .map((d) => (d.organizationId ? d : { ...d, organizationId: AGR_SITE_ORGANIZATIONS['68'] })))
  const group = division && data.groups.find((g) => g.divisionId === division.id && g.number === poolNumberOfLetter(entry.ref.poule))
  if (!group) return false
  const rounds = new Set(data.matchDays.filter((d) => d.groupId === group.id).map((d) => d.id))
  return data.games.some((g) => rounds.has(g.matchDayId) && !!g.date)
}

// ---------------------------------------------------------------------------
// What the web's calendar import opens on
// ---------------------------------------------------------------------------

/** A team of the club, with what its own page publishes. */
export interface AgrPublishedTeam {
  number: number
  captain: AgrTeamMember | null
  titulaires: AgrTeamMember[]
  /** The entente the calendar names in the club's place, if any. */
  entente?: string
}

export interface AgrCalendarSource {
  site: AgrSite
  directory: AgrDirectoryClub[]
  menu: AgrCalendarEntry[]
  /** The club as the site knows it, and its teams; absent when it is not there. */
  club?: AgrDirectoryClub
  teams: AgrDirectoryTeam[]
}

/** A site's calendars and, for a club, its teams; null when the site does not answer. */
export async function fetchAgrCalendarSource(
  site: AgrSite, club: NamedClub | undefined, fetchPage: AgrDirectoryFetch,
): Promise<AgrCalendarSource | null> {
  const [clubs, calendars] = await Promise.all([fetchPage({ page: 'clubs' }, site), fetchPage({ page: 'calendars' }, site)])
  if (clubs === null || calendars === null) return null
  const directory = parseAgrClubs(clubs)
  const menu = parseAgrCalendarMenu(calendars)
  if (!menu.length) return null
  const mine = club && agrDirectoryClubFor(club, directory)
  const teams = mine ? await fetchPage({ page: 'teams', club: mine.value }, site) : ''
  return { site, directory, menu, ...(mine ? { club: mine } : {}), teams: parseAgrTeams(teams ?? '') }
}

/** What a chosen calendar brings that its PDF could not say. */
export interface AgrPublishedCalendar { site: AgrSite; directory: AgrDirectoryClub[]; teams: AgrPublishedTeam[] }

/** One calendar, and what is published of the club's own teams in it. */
export async function fetchAgrCalendar(
  entry: AgrCalendarEntry, source: AgrCalendarSource, fetchPage: AgrDirectoryFetch,
): Promise<{ ok: true; doc: AgrScheduleDocument; published: AgrPublishedCalendar } | { ok: false; message: string }> {
  const own = source.teams.filter((t) => calendarsOfTeam(t, [entry]).length > 0)
  const [html, ...pages] = await Promise.all([
    fetchPage({ page: 'calendar', ...entry.ref }, source.site),
    ...own.map((t) => fetchPage({ page: 'team', club: source.club!.value, team: t.id }, source.site)),
  ])
  if (html === null) return { ok: false, message: 'Le site de l’AGR ne répond pas.' }
  const doc = parseAgrCalendarPage(html)
  if ('error' in doc) return { ok: false, message: doc.error }
  // A team's page that did not come only leaves its players to be named by hand.
  const teams = own.map((t, i) => ({
    number: t.team.number ?? 1, ...(t.entente ? { entente: t.entente } : {}), ...parseAgrTeamMembers(pages[i] ?? ''),
  }))
  return { ok: true, doc, published: { site: source.site, directory: source.directory, teams } }
}
