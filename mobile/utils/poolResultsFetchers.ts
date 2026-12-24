// How the app reads a poule's published results (#804, #831): straight from
// the phone, both sources. The FFTT's dafunker blocks Cloudflare, and the
// AGR's site — results and match sheets (#846) — sends no CORS header — which binds a browser, not the app — so
// neither goes through our API here. The web relays the AGR's through it.
import { fetchTextFromBrowser } from '@shared/lib/ffttClient'
import { fetchAgrPageDirect } from '@shared/lib/agrResults'
import { fetchAgrSheetDirect } from '@shared/lib/agrGameSheet'
import type { ResultsFetchers } from '@shared/lib/poolResults'

export const RESULTS_FETCHERS: ResultsFetchers = {
  fftt: fetchTextFromBrowser,
  agr: (ref, site) => fetchAgrPageDirect(ref, site),
  agrSheet: (ref, site) => fetchAgrSheetDirect(ref, site),
}
