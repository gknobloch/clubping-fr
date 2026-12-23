// Shared domain logic — imported by the web app (@/lib/matchdays) and the
// mobile app (@shared/lib/matchdays). Keep this module free of any
// browser/RN/Node deps.
import type { Team, Game, MatchDay, GameSelection, Division, Group, Competition } from '../types'
import { getMondayOf, getSundayOf, todayIso } from './weeks'
import { federationOfTeam } from './licences'
import { sameCompetition, teamCompetitionId } from './teamCompetition'

/** What the AGR's one-match-per-journée rule needs to know of two teams (#651). */
export interface RoundRuleContext {
  divisions: ReadonlyArray<Pick<Division, 'id' | 'competitionId' | 'displayName'>>
  competitions: ReadonlyArray<Pick<Competition, 'id' | 'federationId'>>
}

/**
 * An AGR division played at the department's level (art. 22): Excellence,
 * Promotion d'Excellence, Honneur. Promotion d'Honneur and Divisions I to III
 * are the sector's.
 */
export function isAgrDepartmentalDivision(name: string): boolean {
  return /excellence/i.test(name) || (/honneur/i.test(name) && !/prom/i.test(name))
}

/**
 * Whether a player may play both teams' matches of one journée — the AGR's
 * art. 30. Over the first three journées, not when both teams play a
 * departmental division, nor two teams of one division; from the fourth,
 * always. Never at the FFTT, nor without a context: one match per journée is
 * what the app has always held.
 */
export function mayPlayBothInRound(a: Team, b: Team, roundNumber: number, ctx: RoundRuleContext | undefined): boolean {
  if (!ctx) return false
  if (federationOfTeam(a, ctx.divisions, ctx.competitions) !== 'agr') return false
  if (federationOfTeam(b, ctx.divisions, ctx.competitions) !== 'agr') return false
  if (roundNumber > 3) return true
  if (a.divisionId === b.divisionId) return false
  const name = (t: Team) => ctx.divisions.find((d) => d.id === t.divisionId)?.displayName ?? ''
  return !(isAgrDepartmentalDivision(name(a)) && isAgrDepartmentalDivision(name(b)))
}

// Players already selected for another club team in the same journée (round
// number), mapped to that team's number — they can't be fielded twice the
// same match-day, so they're non-selectable for the current team. Given a
// context, the AGR's art. 30 decides instead (`mayPlayBothInRound`): a screen
// that asks "who may still play here?" passes one; one that shows where
// everybody plays (the phase planning) does not.
export function playersCommittedElsewhere(
  currentTeamId: string,
  roundNumber: number,
  clubTeams: Team[],
  games: Game[],
  matchDays: MatchDay[],
  gameSelections: GameSelection[],
  ctx?: RoundRuleContext,
): Map<string, number> {
  const mdNumberById = new Map(matchDays.map((md) => [md.id, md.number]))
  const clubTeamById = new Map(clubTeams.map((t) => [t.id, t]))
  const current = clubTeamById.get(currentTeamId)
  const result = new Map<string, number>()
  for (const sel of gameSelections) {
    if (sel.teamId === currentTeamId) continue
    const team = clubTeamById.get(sel.teamId)
    if (!team) continue
    // Another championship's journée N is another date (#855): Rixheim's
    // youth calendar numbers its own journées.
    if (current && ctx && !sameCompetition(teamCompetitionId(current, ctx.divisions), teamCompetitionId(team, ctx.divisions))) continue
    if (current && mayPlayBothInRound(current, team, roundNumber, ctx)) continue
    const game = games.find((g) => g.id === sel.gameId)
    if (!game || mdNumberById.get(game.matchDayId) !== roundNumber) continue
    for (const pid of sel.playerIds) if (!result.has(pid)) result.set(pid, team.number)
  }
  return result
}

// Games own their date (#271); a match_day's date is derived server-side as
// the MIN of its games' dates. updateGame/addGame call the API fire-and-forget
// (no awaited response to sync from), so the optimistic client state needs
// its own mirror of that same derivation to avoid showing a stale date until
// the next full refetch.
export function deriveMatchDayDate(gamesForMatchDay: Game[], currentDate: string): string {
  const dates = gamesForMatchDay.map((g) => g.date).filter((d): d is string => !!d)
  return dates.length ? dates.sort()[0] : currentDate
}

/** A specific game's own date, falling back to its match day's (derived) date when unset. */
export const gameDate = (game: Game, matchDay: MatchDay): string => game.date ?? matchDay.date

/**
 * A team's games still to come, soonest first — the accueil's "Prochains
 * matchs", on the web and in the app alike.
 *
 * **The cut is the day, not the week** (#561). The app used to keep every game
 * of the current Monday-to-Sunday week, so a match played on Thursday was
 * still a coming match on Friday: its card sat at the head of the carousel
 * offering "Ma disponibilité" for a match already played, under a countdown
 * badge reading "Aujourd'hui" over its own printed date of the day before.
 * A match stops being next the day after it is played; the day itself it
 * stays, which is the only day "Aujourd'hui" is true.
 *
 * `today` is passed in rather than read here so a screen derives it once and
 * everything on it agrees — and so a test can name the day.
 *
 * A game whose match day is missing is dropped: with no date it can be placed
 * neither before today nor after it.
 */
export function upcomingTeamGames(
  teamGames: Game[],
  matchDaysById: Map<string, MatchDay>,
  today: string,
): Game[] {
  const dateOf = (g: Game): string | null => {
    const md = matchDaysById.get(g.matchDayId)
    return md ? gameDate(g, md) : null
  }
  return teamGames
    .filter((g) => {
      const d = dateOf(g)
      return d !== null && d >= today
    })
    .sort((a, b) => (dateOf(a) ?? '').localeCompare(dateOf(b) ?? ''))
}

/** Monday and Sunday (YYYY-MM-DD) of the ISO week containing `isoDate`. */
export function isoWeekRange(isoDate: string): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null
  const d = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  const backToMonday = (d.getUTCDay() + 6) % 7
  const start = new Date(d)
  start.setUTCDate(start.getUTCDate() - backToMonday)
  const end = new Date(start)
  end.setUTCDate(end.getUTCDate() + 6)
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) }
}

/** How a game should be presented: a real slot, or only the journée's week. */
export interface GameSchedule {
  /** The date to show; null when only the week is known. */
  date: string | null
  /** The time to show; '' when unknown. Always the HOME team's, never the viewer's. */
  time: string
  /** Monday–Sunday of the journée, set only when `date` is null. */
  week: { start: string; end: string } | null
}

/**
 * When a game actually happens, as far as we can honestly say (#287).
 *
 * A fixture is only on a real date once the home club's playing day is known:
 * the FFTT calendar publishes a nominal weekend date, and the import moves a
 * home fixture back to that club's day. For an opponent auto-created by the
 * import we know neither its day nor its time, so its nominal date is a guess
 * — showing "dim. 8 nov. 19h30" claims a slot nobody confirmed, and the 19h30
 * was the *viewing* team's default, which has nothing to do with an away game.
 *
 * So: an explicit game date/time always wins. Otherwise, if the home team has
 * a default day, the stored date is real and its default time applies. Failing
 * that, only the journée's week is known.
 */
export function gameSchedule(
  game: Pick<Game, 'date' | 'time'> & { source?: Game['source'] } | undefined,
  matchDay: Pick<MatchDay, 'date'>,
  homeTeam: Pick<Team, 'defaultDay' | 'defaultTime'> | undefined,
): GameSchedule {
  // A return-leg fixture prepared before its calendar is published (#649)
  // sits on a provisional journée date nobody announced: its week, never a
  // day — whatever the home club's usual day.
  if (isProvisionalSlot(game)) {
    return { date: null, time: '', week: isoWeekRange(matchDay.date) }
  }
  // A game without its own date sits on the journée's — that has always been
  // the fallback, and it must stay one: requiring game.date would push every
  // manually created fixture into the "unconfirmed" branch.
  const date = game?.date ?? matchDay.date
  const time = game?.time || homeTeam?.defaultTime || ''
  if (game?.time) return { date, time, week: null }
  if (homeTeam?.defaultDay) return { date, time, week: null }
  return { date: null, time: '', week: isoWeekRange(date) }
}

/**
 * Whether a fixture sits on a date anyone has confirmed (#429).
 *
 * False for the FFTT's nominal week-end date at a club whose playing day we
 * don't know — an opponent the import created. Every screen that prints that
 * date should mark it, and none should offer to put it in a calendar.
 */
export function isSlotConfirmed(
  game: Pick<Game, 'date' | 'time'> & { source?: Game['source'] } | undefined,
  matchDay: Pick<MatchDay, 'date'>,
  homeTeam: Pick<Team, 'defaultDay' | 'defaultTime'> | undefined,
): boolean {
  return gameSchedule(game, matchDay, homeTeam).date !== null
}

/** What to tell someone hovering an unconfirmed date, in both apps. */
export const UNCONFIRMED_SLOT_HINT =
  'Date et heure non confirmées : le jour de jeu du club recevant n’est pas connu.'

/**
 * A return-leg fixture prepared before its calendar exists (#649): mirrored
 * from phase 1, undated, on a journée whose date is an estimate.
 */
export function isProvisionalSlot(game: { date?: Game['date']; source?: Game['source'] } | undefined): boolean {
  return game?.source === 'mirror' && !game.date
}

/** Its hint: the reason differs, so the sentence does too. */
export const PROVISIONAL_SLOT_HINT =
  'Date provisoire : le calendrier de la phase retour n’est pas encore publié.'

/**
 * Just the time from `gameSchedule` — the one every screen needs and the only
 * part most of them show (#427).
 *
 * It is always the receiving club's: the game's own when it has one, else the
 * home team's default, and an empty string when that club's playing day is
 * unknown. Reach for this rather than `game.time`, which is silent about a
 * home fixture the club never gave an explicit hour, and which used to leave
 * two screens disagreeing about the same match.
 */
export function gameTime(
  game: Pick<Game, 'date' | 'time'> | undefined,
  matchDay: Pick<MatchDay, 'date'>,
  homeTeam: Pick<Team, 'defaultDay' | 'defaultTime'> | undefined,
): string {
  return gameSchedule(game, matchDay, homeTeam).time
}

// ---------------------------------------------------------------------------
// Journées across the club
//
// A "journée" is a round number, but each division stores its own MatchDay row
// for that round. Grouping them by number is what lets a screen speak of
// "Journée 6" as one thing across every team of the club. Moved here from the
// native app so web and native agree on what a journée is (#306).
// ---------------------------------------------------------------------------

export interface MatchDayGroup {
  number: number
  matchDays: MatchDay[]
  /** Earliest game date in the round (YYYY-MM-DD). */
  startDate: string
  /** Latest game date in the round. */
  endDate: string
}

/**
 * Whose matches a round's dates describe. Without it a journée spans every
 * poule of the phase, at the poule's own date — two steps away from what the
 * Journées screen lists, which is the club's teams at each game's own date
 * (#450). One badly dated round in a poule the club has no team in was enough
 * to stretch the header over half a season, and to keep that journée "active"
 * for months.
 */
export interface MatchDayScope {
  games: Game[]
  teamIds: Iterable<string>
}

/** A phase's match-days grouped by journée number, ordered by number. */
export function getPhaseMatchDays(
  phaseId: string,
  matchDays: MatchDay[],
  groups: Group[],
  divisions: Division[],
  scope?: MatchDayScope,
): MatchDayGroup[] {
  const divPhase = new Map(divisions.map((d) => [d.id, d.phaseId]))
  const groupToPhase = new Map<string, string>()
  for (const g of groups) {
    const ph = divPhase.get(g.divisionId)
    if (ph) groupToPhase.set(g.id, ph)
  }

  const byNumber = new Map<number, MatchDay[]>()
  for (const md of matchDays) {
    if (groupToPhase.get(md.groupId) !== phaseId) continue
    byNumber.set(md.number, [...(byNumber.get(md.number) ?? []), md])
  }

  // Dates of the scoped teams' own games, per match-day.
  const scopedDates = new Map<string, string[]>()
  if (scope) {
    const teamIds = new Set(scope.teamIds)
    const mdById = new Map(matchDays.map((m) => [m.id, m]))
    for (const g of scope.games) {
      if (!teamIds.has(g.homeTeamId) && !teamIds.has(g.awayTeamId)) continue
      const md = mdById.get(g.matchDayId)
      if (!md) continue
      scopedDates.set(md.id, [...(scopedDates.get(md.id) ?? []), gameDate(g, md)])
    }
  }

  return [...byNumber.entries()]
    .map(([number, mds]) => {
      // A round the club sits out has no game to speak for it, so its poules'
      // dates stand in — the screen says "aucun match" under them anyway.
      const scoped = mds.flatMap((m) => scopedDates.get(m.id) ?? [])
      const dates = (scoped.length ? scoped : mds.map((m) => m.date)).sort()
      return { number, matchDays: mds, startDate: dates[0], endDate: dates[dates.length - 1] }
    })
    .sort((a, b) => a.number - b.number)
}

/**
 * The "active" journée: the first whose games haven't fully passed, with a
 * weekend tolerance — a Saturday round stays active through the following
 * Sunday, so a club looking at the app on Sunday morning still lands on
 * yesterday's round. Falls back to the last journée when every one is past.
 */
export function activeMatchDayNumber(matchDayGroups: MatchDayGroup[]): number | null {
  if (matchDayGroups.length === 0) return null
  const today = todayIso()
  for (const g of matchDayGroups) {
    const effectiveEnd = getSundayOf(getMondayOf(g.endDate))
    if (today <= effectiveEnd) return g.number
  }
  return matchDayGroups[matchDayGroups.length - 1].number
}

/**
 * Date-range label, e.g. "sam. 27 oct." or "sam. 27 – dim. 28 oct.".
 *
 * The month is dropped from the start only when both ends share it: across
 * two months, "mar. 13 – sam. 18 mai" reads as 13 to 18 May (#450).
 */
export function formatMatchDayRange(startDate: string, endDate: string): string {
  const fmt = (d: string, withMonth: boolean) =>
    new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', {
      weekday: 'short',
      day: 'numeric',
      ...(withMonth ? { month: 'short' } : {}),
    })
  if (startDate === endDate) return fmt(startDate, true)
  const sameMonth = startDate.slice(0, 7) === endDate.slice(0, 7)
  return `${fmt(startDate, !sameMonth)} – ${fmt(endDate, true)}`
}

/**
 * One journée as a club experiences it: every group's round of that number,
 * counted together (#474).
 *
 * A `MatchDay` row is per *group*, so a club whose teams play in three
 * different groups has three rows all called "Journée 1", each holding that
 * club's single match in it. Listing those rows verbatim told a club with three
 * teams that it had "Journée 1 — 1 match" three times over, which is true of
 * each row and false of the club.
 */
export interface UpcomingRound {
  /** `phaseId:number` — rounds are numbered per phase, not globally. */
  id: string
  /** The phase it belongs to — what a screen needs to open this round (#608). */
  phaseId: string
  number: number
  /** Earliest and latest date among the rows merged here; equal when the
   *  club's teams all play on the same day. */
  from: string
  to: string
  /** Matches in this round, within the scope asked for. */
  games: number
}

/**
 * The rounds an admin's home screen should list next, and how many matches each
 * holds *for them* (#474).
 *
 * The screen used to take every journée in the database and count every game in
 * it. For a general admin that reads correctly — they oversee the lot — but a
 * club admin was shown other clubs' fixtures as though they were their own. The
 * onboarding flow is what made that visible: it creates club admins for clubs
 * with nothing in them yet, and this is the first screen they see, so a
 * brand-new club with no team announced three journées and twelve matches.
 *
 * The scope is stated, never inferred from whether a club id happens to be
 * present. Inferring it once cost a general admin their whole list: a stray
 * `club_id` of the literal string 'NULL' read as a club, and scoped them to one
 * that does not exist. Who sees everything is a question about a role, so the
 * caller answers it.
 */
export function upcomingRounds<
  M extends { id: string; date: string; number: number },
  G extends { matchDayId: string; homeTeamId: string; awayTeamId: string },
  T extends { id: string; clubId: string },
>(
  matchDays: M[],
  games: G[],
  teams: T[],
  {
    scope,
    today,
    limit = 3,
    phaseOf,
  }: {
    scope: 'all' | { clubId: string }
    today: string
    limit?: number
    /** Which phase a match day belongs to. Rounds are numbered per phase, so
     *  without this the first round of two phases would merge into one line. */
    phaseOf: (matchDay: M) => string
  },
): UpcomingRound[] {
  const mine =
    scope === 'all'
      ? null
      : new Set(teams.filter((t) => t.clubId === scope.clubId).map((t) => t.id))

  const counts = new Map<string, number>()
  for (const g of games) {
    if (mine && !mine.has(g.homeTeamId) && !mine.has(g.awayTeamId)) continue
    counts.set(g.matchDayId, (counts.get(g.matchDayId) ?? 0) + 1)
  }

  const rounds = new Map<string, UpcomingRound>()
  for (const md of matchDays) {
    if (md.date < today) continue
    // A journée the club does not play in is not their journée. Without a club
    // scope every journée counts, including one with no games recorded yet.
    if (mine && !counts.has(md.id)) continue
    const phaseId = phaseOf(md)
    const id = `${phaseId}:${md.number}`
    const found = rounds.get(id)
    if (!found) {
      rounds.set(id, { id, phaseId, number: md.number, from: md.date, to: md.date, games: counts.get(md.id) ?? 0 })
      continue
    }
    if (md.date < found.from) found.from = md.date
    if (md.date > found.to) found.to = md.date
    found.games += counts.get(md.id) ?? 0
  }

  return [...rounds.values()].sort((a, b) => a.from.localeCompare(b.from)).slice(0, limit)
}

/**
 * An `UpcomingRound`'s date line, e.g. "samedi 14 septembre" or "du 14 au 19
 * septembre".
 *
 * A round rarely happens on one day: the FFTT gives each poule its own slot
 * inside the week, so a club with three teams plays "Journée 1" across three
 * dates. A single date would name one of them and quietly drop the others.
 *
 * Distinct from `formatMatchDayRange`, which abbreviates ("sam. 27 – dim. 28
 * oct.") for the Journées switcher where the label sits in a chip. This one is
 * a sentence under a heading, and has the room to spell the month out.
 */
export function formatRoundDates({ from, to }: Pick<UpcomingRound, 'from' | 'to'>): string {
  const day = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', opts)
  if (from === to) return day(from, { weekday: 'long', day: 'numeric', month: 'long' })
  const sameMonth = from.slice(0, 7) === to.slice(0, 7)
  return `du ${day(from, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'long' })} au ${day(to, { day: 'numeric', month: 'long' })}`
}
