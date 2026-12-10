import { Alert, Linking, Platform } from 'react-native'
import type { ClubChannelType } from '@shared/types'
import { formatAddress, mapsSearchUrl } from '@shared/lib/address'

// Club helpers, kept out of the screen: a file under app/ is a route, and
// expo-router expects a route to export a component, not utilities (#365).

/** Channel labels, matching the web's CHANNEL_TYPES (ClubDetailView.tsx). */
export const CHANNEL_LABELS: Record<ClubChannelType, string> = {
  website: 'Site web',
  whatsapp: 'WhatsApp',
  facebook: 'Facebook',
  other: 'Autre',
}

// One line, as one would write it on an envelope. Shared with the web, which
// prints the same address in the club screen and hands it to a calendar (#426).
export { formatAddress }

/**
 * The maps apps to try for a search — an address, or a town (#611) — in
 * order, the first that opens winning (#795).
 *
 * iOS has no link for "the member's default navigation app": `maps://` is
 * Apple Maps' own scheme, and once Apple Maps is deleted nothing answers it —
 * a member who navigates with Google Maps or Waze got nowhere. So Apple Maps
 * first (it is there on almost every iPhone), then Google Maps and Waze by
 * their schemes, then the Google Maps search on the web, which Safari always
 * opens. No `canOpenURL`: it needs `LSApplicationQueriesSchemes`, a native
 * change no OTA update can carry; `openURL` itself says whether an app took
 * the link, which is all the chain needs.
 *
 * Android's `geo:` already lets the system pick (and ask), with the web as
 * the fallback for a phone with no maps app at all.
 */
export function mapsQueryUrls(query: string): string[] {
  const q = encodeURIComponent(query)
  const web = mapsSearchUrl(query)
  return Platform.select({
    ios: [`maps://?q=${q}`, `comgooglemaps://?q=${q}`, `waze://?q=${q}`, web],
    android: [`geo:0,0?q=${q}`, web],
    default: [web],
  })
}

/**
 * Open a search in the first maps app that takes it (see `mapsQueryUrls`).
 * Resolves to the URL that opened, or null — after telling the member —
 * when not even the browser would.
 */
export async function openMaps(query: string): Promise<string | null> {
  for (const url of mapsQueryUrls(query)) {
    try {
      await Linking.openURL(url)
      return url
    } catch {
      // Nothing answers this one: try the next.
    }
  }
  Alert.alert('Impossible d\'ouvrir le plan', query)
  return null
}
