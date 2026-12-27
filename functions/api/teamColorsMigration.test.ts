// @vitest-environment node
//
// 0085 (#852), on a migrated SQLite: a club's team N wears one colour from one
// phase to the next, as it did before an import gave phase 2 its own.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { migratedD1 } from './migratedD1.testkit'

it('gives a later phase’s team the colour it wore in the first one', () => {
  const d1 = migratedD1()
  d1.exec(`INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ('c', '1', 'Club', 0), ('o', '2', 'Autre', 0)`)
  d1.exec("INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active')")
  d1.exec(`INSERT INTO phases (id, season_id, name, display_name, status, federation_id) VALUES
    ('a1', '27', 'Phase 1', 'P1', 'active', 'agr'), ('a2', '27', 'Phase 2', 'P2', 'upcoming', 'agr'), ('f1', '27', 'Phase 1', 'P1', 'active', 'fftt')`)
  d1.exec(`INSERT INTO competitions (id, display_name, federation_id) VALUES ('men', 'Adultes', 'agr'), ('youth', 'Jeunes', 'agr')`)
  d1.exec(`INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, competition_id) VALUES
    ('d1', 'a1', 'Honneur', 1, 4, 0, 'men'), ('d2', 'a2', 'Honneur', 1, 4, 0, 'men'), ('y2', 'a2', 'Cadets', 2, 3, 0, 'youth'), ('df', 'f1', 'GE 1', 1, 4, 0, NULL)`)
  d1.exec(`INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES
    ('g1', 'd1', 1, '[]', 0), ('g2', 'd2', 1, '[]', 0), ('gy', 'y2', 1, '[]', 0), ('gf', 'df', 1, '[]', 0)`)
  const team = (id: string, club: string, phase: string, number: number, group: string, color: string | null) =>
    d1.exec(`INSERT INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, color, is_archived)
      VALUES (?, ?, ?, ?, ?, '', '', '', '', '[]', ?, 0)`, id, club, phase, number, group, color)
  team('one', 'c', 'a1', 1, 'g1', '#red'); team('one-back', 'c', 'a2', 1, 'g2', '#blue')
  team('two', 'c', 'a1', 2, 'g1', null); team('two-back', 'c', 'a2', 2, 'g2', '#green')
  team('youth', 'c', 'a2', 1, 'gy', '#pink'); team('fftt', 'c', 'f1', 1, 'gf', '#grey'); team('other', 'o', 'a2', 1, 'g2', '#teal')
  const sql = readFileSync(join(__dirname, '../../migrations/0085_team_colors_across_phases.sql'), 'utf8')
    .split('\n').filter((l) => !l.startsWith('--')).join('\n')
  for (let i = 0; i < 2; i++) {
    for (const statement of sql.split(';').filter((x) => x.trim())) d1.exec(statement)
    expect(Object.fromEntries(d1.rows<{ id: string; color: string }>('SELECT id, color FROM teams').map((t) => [t.id, t.color]))).toEqual({
      one: '#red', 'one-back': '#red', two: '#green', 'two-back': '#green', youth: '#pink', fftt: '#grey', other: '#teal',
    })
  }
})
