// @vitest-environment node
// Emptying the preview database before a refresh (#871), against the schema the
// migrations really build and with foreign keys on, as D1 has them.
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..')
const SCHEMA = "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"

function seeded() {
  const db = new DatabaseSync(':memory:')
  for (const file of readdirSync(join(ROOT, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(ROOT, 'migrations', file), 'utf8'))
  }
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(readFileSync(join(ROOT, 'seed.sql'), 'utf8'))
  return db
}

const dropsFor = (results: unknown[]) =>
  execFileSync('python3', [join(ROOT, 'scripts', 'drop-order.py')], {
    input: JSON.stringify([{ results }]),
    encoding: 'utf8',
  })

describe('drop-order.py', () => {
  it('leaves nothing behind, views included', () => {
    const db = seeded()
    const before = db.prepare(SCHEMA).all()
    expect(before.some((r) => r.type === 'view')).toBe(true)
    db.exec(dropsFor(before))
    expect(db.prepare(SCHEMA).all()).toEqual([])
  })

  it('never touches Cloudflare’s own tables', () => {
    const sql = 'CREATE TABLE _cf_KV (key TEXT)'
    expect(dropsFor([{ type: 'table', name: '_cf_KV', sql }])).toBe('')
  })
})
