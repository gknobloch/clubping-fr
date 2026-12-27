// A poule that holds a club's team twice (#852).
//
// A calendar once imported into a division filed in the wrong championship,
// then again into the right one, leaves two rows for each team. The next import
// used to find the first division's and move it into the second's poule: every
// club listed twice in its standings, every match twice in its rounds. A club
// has one team N in a poule, so two rows are always one team: they are made one
// again, with nothing anybody entered lost — answers, line-ups, scores, roster,
// captain.
//
// Idempotent, and nothing for a poule in order, so an import runs it first.

interface TeamRow {
  id: string
  club_id: string
  number: number
  captain_id: string | null
  player_ids: string | null
  color: string | null
  game_location_id: string | null
  default_day: string | null
  default_time: string | null
  whatsapp_link: string | null
}

interface GameRow {
  id: string
  match_day_id: string
  home_team_id: string
  away_team_id: string
  home_score: number | null
  away_score: number | null
  forfeit: string | null
  score_imported: number
  filled: number
}

const parseIds = (json: string | null): string[] => {
  try {
    const ids: unknown = JSON.parse(json ?? '[]')
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** How much a club has set up on a row: the one kept is the one it runs. */
const setUp = (t: TeamRow) => (t.captain_id ? 4 : 0) + (parseIds(t.player_ids).length ? 2 : 0) + (t.game_location_id ? 1 : 0)

/** Makes one of each team doubled in a poule. Returns how many rows went. */
export async function foldDoubledTeams(db: D1Database, groupId: string): Promise<{ teams: number; games: number }> {
  const group = await db.prepare(
    'SELECT g.team_ids, d.phase_id FROM groups g JOIN divisions d ON d.id = g.division_id WHERE g.id = ?',
  ).bind(groupId).first<{ team_ids: string; phase_id: string }>()
  if (!group) return { teams: 0, games: 0 }
  const teams = (await db.prepare(
    `SELECT id, club_id, number, captain_id, player_ids, color, game_location_id, default_day, default_time, whatsapp_link
       FROM teams WHERE phase_id = ?1 AND group_id = ?2`,
  ).bind(group.phase_id, groupId).all<TeamRow>()).results
  const same = new Map<string, TeamRow[]>()
  for (const t of teams) same.set(`${t.club_id}|${t.number}`, [...(same.get(`${t.club_id}|${t.number}`) ?? []), t])
  /** Each row that goes, and the one it becomes. */
  const keptFor = new Map<string, string>()
  const stmts: D1PreparedStatement[] = []
  for (const rows of same.values()) {
    if (rows.length < 2) continue
    const [kept, ...others] = [...rows].sort((a, b) => setUp(b) - setUp(a) || a.id.length - b.id.length || a.id.localeCompare(b.id))
    for (const o of others) keptFor.set(o.id, kept.id)
    const first = (key: 'captain_id' | 'color' | 'game_location_id' | 'default_day' | 'default_time' | 'whatsapp_link') =>
      [kept, ...others].map((t) => t[key]).find((v) => !!v) ?? kept[key]
    stmts.push(db.prepare(
      `UPDATE teams SET captain_id = ?, player_ids = ?, color = ?, game_location_id = ?, default_day = ?, default_time = ?, whatsapp_link = ?
        WHERE id = ?`,
    ).bind(
      first('captain_id'), JSON.stringify([...new Set([kept, ...others].flatMap((t) => parseIds(t.player_ids)))]), first('color'),
      first('game_location_id'), first('default_day'), first('default_time'), first('whatsapp_link'), kept.id,
    ))
  }
  if (!keptFor.size) return { teams: 0, games: 0 }

  const games = (await db.prepare(
    `SELECT g.id, g.match_day_id, g.home_team_id, g.away_team_id, g.home_score, g.away_score, g.forfeit, g.score_imported,
            (SELECT count(*) FROM game_selections s WHERE s.game_id = g.id AND s.player_ids <> '[]')
              + (SELECT count(*) FROM game_availabilities a WHERE a.game_id = g.id) AS filled
       FROM games g JOIN match_days m ON m.id = g.match_day_id WHERE m.group_id = ? ORDER BY g.id`,
  ).bind(groupId).all<GameRow>()).results
  const now = (id: string) => keptFor.get(id) ?? id
  const fixtures = new Map<string, GameRow[]>()
  for (const g of games) {
    const key = [g.match_day_id, ...[now(g.home_team_id), now(g.away_team_id)].sort()].join('|')
    fixtures.set(key, [...(fixtures.get(key) ?? []), g])
  }
  // An empty line-up says nothing, and would keep a real one out below.
  stmts.push(db.prepare(
    `DELETE FROM game_selections WHERE player_ids = '[]' AND game_id IN (
       SELECT g.id FROM games g JOIN match_days m ON m.id = g.match_day_id WHERE m.group_id = ?)`,
  ).bind(groupId))
  for (const [goes, kept] of keptFor) {
    stmts.push(
      db.prepare('UPDATE games SET home_team_id = ? WHERE home_team_id = ?').bind(kept, goes),
      db.prepare('UPDATE games SET away_team_id = ? WHERE away_team_id = ?').bind(kept, goes),
      db.prepare('UPDATE OR IGNORE game_selections SET team_id = ? WHERE team_id = ?').bind(kept, goes),
      db.prepare('DELETE FROM game_selections WHERE team_id = ?').bind(goes),
    )
  }
  let gone = 0
  for (const rows of fixtures.values()) {
    if (rows.length < 2) continue
    const worth = (g: GameRow) => (g.home_score !== null ? 1000 : 0) + g.filled
    const [kept, ...others] = [...rows].sort((a, b) => worth(b) - worth(a))
    for (const o of others) {
      gone++
      stmts.push(
        db.prepare('UPDATE OR IGNORE game_availabilities SET game_id = ? WHERE game_id = ?').bind(kept.id, o.id),
        db.prepare('UPDATE OR IGNORE game_selections SET game_id = ? WHERE game_id = ?').bind(kept.id, o.id),
        db.prepare('DELETE FROM game_availabilities WHERE game_id = ?').bind(o.id),
        db.prepare('DELETE FROM game_selections WHERE game_id = ?').bind(o.id),
        db.prepare('DELETE FROM games WHERE id = ?').bind(o.id),
      )
    }
  }
  const listed = (await db.prepare(
    'SELECT g.id, g.team_ids FROM groups g JOIN divisions d ON d.id = g.division_id WHERE d.phase_id = ?',
  ).bind(group.phase_id).all<{ id: string; team_ids: string }>()).results
  for (const g of listed) {
    const ids = parseIds(g.team_ids)
    if (ids.some((id) => keptFor.has(id))) {
      stmts.push(db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?').bind(JSON.stringify([...new Set(ids.map(now))]), g.id))
    }
  }
  for (const id of keptFor.keys()) stmts.push(db.prepare('DELETE FROM teams WHERE id = ?').bind(id))
  // One batch: a team gone with its matches still pointing at it is worse than two.
  await db.batch(stmts)
  return { teams: keptFor.size, games: gone }
}
