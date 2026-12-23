// FFTT divisions import logic (#219), shared by the API and the web UI.

/** An FFTT division, as the divisions import reads it (smartping since #853). */
export interface FfttDivision {
  /** Numeric FFTT id as text. */
  id: string
  /** FFTT identifier, e.g. "GE3P1"; '' since FFTT stopped publishing it (#853). */
  identifier: string
  /** Display name, e.g. "GE 3 Phase 1". */
  name: string
  /** FFTT id of the division directly above; null — FFTT no longer publishes it (#853). */
  parentId: string | null
}

// ---------------------------------------------------------------------------
// Import configuration
// ---------------------------------------------------------------------------

/** Players per game when no override matches. */
export const PLAYERS_PER_GAME_DEFAULT = 4

/**
 * Overrides by FFTT identifier prefix (checked in declaration order).
 * "GE7P1" / "GE7P2" → the GE 7 division plays 3-player games.
 */
export const PLAYERS_PER_GAME_BY_IDENTIFIER_PREFIX: Record<string, number> = {
  GE7: 3,
}

export function playersPerGameFor(identifier: string): number {
  // Also read on a name (#853): FFTT no longer publishes the identifier, and
  // "GE 7" is "GE7" once its spaces are gone.
  const key = identifier.replace(/[\s_]+/g, '').toUpperCase()
  for (const [prefix, players] of Object.entries(PLAYERS_PER_GAME_BY_IDENTIFIER_PREFIX)) {
    if (key.startsWith(prefix)) return players
  }
  return PLAYERS_PER_GAME_DEFAULT
}

// ---------------------------------------------------------------------------
// Display name
// ---------------------------------------------------------------------------

/**
 * Strip the phase marker FFTT bakes into a division name (#275): a division
 * already belongs to a phase, so "GE 3 Phase 1" is stored as "GE 3". All three
 * spellings below occur in real data (checked against a production export):
 *   "GE 3 Phase 1"                   -> "GE 3"
 *   "GE Elite P1"                    -> "GE Elite"
 *   "L03_Regionale 1 Messieurs_Ph1"  -> "L03_Regionale 1 Messieurs"
 * A name with no marker is returned unchanged.
 */
export function divisionDisplayName(name: string): string {
  // The marker must carry a "Phase"/"Ph"/"P" of its own, so a division whose
  // name simply ends in a number ("GE 3", "Nationale 3") is left alone.
  // Smartping (#853) adds two more spellings: a "(Phase 1)" suffix on every
  // name, and departmental names that lead with it ("Phase 1 - Departementale
  // 1") or trail it after a dash ("Departementale 1 - Phase 2").
  return name
    .replace(/\s*\(\s*phase\s*[1-9]\s*\)\s*$/i, '')
    .replace(/^\s*phase\s*[1-9]\s*[-–]\s*/i, '')
    .replace(/[\s_]+(?:[-–]\s*)?(?:phase\s*[1-9]|ph?[1-9])\s*$/i, '')
    .trim()
}

// ---------------------------------------------------------------------------
// Manual reordering (#236)
// ---------------------------------------------------------------------------

type RankedDivision = { id: string; parentId?: string }

/**
 * Whether `division` can move up one rank. Reordering is always an adjacent
 * swap, and a division with a parent is locked relative to it — it can never
 * end up ranked above its own parent — so it's blocked exactly when the
 * division directly above (by rank) is its parent. `inPhase` must already be
 * sorted by rank ascending and scoped to the same phase.
 */
export function canMoveDivisionUp(division: RankedDivision, inPhase: RankedDivision[]): boolean {
  const idx = inPhase.findIndex((d) => d.id === division.id)
  if (idx <= 0) return false
  return inPhase[idx - 1].id !== division.parentId
}

/**
 * Symmetric to canMoveDivisionUp: a division can never end up ranked below
 * one of its own children, so moving down is blocked exactly when the
 * division directly below is a child of `division`.
 */
export function canMoveDivisionDown(division: RankedDivision, inPhase: RankedDivision[]): boolean {
  const idx = inPhase.findIndex((d) => d.id === division.id)
  if (idx < 0 || idx >= inPhase.length - 1) return false
  return inPhase[idx + 1].parentId !== division.id
}

/**
 * The divisions `division` may take as its parent once it exists: those ranked
 * above it. A parent always ranks above its child (see canMoveDivisionUp), so
 * this both keeps that true and rules out a cycle — every descendant ranks
 * below. `inPhase` is sorted by rank ascending and scoped to the same phase.
 */
export function parentCandidates<D extends RankedDivision>(division: RankedDivision, inPhase: D[]): D[] {
  const idx = inPhase.findIndex((d) => d.id === division.id)
  return idx < 0 ? [] : inPhase.slice(0, idx)
}

/**
 * The divisions left once `deletedId` is gone: its children move up to its own
 * parent — or to none, if it had none — rather than pointing at nothing. The
 * same rule as `DELETE /divisions/:id`.
 */
export function withoutDivision<D extends { id: string; parentId?: string }>(divisions: D[], deletedId: string): D[] {
  const deleted = divisions.find((d) => d.id === deletedId)
  return divisions
    .filter((d) => d.id !== deletedId)
    .map((d) => {
      if (d.parentId !== deletedId) return d
      const moved = { ...d }
      if (deleted?.parentId) moved.parentId = deleted.parentId
      else delete moved.parentId
      return moved
    })
}
