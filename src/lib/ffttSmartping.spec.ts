import { describe, expect, it } from 'vitest'
import {
  divisionLevelKey,
  orderDivisionsByLevel,
  parseSmartpingContests,
  parseSmartpingDivisions,
  parseSmartpingOrganizations,
  parseSmartpingPools,
  seasonFromCurrentSeasonHeader,
  smartpingContestsUrl,
  smartpingDivisionsUrl,
  smartpingPoolsUrl,
} from './ffttSmartping'
import { divisionDisplayName, playersPerGameFor } from './ffttDivisions'
import {
  SMARTPING_CONTESTS_GRAND_EST,
  SMARTPING_DIVISIONS_GRAND_EST,
  SMARTPING_DIVISIONS_HAUT_RHIN,
  SMARTPING_ORGANIZATIONS,
  SMARTPING_POOLS_GE_ELITE,
  SMARTPING_POOLS_GE7,
} from './__fixtures__/smartping'

// #853 — FFTT closed GraphQL; these are the public endpoints that replace it,
// read on real answers.

describe('the season, from the Current-Season header', () => {
  it('reads "27" as 2026/2027', () => {
    expect(seasonFromCurrentSeasonHeader('27')).toEqual({ id: '27', displayName: '2026/2027' })
  })

  it('says nothing for a missing or unreadable header', () => {
    expect(seasonFromCurrentSeasonHeader(null)).toBeNull()
    expect(seasonFromCurrentSeasonHeader('')).toBeNull()
    expect(seasonFromCurrentSeasonHeader('saison')).toBeNull()
  })
})

describe('organisations', () => {
  it('types each one on its identifier, as GraphQL’s @type did', () => {
    const orgs = parseSmartpingOrganizations(SMARTPING_ORGANIZATIONS)!
    const byIdentifier = Object.fromEntries(orgs.map((o) => [o.identifier, o]))
    expect(byIdentifier.FEDE).toEqual({ id: '1', type: 'Federation', identifier: 'FEDE', name: 'FFTT' })
    expect(byIdentifier.Z05.type).toBe('Zone')
    expect(byIdentifier.L06).toEqual({ id: '14', type: 'League', identifier: 'L06', name: 'GRAND-EST' })
    expect(byIdentifier.D68).toEqual({ id: '72', type: 'Committee', identifier: 'D68', name: 'HAUT RHIN' })
  })

  it('is null for a body that is not a listing', () => {
    expect(parseSmartpingOrganizations({ code: 401, message: 'JWT Token not found' })).toBeNull()
  })
})

describe('contests', () => {
  it('lists every team championship, names trimmed', () => {
    const contests = parseSmartpingContests(SMARTPING_CONTESTS_GRAND_EST)!
    expect(contests).toContainEqual({ id: '18368', name: 'FED_Championnat de France par Equipes Masculin' })
    expect(contests).toHaveLength(9)
  })

  it('drops an entry without an id or a name', () => {
    expect(parseSmartpingContests({ items: [{ id: 'x', name: 'A' }, { id: 3, name: ' ' }, { id: 4, name: ' B ' }] }))
      .toEqual([{ id: '4', name: 'B' }])
  })
})

describe('divisions', () => {
  it('keeps the phase asked for, with its "(Phase N)" marker removed', () => {
    const phase1 = parseSmartpingDivisions(SMARTPING_DIVISIONS_GRAND_EST, 1)!
    expect(phase1.map((d) => d.id).sort()).toEqual(
      ['234020', '234142', '234149', '234322', '234461', '234527', '234600', '234612'])
    expect(phase1.find((d) => d.id === '234142')).toEqual(
      { id: '234142', identifier: '', name: 'GE Elite P1', parentId: null })
    expect(parseSmartpingDivisions(SMARTPING_DIVISIONS_GRAND_EST, 2)!.map((d) => d.id))
      .not.toContain('234142')
  })

  it('orders the Grand Est ladder as its parent chain used to', () => {
    const ordered = orderDivisionsByLevel(parseSmartpingDivisions(SMARTPING_DIVISIONS_GRAND_EST, 1)!)
    expect(ordered.map((d) => divisionDisplayName(d.name))).toEqual(
      ['GE Elite', 'GE 1', 'GE 2', 'GE 3', 'GE 4', 'GE 5', 'GE 6', 'GE 7'])
  })

  it('reads the Haut-Rhin’s departmental names, phase first or last', () => {
    const phase1 = orderDivisionsByLevel(parseSmartpingDivisions(SMARTPING_DIVISIONS_HAUT_RHIN, 1)!)
    expect(phase1.map((d) => divisionDisplayName(d.name))).toEqual(
      ['Departementale 1', 'Departementale 2', 'Departementale 3', 'Departementale 4', 'Departementale 4'])
    const phase2 = parseSmartpingDivisions(SMARTPING_DIVISIONS_HAUT_RHIN, 2)!
    expect(phase2.map((d) => divisionDisplayName(d.name))).toContain('Departementale 1')
  })

  it('ranks the ladder from the top', () => {
    const names = [
      'Departementale 1', 'D14_Super D1', 'L08_R2 Messieurs', 'Pre-Nat masculine', 'L08_PN Messieurs',
      'FED_Nationale 1B Messieurs', 'FED_Nationale 1A Messieurs', 'Pré-Régionale', 'GE Elite', 'L08_R1 Messieurs',
    ]
    expect(orderDivisionsByLevel(names.map((name) => ({ name }))).map((d) => d.name)).toEqual([
      'FED_Nationale 1A Messieurs', 'FED_Nationale 1B Messieurs',
      'L08_PN Messieurs', 'Pre-Nat masculine',
      'GE Elite', 'L08_R1 Messieurs', 'L08_R2 Messieurs',
      'Pré-Régionale',
      'D14_Super D1', 'Departementale 1',
    ])
    expect(divisionLevelKey('Coupe du Haut-Rhin')[0]).toBe(6)
  })

  it('still knows that GE 7 plays three a side, from its name alone', () => {
    expect(playersPerGameFor('GE 7')).toBe(3)
    expect(playersPerGameFor('GE 6')).toBe(4)
    expect(playersPerGameFor('GE Elite')).toBe(4)
  })
})

describe('pools', () => {
  it('reads each pool’s id and number', () => {
    expect(parseSmartpingPools(SMARTPING_POOLS_GE_ELITE)).toEqual([
      { id: '1502289', poolNumber: 1 }, { id: '1502290', poolNumber: 2 }, { id: '1502291', poolNumber: 3 },
    ])
  })

  it('orders a long division by number, not in FFTT’s text order', () => {
    const pools = parseSmartpingPools(SMARTPING_POOLS_GE7)!
    expect(pools.map((p) => p.poolNumber)).toEqual(Array.from({ length: 45 }, (_, i) => i + 1))
  })
})

describe('URLs', () => {
  it('carries only digits from its arguments', () => {
    expect(smartpingContestsUrl('14&x=1')).toBe('https://apiv2.fftt.com/api/public/smartping/contests?organization=141&type=E')
    expect(smartpingDivisionsUrl(72, '18368')).toBe(
      'https://apiv2.fftt.com/api/public/smartping/divisions?organization=72&contest=18368&type=E')
    expect(smartpingPoolsUrl('234142')).toBe('https://apiv2.fftt.com/api/public/smartping/team/pools?division=234142')
  })
})
