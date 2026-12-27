import { describe, it, expect } from 'vitest'
import type { PlayerSeasonLicence } from '@/types'
import { clubLicences, unlicensedIds } from './seasonLicences'

// #488 — a licence not validated for the season is a fact the import already
// establishes and used to throw away. The care here is entirely about the third
// state: no row is not the same as no licence.

const rows: PlayerSeasonLicence[] = [
  { seasonId: '26', playerId: 'p1' },
  { seasonId: '26', playerId: 'p2' },
  { seasonId: '27', playerId: 'p3' },
]
const IDS = ['p1', 'p2', 'p3']
const CLUB = IDS.map((id) => ({ id }))

describe('clubLicences', () => {
  it('says who the federation listed, and who it did not', () => {
    const { statusOf } = clubLicences(rows, '26', CLUB)
    expect(statusOf('p1')).toBe('validated')
    expect(statusOf('p3')).toBe('missing')
  })

  // The whole reason this is a three-state answer: a club that has never
  // imported must not have its entire roster flagged.
  it('has no opinion at all before the club has imported', () => {
    const { imported, statusOf, missing } = clubLicences([], '26', CLUB)
    expect(imported).toBe(false)
    expect(statusOf('p1')).toBe('unknown')
    expect(missing(IDS)).toEqual([])
  })

  it('reads only its own club — another club having imported proves nothing', () => {
    const otherClub = clubLicences(rows, '26', [{ id: 'p9' }])
    expect(otherClub.imported).toBe(false)
    expect(otherClub.statusOf('p9')).toBe('unknown')
  })

  it('answers per season, since a licence is validated for one', () => {
    expect(clubLicences(rows, '27', CLUB).statusOf('p1')).toBe('missing')
    expect(clubLicences(rows, '27', CLUB).statusOf('p3')).toBe('validated')
  })

  it('has no opinion without a season either', () => {
    expect(clubLicences(rows, undefined, CLUB).statusOf('p1')).toBe('unknown')
  })

  it('picks the unlicensed out of a line-up, in the order given', () => {
    const { missing } = clubLicences(rows, '26', CLUB)
    expect(missing(['p3', 'p1', 'p2'])).toEqual(['p3'])
    expect(missing(['p1', 'p2'])).toEqual([])
  })
})

describe('unlicensedIds', () => {
  const club = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]

  it('is the set a list of names needs', () => {
    expect(unlicensedIds(rows, '26', club)).toEqual(new Set(['p3']))
  })

  // #852 — the listing is the FFTT's. An AGR licence is a licence.
  it('does not say « sans licence » of a member another federation licensed', () => {
    const both = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3', licences: [{ federationId: 'agr', number: '680001' }] }, { id: 'p4' }]
    expect(unlicensedIds(rows, '26', both)).toEqual(new Set(['p4']))
    // Under an FFTT team it is the FFTT's that counts; under an AGR one, nothing is said.
    expect(unlicensedIds(rows, '26', both, 'fftt')).toEqual(new Set(['p3', 'p4']))
    expect(unlicensedIds(rows, '26', both, 'agr')).toEqual(new Set())
  })

  it('is empty for a club that has never imported — not "everyone"', () => {
    expect(unlicensedIds([], '26', club)).toEqual(new Set())
  })
})
