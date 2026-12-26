// Shared domain logic — what an import locks (#866). Imported by the web app
// (@/lib/importedResults), the mobile app (@shared/lib/importedResults) and
// the API, so keep it free of any browser/RN/Node deps.
//
// A played match is corrected by hand until its published result or match
// sheet is imported. From then on it is the federation's: nobody edits it, a
// general admin included — the order of the sheet and its letters too (#869) —
// and only another import replaces it. A sheet with a
// name no member answers to fills the line-up without locking it — somebody
// has to complete it.
import type { Game, GameSelection } from '../types'
import { formatScore, gameScore, type GameScore } from './gameScore'

/** Whether the result is the federation's, hence not to be typed over. */
export function isScoreLocked(game: Pick<Game, 'homeScore' | 'awayScore' | 'scoreImported'>): boolean {
  return !!game.scoreImported && gameScore(game) !== null
}

/** Whether a team's line-up for a match is its published sheet's. */
export function isLineupLocked(
  selections: Pick<GameSelection, 'gameId' | 'teamId' | 'imported'>[],
  gameId: string,
  teamId: string,
): boolean {
  return selections.some((s) => s.gameId === gameId && s.teamId === teamId && !!s.imported)
}

/** The same players on the same lines: an order is the match sheet's (#869). */
export function sameOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

export const SCORE_LOCKED_NOTE = 'Résultat officiel importé : il ne se modifie plus à la main.'
export const LINEUP_LOCKED_NOTE = 'Composition importée de la feuille de match : elle ne se modifie plus à la main.'

/**
 * What to say when a published score contradicts the one entered by hand.
 * Null when there was none, or the same. `who` is « la FFTT », « l'AGR ».
 */
export function typedScoreWarning(typed: GameScore | null, published: GameScore, who: string): string | null {
  if (!typed || (typed.home === published.home && typed.away === published.away)) return null
  return `Attention : le résultat saisi à la main est ${formatScore(typed)}, ${who} publie ${formatScore(published)}.`
}
