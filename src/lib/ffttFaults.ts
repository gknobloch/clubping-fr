// Forfeits and penalties in the FFTT's results. Shared by the web and the app;
// no DOM, and nothing here writes.
//
// Both are worth no point, and the FFTT's own table counts them apart from a
// defeat, so a score has to say which it is (`GameScore.forfeit`, `penalty`).
// Its feed does not say it in so many words. What it does, checked on all 45
// poules of a division (GE 7, phase 1 2026/2027):
//   - the side at fault often has NO score (« 10 », « »): at fault for sure;
//   - or it is written 10–0, like any match lost that way. Only the poule's
//     standings then tell: `pf` is how many times a team was at fault;
//   - which of the two it was is on the match sheet: nobody on that side is a
//     forfeit; its players on it, and their games given to the others, a
//     penalty.
// So the standings are asked only for a poule with a 10–0, and a sheet read
// only where a team has more faults than its blank scores explain.

import { dafunkerGameSheetUrl, dafunkerRankingUrl } from './ffttGamesXml'
import { parseFlatXmlRecords } from './ffttPlayers'
import { forfeitSideOf } from './gameScore'
import type { FfttResultFixture } from './ffttResults'

type FetchText = (url: string) => Promise<string | null>

/** How many times each team of a poule was at fault, by FFTT team id: `pf` in its standings. */
export function parseFfttFaultCounts(xml: string): Map<string, number> {
  return new Map(parseFlatXmlRecords(xml, 'classement').flatMap((r) => {
    const n = Number(r.pf)
    return r.idequipe && n > 0 ? [[r.idequipe.trim(), n] as const] : []
  }))
}

/**
 * Whether the side a sheet gives nothing to had players on it. The sheet's A
 * side is not the home side (#807), so it is told by its score; undefined when
 * the sheet does not show a side with nothing.
 */
export function faultySideCame(xml: string): boolean | undefined {
  const result = parseFlatXmlRecords(xml, 'resultat')[0]
  const none = (raw: string | undefined) => !Number(raw)
  if (!result || none(result.resa) === none(result.resb)) return undefined
  const column = none(result.resa) ? 'xja' : 'xjb'
  return parseFlatXmlRecords(xml, 'joueur').some((row) => !!row[column]?.trim())
}

/**
 * A poule's rencontres with their forfeits and penalties named. A 10–0 that
 * may be a forfeit, but whose sheet could not be read, is left without a score:
 * the next import has it, rather than this one counting a point too many.
 */
export async function settleFfttFaults(
  fixtures: FfttResultFixture[],
  pool: { divisionId: string; cxPoule: string },
  fetchText: FetchText,
): Promise<FfttResultFixture[]> {
  const loserOf = (f: FfttResultFixture) => {
    const side = forfeitSideOf(f.score)
    return side && f[side].teamId
  }
  const played = fixtures.filter((f) => loserOf(f) && !f.score!.forfeit)
  const xml = played.length ? await fetchText(dafunkerRankingUrl(pool.divisionId, pool.cxPoule)) : null
  const unexplained = xml === null ? new Map<string, number>() : parseFfttFaultCounts(xml)
  for (const f of fixtures) {
    const id = f.score?.forfeit && loserOf(f)
    if (id) unexplained.set(id, (unexplained.get(id) ?? 0) - 1)
  }

  return Promise.all(fixtures.map(async (f) => {
    const side = forfeitSideOf(f.score)
    if (!f.score || !side) return f
    const known = !!f.score.forfeit
    if (!known && !((unexplained.get(f[side].teamId) ?? 0) > 0)) return f
    const sheet = await fetchText(dafunkerGameSheetUrl(f.rencId))
    const came = sheet === null ? undefined : faultySideCame(sheet)
    // At fault for sure, and a forfeit unless the sheet has its players.
    if (known) return came ? { ...f, score: { ...f.score, penalty: true } } : f
    if (came === undefined) return { ...f, score: null }
    return came ? f : { ...f, score: { ...f.score, forfeit: side } }
  }))
}
