import { describe, expect, it } from 'vitest'
import { isSessionRefused } from './sessionRefusal'

const apiError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })

describe('isSessionRefused (#872)', () => {
  it('is a 401, on an error as on a response', () => {
    expect(isSessionRefused(apiError(401))).toBe(true)
    expect(isSessionRefused(new Response(null, { status: 401 }))).toBe(true)
  })

  it.each([403, 404, 429, 500, 502, 503, 522])('is not a %i', (status) => {
    expect(isSessionRefused(apiError(status))).toBe(false)
  })

  it('is not a request that never arrived', () => {
    expect(isSessionRefused(new TypeError('Failed to fetch'))).toBe(false)
    expect(isSessionRefused(null)).toBe(false)
    expect(isSessionRefused(undefined)).toBe(false)
  })
})
