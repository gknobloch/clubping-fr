import { describe, expect, it } from 'vitest'
import { app } from './[[path]]'
import type { UserRow } from './rows'
import { sessionKey } from './auth'

// #482, #604 — the two halves of this feature have different owners, and the
// API is where that is decided rather than in the browser: a general admin says
// which competitions exist and which categories each admits, a club restricts
// one to one of its own groups. The rule itself is pinned down in
// src/lib/competitionEligibility.spec.ts; what these tests check is that the
// routes refuse what they should and write what they promise.

const HOUR = 60 * 60 * 1000
const TOKEN = 'session-token'
const CLUB = 'club-fftt-06680011'
const OTHER = 'club-fftt-06680105'

const member = (over: Partial<UserRow> & Pick<UserRow, 'id'>): UserRow => ({
  email: null, role: 'player', is_player: 1,
  first_name: 'A', last_name: 'B', license_number: '1', phone: '',
  birth_date: null, birth_place: null,
  status: 'active', club_id: CLUB, first_login_at: null, last_seen_at: null,
  notifications_enabled: 1,
  notification_preferences: null,
  ...over,
})

interface CompetitionFixture {
  id: string
  categories: string
}

/** The clubs' member groups (#602) the group route checks ownership against. */
const GROUPS = [
  { id: 'g-seniors', club_id: 'club-fftt-06680011' },
  { id: 'g-theirs', club_id: 'club-fftt-06680105' },
]

/**
 * Enough D1 for the guard (a session, then the viewer), for the player lookup
 * and for the competition lookup, recording every write.
 */
function fakeDb(
  users: UserRow[],
  competitions: CompetitionFixture[],
  viewerId: string | null,
  /** Categories of the active season, by player — they live there now (#482). */
  categories: Record<string, string> = {},
) {
  const writes: { sql: string; params: unknown[] }[] = []
  const db = {
    prepare(sql: string) {
      const bound = (params: unknown[]) => ({
        async first() {
          if (sql.includes('FROM sessions')) {
            // Keyed by the digest, the only form the lookup binds since #410
            // — `sessionKey` so this answers to exactly what the code
            // asks for.
            const key = await sessionKey(TOKEN)
            return viewerId && params.includes(key)
              ? { token: key, user_id: viewerId, expires_at: Date.now() + HOUR }
              : null
          }
          if (sql.includes('FROM profiles WHERE id = ?')) {
            return users.find((u) => u.id === params[0]) ?? null
          }
          if (sql.includes('FROM member_groups WHERE id = ? AND club_id = ?')) {
            return GROUPS.find((g) => g.id === params[0] && g.club_id === params[1]) ?? null
          }
          // A competition names its federation (#643), seeded by 0061.
          if (sql.includes('FROM federations WHERE id = ?')) {
            return ['fftt', 'agr'].includes(params[0] as string) ? { id: params[0] } : null
          }
          if (sql.includes('FROM competitions')) {
            return competitions.find((c) => c.id === params[0]) ?? null
          }
          // The category is read for the season being played (#482).
          if (sql.includes('player_season_categories')) {
            const category = categories[params[0] as string]
            return category ? { category } : null
          }
          return null
        },
        async all() {
          if (sql.includes('FROM profiles WHERE club_id = ?')) {
            return { results: users.filter((u) => u.club_id === params[0]).map((u) => ({ id: u.id })) }
          }
          return { results: [] }
        },
        async run() {
          writes.push({ sql, params })
          return { success: true }
        },
      })
      return {
        bind: (...params: unknown[]) => ({ ...bound(params), __write: { sql, params } }),
        async first() { return null },
        async all() { return { results: [] } },
        async run() { writes.push({ sql, params: [] }); return { success: true } },
      }
    },
    // The licence route writes in one batch (#488); the fake records the bound
    // statements so a test can read what it would have written.
    async batch(stmts: unknown[]) {
      for (const stmt of stmts) {
        const recorded = (stmt as { __write?: { sql: string; params: unknown[] } }).__write
        if (recorded) writes.push(recorded)
      }
      return stmts.map(() => ({ success: true }))
    },
  } as unknown as D1Database
  return { db, writes }
}

/** A request signed in as `viewerId`, or with the local escape hatch. */
const send = (
  db: D1Database,
  path: string,
  method: string,
  body?: unknown,
  env: Record<string, unknown> = {},
) =>
  app.fetch(
    new Request(`http://localhost/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { DB: db, ...env },
  )

const errorOf = async (res: Response) => ((await res.json()) as { error?: string }).error

/** The writes this feature makes — the guard's own last_seen_at refresh is not one. */
const featureWrites = (writes: { sql: string }[]) =>
  writes.filter((w) => /competition/i.test(w.sql))

const generalAdmin = member({ id: 'ga', role: 'general_admin', club_id: null, is_player: 0 })
const clubAdmin = member({ id: 'ca', role: 'club_admin' })
const otherClubAdmin = member({ id: 'ca2', role: 'club_admin', club_id: OTHER })
const cadet = member({ id: 'p-cadet' })
const senior = member({ id: 'p-senior' })
const outsider = member({ id: 'p-outsider', club_id: OTHER })
/** What each of them holds this season. */
const CATEGORIES = { 'p-cadet': 'C1', 'p-senior': 'S', 'p-outsider': 'S' }

const youth: CompetitionFixture = { id: 'comp-jeunes', categories: '["P","B","M","C","J"]' }

describe('competitions are a general admin\'s to create (#482)', () => {
  it('writes the name and the categories', async () => {
    const { db, writes } = fakeDb([generalAdmin], [], 'ga')
    const res = await send(db, '/competitions', 'POST', {
      id: 'comp-1', displayName: 'Championnat jeunes', categories: ['B', 'M', 'C'], sortOrder: 2,
    })
    expect(res.status).toBe(200)
    const write = writes.find((w) => /INSERT INTO competitions/.test(w.sql))!
    // The FFTT's, since the caller named no federation (#643).
    expect(write.params).toEqual(['comp-1', 'Championnat jeunes', '["B","M","C"]', 2, 0, 'fftt'])
  })

  // The lock is gone (#604) and its column dropped (0059): a write naming it
  // would fail with `no such column`.
  it('never names the lock column, whatever the caller sends', async () => {
    const { db, writes } = fakeDb([generalAdmin], [youth], 'ga')
    await send(db, '/competitions', 'POST', { id: 'c', displayName: 'X', isCategoryLocked: true })
    await send(db, '/competitions/comp-jeunes', 'PATCH', { isCategoryLocked: true })
    expect(writes.some((w) => /is_category_locked/.test(w.sql))).toBe(false)
  })

  // The old amendments table is dropped (0059): a statement naming it would
  // fail and take the whole delete batch with it.
  it('takes the clubs\' group links with a deleted competition, not the old amendments', async () => {
    const { db, writes } = fakeDb([generalAdmin], [youth], 'ga')
    await send(db, '/competitions/comp-jeunes', 'DELETE')
    expect(writes.some((w) => /DELETE FROM club_competition_groups WHERE competition_id/.test(w.sql))).toBe(true)
    expect(writes.some((w) => /club_competition_eligibility/.test(w.sql))).toBe(false)
  })

  // The column is read back with jsonParseCategories, which drops what it does
  // not know — but a code that never reaches the column cannot be read at all.
  it('drops a category code that is not one of ours', async () => {
    const { db, writes } = fakeDb([generalAdmin], [], 'ga')
    await send(db, '/competitions', 'POST', {
      id: 'comp-1', displayName: 'X', categories: ['B', 'ZZZ', 42, 'V50'],
    })
    expect(writes.find((w) => /INSERT INTO competitions/.test(w.sql))!.params[2])
      .toBe('["B","V50"]')
  })

  it('refuses a club admin', async () => {
    const { db, writes } = fakeDb([clubAdmin], [], 'ca')
    const res = await send(db, '/competitions', 'POST', { id: 'c', displayName: 'X' })
    expect(res.status).toBe(403)
    expect(await errorOf(res)).toBe('not_allowed')
    expect(featureWrites(writes)).toEqual([])
  })

  it('refuses a club admin the patch and the delete too', async () => {
    const { db } = fakeDb([clubAdmin], [youth], 'ca')
    expect((await send(db, '/competitions/comp-jeunes', 'PATCH', { displayName: 'X' })).status).toBe(403)
    expect((await send(db, '/competitions/comp-jeunes', 'DELETE')).status).toBe(403)
  })
})

describe('a club restricts a competition to one of its groups (#604)', () => {
  const path = `/clubs/${CLUB}/competitions/comp-jeunes/group`

  it('links the competition to the group, replacing any previous one', async () => {
    const { db, writes } = fakeDb([clubAdmin], [youth], 'ca')
    const res = await send(db, path, 'PUT', { groupId: 'g-seniors' })
    expect(res.status).toBe(200)
    const write = writes.find((w) => /INSERT INTO club_competition_groups/.test(w.sql))!
    expect(write.sql).toMatch(/ON CONFLICT \(club_id, competition_id\) DO UPDATE/)
    expect(write.params).toEqual([CLUB, 'comp-jeunes', 'g-seniors'])
  })

  it('lifts the restriction with null', async () => {
    const { db, writes } = fakeDb([clubAdmin], [youth], 'ca')
    expect((await send(db, path, 'PUT', { groupId: null })).status).toBe(200)
    const write = writes.find((w) => /DELETE FROM club_competition_groups/.test(w.sql))!
    expect(write.params).toEqual([CLUB, 'comp-jeunes'])
  })

  it('refuses another club\'s group, and writes nothing', async () => {
    const { db, writes } = fakeDb([clubAdmin], [youth], 'ca')
    const res = await send(db, path, 'PUT', { groupId: 'g-theirs' })
    expect(res.status).toBe(404)
    expect(featureWrites(writes)).toEqual([])
  })

  it('refuses a competition that does not exist', async () => {
    const { db } = fakeDb([clubAdmin], [], 'ca')
    expect((await send(db, path, 'PUT', { groupId: 'g-seniors' })).status).toBe(404)
  })

  it('refuses a body that names no group, not even null', async () => {
    const { db } = fakeDb([clubAdmin], [youth], 'ca')
    expect((await send(db, path, 'PUT', {})).status).toBe(400)
  })

  it('refuses a club admin writing on another club', async () => {
    const { db, writes } = fakeDb([otherClubAdmin], [youth], 'ca2')
    expect((await send(db, path, 'PUT', { groupId: 'g-seniors' })).status).toBe(403)
    expect(featureWrites(writes)).toEqual([])
  })

  it('refuses a plain player', async () => {
    const { db } = fakeDb([cadet], [youth], 'p-cadet')
    expect((await send(db, path, 'PUT', { groupId: 'g-seniors' })).status).toBe(403)
  })

  it('lets a general admin write on any club', async () => {
    const { db, writes } = fakeDb([generalAdmin], [youth], 'ga')
    expect((await send(db, path, 'PUT', { groupId: 'g-seniors' })).status).toBe(200)
    expect(writes.some((w) => /INSERT INTO club_competition_groups/.test(w.sql))).toBe(true)
  })

  // Only a web bundle cached from before #604 still calls it.
  it('answers 410 on the old per-licensee route, and writes nothing', async () => {
    const { db, writes } = fakeDb([clubAdmin, cadet], [youth], 'ca', CATEGORIES)
    const res = await send(db, `/clubs/${CLUB}/competitions/comp-jeunes/eligibility`, 'PUT', {
      playerId: 'p-cadet', effect: 'excluded',
    })
    expect(res.status).toBe(410)
    expect(featureWrites(writes)).toEqual([])
  })
})

// The FFTT competitions import moved to ffttSmartpingImport.test.ts (#853),
// on a migrated D1.

// #482 — the category moved off the licensee and onto (season, player), the
// same shape points took for the phase. These two routes are its only writers
// besides the import, and both are addressed by season.
describe('a category is written against a season (#482)', () => {
  it('upserts a batch, keyed on the season and the player', async () => {
    const { db, writes } = fakeDb([generalAdmin], [], 'ga')
    const res = await send(db, '/player-season-categories/batch', 'POST', {
      updates: [
        { seasonId: '27', playerId: 'p-cadet', category: 'C1' },
        { seasonId: '27', playerId: 'p-senior', category: 'S' },
      ],
    })
    expect(res.status).toBe(200)
    const upserts = writes.filter((w) => /INSERT INTO player_season_categories/.test(w.sql))
    expect(upserts.map((w) => w.params))
      .toEqual([['27', 'p-cadet', 'C1'], ['27', 'p-senior', 'S']])
  })

  it('accepts an empty batch without touching anything', async () => {
    const { db, writes } = fakeDb([generalAdmin], [], 'ga')
    const res = await send(db, '/player-season-categories/batch', 'POST', { updates: [] })
    expect(res.status).toBe(200)
    expect(writes).toEqual([])
  })

  // "We do not know" is the absence of a row, never an empty string: an empty
  // category would read as a code we simply do not recognise.
  it('clears one season\'s category by deleting the row', async () => {
    const { db, writes } = fakeDb([generalAdmin], [], 'ga')
    const res = await send(db, '/player-season-categories/27/p-cadet', 'DELETE')
    expect(res.status).toBe(200)
    const write = writes.find((w) => /DELETE FROM player_season_categories/.test(w.sql))!
    expect(write.params).toEqual(['27', 'p-cadet'])
  })
})

// #488 — which licences the FFTT listed for a season. A replacement, not an
// addition: the set answers "who did the last import list?", so whoever has
// dropped off it drops off here.
describe('the licences a season lists (#488)', () => {
  const route = `/clubs/${CLUB}/seasons/27/licences`

  it('clears the club\'s season before writing what the import listed', async () => {
    const { db, writes } = fakeDb([clubAdmin, cadet, senior], [], 'ca')
    const res = await send(db, route, 'PUT', { playerIds: ['p-cadet', 'p-senior'] })
    expect(res.status).toBe(200)

    const licenceWrites = writes.filter((w) => /player_season_licences/.test(w.sql))
    expect(licenceWrites[0].sql).toMatch(/^DELETE FROM player_season_licences/)
    expect(licenceWrites[0].params).toEqual(['27', CLUB])
    expect(licenceWrites.slice(1).map((w) => w.params))
      .toEqual([['27', 'p-cadet'], ['27', 'p-senior']])
  })

  // An empty list is a real answer — the federation listed nobody — and must
  // still clear what the previous import left behind.
  it('accepts an empty list, which clears the season', async () => {
    const { db, writes } = fakeDb([clubAdmin, cadet], [], 'ca')
    const res = await send(db, route, 'PUT', { playerIds: [] })
    expect(res.status).toBe(200)
    const licenceWrites = writes.filter((w) => /player_season_licences/.test(w.sql))
    expect(licenceWrites).toHaveLength(1)
    expect(licenceWrites[0].sql).toMatch(/^DELETE/)
  })

  it('drops a player who is not of this club, rather than filing them under it', async () => {
    const { db, writes } = fakeDb([clubAdmin, cadet, outsider], [], 'ca')
    await send(db, route, 'PUT', { playerIds: ['p-cadet', 'p-outsider'] })
    const inserts = writes.filter((w) => /INSERT OR IGNORE INTO player_season_licences/.test(w.sql))
    expect(inserts.map((w) => w.params)).toEqual([['27', 'p-cadet']])
  })

  it('refuses a club that is not the admin\'s own', async () => {
    const { db, writes } = fakeDb([otherClubAdmin, cadet], [], 'ca2')
    const res = await send(db, route, 'PUT', { playerIds: ['p-cadet'] })
    expect(res.status).toBe(403)
    expect(writes.filter((w) => /player_season_licences/.test(w.sql))).toEqual([])
  })

  it('refuses a player who is not an admin at all', async () => {
    const { db } = fakeDb([cadet], [], 'p-cadet')
    expect((await send(db, route, 'PUT', { playerIds: [] })).status).toBe(403)
  })

  it('refuses a body that names no list', async () => {
    const { db } = fakeDb([clubAdmin], [], 'ca')
    const res = await send(db, route, 'PUT', {})
    expect(res.status).toBe(400)
    expect(await errorOf(res)).toBe('bad_request')
  })
})
