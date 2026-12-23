import { describe, expect, it } from 'vitest'
import { clubTeamFromDafunker, clubTeamsFromDafunker } from './ffttTeams'
import { parseDafunkerEquipesXml } from './ffttGamesXml'
import { DAFUNKER_EQUIPE_RIXHEIM } from './__fixtures__/dafunkerEquipe'

// #853 — a club's engagements now come from dafunker's xml_equipe, read on a
// real answer: GraphQL's poolOpponents is closed.

const EQUIPE = {
  idepr: '18368',
  libepr: 'FED_Championnat de France par Equipes Masculin',
  idequipe: '18098',
  libequipe: 'RIXHEIM PPA (5) - Phase 1',
  libdivision: 'GE 6 Phase 1 Poule 28',
  liendivision: 'cx_poule=1502367&D1=234149&organisme_pere=14',
}

describe('clubTeamFromDafunker', () => {
  it('reads team, phase, division and poule out of the labels', () => {
    expect(clubTeamFromDafunker(EQUIPE)).toEqual({
      id: '18098', number: 5, phase: 1,
      divisionId: '234149', divisionName: 'GE 6', divisionIdentifier: '', divisionParentId: null,
      poolId: '1502367', poolNumber: 28, label: 'RIXHEIM PPA (5)',
      contestId: '18368', contestName: 'FED_Championnat de France par Equipes Masculin',
    })
  })

  it('does not read the team number on the phase', () => {
    expect(clubTeamFromDafunker({ ...EQUIPE, libequipe: 'RIXHEIM PPA  2 - Phase 2' })).toMatchObject({ number: 2, phase: 2 })
    expect(clubTeamFromDafunker({ ...EQUIPE, libequipe: 'RIXHEIM PPA - Phase 1' })).toBeNull()
  })

  it('drops a cup draw, which has no poule', () => {
    expect(clubTeamFromDafunker({ ...EQUIPE, liendivision: 'cx_poule=&D1=241109&organisme_pere=72' })).toBeNull()
  })
})

describe('clubTeamsFromDafunker', () => {
  const teams = clubTeamsFromDafunker(parseDafunkerEquipesXml(DAFUNKER_EQUIPE_RIXHEIM))

  it('lists the senior teams, in order, each in its own poule', () => {
    const seniors = teams.filter((t) => t.divisionName.startsWith('GE'))
    expect(seniors.map((t) => [t.number, t.divisionName, t.poolNumber])).toEqual([
      [1, 'GE Elite', 3], [2, 'GE 2', 9], [3, 'GE 3', 12], [4, 'GE 5', 22], [5, 'GE 6', 28],
      [6, 'GE 7', 43], [7, 'GE 7', 42], [8, 'GE 7', 44], [9, 'GE 7', 45],
    ])
  })

  it('keeps one engagement per team, and none without a poule', () => {
    expect(new Set(teams.map((t) => t.id)).size).toBe(teams.length)
    expect(teams.some((t) => t.divisionName.startsWith('Coupe'))).toBe(false)
  })

  it('names the contest of each engagement', () => {
    expect([...new Set(teams.map((t) => t.contestName))]).toEqual([
      'FED_Championnat de France par Equipes Masculin', 'Championat d\'Alsace Jeunes',
    ])
  })
})
