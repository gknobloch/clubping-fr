// A club numbers its teams per championship (#855): Rixheim's youth teams are
// 1, 2, 3 in the same phase as its senior teams 1 to 8. "The club's team N in
// this phase" therefore names a team only together with its competition.
//
// A team reaches its competition through its division (#482), and a division
// may still have none — one created by hand, or by an import that predates
// #853. An unknown competition is never read as a different one: it matches
// anything, which is exactly what the app did before it knew (#855). Shared by
// the web, the app and the API, so no DOM and no database here.

type CompetitionKey = string | null | undefined

/** The competition a team plays in, through its division; null when unknown. */
export function teamCompetitionId(
  team: { divisionId?: string },
  divisions: ReadonlyArray<{ id: string; competitionId?: string }>,
): string | null {
  if (!team.divisionId) return null
  return divisions.find((d) => d.id === team.divisionId)?.competitionId ?? null
}

/** Two competitions that may be the same one: equal, or either unknown. */
export function sameCompetition(a: CompetitionKey, b: CompetitionKey): boolean {
  return !a || !b || a === b
}

/**
 * Among teams sharing (club, phase, number), the one of this competition: the
 * same competition first, then one whose competition is unknown. With the
 * competition unknown itself, a lone candidate is the answer — what every
 * lookup did before #855 — and among several, the one that is also unknown.
 * Null rather than a guess between two championships.
 */
export function pickByCompetition<T extends { competitionId?: string | null }>(
  candidates: readonly T[],
  competitionId: CompetitionKey,
): T | null {
  if (competitionId) {
    return candidates.find((t) => t.competitionId === competitionId)
      ?? candidates.find((t) => !t.competitionId)
      ?? null
  }
  if (candidates.length === 1) return candidates[0]
  return candidates.find((t) => !t.competitionId) ?? null
}

/**
 * The team a calendar of this poule means: the poule's own first (#852), then
 * `pickByCompetition`'s. Two divisions of one championship may each hold the
 * club's team N — one was filed in the wrong championship, then put right —
 * and the other division's is not this poule's.
 */
export function pickTeamOfPoule<T extends { competitionId?: string | null; groupId?: string }>(
  candidates: readonly T[],
  competitionId: CompetitionKey,
  groupId: string | null | undefined,
): T | null {
  return (groupId ? candidates.find((t) => t.groupId === groupId) : undefined) ?? pickByCompetition(candidates, competitionId)
}

/**
 * The teams of `teams` that play in `team`'s competition — those a number
 * compares with, a brûlage counts across, a round number means the same date
 * in. Without divisions to read (an older caller), all of them.
 */
export function teamsOfSameCompetition<T extends { divisionId?: string }>(
  team: { divisionId?: string },
  teams: readonly T[],
  divisions: ReadonlyArray<{ id: string; competitionId?: string }> | undefined,
): T[] {
  if (!divisions) return [...teams]
  const key = teamCompetitionId(team, divisions)
  return teams.filter((t) => sameCompetition(key, teamCompetitionId(t, divisions)))
}

/**
 * Whether a club holds teams of more than one competition in this list — the
 * only case where "Rixheim 1" needs its competition beside it to name a team.
 */
export function clubHasSeveralCompetitions(
  teams: ReadonlyArray<{ divisionId?: string }>,
  divisions: ReadonlyArray<{ id: string; competitionId?: string }>,
): boolean {
  const keys = new Set(teams.map((t) => teamCompetitionId(t, divisions)).filter((k): k is string => !!k))
  return keys.size > 1
}

/**
 * What names a team's championship beside « Rixheim 1 », when its club plays
 * more than one in this list of teams — the competition's name; null when its
 * club has a single championship, or its own is unknown, where the name alone
 * was always enough.
 */
export function teamCompetitionTag(
  team: { clubId: string; divisionId?: string },
  teams: ReadonlyArray<{ clubId: string; divisionId?: string }>,
  divisions: ReadonlyArray<{ id: string; competitionId?: string }>,
  competitions: ReadonlyArray<{ id: string; displayName: string }>,
): string | null {
  const key = teamCompetitionId(team, divisions)
  if (!key) return null
  if (!clubHasSeveralCompetitions(teams.filter((t) => t.clubId === team.clubId), divisions)) return null
  return competitions.find((c) => c.id === key)?.displayName ?? null
}

/**
 * Team order for a list: by competition — in the order the competitions are
 * listed, an unknown one first — then by number, so a club's youth 1, 2, 3
 * follow its senior teams rather than interleave with them (#855). With one
 * championship, by number alone, as before.
 */
export function compareTeamsByCompetition(
  divisions: ReadonlyArray<{ id: string; competitionId?: string }>,
  competitions: ReadonlyArray<{ id: string }>,
): (a: { number: number; divisionId?: string }, b: { number: number; divisionId?: string }) => number {
  const rank = (t: { divisionId?: string }) => {
    const key = teamCompetitionId(t, divisions)
    return key ? competitions.findIndex((c) => c.id === key) + 1 : 0
  }
  return (a, b) => rank(a) - rank(b) || a.number - b.number
}
