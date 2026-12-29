// @vitest-environment node
import { describe, it, expect } from 'vitest'
// @ts-expect-error — plain ESM script, no type declarations by design
import {
  shiftDate,
  nextSaturday,
  journeeDates,
  isDemoId,
  assertDemoOnly,
  DEMO_USER,
  DEMO_AVAILABILITY,
  DEMO_PROFILE,
  DEMO_IDENTITY,
  DEMO_LAST_SEEN,
  KICK_OFF,
  KICK_OFF_DAY,
  DEMO_LINEUP,
  DEMO_PLAYED_LINEUPS,
  PLAYED_JOURNEES,
  UPCOMING_JOURNEE,
  JOURNEES,
  DEMO_POULES,
  demoFixtures,
  demoLineupsAndAnswers,
  demoStatements,
  ACTIVE_PHASE_SQL,
  DEMO_POINTS,
  DEMO_TEAM,
  DEMO_CLUBS,
  PHASE_AVAILABILITY,
  LENT,
  TEAM2_LINEUPS,
  DEMO_ADDRESSES,
  DEMO_TRAININGS,
  guidedDates,
  CANCELLED_SESSION,
  GUIDED_ANSWERS,
  GUIDED_SESSIONS,
  localToday,
  wranglerAuthHint,
} from './demo-data.mjs'
import { normalizeCategory } from '../src/lib/playerCategories'
import { poolStandings } from '../src/lib/poolStandings'
import { migratedD1 } from '../functions/api/migratedD1.testkit'
import { readFileSync } from 'node:fs'
import path from 'node:path'

// ---------------------------------------------------------------------------
// The demo club's calendar (#520)
//
// The dates are not the subject — the OFFSETS are. A calendar written with
// fixed dates goes stale by definition, which is how the demo club ended up
// with a journée on 18 May 2030: somebody needed "prochaines journées" to
// stop emptying.
//
// The guard is tested harder than anything else here, because this script
// writes to production and the club next door is real.
// ---------------------------------------------------------------------------

describe('shiftDate', () => {
  it('moves forward and back in whole days', () => {
    expect(shiftDate('2026-09-13', 7)).toBe('2026-09-20')
    expect(shiftDate('2026-09-13', -14)).toBe('2026-08-30')
  })

  it('crosses a month and a DST boundary without losing a day', () => {
    expect(shiftDate('2026-10-31', 1)).toBe('2026-11-01')
    // Europe/Paris falls back on 25 October 2026.
    expect(shiftDate('2026-10-24', 2)).toBe('2026-10-26')
  })
})

describe('nextSaturday', () => {
  it.each([
    ['2026-09-13', '2026-09-19'], // a Sunday → six days out
    ['2026-09-18', '2026-09-19'], // a Friday → tomorrow
  ])('from %s lands on %s', (today, expected) => {
    expect(nextSaturday(today)).toBe(expected)
    expect(new Date(`${expected}T00:00:00Z`).getUTCDay()).toBe(6)
  })

  it('run on a Saturday, anchors the NEXT one', () => {
    // Otherwise the script would call today's match "still to come", and the
    // Accueil screen would advertise a fixture being played that afternoon.
    expect(nextSaturday('2026-09-19')).toBe('2026-09-26')
  })
})

describe('journeeDates', () => {
  const today = '2026-09-13'
  const dates = journeeDates(today)

  it('puts the journées played behind today and the rest of the phase ahead', () => {
    for (let n = 1; n <= JOURNEES; n++) expect(dates[n] < today).toBe(PLAYED_JOURNEES.includes(n))
  })

  it('dates every journée of the phase — the planning reads all of them (#634)', () => {
    expect(Object.keys(dates)).toHaveLength(JOURNEES)
  })

  it('puts the coming journée inside the week — the whole point', () => {
    // The Accueil hero card, the availability prompts and the line-up all
    // hang off a match being close.
    const days = (Date.parse(`${dates[UPCOMING_JOURNEE]}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000
    expect(days).toBeGreaterThan(0)
    expect(days).toBeLessThanOrEqual(7)
  })

  it('leaves a fortnight between journées', () => {
    for (let n = 1; n < JOURNEES; n++) expect(shiftDate(dates[n], 14)).toBe(dates[n + 1])
  })

  it('never produces the same calendar twice from different days', () => {
    expect(journeeDates('2026-09-13')[1]).not.toBe(journeeDates('2026-09-20')[1])
  })
})

describe('the production guard', () => {
  it('accepts the demo club and the review account', () => {
    expect(isDemoId('demo-team-1')).toBe(true)
    expect(isDemoId('demo-md-1-2')).toBe(true)
    expect(isDemoId(DEMO_USER)).toBe(true)
  })

  it('rejects a real club, whose members play actual matches', () => {
    expect(isDemoId('team-06680011-27-1-5')).toBe(false)
    expect(isDemoId('club-fftt-06680011')).toBe(false)
    expect(isDemoId('p2-player-24')).toBe(false)
  })

  it('is not fooled by a name that merely contains "demo"', () => {
    expect(isDemoId('club-demo-fftt-1234')).toBe(false)
    expect(isDemoId('user-demo-someone-else')).toBe(false)
  })

  it('throws, naming what it refused', () => {
    expect(() => assertDemoOnly(['demo-team-1', 'team-06680011-27-1-5'])).toThrow(
      'team-06680011-27-1-5',
    )
  })

  it('passes a set that is entirely the demo club', () => {
    expect(() => assertDemoOnly(['demo-team-1', 'demo-g-1-2', DEMO_USER])).not.toThrow()
  })
})

describe('the squad’s answers for the coming match', () => {
  const statuses = Object.values(DEMO_AVAILABILITY) as string[]
  const count = (s: string) => statuses.filter((v) => v === s).length

  it('shows all three states at once', () => {
    // An empty panel — "0 disponibles · 6 sans réponse" — is what the screen
    // looks like when nobody uses the feature. A spread is the only way the
    // three states, and the count a captain reads, appear at all.
    expect(count('available')).toBe(3)
    expect(count('maybe')).toBe(1)
    expect(count('unavailable')).toBe(1)
  })

  it('leaves somebody silent, which is a state and not a value', () => {
    // "Sans réponse" is the ABSENCE of a row. The squad is six; five answer.
    expect(Object.keys(DEMO_AVAILABILITY)).toHaveLength(5)
  })

  it('has the captain answer for himself', () => {
    // Otherwise "Ma disponibilité" is blank on the first screen anyone sees.
    expect(DEMO_AVAILABILITY[DEMO_USER]).toBe('available')
  })

  it('names only demo rows', () => {
    expect(() => assertDemoOnly(Object.keys(DEMO_AVAILABILITY))).not.toThrow()
  })

  it('uses only statuses the app understands', () => {
    for (const s of statuses) expect(['available', 'maybe', 'unavailable']).toContain(s)
  })
})

describe('what Camille Durand’s fiche shows', () => {
  const entries = Object.entries(
    DEMO_PROFILE as Record<string, { category: string; phone: string }>,
  )

  it('names only demo rows', () => {
    expect(() => assertDemoOnly(entries.map(([id]) => id))).not.toThrow()
  })

  it('uses a category the app can read back', () => {
    // Stored verbatim and normalised on read (#482): a code nothing recognises
    // normalises to undefined, and the fiche prints nothing at all — which is
    // exactly the empty screen this is here to avoid.
    for (const [, { category }] of entries) {
      expect(normalizeCategory(category)).toBe(category)
    }
  })

  it('uses a phone number nobody can answer', () => {
    // ARCEP reserves 07 99 98 xx xx for fiction, the way +1 555-0100 is
    // reserved. This one goes on a public store listing, so "looks invented"
    // is not enough — it has to be unallocated.
    for (const [, { phone }] of entries) {
      expect(phone.replace(/\D/g, '')).toMatch(/^3379998\d{4}$/)
    }
  })
})

describe('the review account’s own line', () => {
  it('carries a classement, like every one of its team-mates', () => {
    // The ten demo players run 905 to 1520; a blank here is the one gap on the
    // Accueil card and at the head of the squad it captains.
    const points = Number(DEMO_IDENTITY.points)
    expect(points).toBeGreaterThan(900)
    expect(points).toBeLessThan(1600)
  })

  it('states it as text, which is what the column holds', () => {
    // FFTT sends a string and nothing here does arithmetic on it; a number
    // would be coerced on the way in and read back differently.
    expect(typeof DEMO_IDENTITY.points).toBe('string')
  })
})

describe('the club looks alive', () => {
  const days = Object.values(DEMO_LAST_SEEN) as number[]

  it('gives every member a visit', () => {
    // The absence of one renders as "Jamais connecté", and eleven of those
    // down the Joueurs list advertise a club that does not use the app.
    expect(Object.keys(DEMO_LAST_SEEN).length).toBeGreaterThanOrEqual(11)
    expect(days.every((d) => Number.isInteger(d) && d >= 0)).toBe(true)
  })

  it('keeps them inside the relative-wording window', () => {
    // Past 28 days src/lib/lastSeen.ts prints a bare date, which reads as a
    // record rather than as activity.
    expect(Math.max(...days)).toBeLessThan(28)
  })

  it('spreads them, rather than stamping one day on everybody', () => {
    expect(new Set(days).size).toBeGreaterThan(3)
    expect(Math.min(...days)).toBe(0)
  })

  it('names only demo rows', () => {
    expect(() => assertDemoOnly(Object.keys(DEMO_LAST_SEEN))).not.toThrow()
  })
})

describe('the declared slot and the fixtures agree', () => {
  it('states the same hour the games carry', () => {
    // The team screen prints the team's DECLARED slot under « Calendrier »;
    // the fixtures under it carry the game's own time. Setting only the games
    // left that card saying 17h00 over a match at 16h00.
    expect(KICK_OFF).toBe('16h00')
    expect(KICK_OFF_DAY).toBe('Samedi')
  })
})

// ---------------------------------------------------------------------------
// The journées already played (#598, #893)
//
// Left undeclared, the first one drifted: seed-demo.sql puts four players on it
// and production held five, so the journées matrix — one of the eight store
// screenshots — printed « Résumé — Compo 5/4 » in red onto both listings.
// That is the impossible line-up #583 added the row to catch, illustrating
// the feature by failing it. The size is the defect, so the size is pinned.
// ---------------------------------------------------------------------------

describe('the journées already played', () => {
  const lineups = DEMO_PLAYED_LINEUPS as Record<number, string[]>

  it('are three, right before the one being composed', () => {
    expect(PLAYED_JOURNEES).toEqual([1, 2, 3])
    expect(UPCOMING_JOURNEE).toBe(4)
  })

  it('field exactly what the division asks for, nobody twice', () => {
    for (const lineup of Object.values(lineups)) {
      expect(lineup).toHaveLength(4)
      expect(new Set(lineup).size).toBe(4)
    }
  })

  it('keep Camille Durand, whose brûlage needs two matches', () => {
    // Her badge is the subject of screenshot 07.
    const played = Object.values(lineups).filter((l) => l.includes('demo-player-2'))
    expect(played.length).toBeGreaterThanOrEqual(2)
    expect(DEMO_LINEUP).toContain('demo-player-2')
  })

  it('keep the review account, a captain who plays the matches he captains', () => {
    for (const lineup of Object.values(lineups)) expect(lineup).toContain(DEMO_USER)
  })
})

// ---------------------------------------------------------------------------
// The whole phase (#634)
//
// The planning de la phase reads every journée of one team's phase, so the
// demo phase grew from three journées to a poule's full seven (#893) — and the
// fixtures are derived here, since a calendar that is only ever updated can
// never grow. Team 1's first three keep the rows, and the opponents, the
// database already held.
// ---------------------------------------------------------------------------

type Fixture = {
  poule: string; number: number; own: boolean; gameId: string; matchDayId: string
  groupId: string; homeTeamId: string; awayTeamId: string; score: [number, number] | null
}
type Poule = {
  key: string; groupId: string; teamId: string
  opponents: { id: string; clubId: string; number: number }[]
}
const teamIds = (p: Poule) => [p.teamId, ...p.opponents.map((o) => o.id)]

describe('demoFixtures', () => {
  const fixtures = demoFixtures() as Fixture[]
  const poules = DEMO_POULES as Poule[]

  it('keeps team 1’s first journées as the database already held them', () => {
    const g = (id: string) => fixtures.find((f) => f.gameId === id)
    expect(g('demo-g-1-1')).toMatchObject({ homeTeamId: 'demo-team-1', awayTeamId: 'demo-opp-a1' })
    expect(g('demo-g-1-2')).toMatchObject({ homeTeamId: 'demo-opp-b1', awayTeamId: 'demo-team-1' })
    expect(g('demo-g-1-3')).toMatchObject({ homeTeamId: 'demo-team-1', awayTeamId: 'demo-opp-c1' })
  })

  it('has the coming match away — which is why the opponents need a hall', () => {
    const coming = fixtures.find((f) => f.own && f.poule === '1' && f.number === UPCOMING_JOURNEE)
    expect(coming).toMatchObject({ homeTeamId: 'demo-opp-d1', awayTeamId: 'demo-team-1' })
  })

  it('is a poule of eight over seven journées, every pair once (#893)', () => {
    for (const p of poules) {
      const all = teamIds(p)
      expect(all).toHaveLength(8)
      const pairs = fixtures.filter((f) => f.poule === p.key)
        .map((f) => [f.homeTeamId, f.awayTeamId].sort().join('|'))
      const expected = all.flatMap((x) => all.filter((y) => x < y).map((y) => `${x}|${y}`))
      expect(pairs.sort()).toEqual(expected.sort())
    }
  })

  it('mixes clubs and team numbers the way real poules do', () => {
    const [one, two] = poules.map((p) => new Map(p.opponents.map((o) => [o.clubId, o.number])))
    expect(new Set(one.values())).toEqual(new Set([1, 2, 3]))
    const both = [...one.keys()].filter((club) => two.has(club))
    expect(both).toHaveLength(4)
    // A club's lower team is in the lower division.
    for (const club of both) expect(two.get(club)).toBeGreaterThan(one.get(club)!)
    // Only the demo club is called « Démo ».
    expect(DEMO_CLUBS.filter((c: { name: string }) => c.name.includes('Démo'))).toHaveLength(1)
  })

  it('has every team of a poule play once a journée', () => {
    for (const p of poules) {
      for (let n = 1; n <= JOURNEES; n++) {
        const sides = fixtures.filter((f) => f.poule === p.key && f.number === n)
          .flatMap((f) => [f.homeTeamId, f.awayTeamId])
        expect([...sides].sort()).toEqual(teamIds(p).sort())
      }
    }
  })

  it('has a score for every match played, of the fourteen parties four players make, and none to come', () => {
    for (const f of fixtures) {
      if (!PLAYED_JOURNEES.includes(f.number)) expect(f.score).toBeNull()
      else expect(f.score![0] + f.score![1]).toBe(14)
    }
  })

  it('files each game under its own journée, and names only demo rows', () => {
    expect(new Set(fixtures.map((f) => f.gameId)).size).toBe(fixtures.length)
    for (const f of fixtures) {
      expect(f.matchDayId).toBe(`demo-md-${f.poule}-${f.number}`)
      expect(() => assertDemoOnly([f.gameId, f.matchDayId, f.groupId, f.homeTeamId, f.awayTeamId])).not.toThrow()
    }
  })
})

describe('the squad’s answers across the phase', () => {
  const answers = PHASE_AVAILABILITY as Record<number, Record<string, string>>
  const later = Object.keys(answers).map(Number).filter((n) => n > UPCOMING_JOURNEE)

  it('covers every journée still to come', () => {
    for (let n = UPCOMING_JOURNEE + 1; n <= JOURNEES; n++) expect(answers[n]).toBeDefined()
  })

  it('thins out the further away a journée is, as a real squad does', () => {
    const counts = later.map((n) => Object.keys(answers[n]).length)
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeLessThanOrEqual(counts[i - 1])
    // …and never empties: a blank column reads as a feature nobody uses.
    expect(Math.min(...counts)).toBeGreaterThan(0)
  })

  it('has the captain answer for every journée of his own phase', () => {
    for (const n of later) expect(answers[n][DEMO_USER]).toBe('available')
  })

  it('leaves no played match with a « sans réponse »', () => {
    for (const n of PLAYED_JOURNEES) {
      const given = new Set([...DEMO_PLAYED_LINEUPS[n], ...Object.keys(answers[n] ?? {})])
      // The squad is the six DEMO_AVAILABILITY speaks for, plus the silent one.
      expect(given.size).toBe(Object.keys(DEMO_AVAILABILITY).length + 1)
    }
  })

  it('names only demo rows and statuses the app knows', () => {
    for (const a of Object.values(answers)) {
      expect(() => assertDemoOnly(Object.keys(a))).not.toThrow()
      for (const s of Object.values(a)) expect(['available', 'maybe', 'unavailable']).toContain(s)
    }
  })
})

describe('the player lent to team 2', () => {
  const lent = LENT.lineup[0]

  it('is a full line-up for the division', () => {
    expect(LENT.lineup).toHaveLength(4)
    expect(new Set(LENT.lineup).size).toBe(4)
  })

  it('lends somebody who said yes, so the hatching has a oui under it', () => {
    expect((PHASE_AVAILABILITY as Record<number, Record<string, string>>)[LENT.journee][lent]).toBe('available')
  })

  it('lends somebody team 1 has not fielded, whom the brûlage lets come down', () => {
    expect(DEMO_LINEUP).not.toContain(lent)
    expect(Object.values(DEMO_PLAYED_LINEUPS).flat()).not.toContain(lent)
  })

  it('happens on a journée still to come', () => {
    expect(LENT.journee).toBeGreaterThan(UPCOMING_JOURNEE)
  })

  it('replaces somebody who said no, and never fields him (#636)', () => {
    // The first version named Hugo Girard, whose answer for that match was
    // « non »: a refusal printed inside a composition.
    expect(LENT.lineup).not.toContain(LENT.absent)
    expect(Object.values(TEAM2_LINEUPS).flat()).toContain(LENT.absent) // one of team 2's own
  })

  it('names only demo rows', () => {
    expect(() => assertDemoOnly([...LENT.lineup, LENT.absent, LENT.teamId])).not.toThrow()
  })
})

describe('team 2’s own line-ups (#636, #893)', () => {
  const lineups = TEAM2_LINEUPS as Record<number, string[]>

  it('cover the journées played and the coming one, or « À faire » asks for it on screen 01', () => {
    expect(Object.keys(lineups).map(Number)).toEqual([...PLAYED_JOURNEES, UPCOMING_JOURNEE])
  })

  it('field what its division asks for — « Compo 3/4 » was the bug', () => {
    for (const lineup of Object.values(lineups)) {
      expect(lineup).toHaveLength(4)
      expect(new Set(lineup).size).toBe(4)
    }
  })

  it('never share a player with team 1 on one journée', () => {
    const team1 = { ...(DEMO_PLAYED_LINEUPS as Record<number, string[]>), [UPCOMING_JOURNEE]: DEMO_LINEUP as string[] }
    for (const [n, lineup] of Object.entries(lineups)) {
      for (const id of lineup) expect(team1[Number(n)]).not.toContain(id)
    }
  })
})

// ---------------------------------------------------------------------------
// The statements, against the real schema (#893)
//
// They had only ever run on production, so a column renamed under them was
// found there. Here they run on every migration, over seed-demo.sql — twice,
// since re-running must change nothing — and the app's own code reads the
// result back: what the classement prints is what screenshot 11 shows.
// ---------------------------------------------------------------------------

describe('demoStatements, on a migrated database', () => {
  const today = '2026-12-29'
  const { exec, rows, script } = migratedD1()
  script(`INSERT INTO seasons (id, display_name, status) VALUES ('27', '2026/2027', 'active');
    INSERT INTO phases (id, season_id, name, display_name, status) VALUES ('phase-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active')`)
  const activePhase = () => all(ACTIVE_PHASE_SQL)[0].id as string
  script(readFileSync(path.join(__dirname, '../seed-demo.sql'), 'utf8'))
  type Row = Record<string, string | number | null>
  const all = (sql: string) => rows(sql) as Row[]
  // Not one of the script's: it must stay where it is.
  script(`INSERT INTO teams (id, club_id, phase_id, number, group_id) VALUES ('team-real', 'demo-club', 'phase-27-1', 9, 'grp-real')`)
  const roster = () => JSON.parse(all(`SELECT player_ids FROM teams WHERE id = '${DEMO_TEAM}'`)[0].player_ids as string)
  const run = () => {
    for (const sql of demoStatements({ today, phaseId: activePhase(), seasonId: '27', roster: roster() })) exec(sql)
  }
  const tables = ['clubs', 'teams', 'match_days', 'games', 'game_availabilities', 'game_selections', 'trainings', 'training_sessions', 'club_addresses']
  const counts = () => tables.map((t) => all(`SELECT COUNT(*) AS n FROM ${t}`)[0].n)
  run()
  const first = counts()
  // A result, a forfeit and a line-up tried out by hand on a match to come,
  // the name the club had until #893, and the next phase, opened since — with
  // the AGR's own active one beside it.
  script(`UPDATE phases SET status = 'archived' WHERE id = 'phase-27-1';
    INSERT INTO phases (id, season_id, name, display_name, status, federation_id) VALUES
      ('phase-agr-27-1', '27', 'Phase 1', '2026/2027 Phase 1', 'active', 'agr'),
      ('phase-27-2', '27', 'Phase 2', '2026/2027 Phase 2', 'active', 'fftt');
    UPDATE games SET home_score = 14, away_score = 0, forfeit = 'away' WHERE id = 'demo-g-1-6';
    INSERT INTO game_selections (game_id, team_id, player_ids) VALUES ('demo-g-1-6', 'demo-team-1', '["demo-player-1"]');
    UPDATE clubs SET display_name = 'Club Démo Pongiste' WHERE id = 'demo-club'`)
  run()

  const standings = (groupId: string) => {
    const games = all('SELECT * FROM games').map((g) => ({
      id: g.id, matchDayId: g.match_day_id, homeTeamId: g.home_team_id, awayTeamId: g.away_team_id, date: g.date,
      homeScore: g.home_score ?? undefined, awayScore: g.away_score ?? undefined,
    }))
    const matchDays = all('SELECT * FROM match_days').map((m) => ({ id: m.id, groupId: m.group_id, date: m.date }))
    const groups = all('SELECT * FROM groups').map((g) => ({ id: g.id, teamIds: JSON.parse(g.team_ids as string) }))
    return poolStandings(groupId, { games, matchDays, groups } as never, today)
  }

  it('can be run again, and clears what was tried out by hand', () => {
    expect(counts()).toEqual(first)
    expect(all("SELECT home_score, away_score, forfeit FROM games WHERE id = 'demo-g-1-6'")[0])
      .toEqual({ home_score: null, away_score: null, forfeit: null })
    expect(all("SELECT * FROM game_selections WHERE game_id = 'demo-g-1-6'")).toEqual([])
  })

  it('grows both poules to eight teams, each with its club, and renames ours', () => {
    expect(all('SELECT id, display_name AS name FROM clubs ORDER BY id'))
      .toEqual(DEMO_CLUBS.map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })))
    for (const p of DEMO_POULES as Poule[]) {
      const group = all(`SELECT team_ids FROM groups WHERE id = '${p.groupId}'`)[0]
      expect(JSON.parse(group.team_ids as string)).toEqual(teamIds(p))
      const teams = all(`SELECT id, club_id AS clubId, number FROM teams
        WHERE group_id = '${p.groupId}' AND phase_id = 'phase-27-2' AND id <> '${p.teamId}'`)
      expect(teams.sort((x, y) => String(x.id).localeCompare(String(y.id))))
        .toEqual([...p.opponents].sort((x, y) => x.id.localeCompare(y.id)))
    }
    expect(all('SELECT id FROM teams WHERE club_id NOT IN (SELECT id FROM clubs)')).toEqual([])
  })

  it('follows the FFTT into its next phase, classements included', () => {
    // Left in the old one, the review account had no team « cette phase », and
    // an empty Accueil: what stopped the capture of 1.13.0.
    expect(activePhase()).toBe('phase-27-2')
    expect(all("SELECT DISTINCT phase_id FROM divisions WHERE id LIKE 'demo-%'")).toEqual([{ phase_id: 'phase-27-2' }])
    expect(all("SELECT DISTINCT phase_id FROM teams WHERE id LIKE 'demo-%'")).toEqual([{ phase_id: 'phase-27-2' }])
    expect(all("SELECT phase_id FROM teams WHERE id = 'team-real'")).toEqual([{ phase_id: 'phase-27-1' }])
    const points = all("SELECT player_id, points FROM player_phase_points WHERE phase_id = 'phase-27-2'")
    expect(Object.fromEntries(points.map((p) => [p.player_id, p.points]))).toEqual(DEMO_POINTS)
    const squads = all("SELECT player_ids FROM teams WHERE id IN ('demo-team-1', 'demo-team-2')")
      .flatMap((t) => JSON.parse(t.player_ids as string) as string[])
    expect(squads.filter((id) => !(id in DEMO_POINTS))).toEqual([])
  })

  it('gives classements with nothing missing and no rank shared', () => {
    const [one, two] = ['demo-grp-1', 'demo-grp-2'].map(standings)
    for (const t of [one, two]) {
      expect(t.missing).toBe(0)
      expect(t.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
      expect(t.rows.every((r) => r.played === PLAYED_JOURNEES.length)).toBe(true)
    }
    expect(one.rows[0].teamId).toBe('demo-team-1')
    expect(two.rows[3].teamId).toBe('demo-team-2')
    // The coming match is the first against the second.
    expect(one.rows[1].teamId).toBe('demo-opp-d1')
  })

  it('writes every line-up and answer once, for demo rows only', () => {
    const { lineups, answers } = demoLineupsAndAnswers() as {
      lineups: { gameId: string; teamId: string; playerIds: string[] }[]
      answers: { gameId: string; playerId: string }[]
    }
    expect(all('SELECT * FROM game_selections')).toHaveLength(lineups.length)
    expect(all('SELECT * FROM game_availabilities')).toHaveLength(answers.length)
    expect(() => assertDemoOnly(lineups.flatMap((l) => [l.gameId, l.teamId, ...l.playerIds]))).not.toThrow()
  })

  it('refuses a statement about anybody else', () => {
    const poule = (DEMO_POULES as Poule[])[0]
    const own = poule.teamId
    poule.teamId = 'team-06680011-27-1-5'
    expect(() => demoStatements({ today, phaseId: 'p', seasonId: '27', roster: [] })).toThrow('team-06680011-27-1-5')
    poule.teamId = own
  })
})

describe('the halls', () => {
  const addresses = DEMO_ADDRESSES as { id: string; clubId: string; city: string; label: string }[]

  it('gives every club of the demo poules one, the coming away match first', () => {
    const clubs = new Set(addresses.map((a) => a.clubId))
    expect([...clubs]).toEqual(DEMO_CLUBS.map((c: { id: string }) => c.id))
    expect(addresses).toHaveLength(clubs.size)
  })

  it('names a hall, which is what the venue line prints first', () => {
    for (const a of addresses) expect(a.label).not.toBe('Salle')
  })

  it('is in a town that does not exist — a tap opens a map', () => {
    for (const a of addresses) expect(a.city).toBe('Démoville')
  })

  it('names only demo rows', () => {
    expect(() => assertDemoOnly(addresses.flatMap((a) => [a.id, a.clubId]))).not.toThrow()
  })
})

describe('the trainings (#634)', () => {
  const today = '2026-10-05' // a Monday
  const dates = guidedDates(today) as string[]
  type T = { id: string; kind: string; weekday: number | null; managerIds: string[] }
  const trainings = DEMO_TRAININGS as T[]

  it('shows both kinds, which is the point of the list', () => {
    expect(trainings.map((t) => t.kind).sort()).toEqual(['guided', 'regular'])
  })

  it('gives the free slot a day, and the coached series a coach', () => {
    expect(trainings.find((t) => t.kind === 'regular')?.weekday).toBeGreaterThan(0)
    expect(trainings.find((t) => t.kind === 'guided')?.managerIds.length).toBeGreaterThan(0)
  })

  it('dates the coached sessions on Thursdays, strictly after today', () => {
    expect(dates).toHaveLength(GUIDED_SESSIONS)
    for (const d of dates) {
      expect(new Date(`${d}T00:00:00Z`).getUTCDay()).toBe(4)
      expect(d > today).toBe(true)
    }
    // Run on a Thursday, the first session is next week's, not tonight's.
    expect(guidedDates('2026-10-08')[0]).toBe('2026-10-15')
  })

  it('calls one off — not the next one, whose card carries the answers', () => {
    expect(CANCELLED_SESSION.index).toBeGreaterThan(0)
    expect(CANCELLED_SESSION.index).toBeLessThan(GUIDED_SESSIONS)
    expect(CANCELLED_SESSION.note.length).toBeGreaterThan(0)
  })

  it('has the review account answer the next session held', () => {
    expect((GUIDED_ANSWERS as Record<string, string>[])[0][DEMO_USER]).toBe('available')
    expect(GUIDED_ANSWERS.length).toBeLessThan(GUIDED_SESSIONS)
  })

  it('names only demo rows', () => {
    expect(() =>
      assertDemoOnly([
        ...trainings.flatMap((t) => [t.id, ...t.managerIds]),
        ...(GUIDED_ANSWERS as Record<string, string>[]).flatMap((a) => Object.keys(a)),
      ]),
    ).not.toThrow()
  })
})

describe('localToday', () => {
  it('reads the host calendar, not UTC', () => {
    // 00:30 in the host's zone on 5 October: still the 5th here, whatever UTC
    // says — `toISOString()` gave the 4th to every run east of Greenwich
    // between midnight and the offset.
    expect(localToday(new Date(2026, 9, 5, 0, 30))).toBe('2026-10-05')
    expect(localToday(new Date(2026, 9, 5, 23, 30))).toBe('2026-10-05')
  })
})

// ---------------------------------------------------------------------------
// wrangler without a Cloudflare login
//
// Run piped, wrangler cannot open a browser to sign in, and an expired
// `wrangler login` came back as a forty-line stack trace around a demand for
// CLOUDFLARE_API_TOKEN. The script now says the one command that fixes it.
// ---------------------------------------------------------------------------

describe('wranglerAuthHint', () => {
  it('names `wrangler login` for the output of a run with no Cloudflare login', () => {
    // Verbatim from a 1.10.0 release run.
    const output = JSON.stringify({
      error: {
        text: "In a non-interactive environment, it's necessary to set a CLOUDFLARE_API_TOKEN environment variable for wrangler to work. Please go to https://developers.cloudflare.com/fundamentals/api/get-started/create-token/ for instructions on how to create an api token, and assign its value to CLOUDFLARE_API_TOKEN.",
      },
    })
    const hint = wranglerAuthHint(output)
    expect(hint).toContain('npx wrangler login')
    expect(hint).toContain('CLOUDFLARE_API_TOKEN')
  })

  it('stays out of the way of any other failure', () => {
    expect(wranglerAuthHint('✘ [ERROR] no such table: trainings')).toBeNull()
    expect(wranglerAuthHint('')).toBeNull()
  })
})
