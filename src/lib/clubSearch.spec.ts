import { describe, expect, it } from 'vitest'
import type { Club } from '@/types'
import { clubNameMatches, clubNumberOf, ffttSearchTerm, mergeFoundClubs, parseClubListXml, searchAgrClubs, searchOwnClubs } from './clubSearch'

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
