import { describe, it, expect, vi } from 'vitest'
import type { Club } from '../types'
import type { AgrDirectoryRef } from './agrDirectory'
import type { AgrSite } from './agrSites'
import { AGR_CLUBS, agrPage } from './__fixtures__/agrDirectory'
import { clubsMissingVenue, fillVenuesFromFftt, venueFromClubDetailXml } from './clubVenues'

const club = (id: string, over: Partial<Club> = {}): Club => ({
  id, affiliationNumber: id.replace('club-', ''), displayName: id, isArchived: false, addresses: [], channels: [],
  ...over,
})

const detail = (numero: string, salle: { nom?: string; adresse?: string; cp?: string; ville?: string }) =>
  `<liste><club><numero>${numero}</numero><nom>CLUB ${numero}</nom>` +
  `<nomsalle>${salle.nom ?? ''}</nomsalle><adressesalle1>${salle.adresse ?? ''}</adressesalle1>` +
  `<codepsalle>${salle.cp ?? ''}</codepsalle><villesalle>${salle.ville ?? ''}</villesalle></club></liste>`

describe('clubsMissingVenue (#613)', () => {
  it('asks only about live clubs with a number and no address', () => {
    const clubs = [
      club('club-1'),
      club('club-2', { addresses: [{ id: 'a', label: 'Salle', street: 'x', postalCode: '1', city: 'y', isDefault: true }] }),
      club('club-3', { isArchived: true }),
      club('club-4', { affiliationNumber: '' }),
    ]
    expect(clubsMissingVenue(clubs).map((c) => c.id)).toEqual(['club-1'])
  })
})

describe('venueFromClubDetailXml', () => {
  it('reads the hall, its address and its town', () => {
    expect(venueFromClubDetailXml(detail('1', { nom: 'Gymnase Jean Moulin', adresse: '3 rue du Stade', cp: '88000', ville: 'EPINAL' })))
      .toEqual({ label: 'Gymnase Jean Moulin', street: '3 rue du Stade', postalCode: '88000', city: 'Epinal' })
  })

  it('names an unnamed hall « Salle », and keeps a town with no street', () => {
    expect(venueFromClubDetailXml(detail('1', { ville: 'EPINAL' })))
      .toEqual({ label: 'Salle', street: '', postalCode: '', city: 'Epinal' })
  })

  it('gives nothing when FFTT names no place at all', () => {
    expect(venueFromClubDetailXml(detail('1', { nom: 'Gymnase' }))).toBeNull()
    expect(venueFromClubDetailXml('<liste></liste>')).toBeNull()
  })
})

describe('fillVenuesFromFftt', () => {
  it('writes each hall FFTT gives, and tallies what it could not', async () => {
    const xml: Record<string, string | null> = {
      '1': detail('1', { adresse: '3 rue du Stade', cp: '88000', ville: 'EPINAL' }),
      '2': detail('2', {}),
      '3': null,
      '4': detail('4', { ville: 'VITTEL' }),
    }
    const write = vi.fn(async (clubId: string) => clubId !== 'club-4')
    const progress = vi.fn()

    const result = await fillVenuesFromFftt(
      ['club-1', 'club-2', 'club-3', 'club-4'].map((id) => club(id)),
      { fetchXml: async (n) => xml[n], write, onProgress: progress },
    )

    expect(result).toEqual({ filled: 1, noInfo: 1, failed: 2 })
    expect(write).toHaveBeenCalledWith('club-1', { label: 'Salle', street: '3 rue du Stade', postalCode: '88000', city: 'Epinal' })
    expect(write).toHaveBeenCalledTimes(2)
    expect(progress).toHaveBeenLastCalledWith(4, 4)
  })

  it('asks FFTT nothing when every club already has its address', async () => {
    const fetchXml = vi.fn()
    const addressed = club('club-1', {
      addresses: [{ id: 'a', label: 'Salle', street: 'x', postalCode: '1', city: 'y', isDefault: true }],
    })
    expect(await fillVenuesFromFftt([addressed], { fetchXml, write: vi.fn() }))
      .toEqual({ filled: 0, noInfo: 0, failed: 0 })
    expect(fetchXml).not.toHaveBeenCalled()
  })

  // #857 — a club of the AGR alone has no FFTT record: its hall is on the AGR's site.
  it('reads the hall of a club of the AGR alone in the directory of its site, each read once (#857, #858)', async () => {
    const agr = (id: string, number: string, organizationId = 'agr-68') => club(id, {
      affiliationNumber: '', displayName: id, affiliations: [{ federationId: 'agr', affiliationNumber: number, organizationId }],
    })
    const clubs = [agr('Landser ASL', '680036'), agr('Inconnu TT', ''), agr('Bas-Rhin TT', '670001', 'agr-67')]
    expect(clubsMissingVenue(clubs).map((c) => c.id)).toEqual(['Landser ASL', 'Inconnu TT', 'Bas-Rhin TT'])
    const fetchXml = vi.fn()
    const fetchAgr = vi.fn(async (ref: AgrDirectoryRef, site: AgrSite) => (site === '68' ? agrPage(ref) : AGR_CLUBS))
    const write = vi.fn(async () => true)
    expect(await fillVenuesFromFftt(clubs, { fetchXml, fetchAgr, write })).toEqual({ filled: 1, noInfo: 2, failed: 0 })
    expect(write).toHaveBeenCalledWith('Landser ASL', { label: 'Salle Communale', street: 'Rue du Stade', postalCode: '', city: 'Landser' })
    expect(fetchAgr.mock.calls).toHaveLength(3)
    expect(fetchAgr.mock.calls).toEqual(expect.arrayContaining([[{ page: 'clubs' }, '68'], [{ page: 'club', club: '680036' }, '68'], [{ page: 'clubs' }, '67']]))
    expect(fetchXml).not.toHaveBeenCalled()
    expect(await fillVenuesFromFftt(clubs, { fetchXml, fetchAgr: async () => null, write })).toEqual({ filled: 0, noInfo: 0, failed: 3 })
  })
})
