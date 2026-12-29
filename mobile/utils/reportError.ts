// Telling our own server that a screen or an operation failed (#887). The words
// and what they may say are src/lib/errorReports.ts, shared with the website.
import { Platform } from 'react-native'
import type * as UpdatesModule from 'expo-updates'
import { createErrorReporter } from '@shared/lib/errorReports'
import { apiUrl, CLIENT_VERSION } from '@/constants/api'

// Native, and it may throw on import in a binary built without it — which must
// not be the end of the app that reports its errors. Imported from nowhere else.
let Updates: typeof UpdatesModule | null = null
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Updates = require('expo-updates') as typeof UpdatesModule
} catch {
  Updates = null
}

/** « 1.13.0 », or « 1.13.0 (0b7e52) » once an over-the-air update replaced its JavaScript. */
export function appVersion(): string {
  const update = Updates && !Updates.isEmbeddedLaunch ? Updates.updateId : null
  return `${CLIENT_VERSION ?? '?'}${update ? ` (${update.slice(0, 6)})` : ''}`
}

export function deviceLabel(): string {
  if (Platform.OS === 'ios') return `${Platform.isPad ? 'iPadOS' : 'iOS'} ${Platform.Version}`
  return Platform.OS === 'android' ? `Android ${Platform.Version} (API)` : Platform.OS
}

// The route's shape (« match/[gameId] »), written by ScreenTracker.
let currentScreen = 'démarrage'
export function setCurrentScreen(segments: readonly string[]): void {
  currentScreen = segments.filter((s) => !s.startsWith('(')).join('/') || 'accueil'
}

const send = createErrorReporter(
  () => ({
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    screen: currentScreen,
    version: appVersion(),
    device: deviceLabel(),
  }),
  // No session on it: a report names nobody.
  (report) => fetch(apiUrl('/error-reports'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  }),
)

/** Nothing leaves a development build: its errors are on the developer's screen. */
export const reportError: typeof send = async (error, occurrence) => {
  if (!__DEV__) await send(error, occurrence)
}

/**
 * Start the app afresh, as a cold start would. False where it cannot be done —
 * a development build — and the caller redraws instead.
 */
export async function reloadApp(): Promise<boolean> {
  if (__DEV__ || !Updates) return false
  try {
    await Updates.reloadAsync()
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// What fails outside a render: a tap's handler, a promise nobody awaited.
// ---------------------------------------------------------------------------

type FatalListener = (error: unknown) => void
let onFatal: FatalListener | null = null

/** The error screen, once it is there to be shown (ErrorBoundary). */
export function onFatalError(listener: FatalListener): () => void {
  onFatal = listener
  return () => { if (onFatal === listener) onFatal = null }
}

type Handler = (error: unknown, isFatal?: boolean) => void
interface ErrorGlobals {
  ErrorUtils?: { getGlobalHandler: () => Handler; setGlobalHandler: (handler: Handler) => void }
  HermesInternal?: {
    enablePromiseRejectionTracker?: (options: {
      allRejections: boolean
      onUnhandled: (id: number, reason: unknown) => void
    }) => void
  }
}

/** Long enough for a request, short enough for a member looking at a frozen app. */
const LAST_WORDS_MS = 1500

/**
 * React Native closes the app on an error no code caught. In a release build we
 * show the error screen instead; before there is one, the app closes as it
 * did, once the report has had a moment to leave.
 */
export function handleGlobalError(previous: Handler | undefined): Handler {
  return (error, isFatal) => {
    const reported = reportError(error, { source: isFatal ? 'screen' : 'background' })
    if (isFatal && onFatal) {
      onFatal(error)
      return
    }
    if (!isFatal) {
      previous?.(error, isFatal)
      return
    }
    void Promise.race([reported, new Promise((done) => setTimeout(done, LAST_WORDS_MS))])
      .then(() => previous?.(error, isFatal))
  }
}

let listening = false
/** Once, before anything is drawn. A development build keeps React Native's own red screen. */
export function listenForErrors(): void {
  if (__DEV__ || listening) return
  listening = true
  const { ErrorUtils, HermesInternal } = globalThis as unknown as ErrorGlobals
  ErrorUtils?.setGlobalHandler(handleGlobalError(ErrorUtils.getGlobalHandler()))
  // React Native only turns this on in development: in a release, a promise that
  // fails with nobody waiting for it says nothing at all.
  try {
    HermesInternal?.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, reason) => {
        void reportError(reason, { source: 'background' })
      },
    })
  } catch { /* An engine without it: these errors stay silent, as before. */ }
}
