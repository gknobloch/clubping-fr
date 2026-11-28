// ---------------------------------------------------------------------------
// Sharing the journée flyer as a file (#783)
//
// `expo-sharing` is new in 1.10.0, and an update reaches older binaries,
// where it throws on import. What is pinned: the PNG is written, then shared
// through the module where it exists; without it, iOS still shares the file
// URL through React Native's own sheet, and Android says « update the app ».
// ---------------------------------------------------------------------------

const mockWrites: { uri: string; content: string; encoding?: string }[] = []
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class {
    uri: string
    exists = false
    constructor(dir: { uri: string }, name: string) {
      this.uri = `${dir.uri}${name}`
    }
    create() {}
    delete() {}
    write(content: string, options?: { encoding?: string }) {
      mockWrites.push({ uri: this.uri, content, encoding: options?.encoding })
    }
  },
}))

const mockShareAsync = jest.fn(async () => {})
/** A fresh module registry: the module present or not, on one platform. */
function load({ module, os = 'ios' }: { module: boolean; os?: 'ios' | 'android' }) {
  jest.resetModules()
  jest.doMock('expo-sharing', () => {
    if (!module) throw new Error('Cannot find native module ExpoSharing')
    return { isAvailableAsync: async () => true, shareAsync: mockShareAsync }
  })
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh registry, after resetModules
  const RN = require('react-native') as typeof import('react-native')
  Object.defineProperty(RN.Platform, 'OS', { value: os, configurable: true })
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { sharePng } = require('@/utils/imageShare') as typeof import('@/utils/imageShare')
  return { sharePng, Share: RN.Share }
}

afterEach(() => {
  mockWrites.length = 0
  mockShareAsync.mockClear()
})

it('écrit le PNG puis le partage par le module', async () => {
  const { sharePng } = load({ module: true })
  await expect(sharePng('QUJD', 'journee-5.png', 'Journée 5')).resolves.toBe('shared')
  expect(mockWrites).toEqual([{ uri: 'file:///cache/journee-5.png', content: 'QUJD', encoding: 'base64' }])
  expect(mockShareAsync).toHaveBeenCalledWith('file:///cache/journee-5.png', expect.objectContaining({ mimeType: 'image/png' }))
})

it('sans le module, partage le fichier par la feuille de React Native sur iOS', async () => {
  const { sharePng, Share } = load({ module: false, os: 'ios' })
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction })
  await expect(sharePng('QUJD', 'journee-5.png', 'Journée 5')).resolves.toBe('shared')
  expect(share).toHaveBeenCalledWith({ url: 'file:///cache/journee-5.png', title: 'Journée 5' })
})

it('sans le module, sur Android, demande une mise à jour sans rien écrire', async () => {
  const { sharePng } = load({ module: false, os: 'android' })
  await expect(sharePng('QUJD', 'journee-5.png', 'Journée 5')).resolves.toBe('unavailable')
  expect(mockWrites).toEqual([])
})
