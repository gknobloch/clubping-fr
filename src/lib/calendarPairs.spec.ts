import { describe, expect, it } from 'vitest'
import { PROM_HONNEUR_A_PHASE_1, PROM_HONNEUR_A_PHASE_2 } from './__fixtures__/agrSchedules'
import { parseAgrScheduleLines, type AgrScheduleDocument } from './agrScheduleDocument'
import { isRedrawnIn, isReturnLegOf, pairReturnLegs } from './calendarPairs'

const read = (lines: string[]) => {
  const doc = parseAgrScheduleLines(lines)
  if ('error' in doc) throw new Error(doc.error)
  return doc
}
/** The same calendar with one team replaced by another club's. */
const withOther = (doc: AgrScheduleDocument): AgrScheduleDocument => {
  const [gone] = doc.clubs
  const swap = <S extends { club: string }>(s: S) => (s.club === gone ? { ...s, club: 'AUTRE CLUB' } : s)
  return { ...doc, journees: doc.journees.map((j) => ({ ...j, matches: j.matches.map((m) => ({ ...m, home: swap(m.home), away: swap(m.away) })) })) }
}

describe('a phase 1 and its return leg (#852)', () => {
  // Two real calendars of one poule.
  const first = read(PROM_HONNEUR_A_PHASE_1), second = read(PROM_HONNEUR_A_PHASE_2)

  it('is the same poule with the same teams', () => {
    expect(isReturnLegOf(second, first)).toBe(true)
    expect(isReturnLegOf(first, second)).toBe(false)
    // The same letter, in new poules: another team is another poule.
    expect(isReturnLegOf(withOther(second), first)).toBe(false)
    expect(isReturnLegOf({ ...second, poolNumber: 2 }, first)).toBe(false)
    expect(isReturnLegOf({ ...second, sector: 'Secteur Strasbourg' }, first)).toBe(false)
  })

  it('pairs them, whatever the order, and leaves the rest alone', () => {
    const other = { ...first, poolNumber: 2 }
    const calendars = [{ key: 'b2', doc: second }, { key: 'x', doc: other }, { key: 'b1', doc: first }]
    expect(pairReturnLegs(calendars).map((p) => [p.key, p.legs.map((l) => l.key)])).toEqual([['x', ['x']], ['b1', ['b1', 'b2']]])
    expect(pairReturnLegs([{ key: 'a', doc: first }, { key: 'b', doc: withOther(second) }])).toHaveLength(2)
    expect(pairReturnLegs([{ key: 'b', doc: second }])).toHaveLength(1)
  })

  it('tells new poules from the return leg', () => {
    expect(isRedrawnIn(first, [first, second])).toBe(false)
    expect(isRedrawnIn(first, [first, withOther(second)])).toBe(true)
    // The youth's teams have the same names and numbers (#855).
    expect(isRedrawnIn(first, [{ ...withOther(second), championship: 'Championnat JEUNES' }])).toBe(false)
  })
})
