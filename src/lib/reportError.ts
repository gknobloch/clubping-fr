import { COMMIT_SHA } from '@/lib/preview'
import { createErrorReporter, screenOfPath } from '@/lib/errorReports'

/** The build, as an error report and « Signaler un problème » name it. */
export const SITE_VERSION = COMMIT_SHA ? COMMIT_SHA.slice(0, 7) : 'dev'

/**
 * Tell our own server a screen or an operation failed (#887). `keepalive`: the
 * member is about to reload. No session on it — a report names nobody.
 */
export const reportError = createErrorReporter(
  () => ({
    platform: 'web',
    screen: screenOfPath(window.location.pathname),
    version: SITE_VERSION,
    device: navigator.userAgent,
  }),
  (report) => fetch('/api/error-reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
    credentials: 'omit',
    keepalive: true,
  }),
)

/** What fails outside a render: a tap's handler, a promise nobody awaited. */
export function listenForErrors(): void {
  window.addEventListener('error', (e) => {
    void reportError(e.error ?? e.message, { source: 'background' })
  })
  window.addEventListener('unhandledrejection', (e) => {
    void reportError(e.reason, { source: 'background' })
  })
}
