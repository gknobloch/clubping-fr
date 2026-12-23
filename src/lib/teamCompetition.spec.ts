import { describe, expect, it } from 'vitest'
import type { Game, GameSelection, MatchDay, Team } from '@/types'
import {
  clubHasSeveralCompetitions,
  compareTeamsByCompetition,
  pickByCompetition,
  sameCompetition,
  teamCompetitionTag,
  teamsOfSameCompetition,
} from './teamCompetition'
import { freeTeamId } from './entityIds'
import { computeBrulage, isPlayerEligibleForTeam } from './brulage'
import { teamPhaseEntries } from './teamPhases'
import { playersCommittedElsewhere } from './matchdays'
import { phaseAvailabilityGrid } from './phaseAvailability'
import { returnLegToPrepare } from './returnLeg'
import { matchFfttFixtures } from './ffttResults'

// #855 — a club numbers its teams per championship: Rixheim's youth teams are
// 1, 2, 3 in the same phase as its senior teams 1 to 8.

const divisions = [
  { id: 'ge-elite', competitionId: 'men' },
  { id: 'ge-3', competitionId: 'men' },
  { id: 'jeunes-d3', competitionId: 'youth' },
  { id: 'unfiled' },
]
const competitions = [
  { id: 'men', displayName: 'Championnat par équipes' },
  { id: 'youth', displayName: "Championnat d'Alsace Jeunes" },
]

const team = (id: string, number: number, divisionId: string, extra: Partial<Team> = {}): Team => ({
  id, clubId: 'rix', phaseId: 'p1', number, divisionId, groupId: `g-${id}`,
  gameLocationId: '', defaultDay: '', defaultTime: '', captainId: '', isArchived: false, playerIds: [],
  ...extra,
})
const senior1 = team('s1', 1, 'ge-elite')
const senior2 = team('s2', 2, 'ge-3')
const youth1 = team('y1', 1, 'jeunes-d3')
const youth2 = team('y2', 2, 'jeunes-d3')

describe('the competition rule', () => {
  it('reads an unknown competition as any', () => {
    expect(sameCompetition('men', 'men')).toBe(true)
    expect(sameCompetition('men', 'youth')).toBe(false)
    expect(sameCompetition(null, 'youth')).toBe(true)
    expect(sameCompetition('men', undefined)).toBe(true)
  })

  it('picks the team of the competition, then one of unknown competition', () => {
    const candidates = [{ id: 's1', competitionId: 'men' }, { id: 'y1', competitionId: 'youth' }]
    expect(pickByCompetition(candidates, 'youth')?.id).toBe('y1')
    expect(pickByCompetition(candidates, 'men')?.id).toBe('s1')
    expect(pickByCompetition([{ id: 'old', competitionId: null }], 'youth')?.id).toBe('old')
    expect(pickByCompetition([{ id: 's1', competitionId: 'men' }], 'youth')).toBeNull()
    // Unknown itself: a lone team is the answer, as before #855; two
    // championships are not guessed between.
    expect(pickByCompetition([{ id: 's1', competitionId: 'men' }], null)?.id).toBe('s1')
    expect(pickByCompetition(candidates, null)).toBeNull()
  })

  it('keeps a team to its own championship', () => {
    const teams = [senior1, senior2, youth1, youth2, team('u', 5, 'unfiled')]
    expect(teamsOfSameCompetition(youth1, teams, divisions).map((t) => t.id)).toEqual(['y1', 'y2', 'u'])
    expect(teamsOfSameCompetition(youth1, teams, undefined)).toHaveLength(5)
    expect(clubHasSeveralCompetitions(teams, divisions)).toBe(true)
    expect(clubHasSeveralCompetitions([senior1, senior2], divisions)).toBe(false)
  })

  it('tags and orders the teams only when the club plays several championships', () => {
    const teams = [youth1, senior2, youth2, senior1]
    expect(teamCompetitionTag(youth1, teams, divisions, competitions)).toBe("Championnat d'Alsace Jeunes")
    expect(teamCompetitionTag(senior1, [senior1, senior2], divisions, competitions)).toBeNull()
    expect([...teams].sort(compareTeamsByCompetition(divisions, competitions)).map((t) => t.id))
      .toEqual(['s1', 's2', 'y1', 'y2'])
  })
})

describe('freeTeamId', () => {
  it('keeps the id #282 derives, and follows it with the competition only when taken', () => {
    const none = () => false
    expect(freeTeamId(none, 'club-fftt-06680011', 'phase-27-1', 1, 'comp-youth')).toBe('team-06680011-27-1-1')
    const taken = new Set(['team-06680011-27-1-1'])
    expect(freeTeamId((id) => taken.has(id), 'club-fftt-06680011', 'phase-27-1', 1, 'comp-youth'))
      .toBe('team-06680011-27-1-1-youth')
    taken.add('team-06680011-27-1-1-youth')
    expect(freeTeamId((id) => taken.has(id), 'club-fftt-06680011', 'phase-27-1', 1, 'comp-youth'))
      .toBe('team-06680011-27-1-1-youth-2')
  })
})

describe('brûlage, per championship', () => {
  const md = (id: string, number: number, groupId: string): MatchDay => ({ id, groupId, number, date: `2026-10-0${number}` })
  const matchDays = [md('s1-1', 1, 'g-s1'), md('s1-2', 2, 'g-s1'), md('y1-1', 1, 'g-y1'), md('y1-2', 2, 'g-y1')]
  const games: Game[] = matchDays.map((m) => ({ id: `game-${m.id}`, matchDayId: m.id, homeTeamId: m.groupId.slice(2), awayTeamId: 'x' }))
  const sel = (mdId: string, teamId: string, playerIds: string[]): GameSelection => ({ gameId: `game-${mdId}`, teamId, playerIds })
  const ctx = { teams: [senior1, senior2, youth1, youth2], phases: [], divisions, competitions: [] }

  it('does not burn a youth player into the senior ladder', () => {
    // Twice in youth team 1: burned in youth team 1 — not a reason to stop
    // them playing senior team 2.
    const selections = [sel('y1-1', 'y1', ['p']), sel('y1-2', 'y1', ['p'])]
    const info = computeBrulage('p', ctx.teams, matchDays, games, selections, null, ctx)
    expect(info.burnedIntoTeamId).toBe('y1')
    expect(isPlayerEligibleForTeam('p', senior2, ctx.teams, matchDays, games, selections, 'x', ctx)).toBe(true)
    expect(isPlayerEligibleForTeam('p', youth2, ctx.teams, matchDays, games, selections, 'x', ctx)).toBe(false)
  })

  it('still burns within the senior ladder', () => {
    const selections = [sel('s1-1', 's1', ['p']), sel('s1-2', 's1', ['p'])]
    expect(computeBrulage('p', ctx.teams, matchDays, games, selections, null, ctx).burnedIntoTeamId).toBe('s1')
    expect(isPlayerEligibleForTeam('p', senior2, ctx.teams, matchDays, games, selections, 'x', ctx)).toBe(false)
  })
})

describe("a team's phases, its lendings and its return leg", () => {
  const nextSenior1 = team('s1-p2', 1, 'ge-elite', { phaseId: 'p2' })
  const nextYouth1 = team('y1-p2', 1, 'jeunes-d3', { phaseId: 'p2' })

  it('follows the team 1 of its own championship across phases', () => {
    const entries = teamPhaseEntries(youth1, [senior1, youth1, nextSenior1, nextYouth1], [], [], [], {
      includeEmpty: true, divisions,
    })
    expect(entries.map((e) => e.teamId)).toEqual(['y1', 'y1-p2'])
  })

  it('does not lend a player to another championship on its journée of the same number', () => {
    const matchDays: MatchDay[] = [
      { id: 'md-s', groupId: 'g-s2', number: 3, date: '2026-10-10' },
      { id: 'md-y', groupId: 'g-y1', number: 3, date: '2026-11-21' },
    ]
    const games: Game[] = [
      { id: 'gs', matchDayId: 'md-s', homeTeamId: 's2', awayTeamId: 'x' },
      { id: 'gy', matchDayId: 'md-y', homeTeamId: 'y1', awayTeamId: 'x' },
    ]
    const selections = [{ gameId: 'gy', teamId: 'y1', playerIds: ['p'] }]
    const rule = { divisions: divisions.map((d) => ({ ...d, displayName: d.id })), competitions: [] }
    expect(playersCommittedElsewhere('s2', 3, [senior2, youth1], games, matchDays, selections, rule).size).toBe(0)

    const grid = phaseAvailabilityGrid(
      { ...senior2, playerIds: ['p'] },
      [{ id: 'gs', matchDay: matchDays[0] }],
      [{ id: 'p', firstName: 'Léa', lastName: 'Kuntz' } as never],
      [], selections,
      { teams: [senior2, youth1], games, matchDays, divisions },
    )
    expect(grid.rows[0].cells[0].lentTo).toBeUndefined()
  })

  it('prepares the senior return leg even when the youth team 1 is already in phase 2', () => {
    const fullDivisions = [{ id: 'ge-elite', competitionId: 'men', phaseId: 'p1', secondPhase: 'return_leg' }, { id: 'jeunes-d3', competitionId: 'youth', phaseId: 'p2' }]
    const phases = [
      { id: 'p1', seasonId: 's', name: 'Phase 1' },
      { id: 'p2', seasonId: 's', name: 'Phase 2' },
    ]
    expect(returnLegToPrepare(senior1, {
      divisions: fullDivisions as never, phases: phases as never, teams: [senior1, nextYouth1],
    })).toBe(true)
    expect(returnLegToPrepare(senior1, {
      divisions: fullDivisions as never, phases: phases as never, teams: [senior1, nextSenior1],
    })).toBe(false)
  })
})

describe('FFTT results, per championship', () => {
  it("reads a youth pool's team 1 as the youth team 1", () => {
    const side = (teamId: string, clubIdentifier: string, teamNumber: number) => ({
      teamId, teamName: `X ${teamNumber}`, teamNumber, clubIdentifier, clubName: 'X',
    })
    const matches = matchFfttFixtures([{
      rencId: '900', poolNumber: 1, round: 1, score: { home: 8, away: 6 },
      home: side('111', '06680011', 1), away: side('222', '06680099', 1),
    }], {
      groupId: 'g-y1', phaseId: 'p1',
      matchDays: [{ id: 'md', groupId: 'g-y1', number: 1 }],
      // No FFTT match id yet: found by the pairing, which needs both sides.
      games: [{ id: 'game', matchDayId: 'md', homeTeamId: 'y1', awayTeamId: 'opp' }],
      teams: [
        { ...senior1, clubId: 'club-fftt-06680011' },
        { ...youth1, clubId: 'club-fftt-06680011' },
        { id: 'opp', clubId: 'club-fftt-06680099', number: 1, phaseId: 'p1', groupId: 'g-y1' },
      ],
      clubs: [],
    })
    expect(matches.map((m) => m.gameId)).toEqual(['game'])
  })
})
