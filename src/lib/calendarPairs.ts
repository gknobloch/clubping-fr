import type { AgrScheduleDocument } from './agrScheduleDocument'
import { divisionNameKey } from './divisionNames'

const side = (s: { club: string; number: number }) => `${s.club}|${s.number}`

/** Every team a calendar has, as « club|number ». */
export const calendarSides = (doc: AgrScheduleDocument): Set<string> =>
  new Set(doc.journees.flatMap((j) => j.matches.flatMap((m) => [side(m.home), side(m.away)])))

/**
 * Whether a phase-2 calendar is the return leg of a phase-1 one (#649): the
 * same poule, with the same teams. In the higher divisions the AGR draws new
 * poules instead, and a « Poule A » of other teams is not this one.
 *
 * Who receives is not compared: it is inverted, but for the odd pair of clubs
 * that trade a hall, and the teams alone say what an import has to ask.
 */
export function isReturnLegOf(second: AgrScheduleDocument, first: AgrScheduleDocument): boolean {
  if (first.phaseNumber !== 1 || second.phaseNumber !== 2) return false
  if (first.seasonEndYear !== second.seasonEndYear || first.poolNumber !== second.poolNumber
    || first.championship !== second.championship || first.sector !== second.sector
    || divisionNameKey(first.division) !== divisionNameKey(second.division)) return false
  const [a, b] = [calendarSides(first), calendarSides(second)]
  return a.size === b.size && [...a].every((s) => b.has(s))
}

/** Calendars reviewed as one: a phase alone, or a phase 1 with its return leg. */
export function pairReturnLegs<C extends { key: string; doc: AgrScheduleDocument }>(calendars: readonly C[]): { key: string; legs: C[] }[] {
  const pairs: { key: string; legs: C[] }[] = []
  const paired = new Set<C>()
  for (const c of calendars) {
    if (paired.has(c)) continue
    const back = calendars.find((o) => !paired.has(o) && isReturnLegOf(o.doc, c.doc))
    // Listed first, a return leg still waits for its phase 1.
    if (!back && calendars.some((o) => !paired.has(o) && isReturnLegOf(c.doc, o.doc))) continue
    paired.add(c)
    if (back) paired.add(back)
    pairs.push({ key: c.key, legs: back ? [c, back] : [c] })
  }
  return pairs
}

/**
 * Whether phase 2 redraws this phase-1 poule: a team of it is in another
 * phase-2 calendar of the championship, one that is not its return leg.
 */
export const isRedrawnIn = (first: AgrScheduleDocument, others: readonly AgrScheduleDocument[]): boolean =>
  first.phaseNumber === 1 && others.some((o) => o.phaseNumber === 2 && o.championship === first.championship
    && o.seasonEndYear === first.seasonEndYear && !isReturnLegOf(o, first)
    && [...calendarSides(o)].some((s) => calendarSides(first).has(s)))
