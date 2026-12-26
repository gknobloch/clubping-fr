import { describe, expect, it } from 'vitest'
import { missingRoundGames, poolGameNote, poolGameWhen, poolRounds } from './poolRounds'
import type { Game, MatchDay } from '../types'

const groups = [{ id: 'g', teamIds: ['a', 'b', 'c', 'd'] }]
const teams = ['a', 'b', 'c', 'd'].map((id) => ({ id, defaultDay: id === 'd' ? '' : 'Vendredi', defaultTime: '20h00' }))
const matchDays = [
  { id: 'm2', groupId: 'g', number: 2, date: '2026-10-09' },
  { id: 'm1', groupId: 'g', number: 1, date: '2026-09-25' },
  { id: 'other', groupId: 'x', number: 3, date: '2026-10-23' },
] as MatchDay[]
const game = (id: string, matchDayId: string, homeTeamId: string, awayTeamId: string, extra: Partial<Game> = {}) =>
  ({ id, matchDayId, homeTeamId, awayTeamId, ...extra }) as Game

describe('poolRounds (#865)', () => {
  it('lists every rencontre of the poule by journée, in the order of their dates', () => {
    const { rounds } = poolRounds('g', {
      groups, teams, matchDays,
      games: [
        game('ab', 'm1', 'a', 'b', { date: '2026-09-26' }),
        game('cd', 'm1', 'c', 'd', { homeScore: 9, awayScore: 5 }),
        game('ac', 'm2', 'a', 'c'),
        game('elsewhere', 'other', 'a', 'b'),
      ],
    }, '2026-10-01')
    expect(rounds.map((r) => r.number)).toEqual([1, 2])
    expect(rounds[0].games.map((g) => g.game.id)).toEqual(['cd', 'ab'])
    expect(rounds[0]).toMatchObject({ startDate: '2026-09-25', endDate: '2026-09-26', missing: 0 })
    expect(rounds[0].games[0].score).toEqual({ home: 9, away: 5 })
    expect(rounds[0].games.map((g) => g.played)).toEqual([true, true])
    // Four teams play two rencontres: one is not in the calendar (#287).
    expect(rounds[1].missing).toBe(1)
    expect(rounds[1].games[0].played).toBe(false)
  })

  it('expects no rencontre for the team that sits a round out', () => {
    const { rounds } = poolRounds('g', {
      groups: [{ id: 'g', teamIds: ['a', 'b', 'c'] }], teams, matchDays, games: [game('ab', 'm1', 'a', 'b')],
    }, '2026-10-01')
    expect(rounds[0].missing).toBe(0)
  })

  it('never reads a provisional return-leg fixture as played (#649)', () => {
    const { rounds } = poolRounds('g', {
      groups, teams, matchDays, games: [game('ab', 'm1', 'a', 'b', { source: 'mirror' })],
    }, '2026-10-01')
    expect(rounds[0].games[0].played).toBe(false)
    expect(poolGameWhen(rounds[0].games[0].schedule)).toBe('semaine du 21 sept.')
  })

  it('merges two rows of one journée, and knows no poule by a wrong id', () => {
    const { rounds } = poolRounds('g', {
      groups, teams, matchDays: [...matchDays, { id: 'm1b', groupId: 'g', number: 1, date: '2026-09-25' } as MatchDay],
      games: [game('ab', 'm1', 'a', 'b'), game('cd', 'm1b', 'c', 'd')],
    })
    expect(rounds[0].games).toHaveLength(2)
    expect(poolRounds('nope', { groups, teams, matchDays, games: [] })).toEqual({ rounds: [], active: null })
  })

  it('prints the receiving club’s slot, and nothing it does not know', () => {
    expect(poolGameWhen({ date: '2026-10-09', time: '20h00', week: null })).toBe('ven. 9 oct. 20h00')
    expect(poolGameWhen({ date: null, time: '', week: { start: '2026-10-05', end: '2026-10-11' } })).toBe('semaine du 5 oct.')
    expect(poolGameWhen({ date: null, time: '', week: null })).toBe('date à confirmer')
  })

  it('dates a rencontre whether or not it is played, and says when its result is missing', () => {
    const schedule = { date: '2026-10-09', time: '20h00', week: null }
    expect(poolGameNote({ schedule, played: true, score: { home: 8, away: 6 } })).toBe('ven. 9 oct. 20h00')
    expect(poolGameNote({ schedule, played: true, score: null })).toBe('ven. 9 oct. 20h00 · résultat à venir')
    expect(poolGameNote({ schedule, played: false, score: null })).toBe('ven. 9 oct. 20h00')
  })

  it('says how many are missing, and what adds them, to whoever can', () => {
    expect(missingRoundGames(0, true)).toBeNull()
    expect(missingRoundGames(1, false)).toBe('1 rencontre de cette journée n’est pas dans le calendrier.')
    expect(missingRoundGames(3, true)).toMatch(/^3 rencontres .* L’import des résultats ajoute celles/)
  })
})
