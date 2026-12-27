import { describe, expect, it } from 'vitest'
import type { Club } from '@/types'
import {
  asOneClub, clubNameMatches, clubNumberOf, counterpartOf, ffttSearchTerm, limitFoundClubs, mergeFoundClubs, parseClubListXml, searchAgrClubs,
  searchOwnClubs, toggleFoundClub, type FoundClub,
} from './clubSearch'

const club = (id: string, displayName: string, affiliationNumber = '', agr?: { number: string; name?: string }): Club => ({
  id, displayName, affiliationNumber, isArchived: false, addresses: [], channels: [],
  ...(agr ? { affiliations: [{ federationId: 'agr', affiliationNumber: agr.number, name: agr.name, organizationId: 'agr-68' }] } : {}),
})
const clubs = [
  club('club-fftt-06680901', 'Valmont TT', '06680901', { number: '680901', name: 'ASL VALMONT' }),
  club('club-agr-680902', 'Beauval TT', '', { number: '680902' }),
]

describe('clubNameMatches', () => {
  it('takes the words in any order, without accents, hyphens or case', () => {
    expect(clubNameMatches('SAINT-LOUIS TT', 'saint louis')).toBe(true)
    expect(clubNameMatches('ST LOUIS TT', 'Saint-Louis')).toBe(true)
    expect(clubNameMatches('RIXHEIM PPA', 'ppa rix')).toBe(true)
    expect(clubNameMatches('ETIVAL T.T.', 'étival tt')).toBe(true)
  })
  it('reads the AGR’s short forms of a town', () => {
    expect(clubNameMatches('STBG CTS', 'strasbourg')).toBe(true)
    expect(clubNameMatches('STBG ST JEAN', 'Strasbourg saint jean')).toBe(true)
    expect(clubNameMatches('WILLER/THUR TT', 'Willer sur Thur')).toBe(true)
    expect(clubNameMatches('WILLER/THUR TT', 'sur')).toBe(false)
  })
  it('wants every word, from its start', () => {
    expect(clubNameMatches('PPC APPAMEEN', 'ppa')).toBe(false)
    expect(clubNameMatches('RIXHEIM PPA', 'rixheim tt')).toBe(false)
    expect(clubNameMatches('RIXHEIM PPA', '  ')).toBe(false)
  })
})

describe('ffttSearchTerm', () => {
  it('asks for the most telling word', () => {
    expect(ffttSearchTerm('saint louis')).toBe('louis')
    expect(ffttSearchTerm('TT Rixheim')).toBe('rixheim')
    expect(ffttSearchTerm('tennis de table étival')).toBe('etival')
    expect(ffttSearchTerm('tennis')).toBe('tennis')
  })
  it('asks nothing for two letters', () => expect(ffttSearchTerm('TT')).toBeNull())
})

it('reads a number, spaces or not, and nothing else', () => {
  expect(clubNumberOf('06 680 011')).toBe('06680011')
  expect(clubNumberOf('Rixheim 1')).toBeNull()
})

it('finds our clubs by name, AGR name or either number', () => {
  expect(searchOwnClubs('asl', clubs).map((c) => c.clubId)).toEqual(['club-fftt-06680901'])
  expect(searchOwnClubs('680902', clubs)).toEqual([{
    clubId: 'club-agr-680902', clubName: 'Beauval TT', ffttNumber: '', agrNumber: '680902', agrName: '', organizationId: 'agr-68',
  }])
  expect(searchOwnClubs('06680901', clubs)).toHaveLength(1)
})

it('lists a club of ours once, whatever the name the FFTT gives it', () => {
  const fftt = parseClubListXml(`<?xml version="1.0"?><liste>
    <club><numero>06680901</numero><nom>VALMONT TT</nom></club>
    <club><numero>06680904</numero><nom>VALMONT PPC</nom></club></liste>`)
  expect(mergeFoundClubs(searchOwnClubs('valmont', clubs), fftt, clubs).map((c) => [c.clubName, c.clubId]))
    .toEqual([['Valmont TT', 'club-fftt-06680901'], ['Valmont PPC', undefined]])
  expect(parseClubListXml('<?xml version="1.0"?><liste/>')).toEqual([])
})

it('finds a club in the AGR’s directory, less those we hold (#857)', () => {
  const directory = [
    { value: '680902', number: '680902', name: 'BEAUVAL TT' }, { value: '680905', number: '680905', name: 'BEAUVAL ASL' },
    { value: 'ENT-680902-680905-', number: '', name: 'ENT. BEAUVAL' },
  ]
  const found = [{ clubName: 'Beauval ASL', ffttNumber: '', agrNumber: '680905', agrName: 'BEAUVAL ASL', organizationId: 'agr-68' }]
  expect(searchAgrClubs('beauval', directory, clubs, '68')).toEqual(found)
  expect(searchAgrClubs('680905', directory, clubs, '68')).toEqual(found)
  expect(searchAgrClubs('680902', directory, clubs, '68')).toEqual([])
  // #858: a club of the Haut-Rhin is no club of the Bas-Rhin's, whatever its name.
  expect(searchAgrClubs('beauval', directory, clubs, '67').map((c) => [c.agrNumber, c.organizationId]))
    .toEqual([['680902', 'agr-67'], ['680905', 'agr-67']])
})

it('finds an AGR club by its town, even one its name does not say', () => {
  const directory = ([['670109', 'STBG CTS'], ['670065', 'VALLEE DE LA HASEL TT'], ['670171', 'TT-SOUFFEL']])
    .map(([number, name]) => ({ value: number, number, name }))
  const names = (query: string) => searchAgrClubs(query, directory, [], '67').map((c) => [c.clubName, c.agrName])
  expect(names('strasbourg')).toEqual([['Strasbourg CTS', 'STBG CTS']])
  expect(names('oberhaslach').map((n) => n[1])).toEqual(['VALLEE DE LA HASEL TT'])
  expect(names('souffelweyersheim').map((n) => n[1])).toEqual(['TT-SOUFFEL'])
})

it('keeps room for each source', () => {
  const some = (n: number, prefix: string, key: 'ffttNumber' | 'agrNumber') => Array.from({ length: n }, (_, i) => ({
    clubName: `${prefix} ${i}`, ffttNumber: '', agrNumber: '', agrName: '', organizationId: '', [key]: `${i + 1}`,
  }))
  const shown = limitFoundClubs([...some(30, 'A', 'ffttNumber'), ...some(6, 'B', 'agrNumber')])
  expect(shown.filter((c) => c.ffttNumber)).toHaveLength(12)
  expect(shown.filter((c) => c.agrNumber)).toHaveLength(6)
})

describe('one club, two lines', () => {
  const fftt = (clubName: string, ffttNumber: string, clubId?: string): FoundClub =>
    ({ clubName, ffttNumber, agrNumber: '', agrName: '', organizationId: '', ...(clubId ? { clubId } : {}) })
  const agr = (clubName: string, agrNumber: string, clubId?: string): FoundClub =>
    ({ clubName, ffttNumber: '', agrNumber, agrName: clubName.toUpperCase(), organizationId: `agr-${agrNumber.slice(0, 2)}`, ...(clubId ? { clubId } : {}) })
  const a = agr('Valmont Laurentia', '670901')
  const f = fftt('Valmont Laurentia S.S.C.', '06670901')

  it('is ticked in both federations at once, from either side', () => {
    expect(toggleFoundClub([], a, [a, f])).toEqual([a, f])
    expect(toggleFoundClub([], f, [a, f])).toEqual([f, a])
  })
  it('and either line can be unticked, then ticked again', () => {
    expect(toggleFoundClub([a, f], f, [a, f])).toEqual([a])
    expect(toggleFoundClub([a], f, [a, f])).toEqual([a, f])
    expect(toggleFoundClub([a], a, [a, f])).toEqual([])
  })
  it('takes the FFTT’s name', () => {
    expect(asOneClub([a, f])).toEqual({
      clubName: 'Valmont Laurentia S.S.C.', ffttNumber: '06670901', agrNumber: '670901', agrName: 'VALMONT LAURENTIA', organizationId: 'agr-67',
    })
    expect(asOneClub([])).toBeNull()
  })
  it('is not guessed among several of a town: they are ticked by hand', () => {
    const [x, y] = [fftt('Valmont MJC', '06670902'), fftt('Valmont PPC', '06670903')]
    const one = agr('Valmont ASL', '670904')
    const found = [one, x, y]
    expect(found.map((c) => counterpartOf(c, found))).toEqual([undefined, undefined, undefined])
    expect(toggleFoundClub([one], x, found)).toEqual([one, x])
    // One club has one number in a federation: the second takes the first's place.
    expect(toggleFoundClub([one, x], y, found)).toEqual([y])
  })
  it('nor when two of the AGR would be the FFTT’s one', () => {
    const found = [f, a, agr('Valmont TT', '670905')]
    expect(found.map((c) => counterpartOf(c, found))).toEqual([undefined, undefined, undefined])
  })
  it('nor in another département, nor between two records of ours, to merge first (#730)', () => {
    const haut = fftt('Valmont Laurentia', '06680901')
    expect(counterpartOf(a, [a, haut])).toBeUndefined()
    const ours = [agr('Valmont Laurentia', '670901', 'x'), fftt('Valmont Laurentia', '06670901', 'y')]
    expect(toggleFoundClub([], ours[0], ours)).toEqual([ours[0]])
    expect(asOneClub(toggleFoundClub([], ours[1], [ours[1], a]))).toMatchObject({ clubId: 'y', agrNumber: '670901' })
  })
})
