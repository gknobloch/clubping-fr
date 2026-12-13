// A line-up that names somebody who answered « Non » (#816).
//
// Shared domain logic — imported by the web app (@/lib/declinedPicks) and by
// the mobile app (@shared/lib/declinedPicks), so keep it free of any
// browser/RN deps. The type import below is type-only.
//
// Fielding a player who said no stays allowed: they may have confirmed some
// other way — WhatsApp, at training, at the club bar. What was wrong is that
// nothing said so: « Compo 4/4 » stayed green on every screen while one of the
// four had answered Non. So the rule here never refuses anything. It names the
// contradiction, and asks whoever composes whether the player has confirmed —
// in which case the answer becomes « Oui », recorded as theirs (`answerOverride`,
// #462), which is what makes the screens say « répondu par le capitaine ».
//
// Only « Non ». « Peut-être » is a question still open, not a contradiction, and
// a captain picking among the maybes is the ordinary case.

import type { AvailabilityStatus } from '../types'

/** The picked players who answered « Non » for this game, in the order given. */
export function declinedPicks<P extends { id: string }>(
  picked: readonly P[],
  availabilityOf: (playerId: string) => AvailabilityStatus | undefined,
): P[] {
  return picked.filter((p) => availabilityOf(p.id) === 'unavailable')
}

/**
 * The question asked when somebody who answered « Non » is picked. Either
 * answer keeps the pick: the dialog only decides whether the availability
 * changes, so dismissing it is « Laisser Non », never « annuler la sélection ».
 *
 * No pronoun: French would make us choose one, and we know nothing of the
 * licensee's gender (#495). « Sa présence » agrees with « présence ».
 */
export function declinedPickQuestion(name: string): {
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
} {
  return {
    title: `${name} a répondu « Non »`,
    message:
      'Sa présence a-t-elle été confirmée depuis ? Si oui, sa disponibilité passe à « Oui ». '
      + 'Dans les deux cas, la sélection est faite.',
    confirmLabel: 'Présence confirmée',
    cancelLabel: 'Laisser « Non »',
  }
}

/**
 * The warning over a line-up that still names somebody who answered « Non » —
 * in the sheet while composing, and on the match screen once saved, which is
 * where a captain lands the morning of the match (#488's reasoning).
 */
export function declinedPicksWarning(names: readonly string[]): string {
  if (names.length === 1) return `${names[0]} est dans la composition mais a répondu « Non ».`
  return `${names.length} joueurs de la composition ont répondu « Non » : ${names.join(', ')}.`
}

/** The button that turns one of them to « Oui ». */
export const CONFIRM_PRESENCE_LABEL = 'Présence confirmée'
