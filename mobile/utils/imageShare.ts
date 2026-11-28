// Sharing a picture — the journée flyer (#783) — as a file, through the
// system's share sheet.
//
// `expo-sharing` is the one place `Share.share` falls short: React Native's
// own sheet shares text on Android, never a file. It is a native module, new
// in 1.10.0, and the app takes over-the-air updates for the binary it runs
// (`runtimeVersion: appVersion`): this JavaScript can reach a binary built
// without it, where the module throws on import. Required once, in a try,
// like `documentPicker.ts` — and imported from nowhere else.
//
// `expo-file-system` writes the PNG first. It ships inside `expo` itself, so
// every binary has it.
import { Platform, Share } from 'react-native'
import { File, Paths } from 'expo-file-system'
import type * as SharingModule from 'expo-sharing'

let Sharing: typeof SharingModule | null = null
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Sharing = require('expo-sharing') as typeof SharingModule
} catch {
  Sharing = null
}

/**
 * `shared` once the sheet closed (whatever the member picked — neither
 * platform says), `unavailable` on an Android binary without the module,
 * which only a store update cures, `failed` when the file could not be
 * written or the sheet not opened.
 */
export type ImageShareResult = 'shared' | 'unavailable' | 'failed'

export async function sharePng(base64: string, fileName: string, title: string): Promise<ImageShareResult> {
  // Without the module, iOS still shares a file URL through React Native's
  // own sheet; Android does not, so there is no point writing anything.
  if (!Sharing && Platform.OS !== 'ios') return 'unavailable'
  let uri: string
  try {
    const file = new File(Paths.cache, fileName)
    if (file.exists) file.delete()
    file.create()
    file.write(base64, { encoding: 'base64' })
    uri = file.uri
  } catch {
    return 'failed'
  }
  try {
    if (Sharing && (await Sharing.isAvailableAsync())) {
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: title })
      return 'shared'
    }
    if (Platform.OS === 'ios') {
      await Share.share({ url: uri, title })
      return 'shared'
    }
    return 'unavailable'
  } catch {
    return 'failed'
  }
}
