import { Alert, Linking, Platform } from 'react-native'
import type { Address } from '@shared/types'
import { formatAddress, mapsQueryUrls, openMaps } from './club'

const address: Address = {
  id: 'a1',
  label: 'Salle des sports',
  street: '12 rue du Stade',
  postalCode: '68170',
  city: 'Rixheim',
  isDefault: true,
}

const query = '12 rue du Stade, 68170 Rixheim'
const q = encodeURIComponent(query)
const web = `https://www.google.com/maps/search/?api=1&query=${q}`

describe('formatAddress', () => {
  it('writes the address on one line', () => {
    expect(formatAddress(address)).toBe(query)
  })
})

describe('mapsQueryUrls', () => {
  afterEach(() => jest.restoreAllMocks())

  // jest-expo runs as iOS. Apple Maps first, then the apps a member may have
  // made their default instead, then the web, which always opens (#795).
  it('tries Apple Maps, Google Maps, Waze, then the web on iOS', () => {
    expect(mapsQueryUrls(query)).toEqual([
      `maps://?q=${q}`,
      `comgooglemaps://?q=${q}`,
      `waze://?q=${q}`,
      web,
    ])
  })

  it('lets Android pick through geo:, with the web behind it', () => {
    jest.spyOn(Platform, 'select').mockImplementation((spec) => (spec as { android: unknown }).android)
    expect(mapsQueryUrls(query)).toEqual([`geo:0,0?q=${q}`, web])
  })

  it('escapes characters that would truncate the query', () => {
    for (const url of mapsQueryUrls('1 rue des Fleurs & Jardins, 68170 Rixheim')) {
      expect(url).not.toContain(' ')
      expect(url).toContain('%26') // &
    }
  })
})

describe('openMaps', () => {
  // jest.setup already mocks Linking.openURL: a spy on it keeps its calls
  // from one test to the next unless they are cleared.
  afterEach(() => {
    jest.clearAllMocks()
    jest.restoreAllMocks()
  })

  /** openURL that rejects — as iOS does — for every scheme but `opens`. */
  const onlyOpens = (opens: (url: string) => boolean) =>
    jest.spyOn(Linking, 'openURL').mockImplementation(async (url: string) => {
      if (!opens(url)) throw new Error(`Unable to open URL: ${url}`)
      return true
    })

  it('stops at Apple Maps when it is there', async () => {
    const open = onlyOpens(() => true)
    await expect(openMaps(query)).resolves.toBe(`maps://?q=${q}`)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('opens Google Maps on an iPhone without Apple Maps (#795)', async () => {
    const open = onlyOpens((url) => url.startsWith('comgooglemaps://'))
    await expect(openMaps(query)).resolves.toBe(`comgooglemaps://?q=${q}`)
    expect(open.mock.calls.map(([url]) => url)).toEqual([`maps://?q=${q}`, `comgooglemaps://?q=${q}`])
  })

  it('opens Waze when it is the only maps app', async () => {
    onlyOpens((url) => url.startsWith('waze://'))
    await expect(openMaps(query)).resolves.toBe(`waze://?q=${q}`)
  })

  it('falls back to Google Maps on the web when no maps app answers', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    onlyOpens((url) => url.startsWith('https://'))
    await expect(openMaps(query)).resolves.toBe(web)
    expect(alert).not.toHaveBeenCalled()
  })

  it('says so, with the address, when nothing opens at all', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    onlyOpens(() => false)
    await expect(openMaps(query)).resolves.toBeNull()
    expect(alert).toHaveBeenCalledWith("Impossible d'ouvrir le plan", query)
  })
})
