import { describe, it, expect } from 'vitest'
import { declinedPickQuestion, declinedPicks, declinedPicksWarning } from './declinedPicks'
import type { AvailabilityStatus } from '../types'

const answers: Record<string, AvailabilityStatus> = {
  a: 'available',
  b: 'unavailable',
  c: 'maybe',
  e: 'unavailable',
}
const of = (id: string) => answers[id]

describe('declinedPicks (#816)', () => {
  it('keeps only the picked players who answered « Non », in line-up order', () => {
    const picked = [{ id: 'e' }, { id: 'a' }, { id: 'b' }]
    expect(declinedPicks(picked, of).map((p) => p.id)).toEqual(['e', 'b'])
  })

  it('leaves « Peut-être » and no answer alone: neither is a refusal', () => {
    expect(declinedPicks([{ id: 'c' }, { id: 'd' }], of)).toEqual([])
  })

  it('returns nothing for an empty line-up', () => {
    expect(declinedPicks([], of)).toEqual([])
  })
})

describe('declinedPicksWarning', () => {
  it('names a single player', () => {
    expect(declinedPicksWarning(['Bob Durand']))
      .toBe('Bob Durand est dans la composition mais a répondu « Non ».')
  })

  it('counts and names several', () => {
    expect(declinedPicksWarning(['Alice Martin', 'Bob Durand']))
      .toBe('2 joueurs de la composition ont répondu « Non » : Alice Martin, Bob Durand.')
  })
})

describe('declinedPickQuestion', () => {
  it('asks about the named player, and says the pick stands either way', () => {
    const q = declinedPickQuestion('Bob Durand')
    expect(q.title).toBe('Bob Durand a répondu « Non »')
    expect(q.message).toContain('la sélection est faite')
    expect(q.confirmLabel).toBe('Présence confirmée')
    expect(q.cancelLabel).toBe('Laisser « Non »')
  })
})

