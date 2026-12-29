/**
 * What an error report says (#887) — web, app and API.
 *
 * A technical message, where it happened and on which build. Never who: no
 * member, no club, no session. An error's own text can still carry a piece of
 * the data it tripped on, so it is scrubbed here, by whoever sends it and again
 * by the API, which does not take a client's word for it.
 *
 * No DOM and no React Native: the three sides share it.
 */

export type ErrorPlatform = 'web' | 'ios' | 'android' | 'server'

/**
 * - `screen`: a screen could not be drawn, and the member saw the error screen.
 * - `background`: something failed while the screen stayed up.
 * - `server`: the API answered 500.
 */
export type ErrorSource = 'screen' | 'background' | 'server'

export interface ErrorReport {
  platform: ErrorPlatform
  source: ErrorSource
  /** The screen's shape, never its address: « match/[gameId] », « joueurs/:id ». */
  screen: string
  message: string
  stack?: string
  /** The app's version, or the site's commit. */
  version?: string
  /** « iOS 27.1 », or the browser's own description of itself. */
  device?: string
}

const PLATFORMS: ErrorPlatform[] = ['web', 'ios', 'android', 'server']
const SOURCES: ErrorSource[] = ['screen', 'background', 'server']
const LIMITS = { screen: 120, message: 500, stack: 4000, version: 60, device: 250 } as const

/**
 * Take out what could name somebody or let someone in.
 *
 * Positions survive (« :1:234567 »): they are what a stack is for. No
 * lookbehind: an older Safari refuses the whole file over one.
 */
export function scrubErrorText(text: string): string {
  return text
    // V8 quotes the start of whatever would not parse — an answer from the API.
    .replace(/"[^]*"(?=(\.{3})? is not valid JSON)/g, '"…"')
    .replace(/[^\s<>"'()]+@[^\s<>"'()]+\.[a-z]{2,}/gi, '[e-mail]')
    // An invitation's link is a way in.
    .replace(/(\/invitation\/)[^\s/?#)"']+/g, '$1…')
    .replace(/(https?:\/\/[^\s?#)"']+)[?#][^\s)"':]*/g, '$1')
    // Session tokens, keys: long, and never without a digit.
    .replace(/[A-Za-z0-9_-]{24,}/g, (word) => (/\d/.test(word) ? '…' : word))
    .replace(/(^|[^\d:])(?:\+33|0)[ .-]?[1-9](?:[ .-]?\d{2}){4}(?!\d)/g, '$1[téléphone]')
    // Licences, and the numbers our ids are made of.
    .replace(/(^|[^\d:])\d{5,}/g, '$1…')
}

/** A web address as a screen: « /joueurs/user-12?x=1 » is « /joueurs/:id ». */
export function screenOfPath(pathname: string): string {
  const [first, ...rest] = pathname.split(/[?#]/)[0].split('/').filter(Boolean)
  return first ? `/${[first, ...rest.map(() => ':id')].join('/')}` : '/'
}

/** Anything can be thrown, a string and `undefined` included. */
export function errorText(error: unknown): { message: string; stack?: string } {
  if (error && typeof error === 'object') {
    const { name, message, stack } = error as { name?: unknown; message?: unknown; stack?: unknown }
    const said = typeof message === 'string' && message ? message : 'Erreur sans message'
    return {
      message: typeof name === 'string' && name && name !== 'Error' ? `${name}: ${said}` : said,
      ...(typeof stack === 'string' && stack ? { stack } : {}),
    }
  }
  return { message: error === undefined || error === null || error === '' ? 'Erreur sans message' : String(error) }
}

const cut = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim() ? scrubErrorText(value).trim().slice(0, max) : undefined

/** The report as it may travel and be kept — or null when it is not one. */
export function readErrorReport(input: unknown): ErrorReport | null {
  if (!input || typeof input !== 'object') return null
  const r = input as Record<string, unknown>
  const message = cut(r.message, LIMITS.message)
  if (!message) return null
  if (!PLATFORMS.includes(r.platform as ErrorPlatform) || !SOURCES.includes(r.source as ErrorSource)) return null
  const stack = cut(r.stack, LIMITS.stack)
  const version = cut(r.version, LIMITS.version)
  const device = cut(r.device, LIMITS.device)
  return {
    platform: r.platform as ErrorPlatform,
    source: r.source as ErrorSource,
    screen: cut(r.screen, LIMITS.screen) ?? '?',
    message,
    ...(stack ? { stack } : {}),
    ...(version ? { version } : {}),
    ...(device ? { device } : {}),
  }
}

/**
 * What makes two reports the same error: the same words on the same screen of
 * the same platform. Not the version nor the stack, whose positions move with
 * every build.
 */
export const errorKey = (r: ErrorReport): string =>
  [r.platform, r.source, r.screen, r.message.replace(/\d+/g, '#')].join('|')

/** No signal, a request given up: the app already says so, and it is nobody's bug. */
const EXPECTED = [
  /^(TypeError: )?(Failed to fetch|Load failed|fetch failed|cancelled$|Network request (failed|timed out)|NetworkError when)/i,
  /^(TypeError: )?The (network connection was lost|Internet connection appears to be offline|request timed out)/i,
  // A tab opened before a deploy asking for a file that is gone.
  /dynamically imported module|Importing a module script failed/i,
  /^AbortError/,
  // Browser noise, and scripts that are not ours.
  /ResizeObserver loop/, /^Script error\.?$/,
]

/**
 * Whether an error nobody saw is worth a report. One that took a screen down
 * always is, and never asks.
 */
export function isWorthReporting(error: unknown): boolean {
  // The API answered, and refused: a 500 is reported from its own side.
  if (error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number') return false
  const { message, stack } = errorText(error)
  if (stack && /(chrome|moz|safari-web|safari)-extension:\/\//.test(stack)) return false
  return !EXPECTED.some((expected) => expected.test(message))
}

/** One launch says each thing once, and no more than this in all. */
export const MAX_REPORTS_PER_LAUNCH = 5

export interface ErrorOccurrence {
  source: 'screen' | 'background'
  /** React's list of the components it was drawing. */
  componentStack?: string | null
}

/**
 * The clients' reporter: `about` says where we are, `post` sends. Resolves once
 * the attempt is over and never throws — it runs when something already failed.
 */
export function createErrorReporter(
  about: () => Pick<ErrorReport, 'platform' | 'screen' | 'version' | 'device'>,
  post: (report: ErrorReport) => Promise<unknown>,
): (error: unknown, occurrence: ErrorOccurrence) => Promise<void> {
  const said = new Set<string>()
  return async (error, { source, componentStack }) => {
    try {
      if (source === 'background' && !isWorthReporting(error)) return
      const { message, stack } = errorText(error)
      const report = readErrorReport({
        ...about(), source, message,
        // The components first: a minified stack names nothing.
        stack: [componentStack?.trim().split('\n').slice(0, 12).join('\n'), stack].filter(Boolean).join('\n\n'),
      })
      if (!report) return
      // Not by source: an error drawn on screen also reaches the global handler.
      const key = errorKey({ ...report, source: 'screen' })
      if (said.has(key) || said.size >= MAX_REPORTS_PER_LAUNCH) return
      said.add(key)
      await post(report)
    } catch { /* A report that fails must not be a second failure. */ }
  }
}
