// Shared by the web (@/lib/poolStandings), the app (@shared/lib/poolStandings)
// and nothing else: keep it free of any browser/RN deps.
import type { Competition, Division, Game, Group, MatchDay, Phase, Team } from '../types'
import { divisionNameKey } from './divisionNames'
import { AGR_FEDERATION_ID, FFTT_FEDERATION_ID, federationOfDivision, federationOfPhase } from './federations'
import { isAgrResultsGroup } from './agrResults'
import { faultFields, type GameScore } from './gameScore'

// ---------------------------------------------------------------------------
// A poule's standings, computed from the scores we hold (#806) — not read from
// the FFTT, so they say exactly what the app knows, and a result typed at the
// table counts the minute it is saved.
//
// FFTT points (règlements sportifs, I.201): a win 3, a draw 2, a loss 1, a
// forfeit 0.
//
// Ties follow I.202.2, « cas où toutes les parties sont jouées » — every
// poule here: a score holds the division's whole total (#801). First the
// parties quotient over the whole poule (« départage général »); teams still
// level are then taken, in turn, by the points of the games between them and
// by their parties quotient in those games, and a smaller set still level
// starts that again among its own teams. Still level, they share the rank:
// manches and points-jeu, the FFTT's last tie-breakers, are not in a score.
//
// Not I.202.1, which looks at the games between the tied teams first: that
// one is for a match stopped at the score acquired, the Pro championship
// alone (II.241.3). #806 applied it, and ranked Issenheim 4 (49-49) above
// Saint-Louis 3 (51-47) on fifteen points each (#824).
//
// The AGR counts its own way (#831, règlement CRTT 05.2026): the points of a
// rencontre depend on its score (art. 43, 49, 57, 64, 68) — at 14 parties,
// 12-2 or better is 5 to the winner and 1 to the loser, 8-6 to 11-3 is 4 and
// 2, 7-7 is 3 each — and ties are broken (art. 80) by the parties won over
// the whole poule, then by the parties won in the games between the tied
// teams, then by the points of those games; manches and points de manche, its
// last two, are not in a score either. Only where its results can be imported
// (`isAgrResultsGroup`): elsewhere a poule holds only what its own clubs
// typed, and standings would read as complete.
//
// A forfeit (#858) is a match played whose loser takes no point at all, and
// whose winner takes the best win's, with every party of it: the AGR's own
// standings say so (« 14 - F », 5 and 0). The score alone would give the side
// at fault the point of a defeat, so the game says which side it is
// (`Game.forfeit`). A penalty (`Game.penalty`) counts exactly the same. In
// every federation, each has its own column, as in the FFTT's table, and is
// not among the defeats: G + N + D + P + F is J.
//
// A return leg goes on from its first one (#852). Where the AGR plays phase 2
// as phase 1 reversed — the same division, the same teams —, phase 2's
// standings start from where phase 1 ended: they count both phases'
// rencontres (`firstLegOf`), and phase 1's stay its own. Counted, not copied:
// a phase-1 result imported late moves phase 2 too. New poules in phase 2 —
// always, at the FFTT — start from nothing.
// ---------------------------------------------------------------------------

export const FFTT_MATCH_POINTS = { win: 3, draw: 2, loss: 1 } as const

/**
 * The parties a win needs for 5 points at the AGR, by the total a rencontre is
 * played in: 16 of 20 (art. 43), 14 of 18 (art. 49), 12 of 14 (art. 57), 8 of
 * 10 (art. 64), 5 of 5 (art. 68). Any other win is 4 to the winner and 2 to
 * the loser; a draw is 3 each.
 */
export const AGR_BIG_WIN: Readonly<Record<number, number>> = { 20: 16, 18: 14, 14: 12, 10: 8, 5: 5 }

/** One side's points for a rencontre, at the AGR. */
export function agrMatchPoints(own: number, other: number): number {
  if (own === other) return 3
  const big = AGR_BIG_WIN[own + other]
  const wide = big !== undefined && Math.max(own, other) >= big
  return own > other ? (wide ? 5 : 4) : (wide ? 1 : 2)
}

/** What a standings table says its points are, under it. */
export function standingsPointsNote(federationId: string): string {
  return federationId === AGR_FEDERATION_ID
    ? 'Victoire 5 ou 4 points, nul 3, défaite 2 ou 1, selon l’écart ; forfait ou pénalité 0.'
    : 'Victoire 3 points, nul 2, défaite 1, forfait ou pénalité 0.'
}

export interface StandingRow {
  teamId: string
  /** 1-based; tied teams share it. */
  rank: number
  points: number
  played: number
  won: number
  drawn: number
  /** Defeats played: neither a penalty nor a forfeit, which give no point. */
  lost: number
  penalties: number
  forfeits: number
  /** Parties won and lost over the poule. */
  partiesFor: number
  partiesAgainst: number
}

/** A team's record, column by column, in the order every table shows it. */
export const STANDINGS_RECORD = [
  { key: 'won', letter: 'G', title: 'Gagnés', one: 'gagné' },
  { key: 'drawn', letter: 'N', title: 'Nuls', one: 'nul' },
  { key: 'lost', letter: 'D', title: 'Défaites', one: 'défaite' },
  { key: 'penalties', letter: 'P', title: 'Pénalités', one: 'pénalité' },
  { key: 'forfeits', letter: 'F', title: 'Forfaits', one: 'forfait' },
] as const

export interface PoolStandings {
  rows: StandingRow[]
  /** Fixtures of the poule already played (by date) that have no score. */
  missing: number
}

interface StandingData {
  groups: Pick<Group, 'id' | 'teamIds'>[]
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'date'>[]
  games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId' | 'homeScore' | 'awayScore' | 'forfeit' | 'penalty' | 'date'>[]
}

type StandingsContext = {
  divisions: Pick<Division, 'id' | 'competitionId' | 'organizationId'>[]
  competitions: Pick<Competition, 'id' | 'federationId'>[]
}

/**
 * Whose rules a poule's standings follow — its division's federation — or
 * null when it gets none: an FFTT poule, or an AGR one its site publishes.
 */
export function standingsFederationOf(group: Pick<Group, 'divisionId'> | undefined, data: StandingsContext): string | null {
  if (!group) return null
  const division = data.divisions.find((d) => d.id === group.divisionId)
  if (!division) return null
  const federation = federationOfDivision(division, data.competitions)
  if (federation === FFTT_FEDERATION_ID) return federation
  return isAgrResultsGroup(group, data) ? AGR_FEDERATION_ID : null
}

/** Whether a poule gets standings (`standingsFederationOf`). */
export function hasStandings(group: Pick<Group, 'divisionId'> | undefined, data: StandingsContext): boolean {
  return standingsFederationOf(group, data) !== null
}

/**
 * The teams a « Classement » lists (#806): the given ones — a club's, in the
 * phase on screen — still active and in a poule that gets standings, in the
 * order of their numbers. Journées (web and app) and Équipes (app) ask it.
 */
export function teamsWithStandings<T extends Pick<Team, 'number' | 'groupId' | 'isArchived'>>(
  teams: T[],
  data: { groups: Pick<Group, 'id' | 'divisionId'>[] } & StandingsContext,
): T[] {
  return teams
    .filter((t) => !t.isArchived && hasStandings(data.groups.find((g) => g.id === t.groupId), data))
    .sort((a, b) => a.number - b.number)
}

/** The phase-1 poule a return leg goes on from. */
export interface FirstLeg {
  groupId: string
  /** Each of its teams, and the same one in phase 2. */
  teams: ReadonlyMap<string, string>
}

const phaseNumber = (p: Pick<Phase, 'name'>) => Number(/(\d+)/.exec(p.name)?.[1])

/**
 * The poule of the phase before that this one is the return leg of: the same
 * division — name, championship, organisation, sector — and exactly the same
 * teams, by club and number. Null when phase 2 is a poule of its own: another
 * division, one other club, or the FFTT, which always draws again.
 *
 * Read off the teams, not off `Division.secondPhase`: what the calendars show
 * settles it, whatever was expected in August.
 */
export function firstLegOf(groupId: string, data: {
  groups: Pick<Group, 'id' | 'divisionId' | 'teamIds'>[]
  divisions: Pick<Division, 'id' | 'phaseId' | 'displayName' | 'competitionId' | 'organizationId' | 'sector'>[]
  competitions: Pick<Competition, 'id' | 'federationId'>[]
  phases: Pick<Phase, 'id' | 'seasonId' | 'name' | 'federationId'>[]
  teams: Pick<Team, 'id' | 'clubId' | 'number'>[]
}): FirstLeg | null {
  const group = data.groups.find((g) => g.id === groupId)
  const division = data.divisions.find((d) => d.id === group?.divisionId)
  const phase = data.phases.find((p) => p.id === division?.phaseId)
  if (!group || !division || !phase || federationOfDivision(division, data.competitions) === FFTT_FEDERATION_ID) return null
  const before = data.phases.find((p) => p.seasonId === phase.seasonId
    && federationOfPhase(p) === federationOfPhase(phase) && phaseNumber(p) === phaseNumber(phase) - 1)
  if (!before) return null

  const alike = (a?: string | null, b?: string | null) => !a || !b || a === b
  const nameKey = divisionNameKey(division.displayName)
  const divisionIds = new Set(data.divisions.filter((d) => d.phaseId === before.id && divisionNameKey(d.displayName) === nameKey
    && alike(d.competitionId, division.competitionId) && alike(d.organizationId, division.organizationId)
    && alike(d.sector, division.sector)).map((d) => d.id))
  const teamById = new Map(data.teams.map((t) => [t.id, t]))
  const sides = (ids: readonly string[]) => ids.flatMap((id) => {
    const t = teamById.get(id)
    return t ? [[`${t.clubId}|${t.number}`, id] as const] : []
  })
  const here = new Map(sides(group.teamIds))
  if (here.size === 0) return null
  for (const g of data.groups) {
    if (!divisionIds.has(g.divisionId)) continue
    const there = sides(g.teamIds)
    if (new Set(there.map(([key]) => key)).size !== here.size || !there.every(([key]) => here.has(key))) continue
    return { groupId: g.id, teams: new Map(there.map(([key, id]) => [id, here.get(key)!])) }
  }
  return null
}

/** The line under a standings table: what it does not count, or how it counts. */
export function standingsNote(missing: number, federationId: string, firstLeg: FirstLeg | null): string {
  const counted = missing === 0 ? standingsPointsNote(federationId)
    : missing === 1 ? '1 rencontre jouée n’a pas encore de résultat : le classement ne la compte pas.'
      : `${missing} rencontres jouées n’ont pas encore de résultat : le classement ne les compte pas.`
  return firstLeg ? `Phase retour : le classement continue celui de la phase 1. ${counted}` : counted
}

type Scored = { home: string; away: string; hs: number; as: number } & Pick<GameScore, 'forfeit' | 'penalty'>
type Tallied = Omit<StandingRow, 'rank'>

/**
 * A federation's way of counting: the points of a rencontre, how teams level
 * on points compare over the whole poule, and how those still level compare
 * on the games between them.
 */
interface Rules {
  points: (own: number, other: number) => number
  /** What beating a side that forfeited gives; the side itself takes none. */
  forfeitWin: number
  overall: (a: Tallied, b: Tallied) => number
  meetings: (a: Tallied, b: Tallied) => number
}

/** a/b against c/d, a quotient with nothing lost being the best of all. */
function compareQuotient(aFor: number, aAgainst: number, bFor: number, bAgainst: number): number {
  // Higher is better; returns < 0 when a ranks first.
  return bFor * aAgainst - aFor * bAgainst
}

const FFTT_RULES: Rules = {
  forfeitWin: FFTT_MATCH_POINTS.win,
  points: (own, other) => own > other ? FFTT_MATCH_POINTS.win : own === other ? FFTT_MATCH_POINTS.draw : FFTT_MATCH_POINTS.loss,
  // I.202.2: the parties quotient over the whole poule…
  overall: (a, b) => compareQuotient(a.partiesFor, a.partiesAgainst, b.partiesFor, b.partiesAgainst),
  // …then the points of the games between them, then their quotient in those games.
  meetings: (a, b) => (b.points - a.points) || compareQuotient(a.partiesFor, a.partiesAgainst, b.partiesFor, b.partiesAgainst),
}

const AGR_RULES: Rules = {
  points: agrMatchPoints,
  forfeitWin: 5,
  // Art. 80 a: the parties won over the whole poule…
  overall: (a, b) => b.partiesFor - a.partiesFor,
  // …b: the parties won in the games between them, c: the points of those games.
  meetings: (a, b) => (b.partiesFor - a.partiesFor) || (b.points - a.points),
}

function tally(teamIds: string[], scored: Scored[], rules: Rules): Map<string, Tallied> {
  const rows = new Map(teamIds.map((teamId) => [teamId, {
    teamId, points: 0, played: 0, won: 0, drawn: 0, lost: 0, penalties: 0, forfeits: 0, partiesFor: 0, partiesAgainst: 0,
  }]))
  for (const g of scored) {
    const home = rows.get(g.home)
    const away = rows.get(g.away)
    for (const [row, side, mine, theirs] of [[home, 'home', g.hs, g.as], [away, 'away', g.as, g.hs]] as const) {
      if (!row) continue
      row.played += 1
      row.partiesFor += mine
      row.partiesAgainst += theirs
      row.points += !g.forfeit ? rules.points(mine, theirs) : g.forfeit === side ? 0 : rules.forfeitWin
      if (g.forfeit === side) row[g.penalty ? 'penalties' : 'forfeits'] += 1
      else if (mine > theirs) row.won += 1
      else if (mine === theirs) row.drawn += 1
      else row.lost += 1
    }
  }
  return rows
}

/** Split teams sorted by `cmp` into the runs it cannot tell apart. */
function stillLevel<K extends { id: string }>(sorted: K[], cmp: (a: K, b: K) => number): string[][] {
  const out: string[][] = []
  let prev: K | undefined
  for (const k of sorted) {
    if (prev && cmp(prev, k) === 0) out[out.length - 1].push(k.id)
    else out.push([k.id])
    prev = k
  }
  return out
}

/**
 * Teams still level after the whole poule's criterion, ranked by the games
 * between them (FFTT I.202.2 a and b, AGR art. 80 b and c). A smaller set
 * still level is decided again by the games between ITS teams — « recommencer
 * la procédure » — not the larger set's.
 */
function breakByMeetings(tied: string[], scored: Scored[], rules: Rules): string[][] {
  if (tied.length < 2) return [tied]
  const among = new Set(tied)
  const h2h = tally(tied, scored.filter((g) => among.has(g.home) && among.has(g.away)), rules)
  const keyed = tied.map((id) => ({ id, h: h2h.get(id)! }))
  const cmp = (a: typeof keyed[number], b: typeof keyed[number]) => rules.meetings(a.h, b.h)
  keyed.sort(cmp)
  return stillLevel(keyed, cmp).flatMap((level) => level.length > 1 && level.length < tied.length
    ? breakByMeetings(level, scored, rules) : [level])
}

/**
 * Rank a set of teams level on points: by the whole poule's criterion, then
 * by the games between those still level. Returns the sets of teams still
 * level, in order.
 */
function breakTie(tied: string[], scored: Scored[], overall: Map<string, Tallied>, rules: Rules): string[][] {
  if (tied.length < 2) return [tied]
  const keyed = tied.map((id) => ({ id, o: overall.get(id)! }))
  const cmp = (a: typeof keyed[number], b: typeof keyed[number]) => rules.overall(a.o, b.o)
  keyed.sort(cmp)
  return stillLevel(keyed, cmp).flatMap((level) => breakByMeetings(level, scored, rules))
}

/**
 * The standings of a poule: its teams (the poule's composition, `teamIds` —
 * #422), what its scored fixtures give them under its federation's rules
 * (`standingsFederationOf`; the FFTT's by default), and how many fixtures
 * played by `today` still have no score. With a `firstLeg`, both phases' count.
 */
export function poolStandings(
  groupId: string,
  data: StandingData,
  today: string,
  federationId: string = FFTT_FEDERATION_ID,
  /** The first leg these standings go on from (`firstLegOf`). */
  firstLeg: FirstLeg | null = null,
): PoolStandings {
  const rules = federationId === AGR_FEDERATION_ID ? AGR_RULES : FFTT_RULES
  const group = data.groups.find((g) => g.id === groupId)
  if (!group) return { rows: [], missing: 0 }
  const days = new Map(data.matchDays
    .filter((m) => m.groupId === groupId || (!!firstLeg && m.groupId === firstLeg.groupId)).map((m) => [m.id, m]))
  /** A phase-1 team counts as itself in phase 2. */
  const now = (teamId: string) => firstLeg?.teams.get(teamId) ?? teamId
  const fixtures = data.games.filter((g) => days.has(g.matchDayId))
  const scored: Scored[] = fixtures
    .filter((g) => g.homeScore != null && g.awayScore != null)
    .map((g) => ({ home: now(g.homeTeamId), away: now(g.awayTeamId), hs: g.homeScore!, as: g.awayScore!, ...faultFields(g) }))
  const missing = fixtures.filter((g) => {
    if (g.homeScore != null && g.awayScore != null) return false
    const date = g.date ?? days.get(g.matchDayId)?.date
    return !!date && date <= today
  }).length

  const overall = tally(group.teamIds, scored, rules)
  const byPoints = new Map<number, string[]>()
  for (const row of overall.values()) byPoints.set(row.points, [...(byPoints.get(row.points) ?? []), row.teamId])
  const levels = [...byPoints.keys()].sort((a, b) => b - a)

  const rows: StandingRow[] = []
  for (const points of levels) {
    for (const level of breakTie(byPoints.get(points)!, scored, overall, rules)) {
      const rank = rows.length + 1
      for (const teamId of level) rows.push({ ...overall.get(teamId)!, rank })
    }
  }
  return { rows, missing }
}
