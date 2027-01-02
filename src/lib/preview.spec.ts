import { describe, expect, it } from 'vitest'
import { IS_PREVIEW, previewName } from './preview'

describe('previewName (#911)', () => {
  it('names a PR by its number, and the dev site by its branch', () => {
    expect(previewName('42', false)).toBe('Preview — PR #42')
    expect(previewName('', true)).toBe('Dev — main')
  })

  it('names nothing anywhere else, production included', () => {
    expect(previewName('', false)).toBe('')
    expect(IS_PREVIEW).toBe(false)
  })
})
