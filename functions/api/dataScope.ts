import { reaches } from './reach'

// What one launch reads (#889).
//
// `GET /data` used to read and send every club's season to everybody: at
// twenty clubs, 30,000 rows and 4.5 MB per launch, when D1's free quota is
// five million rows a day for all members together. `?scope=club` keeps to the
// reader: their clubs, those clubs' teams, and everything in those teams'
// poules — which is what the screens show. Nothing it sends points at a row it
// left out, except a poule's composition for an administrator (below).
//
// The clubs are those of every profile the session reaches (#655), not only
// the open one: a shared match (#747) and a tapped notification are resolved
// before the profile is switched.

/** Ids to look up: a JSON array, each named once. */
type Ids = string

/** The SELECTs of the big tables: whole, or this reader's part of them. */
export interface DataReads {
  readonly partial: boolean
  all: <T>(table: string, order?: string) => Promise<{ results: T[] }>
}

/** Every row of every table: a general admin, a preview, an app from before #889. */
export function wholeReads(db: D1Database): DataReads {
  return {
    partial: false,
    all: <T>(table: string, order = '') => db.prepare(`SELECT * FROM ${table}${order}`).all<T>(),
  }
}

// The list is JOINED, never `IN (SELECT value FROM json_each(?))`: D1 bills
// every row a statement steps over, and `IN` steps over the list twice, once
// to copy it and once to look each id up (#905). A join answers a repeated id
// twice where `IN` did not, so a list is only ever made by `idList`. Sorted,
// which is the order `IN` read it in.
const idList = (ids: Iterable<string>): Ids => JSON.stringify([...new Set(ids)].sort())
const LIST = 'json_each(?) ids CROSS JOIN'

/** The rows of `table` whose `column` is in the list. Binds the list. */
const rowsOf = (table: string, column = 'id') =>
  `SELECT t.* FROM ${LIST} ${table} t ON t.${column} = ids.value`
/** The rows of `table` whose `column` names a row of `parent` whose `key` is in the list. */
const rowsUnder = (table: string, column: string, parent: string, key: string) =>
  `SELECT t.* FROM ${LIST} ${parent} p ON p.${key} = ids.value CROSS JOIN ${table} t ON t.${column} = p.id`

const parsed = (json: string | null | undefined): string[] => {
  try {
    const list: unknown = JSON.parse(json || '[]')
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/**
 * The reader's part of the data, or null when no club is theirs: a member of
 * no club reads what everybody read before.
 *
 * `matchId` adds one more poule, that of a match from outside — a link shared
 * by another club, which anyone may open (#819).
 *
 * An administrator also gets every club and every poule: filing a team, or
 * naming a correspondent, picks among them. Those are small tables; what grows
 * with each club is its matches, answers and line-ups.
 */
export async function clubReads(
  db: D1Database,
  viewer: { id: string; isAdmin: boolean },
  rootId: string,
  matchId?: string,
): Promise<DataReads | null> {
  // 1. Whose clubs.
  const reached = (await db.prepare(
    `SELECT u.id AS id, u.club_id AS club_id FROM users o JOIN users u ON ${reaches('o', 'u')} WHERE o.id IN (?, ?)`,
  ).bind(rootId, viewer.id).all<{ id: string; club_id: string | null }>()).results ?? []
  const own = [...new Set(reached.flatMap((r) => (r.club_id ? [r.club_id] : [])))]
  if (own.length === 0) return null
  const ownClubs = idList(own)
  type Row = Record<string, string | null>
  const read = async (sql: string, list: Ids) => ({ results: (await db.prepare(sql).bind(list).all<Row>()).results ?? [] })
  const named = (rows: { results: Row[] }, ...columns: string[]) =>
    rows.results.flatMap((r) => columns.flatMap((c) => (r[c] ? [r[c]] : [])))

  // 2. Their teams' poules — and those of any match one of them is in, should
  // it sit in a poule the team has left.
  const [filed, played, asked] = await Promise.all([
    read(`SELECT t.group_id FROM ${LIST} teams t ON t.club_id = ids.value`, ownClubs),
    read(
      `SELECT md.group_id FROM ${LIST} teams t ON t.club_id = ids.value
         JOIN games g ON g.home_team_id = t.id OR g.away_team_id = t.id
         JOIN match_days md ON md.id = g.match_day_id`, ownClubs),
    matchId
      ? read(`SELECT md.group_id FROM ${LIST} games g ON g.id = ids.value JOIN match_days md ON md.id = g.match_day_id`, idList([matchId]))
      : { results: [] },
  ])
  const pouleIds = new Set([filed, played, asked].flatMap((rows) => named(rows, 'group_id')))
  const poules = idList(pouleIds)

  // 3. Everything in them.
  const [groups, matchDays, games, pouleTeams] = await Promise.all([
    viewer.isAdmin ? db.prepare('SELECT * FROM groups').all<Row>() : read(rowsOf('groups'), poules),
    read(rowsOf('match_days', 'group_id'), poules),
    read(rowsUnder('games', 'match_day_id', 'match_days', 'group_id'), poules),
    read(rowsOf('teams', 'group_id'), poules),
  ])
  const matches = idList(named(games, 'id'))
  // Only the teams the poules did not bring: one that left, or a composition
  // naming a team filed elsewhere.
  const brought = new Set(named(pouleTeams, 'id'))
  const otherTeams = [
    ...groups.results.flatMap((g) => (pouleIds.has(g.id!) ? parsed(g.team_ids) : [])),
    ...named(games, 'home_team_id', 'away_team_id'),
  ].filter((id) => !brought.has(id))
  const [answers, lineups, missing] = await Promise.all([
    read(rowsOf('game_availabilities', 'game_id'), matches),
    read(rowsOf('game_selections', 'game_id'), matches),
    otherTeams.length ? read(rowsOf('teams'), idList(otherTeams)) : { results: [] },
  ])
  const teams = {
    results: [...pouleTeams.results, ...missing.results].sort((a, b) => (a.id! < b.id! ? -1 : 1)),
  }

  // 4. Whoever those name, the clubs' own members, and what else those people
  // are: « Autres clubs » on a fiche, and the rule that keeps somebody's
  // address at their other club (#870), both read their other profiles.
  const clubMembers = await read(
    `SELECT u.id, o.id AS other FROM ${LIST} users u ON u.club_id = ids.value LEFT JOIN users o ON o.person_id = u.person_id`,
    ownClubs)
  const members = idList([
    ...named(clubMembers, 'id', 'other'),
    ...reached.map((r) => r.id),
    ...teams.results.flatMap((t) => parsed(t.player_ids)),
    ...named(teams, 'captain_id'),
    ...named(answers, 'player_id'),
    ...lineups.results.flatMap((l) => parsed(l.player_ids)),
  ])
  const users = await read(rowsOf('profiles'), members)
  const clubs = idList([...own, ...named(teams, 'club_id'), ...named(users, 'club_id')])

  const loaded: Record<string, { results: unknown[] }> = {
    groups, match_days: matchDays, games, game_availabilities: answers, game_selections: lineups, teams, profiles: users,
  }
  const ofMembers = (table: string, column = 'player_id'): [string, Ids] => [rowsOf(table, column), members]
  const ofClubs = (table: string, column = 'club_id'): [string, Ids] | null =>
    (viewer.isAdmin ? null : [rowsOf(table, column), clubs])
  const ofOwn = (table: string): [string, Ids] => [rowsOf(table, 'club_id'), ownClubs]
  const under = (parent: string, table: string, column: string): [string, Ids] =>
    [rowsUnder(table, column, parent, 'club_id'), ownClubs]
  const scoped: Record<string, [string, Ids] | null> = {
    clubs: ofClubs('clubs', 'id'),
    club_addresses: ofClubs('club_addresses'),
    club_federations: ofClubs('club_federations'),
    club_channels: ofOwn('club_channels'),
    player_phase_points: ofMembers('player_phase_points'),
    player_season_categories: ofMembers('player_season_categories'),
    player_season_licences: ofMembers('player_season_licences'),
    federation_licences: ofMembers('federation_licences', 'user_id'),
    club_competition_groups: ofOwn('club_competition_groups'),
    member_groups: ofOwn('member_groups'),
    member_group_members: under('member_groups', 'member_group_members', 'group_id'),
    trainings: ofOwn('trainings'),
    training_sessions: under('trainings', 'training_sessions', 'training_id'),
    training_availabilities: under('trainings', 'training_availabilities', 'training_id'),
  }
  const whole = wholeReads(db)
  return {
    partial: true,
    all: async <T>(table: string, order = '') => {
      if (loaded[table]) return loaded[table] as { results: T[] }
      const part = scoped[table]
      if (!part) return whole.all<T>(table, order)
      return db.prepare(`${part[0]}${order}`).bind(part[1]).all<T>()
    },
  }
}
