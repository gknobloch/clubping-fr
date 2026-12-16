// A match sheet's shape, whoever prints it: the FFTT (ffttGameSheet.ts, #807)
// or the AGR (agrGameSheet.ts, #846). Types only, apart from both, because
// the API imports the AGR's reader and the FFTT's code reaches the DOM.

export interface SheetPlayer {
  /** As printed: « LOTZ Enzo », surname in capitals first. */
  name: string
  /** « M 1607pts » → 1607; null when the sheet prints none (the AGR's never does). */
  points: number | null
  /** The AGR's sheet (#846) prints the player's AGR licence — the FFTT's none. */
  licence?: string
  /** And their AGR ranking, as printed: « 45 », « 40-D », « NC ». */
  ranking?: string
}

export interface SheetSide {
  teamName: string
  score: number | null
  players: SheetPlayer[]
}

/** One game of the rencontre: a single (one name a side) or a double (two). */
export interface SheetGame {
  a: string[]
  b: string[]
  winner: 'a' | 'b' | null
}

/**
 * The sheet as the FFTT prints it, side A first — which is not the home side.
 * The AGR's (agrGameSheet.ts, #846) is read into the same shape.
 */
export interface FfttGameSheet {
  a: SheetSide
  b: SheetSide
  games: SheetGame[]
}
