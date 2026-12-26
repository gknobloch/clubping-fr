// The year of a published match date, checked against its season.
//
// A calendar states each date with its year, and that year is sometimes wrong:
// a phase 2 one printed its journée 6 as "22 mai 2026" in season 2026-2027.
// Taken as is, the round is a year in the past: listed before journée 1, with
// the wrong weekday, and treated as already played. A season runs from July to
// June, so the day and the month say which of its two years is meant.

/** First month of a season (July). */
const SEASON_FIRST_MONTH = 7

/**
 * `date` (YYYY-MM-DD) with the year its month has in season `seasonId` ("27" =
 * 2026/2027, July to June). Returned unchanged when it already fits, and when
 * the date or the season cannot be read, or that year has no such day (29
 * February).
 */
export function dateInSeason(date: string, seasonId: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m || !/^\d{1,2}$/.test(seasonId ?? '')) return date
  const endYear = 2000 + Number(seasonId)
  const year = Number(m[2]) >= SEASON_FIRST_MONTH ? endYear - 1 : endYear
  const fitted = `${year}-${m[2]}-${m[3]}`
  const d = new Date(`${fitted}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === fitted ? fitted : date
}

/** First and last day of season `seasonId`, or null when it cannot be read. */
export function seasonBounds(seasonId: string | null | undefined): { start: string; end: string } | null {
  if (!/^\d{1,2}$/.test(seasonId ?? '')) return null
  const endYear = 2000 + Number(seasonId)
  return { start: `${endYear - 1}-07-01`, end: `${endYear}-06-30` }
}
