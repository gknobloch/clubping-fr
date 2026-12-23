// FFTT games (calendar) import logic (#231), shared by the API and the web UI.
//
// Source: dafunker's xml_result_equ.php, one pool at a time (ffttGamesXml.ts);
// apiv2's GraphQL pools query is closed (#853). Local ids line up with FFTT
// ids thanks to #219/#229: local division id = FFTT division id, a group's
// FFTT pool id = cx_poule, and imported teams keep their FFTT team id
// (dafunker idequipe 5834 = the team FFTT's own pages show as 5834).

/** One side of a parsed match. */
export interface FfttMatchTeam {
  /** FFTT team id (numeric text) — equals the local team id for imported teams. */
  teamId: string
  /** Team label, e.g. "THIONVILLE TT 1". */
  teamName: string
  /** Team number parsed from the label; null when undetectable. */
  teamNumber: number | null
  /** Club affiliation number, e.g. "06570024"; empty when FFTT omits the club. */
  clubIdentifier: string
  clubName: string
}

/** A parsed, importable match. */
export interface FfttMatch {
  /** FFTT match id (numeric text), used as the local game id. */
  id: string
  /** Round number → local MatchDay.number. */
  round: number
  /** Match date as YYYY-MM-DD (FFTT dates carry no meaningful time). */
  date: string
  home: FfttMatchTeam
  away: FfttMatchTeam
}

/** "THIONVILLE TT 1" → 1, "LUNEVILLE ALTT (1)" → 1; null when no number found. */
export function teamNumberFromName(name: string): number | null {
  const m = name.match(/(\d+)\s*\)?\s*$/)
  return m ? Number(m[1]) : null
}

/**
 * Poule number from an FFTT pool name: "3" → 3, letters map alphabetically
 * ("B" → 2, as in the teams import); null when unreadable. Used to line a
 * local group up with its apiv2 pool — SPID cx_poule ids (our local group
 * ids) and apiv2 pool ids are different id spaces, so ids can't be compared.
 */
export function poolNumberFromName(name: string | null | undefined): number | null {
  const trimmed = (name ?? '').trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed)
  if (/^[A-Za-z]$/.test(trimmed)) return trimmed.toUpperCase().charCodeAt(0) - 64
  return null
}

/** A parsed FFTT pool: its id (cx_poule), poule number, and matches. */
export interface FfttPool {
  id: string
  poolNumber: number | null
  matches: FfttMatch[]
}

/**
 * Pick the pool corresponding to a local group. The group's own FFTT pool id
 * wins when it has one (#278) — that is the pool, no inference needed.
 * Otherwise membership: a pool whose matches involve one of the group's known
 * team ids (local team ids are FFTT team ids for imported teams) is the right
 * one even if numbering drifted. Failing that, poule number = group number.
 */
export function selectPoolForGroup(
  pools: FfttPool[],
  group: { number: number; teamIds: string[]; groupId?: string },
): FfttPool | null {
  if (group.groupId) {
    const byPoolId = pools.find((p) => p.id === group.groupId)
    if (byPoolId) return byPoolId
  }
  const known = new Set(group.teamIds)
  const byMembership = pools.find((p) =>
    p.matches.some((m) => known.has(m.home.teamId) || known.has(m.away.teamId)))
  if (byMembership) return byMembership
  return pools.find((p) => p.poolNumber !== null && p.poolNumber === group.number) ?? null
}
