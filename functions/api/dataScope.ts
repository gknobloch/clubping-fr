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

type Bound = { sql: string; ids: string[] }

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

const IN = 'IN (SELECT value FROM json_each(?))'
const ids = async (db: D1Database, sql: string, ...params: string[]) =>
  ((await db.prepare(sql).bind(...params).all<{ id: string | null }>()).results ?? [])
    .flatMap((r) => (r.id ? [r.id] : []))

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
  const ownClubs = JSON.stringify(own)

  // 2. Their teams' poules — and those of any match one of them is in, should
  // it sit in a poule the team has left.
  const poules = JSON.stringify([...new Set([
    ...await ids(db, `SELECT group_id AS id FROM teams WHERE club_id ${IN}`, ownClubs),
    ...await ids(db,
      `SELECT md.group_id AS id FROM teams t
         JOIN games g ON g.home_team_id = t.id OR g.away_team_id = t.id
         JOIN match_days md ON md.id = g.match_day_id
        WHERE t.club_id ${IN}`, ownClubs),
    ...(matchId
      ? await ids(db, 'SELECT md.group_id AS id FROM games g JOIN match_days md ON md.id = g.match_day_id WHERE g.id = ?', matchId)
      : []),
  ])])

  // 3. Everything in them.
  const rounds = `SELECT id FROM match_days WHERE group_id ${IN}`
  type Row = Record<string, string | null>
  const inPoules = (sql: string) => db.prepare(sql).bind(poules).all<Row>()
  const [groups, matchDays, games] = await Promise.all([
    viewer.isAdmin ? db.prepare('SELECT * FROM groups').all<Row>() : inPoules(`SELECT * FROM groups WHERE id ${IN}`),
    inPoules(`SELECT * FROM match_days WHERE group_id ${IN}`),
    inPoules(`SELECT * FROM games WHERE match_day_id IN (${rounds})`),
  ])
  const read = new Set(parsed(poules))
  const played = JSON.stringify(games.results.map((g) => g.id))
  const ofMatches = (table: string) => db.prepare(`SELECT * FROM ${table} WHERE game_id ${IN}`).bind(played).all<Row>()
  const [answers, lineups, teams] = await Promise.all([
    ofMatches('game_availabilities'),
    ofMatches('game_selections'),
    db.prepare(
      `SELECT * FROM teams WHERE id IN (SELECT id FROM teams WHERE group_id ${IN} UNION SELECT value FROM json_each(?))`,
    ).bind(poules, JSON.stringify([...new Set([
      ...groups.results.flatMap((g) => (read.has(g.id!) ? parsed(g.team_ids) : [])),
      ...games.results.flatMap((g) => [g.home_team_id!, g.away_team_id!]),
    ])])).all<Row>(),
  ])

  // 4. Whoever those name, the clubs' own members, and what else those people
  // are: « Autres clubs » on a fiche, and the rule that keeps somebody's
  // address at their other club (#870), both read their other profiles.
  const members = JSON.stringify(await ids(db,
    `SELECT id FROM users WHERE club_id ${IN}
      UNION SELECT o.id FROM users u JOIN users o ON o.person_id = u.person_id WHERE u.club_id ${IN}
      UNION SELECT id FROM users WHERE id ${IN}`,
    ownClubs, ownClubs, JSON.stringify([...new Set([
      ...reached.map((r) => r.id),
      ...teams.results.flatMap((t) => [...parsed(t.player_ids), ...(t.captain_id ? [t.captain_id] : [])]),
      ...answers.results.flatMap((a) => (a.player_id ? [a.player_id] : [])),
      ...lineups.results.flatMap((l) => parsed(l.player_ids)),
    ])])))
  const users = await db.prepare(`SELECT * FROM profiles WHERE id ${IN}`).bind(members).all<Row>()
  const clubs = JSON.stringify([...new Set([
    ...own,
    ...teams.results.flatMap((t) => (t.club_id ? [t.club_id] : [])),
    ...users.results.flatMap((u) => (u.club_id ? [u.club_id] : [])),
  ])])

  const loaded: Record<string, { results: unknown[] }> = {
    groups, match_days: matchDays, games, game_availabilities: answers, game_selections: lineups, teams, profiles: users,
  }
  const ofMembers = (column = 'player_id'): Bound => ({ sql: `${column} ${IN}`, ids: [members] })
  const ofClubs = (column = 'club_id'): Bound | null => (viewer.isAdmin ? null : { sql: `${column} ${IN}`, ids: [clubs] })
  const ofOwn = (sql = `club_id ${IN}`): Bound => ({ sql, ids: [ownClubs] })
  const filters: Record<string, Bound | null> = {
    clubs: ofClubs('id'),
    club_addresses: ofClubs(),
    club_federations: ofClubs(),
    club_channels: ofOwn(),
    player_phase_points: ofMembers(),
    player_season_categories: ofMembers(),
    player_season_licences: ofMembers(),
    federation_licences: ofMembers('user_id'),
    club_competition_groups: ofOwn(),
    member_groups: ofOwn(),
    member_group_members: ofOwn(`group_id IN (SELECT id FROM member_groups WHERE club_id ${IN})`),
    trainings: ofOwn(),
    training_sessions: ofOwn(`training_id IN (SELECT id FROM trainings WHERE club_id ${IN})`),
    training_availabilities: ofOwn(`training_id IN (SELECT id FROM trainings WHERE club_id ${IN})`),
  }
  const whole = wholeReads(db)
  return {
    partial: true,
    all: async <T>(table: string, order = '') => {
      if (loaded[table]) return loaded[table] as { results: T[] }
      const filter = filters[table]
      if (!filter) return whole.all<T>(table, order)
      return db.prepare(`SELECT * FROM ${table} WHERE ${filter.sql}${order}`).bind(...filter.ids).all<T>()
    },
  }
}
