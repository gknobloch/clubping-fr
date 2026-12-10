import { describe, it, expect } from 'vitest'
import {
  FLYER_FULL_ROWS, FLYER_SIZE, defaultRoundShareKind, estimateWidth, flyerWhen, normalizeTime,
  roundFlyer, roundFlyerLayout, roundResultsFlyerLayout, roundResultsMessage,
  roundShare, roundShareMessage, roundSharePath, roundShareUrl, type RoundShare, type RoundShareGame,
} from './roundShare'
import type { Club, Division, Game, Group, MatchDay, Team } from '@/types'

const team = (id: string, clubId: string, number: number, groupId: string, extra: Partial<Team> = {}): Team => ({
  id, clubId, number, phaseId: 'p1', divisionId: '', groupId, gameLocationId: '',
  defaultDay: 'Samedi', defaultTime: '16h', captainId: '', playerIds: [], isArchived: false,
  ...extra,
})

const clubs = [
  { id: 'rix', displayName: 'PPA Rixheim' },
  { id: 'berg', displayName: 'Bergheim CSS' },
  { id: 'ens', displayName: 'Ensisheim TTMC' },
  { id: 'kembs', displayName: 'Kembs TT' },
] as Club[]

const divisions = [
  { id: 'elite', phaseId: 'p1', displayName: 'GE Élite' },
  { id: 'ge7', phaseId: 'p1', displayName: 'GE 7' },
  { id: 'next', phaseId: 'p2', displayName: 'GE 7' },
] as Division[]

const groups = [
  { id: 'g-elite', divisionId: 'elite', number: 1, teamIds: [], isArchived: false },
  { id: 'g-ge7', divisionId: 'ge7', number: 42, teamIds: [], isArchived: false },
  { id: 'g-next', divisionId: 'next', number: 1, teamIds: [], isArchived: false },
] as Group[]

const teams: Team[] = [
  team('rix-6', 'rix', 6, 'g-ge7'),
  team('rix-1', 'rix', 1, 'g-elite'),
  team('rix-7', 'rix', 7, 'g-ge7'),
  team('berg-1', 'berg', 1, 'g-elite', { defaultTime: '16:00' }),
  team('ens-2', 'ens', 2, 'g-ge7', { defaultDay: '', defaultTime: '' }),
  team('kembs-2', 'kembs', 2, 'g-ge7'),
  team('rix-1-next', 'rix', 1, 'g-next', { phaseId: 'p2' }),
]

// « Journée 5 » is one row per poule (#474) — and the next phase has its own.
const matchDays: MatchDay[] = [
  { id: 'md-elite-5', groupId: 'g-elite', number: 5, date: '2026-11-21' },
  { id: 'md-ge7-5', groupId: 'g-ge7', number: 5, date: '2026-11-21' },
  { id: 'md-ge7-4', groupId: 'g-ge7', number: 4, date: '2026-11-07' },
  { id: 'md-next-5', groupId: 'g-next', number: 5, date: '2027-03-06' },
]

const games: Game[] = [
  { id: 'a', matchDayId: 'md-ge7-5', homeTeamId: 'ens-2', awayTeamId: 'rix-6' },
  { id: 'b', matchDayId: 'md-elite-5', homeTeamId: 'rix-1', awayTeamId: 'berg-1', time: '16:00' },
  // Two of the club's teams meeting: one match.
  { id: 'c', matchDayId: 'md-ge7-5', homeTeamId: 'rix-7', awayTeamId: 'kembs-2', date: '2026-11-18', time: '20h' },
  { id: 'd', matchDayId: 'md-ge7-4', homeTeamId: 'rix-6', awayTeamId: 'rix-7' },
  { id: 'e', matchDayId: 'md-next-5', homeTeamId: 'rix-1-next', awayTeamId: 'berg-1' },
]

const share = (number = 5, phaseId = 'p1') =>
  roundShare({ clubId: 'rix', phaseId, number, teams, games, matchDays, groups, divisions, clubs })

describe('roundShare', () => {
  it('lists the club’s matches of the journée, in the order of its teams', () => {
    const round = share()
    expect(round.clubName).toBe('PPA Rixheim')
    expect(round.games.map((g) => g.gameId)).toEqual(['b', 'a', 'c'])
    expect(round.games[0]).toMatchObject({
      teamId: 'rix-1', division: 'GE Élite', divisionShort: 'GE Élite',
      home: 'PPA Rixheim 1', away: 'Bergheim CSS 1', clubIsHome: true,
      date: '2026-11-21', time: '16h00', week: null,
    })
    expect(round.games[1]).toMatchObject({ teamId: 'rix-6', home: 'Ensisheim TTMC 2', away: 'PPA Rixheim 6', clubIsHome: false })
  })

  it('keeps to the phase: the next one numbers its journées from 1 again', () => {
    expect(share(5, 'p2').games.map((g) => g.gameId)).toEqual(['e'])
  })

  it('lists a match between two of the club’s teams once', () => {
    expect(share(4).games.map((g) => g.gameId)).toEqual(['d'])
  })

  it('gives the week of a fixture whose day nobody announced (#429)', () => {
    const away = share().games.find((g) => g.gameId === 'a')!
    expect(away.date).toBeNull()
    expect(away.time).toBe('')
    expect(away.week).toEqual({ start: '2026-11-16', end: '2026-11-22' })
  })

  it('skips archived teams and is empty for a journée without a match', () => {
    expect(share(9).games).toEqual([])
    const archived = teams.map((t) => (t.id === 'rix-1' ? { ...t, isArchived: true } : t))
    const round = roundShare({ clubId: 'rix', phaseId: 'p1', number: 5, teams: archived, games, matchDays, groups, divisions, clubs })
    expect(round.games.map((g) => g.gameId)).toEqual(['a', 'c'])
  })
})

describe('normalizeTime', () => {
  it('writes every hour one way', () => {
    expect(normalizeTime('20h')).toBe('20h00')
    expect(normalizeTime('20:00')).toBe('20h00')
    expect(normalizeTime('9h30')).toBe('9h30')
    expect(normalizeTime('09.30')).toBe('9h30')
    expect(normalizeTime('vers 20h')).toBe('vers 20h')
  })
})

describe('the link', () => {
  it('is the Journées screen on that journée', () => {
    expect(roundSharePath({ phaseId: 'phase-agr-27-1', number: 5 })).toBe('/journees?phase=phase-agr-27-1&journee=5')
    expect(roundShareUrl({ phaseId: 'p1', number: 5 })).toBe('https://clubping.fr/journees?phase=p1&journee=5')
    expect(roundShareUrl({ phaseId: 'p 1', number: 2 }, 'http://localhost:5173/')).toBe('http://localhost:5173/journees?phase=p%201&journee=2')
  })
})

describe('the message', () => {
  it('says the club and the journée, a bullet per match, then the link', () => {
    expect(roundShareMessage(share(), 'https://clubping.fr/journees?phase=p1&journee=5')).toBe([
      'PPA Rixheim · Journée 5',
      '• GE Élite : PPA Rixheim 1 – Bergheim CSS 1 — Samedi 21 novembre à 16h00 (domicile)',
      '• GE 7 : Ensisheim TTMC 2 – PPA Rixheim 6 — Semaine du lundi 16 novembre (extérieur)',
      '• GE 7 : PPA Rixheim 7 – Kembs TT 2 — Mercredi 18 novembre à 20h00 (domicile)',
      'https://clubping.fr/journees?phase=p1&journee=5',
    ].join('\n'))
  })

  it('leaves the link out when there is none', () => {
    expect(roundShareMessage(share(4), '')).toBe(
      'PPA Rixheim · Journée 4\n• GE 7 : PPA Rixheim 6 – PPA Rixheim 7 — Samedi 7 novembre à 16h00 (domicile)',
    )
  })
})

describe('the flyer', () => {
  it('prints the day and hour as the example does', () => {
    expect(flyerWhen({ date: '2026-11-21', time: '16h00', week: null })).toBe('Sam. 21 nov. – 16h00')
    expect(flyerWhen({ date: '2026-11-19', time: '', week: null })).toBe('Jeu. 19 nov.')
    expect(flyerWhen({ date: null, time: '', week: { start: '2026-11-16', end: '2026-11-22' } })).toBe('Sem. du 16 nov.')
  })

  const game = (i: number): RoundShareGame => ({
    gameId: `g${i}`, teamId: `t${i}`, division: 'GE 7', divisionShort: 'GE 7',
    home: `PPA Rixheim ${i + 1}`, away: 'Wittelsheim MDPA TT 1', clubIsHome: i % 2 === 0,
    date: '2026-11-21', time: '16h00', week: null, score: null, outcome: null,
  })
  const round = (n: number): RoundShare => ({
    clubName: 'PPA Rixheim', phaseId: 'p1', number: 5, games: Array.from({ length: n }, (_, i) => game(i)),
  })
  const pills = (n: number) =>
    roundFlyerLayout(round(n), { hasLogo: false }).shapes.filter((s) => s.kind === 'rect') as
      Extract<ReturnType<typeof roundFlyerLayout>['shapes'][number], { kind: 'rect' }>[]

  it('keeps full-height rows up to twelve lines', () => {
    const three = pills(3)
    const twelve = pills(FLYER_FULL_ROWS)
    expect(three).toHaveLength(3)
    expect(twelve).toHaveLength(12)
    expect(three[1].y - three[0].y).toBe(twelve[1].y - twelve[0].y)
  })

  it('shrinks the rows past twelve, and every line stays on the picture', () => {
    const twelve = pills(12)
    const sixteen = pills(16)
    expect(sixteen).toHaveLength(16)
    expect(sixteen[1].y - sixteen[0].y).toBeLessThan(twelve[1].y - twelve[0].y)
    const last = sixteen[15]
    expect(last.y + last.h).toBeLessThan(FLYER_SIZE - 40)
  })

  it('sets the club’s team in bold, home or away', () => {
    const texts = roundFlyerLayout(round(2), { hasLogo: false }).shapes
      .filter((s) => s.kind === 'text' && s.spans.length === 3) as Extract<ReturnType<typeof roundFlyerLayout>['shapes'][number], { kind: 'text' }>[]
    expect(texts[0].spans.map((s) => s.weight)).toEqual([700, 400, 400])
    expect(texts[1].spans.map((s) => s.weight)).toEqual([400, 400, 700])
  })

  it('draws the logo beside the name only when there is one', () => {
    const withLogo = roundFlyerLayout(round(1), { hasLogo: true }).shapes
    const without = roundFlyerLayout(round(1), { hasLogo: false }).shapes
    expect(withLogo.some((s) => s.kind === 'logo')).toBe(true)
    expect(without.some((s) => s.kind === 'logo')).toBe(false)
  })

  it('fits every line within its column, on the estimate both platforms share', () => {
    const { shapes } = roundFlyerLayout(
      { ...round(1), clubName: 'Association Sportive Tennis de Table de Willer sur Thur' },
      { hasLogo: true },
    )
    for (const s of shapes) {
      if (s.kind !== 'text') continue
      expect(estimateWidth(s.spans, s.size)).toBeLessThanOrEqual(s.maxWidth + 1)
      if (s.anchor === 'start') expect(s.x + estimateWidth(s.spans, s.size)).toBeLessThanOrEqual(FLYER_SIZE)
    }
  })
})

// #793 — the same journée, once played.
describe('the results', () => {
  const scored: Game[] = games.map((g) =>
    g.id === 'a' ? { ...g, homeScore: 4, awayScore: 10 }
      : g.id === 'b' ? { ...g, homeScore: 7, awayScore: 7 }
        : g)
  const played = () => roundShare({ clubId: 'rix', phaseId: 'p1', number: 5, teams, games: scored, matchDays, groups, divisions, clubs })

  it('carries each match’s score, and V / N / D from the club’s side', () => {
    const round = played()
    expect(round.games.map((g) => [g.gameId, g.score, g.outcome])).toEqual([
      ['b', { home: 7, away: 7 }, 'N'],
      ['a', { home: 4, away: 10 }, 'V'],
      ['c', null, null],
    ])
  })

  it('opens on the results once there is one, on the programme before', () => {
    expect(defaultRoundShareKind(played())).toBe('resultats')
    expect(defaultRoundShareKind(share())).toBe('programme')
  })

  it('writes a bullet per match, the score between the teams, and a match not yet entered', () => {
    expect(roundResultsMessage(played(), 'https://clubping.fr/j')).toBe([
      'PPA Rixheim · Résultats de la journée 5',
      '• GE Élite : PPA Rixheim 1 7 – 7 Bergheim CSS 1 (nul)',
      '• GE 7 : Ensisheim TTMC 2 4 – 10 PPA Rixheim 6 (victoire)',
      '• GE 7 : PPA Rixheim 7 – Kembs TT 2 (résultat à venir)',
      'https://clubping.fr/j',
    ].join('\n'))
  })

  type Shape = ReturnType<typeof roundResultsFlyerLayout>['shapes'][number]
  const texts = (shapes: Shape[]) =>
    shapes.filter((s): s is Extract<Shape, { kind: 'text' }> => s.kind === 'text').map((s) => s.spans.map((x) => x.text).join(''))

  it('titles the flyer « Résultats Journée N » and prints each score, V / N / D in a disc', () => {
    const { shapes } = roundResultsFlyerLayout(played(), { hasLogo: false })
    const all = texts(shapes)
    expect(all).toContain('Résultats Journée 5')
    expect(all).toContain('7 – 7')
    expect(all).toContain('4 – 10')
    // The match nobody entered keeps its line, with a dash and no disc.
    expect(all).toContain('–')
    expect(all.filter((t) => ['V', 'N', 'D'].includes(t))).toEqual(['N', 'V'])
    const discs = shapes.filter((s) => s.kind === 'rect' && s.w === s.h)
    expect(discs).toHaveLength(2)
  })

  it('sets the home team against the score and the visitors after it, the club’s in bold', () => {
    const { shapes } = roundResultsFlyerLayout(played(), { hasLogo: false })
    const names = shapes.filter((s): s is Extract<Shape, { kind: 'text' }> =>
      s.kind === 'text' && s.font === 'body' && s.spans.length === 1 && /\d$/.test(s.spans[0].text) && !s.spans[0].text.includes('–'))
    const ens = names.find((s) => s.spans[0].text === 'Ensisheim TTMC 2')!
    const rix6 = names.find((s) => s.spans[0].text === 'PPA Rixheim 6')!
    expect(ens.anchor).toBe('end')
    expect(rix6.anchor).toBe('start')
    expect(ens.x).toBeLessThan(rix6.x)
    expect(rix6.spans[0].weight).toBe(700)
    expect(ens.spans[0].weight).toBe(400)
  })

  it('keeps every line on the picture past twelve matches', () => {
    const many: RoundShare = {
      ...played(),
      games: Array.from({ length: 16 }, (_, i) => ({ ...played().games[0], gameId: `x${i}` })),
    }
    const { shapes } = roundResultsFlyerLayout(many, { hasLogo: true })
    for (const s of shapes) {
      if (s.kind === 'text') expect(s.y).toBeLessThanOrEqual(FLYER_SIZE)
      if (s.kind === 'rect') expect(s.y + s.h).toBeLessThanOrEqual(1020 + 1)
    }
  })

  it('draws the programme or the results from one call', () => {
    const round = played()
    expect(texts(roundFlyer(round, 'programme', { hasLogo: false }).shapes)).toContain('Journée 5')
    expect(texts(roundFlyer(round, 'resultats', { hasLogo: false }).shapes)).toContain('Résultats Journée 5')
  })
})
