// The local D1 of wrangler, for the one thing `node:sqlite` cannot say: how
// many rows a statement is BILLED (`meta.rows_read`, #905). A plan without a
// SCAN is not the answer — `IN (SELECT value FROM json_each(?))` has none, and
// still pays for its list twice.
//
// Slower to start than `migratedD1` (a second or two), so only the tests about
// cost use it. Their world is written with `migratedD1`, then copied here.
import { createRequire } from 'node:module'
import type { migratedD1 } from './migratedD1.testkit'

// Required, not imported: wrangler's own types pull in a second copy of the
// worker's, which does not compile beside the one this project uses.
const { getPlatformProxy } = createRequire(import.meta.url)('wrangler') as {
  getPlatformProxy: (options: { persist: boolean }) => Promise<{ env: { DB: D1Database }; dispose: () => Promise<void> }>
}

const CHUNK = 500

export async function billedD1(source: ReturnType<typeof migratedD1>) {
  const proxy = await getPlatformProxy({ persist: false })
  const d1 = proxy.env.DB

  const schema = source.rows<{ type: string; name: string; sql: string }>(
    `SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
      ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END`)
  const copies = schema.filter((s) => s.type === 'table').flatMap(({ name }) => {
    const rows = source.rows<Record<string, unknown>>(`SELECT * FROM "${name}"`)
    const columns = Object.keys(rows[0] ?? {})
    const values = columns.map((c) => `json_extract(value, '$."${c}"')`).join(', ')
    const chunks = Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) => rows.slice(i * CHUNK, (i + 1) * CHUNK))
    return chunks.map((chunk) => d1.prepare(
      `INSERT INTO "${name}" (${columns.map((c) => `"${c}"`).join(', ')}) SELECT ${values} FROM json_each(?)`,
    ).bind(JSON.stringify(chunk)))
  })
  await d1.batch([
    d1.prepare('PRAGMA defer_foreign_keys = ON'),
    ...schema.map((s) => d1.prepare(s.sql)),
    ...copies,
  ])

  let read = 0
  const billed = (st: D1PreparedStatement): D1PreparedStatement => {
    const all = async <T>() => {
      const r = await st.all<T>()
      read += r.meta.rows_read
      return r
    }
    return {
      bind: (...params: unknown[]) => billed(st.bind(...params)),
      all,
      run: all,
      first: async <T>() => (await all<T>()).results[0] ?? null,
    } as unknown as D1PreparedStatement
  }
  return {
    db: { prepare: (sql: string) => billed(d1.prepare(sql)) } as unknown as D1Database,
    /** What D1 billed for `work`, in rows read. */
    async rowsRead(work: () => Promise<unknown>): Promise<number> {
      read = 0
      await work()
      return read
    },
    dispose: () => proxy.dispose(),
  }
}
