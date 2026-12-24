import { describe, expect, it } from 'vitest'
import {
  agrFormatOf, agrSectorCode, agrSectorName, agrSectorOf, agrSiteOf, agrSiteOfAffiliation, agrSiteUrl, divisionTitle, isAgrSite,
  matchAgrDivision,
} from './agrSites'
import { scoreTotalFor } from './gameScore'

// #858 — the AGR's two sites, and the Bas-Rhin's sectors.

describe('the site', () => {
  it('is an organisation’s, or a club’s by its organisation, then its number', () => {
    expect([agrSiteOf('agr-68'), agrSiteOf('agr-67'), agrSiteOf(null), agrSiteOf('L05')]).toEqual(['68', '67', null, null])
    const of = (affiliationNumber: string, organizationId?: string, federationId = 'agr') =>
      agrSiteOfAffiliation({ federationId, affiliationNumber, organizationId })
    expect([of('', 'agr-68'), of('680036'), of('')]).toEqual(['68', '68', '68'])
    expect([of('', 'agr-67'), of('670012'), of('680036', 'agr-67')]).toEqual(['67', '67', '67'])
    expect([of('06680011', undefined, 'fftt'), agrSiteOfAffiliation(undefined)]).toEqual([null, null])
  })

  it('is one of two addresses, and nothing else', () => {
    expect(agrSiteUrl('67', 'X.php')).toBe('https://agr-tt.fr/agrtt67/AGR/X.php')
    expect([isAgrSite('67'), isAgrSite('68'), isAgrSite('69'), isAgrSite(67), isAgrSite('67/../x')]).toEqual([true, true, false, false, false])
  })
})

describe('the sector', () => {
  it('is read off a heading, however it is spelt', () => {
    expect(['Secteur ERSTEIN - SELESTAT', 'Erstein - Sélestat', 'Strasbourg', 'Départemental', 'Mulhouse', ''].map(agrSectorCode))
      .toEqual(['1', '1', '2', '99', undefined, undefined])
    expect([agrSectorName('4'), agrSectorName('99'), agrSectorName(undefined)]).toEqual(['Haguenau - Wissembourg', '', ''])
  })

  it('is the division’s, or the one that needs no telling', () => {
    expect(agrSectorOf({ displayName: 'Division 1', organizationId: 'agr-67', sector: '2' })).toBe('2')
    expect(agrSectorOf({ displayName: 'Division 1', organizationId: 'agr-68' })).toBe('99')
    expect(agrSectorOf({ displayName: 'Excellence', organizationId: 'agr-67' })).toBe('99')
    expect(agrSectorOf({ displayName: 'Division 1', organizationId: 'agr-67' })).toBeUndefined()
  })

  it('is said beside the name where it tells two divisions apart', () => {
    expect(divisionTitle({ displayName: 'Division 1', sector: '2' })).toBe('Division 1 · Strasbourg')
    expect(divisionTitle({ displayName: 'Excellence', sector: '99' })).toBe('Excellence')
    expect(divisionTitle({ displayName: 'GE 5' })).toBe('GE 5')
  })
})

describe('matchAgrDivision', () => {
  const bas = { organizationId: 'agr-67' }
  const d = (id: string, sector?: string, organizationId: string | undefined = 'agr-67') =>
    ({ id, displayName: 'Division 1', organizationId, sector })

  it('is the calendar’s own sector’s, by any spelling of the name', () => {
    expect(matchAgrDivision('DIVISION I', { ...bas, sector: '2' }, [d('one', '1'), d('two', '2')])?.id).toBe('two')
    expect(matchAgrDivision('DIVISION I', { ...bas, sector: '3' }, [d('one', '1'), d('two', '2')])).toBeUndefined()
  })

  it('is one of no known sector only when it may be this one', () => {
    const divisions = [d('one', '1'), d('blank')]
    expect(matchAgrDivision('Division 1', { ...bas, sector: '3' }, divisions)).toBeUndefined()
    expect(matchAgrDivision('Division 1', { ...bas, sector: '3' }, divisions, () => true)?.id).toBe('blank')
  })

  it('is never another département’s; without a sector, the name decides', () => {
    expect(matchAgrDivision('Division 1', { ...bas, sector: '99' }, [d('haut', undefined, 'agr-68')])).toBeUndefined()
    expect(matchAgrDivision('Division 1', {}, [d('one', '1')])?.id).toBe('one')
  })
})

describe('agrFormatOf', () => {
  it.each([
    ['68', '99', 'Championnat Messieurs', 'Excellence', 4, 14], ['68', '99', 'Championnat Messieurs', 'Division 1', 3, 10],
    ['68', '99', 'Championnat JEUNES', 'Cadets', 3, 10], ['67', '99', 'Championnat Messieurs', 'Honneur', 6, 20],
    ['67', '1', 'Championnat Messieurs', 'Division 1', 4, 14], ['67', '2', 'Championnat Messieurs', 'DIVISION I', 3, 10],
    ['67', '2', 'Championnat Messieurs', 'Division 2', 3, 10], ['67', '3', 'Championnat Messieurs', 'Prom. Honneur', 4, 14],
    ['67', '4', 'Championnat Messieurs', 'Promotion Honneur', 4, 18],
  ] as const)('%s, sector %s, %s, %s: %i a side, %i parties', (site, sector, championship, division, players, parties) => {
    const format = agrFormatOf(site, sector, championship, division)
    expect([format.playersPerGame, scoreTotalFor(format.playersPerGame, format.scoreTotal)]).toEqual([players, parties])
  })
})
