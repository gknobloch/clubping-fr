import { describe, expect, it, vi } from 'vitest'
import {
  MAX_REPORTS_PER_LAUNCH, createErrorReporter, errorKey, errorText, isWorthReporting, readErrorReport,
  screenOfPath, scrubErrorText,
} from './errorReports'
import { CONTACT_EMAIL, problemMailto } from './contact'

// #887 — a report says what broke, never who it broke for.

describe('scrubErrorText', () => {
  it.each([
    ['no row for camille.durand@example.fr', 'no row for [e-mail]'],
    ['at /invitation/abcDEF for x', 'at /invitation/… for x'],
    ['https://clubping.fr/joueurs?suivi=x&nom=Durand:12:5', 'https://clubping.fr/joueurs:12:5'],
    ['Bearer 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 'Bearer …'],
    ['tel 06 12 34 56 78', 'tel [téléphone]'],
    ['tel +33612345678.', 'tel [téléphone].'],
    ['licence 6812345 inconnue', 'licence … inconnue'],
    ['club-fftt-06680011', 'club-fftt-…'],
    ['Unexpected token \'N\', "Nathan Tho"... is not valid JSON', 'Unexpected token \'N\', "…"... is not valid JSON'],
  ])('%s', (before, after) => expect(scrubErrorText(before)).toBe(after))

  it('keeps what makes a stack useful: names, files, positions', () => {
    const stack = 'at teamsLeavingTheirPouleForAnother (https://clubping.fr/assets/index-B1x.js:1:234567)'
    expect(scrubErrorText(stack)).toBe(stack)
  })
})

describe('screenOfPath', () => {
  it.each([
    ['/', '/'], ['/joueurs', '/joueurs'], ['/joueurs/user-12', '/joueurs/:id'],
    ['/invitation/a-secret-token', '/invitation/:id'], ['/equipes/t?phase=1#x', '/equipes/:id'],
  ])('%s → %s', (path, screen) => expect(screenOfPath(path)).toBe(screen))
})

describe('readErrorReport', () => {
  const report = { platform: 'web', source: 'screen', screen: '/clubs', message: 'x is undefined' }
  it('scrubs and cuts what a client sent, and drops what it does not know', () => {
    const read = readErrorReport({ ...report, message: `a@b.fr ${'x '.repeat(900)}`, user: 'Camille' })!
    expect(read.message).toMatch(/^\[e-mail\] x x/)
    expect(read.message.length).toBe(500)
    expect(read).not.toHaveProperty('user')
  })
  it.each([null, 'x', {}, { ...report, message: ' ' }, { ...report, platform: 'tv' }, { ...report, source: 'x' }])(
    'refuses %j', (input) => expect(readErrorReport(input)).toBeNull())
  it('is the same error whatever the numbers in it', () => {
    const key = (message: string) => errorKey({ platform: 'web', source: 'screen', screen: '/', message })
    expect(key('row 12 of 40')).toBe(key('row 3 of 7'))
    expect(key('row 12 of 40')).not.toBe(key('column 12 of 40'))
  })
})

describe('errorText', () => {
  it('names the kind of error, and copes with anything thrown', () => {
    expect(errorText(new TypeError('no')).message).toBe('TypeError: no')
    expect(errorText('plain').message).toBe('plain')
    expect(errorText(undefined).message).toBe('Erreur sans message')
  })
})

describe('isWorthReporting', () => {
  it.each([
    new TypeError('Failed to fetch'), new TypeError('Load failed'), new TypeError('Network request failed'),
    new TypeError('Failed to fetch dynamically imported module: https://clubping.fr/assets/x.js'),
    new DOMException('gone', 'AbortError'), 'Script error.',
    'ResizeObserver loop completed with undelivered notifications.',
    Object.assign(new Error('forbidden'), { status: 403 }),
    Object.assign(new Error('x'), { stack: 'at f (chrome-extension://abc/x.js:1:1)' }),
  ])('not %s', (error) => expect(isWorthReporting(error)).toBe(false))
  it('a real bug is', () => {
    expect(isWorthReporting(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(true)
  })
})

describe('createErrorReporter', () => {
  const setup = (post = vi.fn(async () => {})) => ({
    post, report: createErrorReporter(() => ({ platform: 'web', screen: '/clubs', version: 'abc' }), post),
  })
  it('says one thing once, drawn on screen or not', async () => {
    const { post, report } = setup()
    await report(new Error('broken'), { source: 'screen', componentStack: '\n    at TeamsPage\n    at AppShell' })
    await report(new Error('broken'), { source: 'background' })
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      platform: 'web', source: 'screen', screen: '/clubs', version: 'abc', message: 'broken',
      stack: expect.stringMatching(/^at TeamsPage\n\s+at AppShell\n\nError: broken/),
    }))
  })
  it('stops after a few, and skips a lost connection', async () => {
    const { post, report } = setup()
    await report(new TypeError('Failed to fetch'), { source: 'background' })
    for (const word of 'abcdefgh') await report(new Error(word), { source: 'background' })
    expect(post).toHaveBeenCalledTimes(MAX_REPORTS_PER_LAUNCH)
  })
  it('never throws, even when the report cannot leave', async () => {
    const { report } = setup(vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(report(new Error('broken'), { source: 'screen' })).resolves.toBeUndefined()
  })
})

describe('problemMailto', () => {
  it('writes to the contact address with the build already in the body', () => {
    const url = decodeURIComponent(problemMailto({ version: '1.13.0', device: 'iOS 27.1' }))
    expect(url).toContain(`mailto:${CONTACT_EMAIL}?subject=Un problème`)
    expect(url).toContain('Version : 1.13.0\r\nAppareil : iOS 27.1')
  })
})
