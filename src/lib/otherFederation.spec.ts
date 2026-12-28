import { describe, expect, it, vi } from 'vitest'
import { agrPage } from './__fixtures__/agrDirectory'
import { federationsNaming, holderOf, knownNumbers, leftOut, namedByBoth, peopleOfBoth, readOtherFederation, type PublishedRecord } from './otherFederation'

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

describe('whom to invite of a club known in both (#852)', () => {
  const lea = { email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois' }
  const paul = { email: 'paul@example.fr', firstName: 'Paul', lastName: 'Morel' }
  const of = (source: 'FFTT' | 'AGR', people: (typeof lea)[], contact = people[0]): PublishedRecord =>
    ({ source, number: '', name: '', people, contact: { firstName: contact.firstName, lastName: contact.lastName } })
  const box = { email: 'club@example.fr', firstName: '', lastName: '' }

  it('is each federation’s correspondent, and one alone when it is the same person', () => {
    expect(peopleOfBoth([of('FFTT', [lea]), of('AGR', [paul])])).toEqual([lea, paul])
    expect(peopleOfBoth([of('FFTT', [lea]), of('AGR', [{ ...lea, email: 'autre@example.fr' }, box])])).toEqual([lea])
    expect(peopleOfBoth([of('FFTT', [lea])])).toEqual([lea])
  })
  it('has each run the side that names them, and nobody guessed for somebody typed in (#877)', () => {
    const both = [of('FFTT', [lea]), of('AGR', [paul])]
    expect([lea, paul].map((p) => federationsNaming(p, both))).toEqual([['fftt'], ['agr']])
    expect(federationsNaming(lea, [both[0], of('AGR', [{ ...lea, email: 'autre@example.fr' }])])).toEqual(['fftt', 'agr'])
    expect(federationsNaming(box, both)).toBeUndefined()
  })
  it('takes the address from the federation that publishes one', () => {
    expect(peopleOfBoth([of('FFTT', [], lea), of('AGR', [lea])])).toEqual([lea])
  })
  it('says which federation would have nobody, and not when somebody else was typed for both', () => {
    const both = [of('FFTT', [lea]), of('AGR', [paul])]
    expect(leftOut([lea], both)?.source).toBe('AGR')
    expect(leftOut([paul], both)?.source).toBe('FFTT')
    expect(leftOut([lea, paul], both)).toBeNull()
    expect(leftOut([{ ...lea, email: 'moi@example.fr', lastName: 'Autre' }], both)).toBeNull()
    expect(leftOut([lea], [both[0]])).toBeNull()
    expect(leftOut([lea], [both[0], of('AGR', [], paul)])?.source).toBe('AGR')
  })
})

it('reads a club of ours, and who holds a number', () => {
  const ours = { displayName: 'Landser ASL', affiliationNumber: '', affiliations: [{ federationId: 'agr', affiliationNumber: '680036', organizationId: 'agr-68' }] }
  expect(knownNumbers(ours)).toMatchObject({ ffttNumber: '', agrNumber: '680036', organizationId: 'agr-68' })
  expect(holderOf({ source: 'AGR', number: '680036' }, [ours])).toBe(ours)
  expect(holderOf({ source: 'FFTT', number: '680036' }, [ours])).toBeUndefined()
})
