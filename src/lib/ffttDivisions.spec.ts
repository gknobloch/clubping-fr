import { describe, expect, it } from 'vitest'
import {
  canMoveDivisionDown,
  canMoveDivisionUp,
  divisionDisplayName,
  parentCandidates,
  playersPerGameFor,
  withoutDivision,
} from './ffttDivisions'

describe('playersPerGameFor', () => {
  it('returns the default for regular divisions', () => {
    expect(playersPerGameFor('GEEP1')).toBe(4)
    expect(playersPerGameFor('GE3P1')).toBe(4)
  })

  it('applies the GE7 override for both phases', () => {
    expect(playersPerGameFor('GE7P1')).toBe(3)
    expect(playersPerGameFor('GE7P2')).toBe(3)
  })
})

describe('canMoveDivisionUp / canMoveDivisionDown', () => {
  // Ranked A, B, C — B is A's child; C has no parent.
  const a = { id: 'a' }
  const b = { id: 'b', parentId: 'a' }
  const c = { id: 'c' }
  const inPhase = [a, b, c]

  it('blocks the top of the list from moving up, and the bottom from moving down', () => {
    expect(canMoveDivisionUp(a, inPhase)).toBe(false)
    expect(canMoveDivisionDown(c, inPhase)).toBe(false)
  })

  it('blocks a child from moving above its own parent', () => {
    expect(canMoveDivisionUp(b, inPhase)).toBe(false)
  })

  it('blocks a parent from moving below its own child', () => {
    expect(canMoveDivisionDown(a, inPhase)).toBe(false)
  })

  it('allows moves that do not cross the parent/child boundary', () => {
    expect(canMoveDivisionUp(c, inPhase)).toBe(true) // swaps with b, not its parent
    expect(canMoveDivisionDown(b, inPhase)).toBe(true) // swaps with c, not its child
  })

  it('returns false for a division not in the list', () => {
    expect(canMoveDivisionUp({ id: 'missing' }, inPhase)).toBe(false)
    expect(canMoveDivisionDown({ id: 'missing' }, inPhase)).toBe(false)
  })
})

describe('parentCandidates (#694)', () => {
  // Ranked A, B, C — B is A's child, C is B's.
  const a = { id: 'a' }
  const b = { id: 'b', parentId: 'a' }
  const c = { id: 'c', parentId: 'b' }

  it('offers only what ranks above, so no division outranks its parent nor descends from itself', () => {
    expect(parentCandidates(c, [a, b, c]).map((x) => x.id)).toEqual(['a', 'b'])
    expect(parentCandidates(a, [a, b, c])).toEqual([])
    expect(parentCandidates({ id: 'missing' }, [a, b, c])).toEqual([])
  })
})

describe('withoutDivision (#694)', () => {
  it('moves the children of a deleted division up to its own parent', () => {
    const left = withoutDivision([{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }, { id: 'd', parentId: 'b' }], 'b')
    expect(left).toEqual([{ id: 'a' }, { id: 'c', parentId: 'a' }, { id: 'd', parentId: 'a' }])
  })

  it('leaves them without a parent when the deleted one had none', () => {
    expect(withoutDivision([{ id: 'a' }, { id: 'b', parentId: 'a' }], 'a')).toEqual([{ id: 'b' }])
  })
})

describe('divisionDisplayName', () => {
  it('strips the long "Phase N" marker FFTT puts on numbered divisions', () => {
    expect(divisionDisplayName('GE 3 Phase 1')).toBe('GE 3')
    expect(divisionDisplayName('GE 7 Phase 2')).toBe('GE 7')
  })

  it('strips the short "PN" marker used by the Elite division', () => {
    expect(divisionDisplayName('GE Elite P1')).toBe('GE Elite')
    expect(divisionDisplayName('GE Elite P2')).toBe('GE Elite')
  })

  it('strips the underscored "_PhN" marker used by the league divisions', () => {
    expect(divisionDisplayName('L03_Regionale 1 Messieurs_Ph1')).toBe('L03_Regionale 1 Messieurs')
    expect(divisionDisplayName('L03_Pré-Nationale Messieurs_Ph1')).toBe('L03_Pré-Nationale Messieurs')
  })

  it('strips the marker from the national divisions too', () => {
    expect(divisionDisplayName('Nationale 1 Messieurs Phase 1')).toBe('Nationale 1 Messieurs')
  })

  it('keeps a name whose trailing number is the division’s own', () => {
    expect(divisionDisplayName('GE 3')).toBe('GE 3')
    expect(divisionDisplayName('GE Elite')).toBe('GE Elite')
    expect(divisionDisplayName('Régionale 2')).toBe('Régionale 2')
    expect(divisionDisplayName('Nationale 3 Messieurs')).toBe('Nationale 3 Messieurs')
    expect(divisionDisplayName('Pre-Nat Masculine')).toBe('Pre-Nat Masculine')
    expect(divisionDisplayName('GEE')).toBe('GEE')
  })

  it('is idempotent and trims, so re-importing never erodes a name', () => {
    expect(divisionDisplayName(divisionDisplayName('GE 3 Phase 1'))).toBe('GE 3')
    expect(divisionDisplayName('  GE 3 Phase 1  ')).toBe('GE 3')
  })

  it('leaves names with no marker alone', () => {
    expect(divisionDisplayName('Division 234020')).toBe('Division 234020')
    expect(divisionDisplayName('')).toBe('')
  })
})

// #482 — a shape check on the identifier an older client may still send.
// Nothing is interpolated into a query any more (see the function's own note),
// so this is no longer a security boundary; the real ones are taken from three
// live listings.
