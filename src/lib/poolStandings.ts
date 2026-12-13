// Shared by the web (@/lib/poolStandings), the app (@shared/lib/poolStandings)
// and nothing else: keep it free of any browser/RN deps.
import type { Competition, Division, Game, Group, MatchDay, Team } from '../types'
import { federationOfDivision } from './federations'

// ---------------------------------------------------------------------------
// A poule's standings, computed from the scores we hold (#806) — not read from
// the FFTT, so they say exactly what the app knows, and a result typed at the
// table counts the minute it is saved.
//
// FFTT points (règlements sportifs, I.201): a win 3, a draw 2, a loss 1 (a
// forfeit 0, which a score alone does not say: the FFTT publishes it as a
// score the division's total cannot hold, and #804 never writes that one).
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
// FFTT poules only (`hasStandings`): the AGR counts its own way, and with no
// API its poules hold only the results their own clubs typed.
// ---------------------------------------------------------------------------

export const FFTT_MATCH_POINTS = { win: 3, draw: 2, loss: 1 } as const

export interface StandingRow {
  teamId: string
  /** 1-based; tied teams share it. */
  rank: number
  points: number
  played: number
  won: number
  drawn: number
  lost: number
  /** Parties won and lost over the poule. */
  partiesFor: number
  partiesAgainst: number
}

export interface PoolStandings {
  rows: StandingRow[]
  /** Fixtures of the poule already played (by date) that have no score. */
  missing: number
}

interface StandingData {
  groups: Pick<Group, 'id' | 'teamIds'>[]
  matchDays: Pick<MatchDay, 'id' | 'groupId' | 'date'>[]
  games: Pick<Game, 'id' | 'matchDayId' | 'homeTeamId' | 'awayTeamId' | 'homeScore' | 'awayScore' | 'date'>[]
}

/** Whether a poule gets standings: an FFTT one. */
export function hasStandings(
  group: Pick<Group, 'divisionId'> | undefined,
  data: { divisions: Pick<Division, 'id' | 'competitionId'>[]; competitions: Pick<Competition, 'id' | 'federationId'>[] },
): boolean {
  if (!group) return false
  const division = data.divisions.find((d) => d.id === group.divisionId)
  return !!division && federationOfDivision(division, data.competitions) === 'fftt'
}

/**
 * The teams a « Classement » lists (#806): the given ones — a club's, in the
 * phase on screen — still active and in a poule that gets standings, in the
 * order of their numbers. Journées (web and app) and Équipes (app) ask it.
 */
export function teamsWithStandings<T extends Pick<Team, 'number' | 'groupId' | 'isArchived'>>(
  teams: T[],
  data: {
    groups: Pick<Group, 'id' | 'divisionId'>[]
    divisions: Pick<Division, 'id' | 'competitionId'>[]
    competitions: Pick<Competition, 'id' | 'federationId'>[]
  },
): T[] {
  return teams
    .filter((t) => !t.isArchived && hasStandings(data.groups.find((g) => g.id === t.groupId), data))
    .sort((a, b) => a.number - b.number)
}

type Scored = { home: string; away: string; hs: number; as: number }

function tally(teamIds: string[], scored: Scored[]): Map<string, Omit<StandingRow, 'rank'>> {
  const rows = new Map(teamIds.map((teamId) => [teamId, {
    teamId, points: 0, played: 0, won: 0, drawn: 0, lost: 0, partiesFor: 0, partiesAgainst: 0,
  }]))
  for (const g of scored) {
    const home = rows.get(g.home)
    const away = rows.get(g.away)
    for (const [row, mine, theirs] of [[home, g.hs, g.as], [away, g.as, g.hs]] as const) {
      if (!row) continue
      row.played += 1
      row.partiesFor += mine
      row.partiesAgainst += theirs
      if (mine > theirs) { row.won += 1; row.points += FFTT_MATCH_POINTS.win }
      else if (mine === theirs) { row.drawn += 1; row.points += FFTT_MATCH_POINTS.draw }
      else { row.lost += 1; row.points += FFTT_MATCH_POINTS.loss }
    }
  }
  return rows
}

/** a/b against c/d, a quotient with nothing lost being the best of all. */
function compareQuotient(aFor: number, aAgainst: number, bFor: number, bAgainst: number): number {
  // Higher is better; returns < 0 when a ranks first.
  return bFor * aAgainst - aFor * bAgainst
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
 * I.202.2 a) and b): teams still level after the général quotient, ranked by
 * the games between them. A smaller set still level is decided again by the
 * games between ITS teams — « recommencer la procédure » — not the larger
 * set's.
 */
function breakByMeetings(tied: string[], scored: Scored[]): string[][] {
  if (tied.length < 2) return [tied]
  const among = new Set(tied)
  const h2h = tally(tied, scored.filter((g) => among.has(g.home) && among.has(g.away)))
  const keyed = tied.map((id) => ({ id, h: h2h.get(id)! }))
  const cmp = (a: typeof keyed[number], b: typeof keyed[number]) =>
    (b.h.points - a.h.points)
    || compareQuotient(a.h.partiesFor, a.h.partiesAgainst, b.h.partiesFor, b.h.partiesAgainst)
  keyed.sort(cmp)
  return stillLevel(keyed, cmp).flatMap((level) => level.length > 1 && level.length < tied.length
    ? breakByMeetings(level, scored) : [level])
}

/**
 * Rank a set of teams level on points (I.202.2): by the parties quotient over
 * the whole poule, then by the games between those still level. Returns the
 * sets of teams still level, in order.
 */
function breakTie(tied: string[], scored: Scored[], overall: Map<string, Omit<StandingRow, 'rank'>>): string[][] {
  if (tied.length < 2) return [tied]
  const keyed = tied.map((id) => ({ id, o: overall.get(id)! }))
  const cmp = (a: typeof keyed[number], b: typeof keyed[number]) =>
    compareQuotient(a.o.partiesFor, a.o.partiesAgainst, b.o.partiesFor, b.o.partiesAgainst)
  keyed.sort(cmp)
  return stillLevel(keyed, cmp).flatMap((level) => breakByMeetings(level, scored))
}

/**
 * The standings of a poule: its teams (the poule's composition, `teamIds` —
 * #422), what its scored fixtures give them, and how many fixtures played by
 * `today` still have no score.
 */
export function poolStandings(groupId: string, data: StandingData, today: string): PoolStandings {
  const group = data.groups.find((g) => g.id === groupId)
  if (!group) return { rows: [], missing: 0 }
  const days = new Map(data.matchDays.filter((m) => m.groupId === groupId).map((m) => [m.id, m]))
  const fixtures = data.games.filter((g) => days.has(g.matchDayId))
  const scored: Scored[] = fixtures
    .filter((g) => g.homeScore != null && g.awayScore != null)
    .map((g) => ({ home: g.homeTeamId, away: g.awayTeamId, hs: g.homeScore!, as: g.awayScore! }))
  const missing = fixtures.filter((g) => {
    if (g.homeScore != null && g.awayScore != null) return false
    const date = g.date ?? days.get(g.matchDayId)?.date
    return !!date && date <= today
  }).length

  const overall = tally(group.teamIds, scored)
  const byPoints = new Map<number, string[]>()
  for (const row of overall.values()) byPoints.set(row.points, [...(byPoints.get(row.points) ?? []), row.teamId])
  const levels = [...byPoints.keys()].sort((a, b) => b - a)

  const rows: StandingRow[] = []
  for (const points of levels) {
    for (const level of breakTie(byPoints.get(points)!, scored, overall)) {
      const rank = rows.length + 1
      for (const teamId of level) rows.push({ ...overall.get(teamId)!, rank })
    }
  }
  return { rows, missing }
}
