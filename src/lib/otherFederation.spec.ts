import { describe, expect, it, vi } from 'vitest'
import { agrPage } from './__fixtures__/agrDirectory'
import { holderOf, knownNumbers, namedByBoth, readOtherFederation } from './otherFederation'

const fetchers = (search = '<liste/>') => ({
  agr: vi.fn(async (ref: { page: string }) => agrPage(ref)),
  ffttSearch: vi.fn(async () => search),
  ffttClub: vi.fn(async (n: string) => `<liste><club><numero>${n}</numero><nom>LANDSER TT</nom></club></liste>`),
})
const club = (o = {}) => ({ clubName: 'Landser TT', ffttNumber: '', agrNumber: '', agrName: '', organizationId: '', ...o })

describe('a club in its other federation (#852)', () => {
  it('is found by its town, on the site of its département', async () => {
    const f = fetchers()
    expect(await readOtherFederation(club({ ffttNumber: '06680999' }), f)).toMatchObject({
      source: 'AGR', number: '680036', name: 'LANDSER ASL', contact: { firstName: 'Léa', lastName: 'Dubois' },
    })
    expect(f.agr.mock.calls[0]).toEqual([{ page: 'clubs' }, '68'])
  })
  it('is looked for at the FFTT in the same département only', async () => {
    const xml = (n: string) => `<liste><club><numero>${n}</numero><nom>LANDSER TT</nom></club></liste>`
    const agr = club({ clubName: 'Landser ASL', agrNumber: '680036', organizationId: 'agr-68' })
    expect(await readOtherFederation(agr, fetchers(xml('06680999')))).toMatchObject({ source: 'FFTT', number: '06680999' })
    expect(await readOtherFederation(agr, fetchers(xml('06670999')))).toBeNull()
  })
  it('is not guessed among several clubs of a town', async () => {
    const xml = '<liste><club><numero>06680998</numero><nom>LANDSER PPC</nom></club><club><numero>06680999</numero><nom>LANDSER TT</nom></club></liste>'
    expect(await readOtherFederation(club({ clubName: 'Landser ASL', agrNumber: '680036' }), fetchers(xml))).toBeNull()
  })
  it('asks nothing outside the AGR’s départements, nor when both numbers are known', async () => {
    const f = fetchers()
    expect(await readOtherFederation(club({ ffttNumber: '06570999' }), f)).toBeNull()
    expect(await readOtherFederation(club({ ffttNumber: '06680999', agrNumber: '680036' }), f)).toBeNull()
    expect(f.agr).not.toHaveBeenCalled()
  })
  it('says nothing when the site does not answer', async () => {
    expect(await readOtherFederation(club({ ffttNumber: '06680999' }), { ...fetchers(), agr: async () => null })).toBeNull()
  })
})

describe('the people both federations name', () => {
  const record = {
    contact: { firstName: 'Jean Luc', lastName: 'Morel' },
    people: [{ email: 'Club@example.fr', firstName: '', lastName: '' }],
  }
  it('are found by name — accents, case and order aside — or by address', () => {
    expect(namedByBoth([{ email: 'a@example.fr', firstName: 'Jean-Luc', lastName: 'MOREL' }], record)).toHaveLength(1)
    expect(namedByBoth([{ email: 'club@example.fr', firstName: 'Léa', lastName: 'Dubois' }], record)).toHaveLength(1)
  })
  it('are not somebody of the same family, nor two blanks', () => {
    expect(namedByBoth([{ email: '', firstName: 'Paul', lastName: 'Morel' }, { email: '', firstName: '', lastName: '' }, { lastName: 'Morel' }], record)).toEqual([])
  })
})

it('reads a club of ours, and who holds a number', () => {
  const ours = { displayName: 'Landser ASL', affiliationNumber: '', affiliations: [{ federationId: 'agr', affiliationNumber: '680036', organizationId: 'agr-68' }] }
  expect(knownNumbers(ours)).toMatchObject({ ffttNumber: '', agrNumber: '680036', organizationId: 'agr-68' })
  expect(holderOf({ source: 'AGR', number: '680036' }, [ours])).toBe(ours)
  expect(holderOf({ source: 'FFTT', number: '680036' }, [ours])).toBeUndefined()
})
