// @vitest-environment node
// What the preview database takes from production (#909), run as the refresh
// runs it: an export, the script, then a load with foreign keys on.
import { execFileSync, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..')
const TMP = mkdtempSync(join(tmpdir(), 'dev-copy-'))
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

const TABLES = "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
let n = 0

/** Production, as the migrations build it, with `extra` on top of the seed. */
function production(extra = '') {
  const file = join(TMP, `prod-${++n}.db`)
  const db = new DatabaseSync(file)
  for (const f of readdirSync(join(ROOT, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'))
  }
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(readFileSync(join(ROOT, 'seed.sql'), 'utf8'))
  db.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TEXT); INSERT INTO d1_migrations VALUES (1, '0001_initial.sql', '2026-01-01')")
  db.exec(extra)
  return { file, db }
}

/** The dev database that comes out, or why there is none. */
function refresh(extra = '') {
  const { file, db } = production(extra)
  const dump = join(TMP, `dump-${n}.sql`)
  const out = join(TMP, `out-${n}.sql`)
  writeFileSync(dump, execFileSync('python3', ['-c', 'import sqlite3,sys\nfor l in sqlite3.connect(sys.argv[1]).iterdump(): print(l)', file], { encoding: 'utf8', maxBuffer: 1 << 28 }))
  const run = spawnSync('python3', [join(ROOT, 'scripts', 'normalise-d1-export.py'), dump, out, '--dev-copy'], { encoding: 'utf8' })
  if (run.status !== 0) return { prod: db, refused: run.stderr }
  const dev = new DatabaseSync(':memory:')
  dev.exec('PRAGMA foreign_keys = ON')
  dev.exec(readFileSync(out, 'utf8'))
  return { prod: db, dev, sql: readFileSync(out, 'utf8') }
}

const PLANTED = `
  UPDATE people SET email = 'vraie.' || id || '@club-valmont.fr', phone = '06 12 34 56 78', birth_date = '2012-03-04', birth_place = 'Valmont'
   WHERE id = (SELECT min(id) FROM people);
  UPDATE people SET email = NULL, phone = NULL WHERE id = (SELECT max(id) FROM people);
  UPDATE users SET last_seen_at = 1234567, first_login_at = 1234567, last_client_version = '1.13.0';
  UPDATE teams SET whatsapp_link = 'https://chat.whatsapp.com/SecretGroupe';
  UPDATE groups SET note = 'Valmont 1 joue au gymnase. Contact : paul@club-valmont.fr, 03 89 12 34 56';
  DELETE FROM club_channels;
  INSERT INTO club_channels (id, club_id, type, link, display_name) SELECT 'ch-web', min(id), 'website', 'https://club-valmont.fr', 'Le site' FROM clubs;
  INSERT INTO club_channels (id, club_id, type, link, display_name) SELECT 'ch-wa', min(id), 'whatsapp', 'https://chat.whatsapp.com/SecretClub', 'Appeler le 0612345678' FROM clubs;
  INSERT INTO club_channels (id, club_id, type, link) SELECT 'ch-odd', min(id), 'website', 'https://wa.me/33612345678' FROM clubs;
  INSERT INTO trainings (id, club_id, kind, display_name, start_time, notes, calendar_token)
    SELECT 'tr', min(id), 'guided', 'Jeunes', '18:00', 'Prévenir au +33 6 12 34 56 78', 'cle-de-production' FROM clubs;
  INSERT INTO training_sessions VALUES ('tr', '2026-12-01', 1, 'Salle fermée, voir https://chat.whatsapp.com/SecretNote');
  INSERT INTO sessions (token, user_id, created_at, expires_at) SELECT 'jeton-secret', min(id), 0, 1 FROM users;
  INSERT INTO push_tokens (token, user_id, platform, created_at, last_seen_at) SELECT 'ExponentPushToken[secret]', min(id), 'ios', 0, 0 FROM users;
  INSERT INTO club_admin_requests (id, affiliation_number, email, first_name, last_name, phone, created_at)
    VALUES ('rq', '06680901', 'demande@club-valmont.fr', 'Léa', 'Dubois', '0612345678', 0);
  INSERT INTO auth_otp (email, code_hash, expires_at) VALUES ('vraie@club-valmont.fr', 'x', 1);
`

describe('the preview’s copy of production (#909)', () => {
  it('declares every table and column there is', () => {
    // Red on the pull request that adds a column: say in dev_copy.py whether
    // previews get it. Nothing else in the refresh would notice.
    const { dev, refused } = refresh()
    expect(refused).toBeUndefined()
    expect(dev).toBeDefined()
    expect(refresh('ALTER TABLE users ADD COLUMN home_address TEXT').refused).toContain('users.home_address')
    expect(refresh('CREATE TABLE visitors (id TEXT)').refused).toContain('visitors')
  })

  it('keeps clubs, names, licences and results exactly as they are', () => {
    const { prod, dev } = refresh(PLANTED)
    const same = [
      'SELECT * FROM clubs ORDER BY id', 'SELECT * FROM club_addresses ORDER BY id', 'SELECT * FROM club_federations ORDER BY 1, 2',
      'SELECT id, first_name, last_name FROM people ORDER BY id', 'SELECT id, license_number, role, club_id, person_id FROM users ORDER BY id',
      'SELECT * FROM games ORDER BY id', 'SELECT id, player_ids, captain_id FROM teams ORDER BY id', 'SELECT * FROM d1_migrations',
    ]
    for (const sql of same) expect(dev!.prepare(sql).all(), sql).toEqual(prod.prepare(sql).all())
    expect(dev!.prepare('SELECT count(*) AS n FROM people').get()).not.toEqual({ n: 0 })
    // The view reads through, and every table arrives, the emptied ones included.
    expect(dev!.prepare('SELECT count(*) AS n FROM profiles').get()).toEqual(prod.prepare('SELECT count(*) AS n FROM profiles').get())
    expect(dev!.prepare(`${TABLES} ORDER BY 1`).all()).toEqual(prod.prepare(`${TABLES} ORDER BY 1`).all())
  })

  it('writes nothing of what reaches a person, even into the file it loads', () => {
    const { dev, sql } = refresh(PLANTED)
    for (const secret of ['club-valmont.fr,', '@club-valmont.fr', '12 34 56', '12345678', 'Secret', 'secret', 'cle-de-production', '2012-03-04', '1234567']) {
      expect(sql!.includes(secret), secret).toBe(false)
    }
    const one = (q: string) => dev!.prepare(q).get()
    expect(one('SELECT count(*) AS n FROM teams WHERE whatsapp_link IS NOT NULL')).toEqual({ n: 0 })
    expect(one("SELECT note FROM groups LIMIT 1")).toEqual({ note: 'Valmont 1 joue au gymnase. Contact : …, …' })
    expect(one("SELECT note, cancelled FROM training_sessions WHERE training_id = 'tr'")).toEqual({ note: null, cancelled: 1 })
    expect(one("SELECT notes, display_name FROM trainings WHERE id = 'tr'")).toEqual({ notes: null, display_name: 'Jeunes' })
    expect(one("SELECT link, display_name FROM club_channels WHERE id = 'ch-web'")).toEqual({ link: 'https://club-valmont.fr', display_name: 'Le site' })
    for (const id of ['ch-wa', 'ch-odd']) {
      expect(one(`SELECT link FROM club_channels WHERE id = '${id}'`)?.link).toContain('example.invalid')
    }
  })

  it('gives an address nobody can guess, and none to who has none', () => {
    const { dev } = refresh(PLANTED)
    const people = dev!.prepare('SELECT id, email, phone FROM people ORDER BY id').all()
    expect(people[0].email).toMatch(/^membre-[0-9a-f]{12}@example\.invalid$/)
    expect(people[0].phone).toMatch(/^063998\d{4}$/)
    expect(people.at(-1)).toMatchObject({ email: null, phone: null })
    const emails = people.map((p) => p.email).filter(Boolean)
    expect(new Set(emails).size).toBe(emails.length)
  })

  it('refuses rather than load an address found where none was expected', () => {
    // Two columns nobody thinks of as holding one.
    expect(refresh("UPDATE clubs SET display_name = 'Valmont paul@club-valmont.fr' WHERE id = (SELECT min(id) FROM clubs)").refused)
      .toMatch(/still reads as personal data: clubs\.display_name/)
    const { refused } = refresh("UPDATE club_addresses SET label = 'Clés : 06.12.34.56.78'")
    expect(refused).toMatch(/club_addresses\.label/)
    // It names the column, never the value: the terminal keeps what it prints.
    expect(refused).not.toContain('06.12')
  })
})
