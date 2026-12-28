// Which federation a page is about, and that federation's phases (#645).
//
// Shared domain logic — imported by the web app (@/lib/phaseScope) and the
// mobile app (@shared/lib/phaseScope). Keep this module free of any
// browser/RN/Node deps.
//
// Each federation has its own phases in the shared season, so a page that pages
// through phases first needs the federation: Kembs's FFTT phase 1 and its AGR
// phase 1 are two phases, with two Kembs 1. The federation comes first, then
// the phase — and a club of one federation is never asked.
import type { Club, Federation, Phase } from '../types'
import { FFTT_FEDERATION_ID, federationChoices, federationOfPhase, phasesOfFederation } from './federations'
import { defaultPhase, orderPhases } from './phases'

export interface PhaseScope<F> {
  /** What the switch offers: the club's federations, or every one when no club narrows it. */
  options: F[]
  /** The one in force: the chosen one when offered, else the first offered, else the FFTT. */
  federationId: string
  /** Its phases, oldest first — what « phase précédente / suivante » pages through. */
  phases: Phase[]
  /** The phase the page opens on in that federation: its active one, else its newest. */
  defaultPhase: Phase | undefined
}

export function phaseScope<F extends Pick<Federation, 'id'>>({
  federations, phases, club, own, chosen,
}: {
  federations: ReadonlyArray<F>
  phases: Phase[]
  /** The club in view — absent for a general admin, who sees every federation. */
  club?: Pick<Club, 'affiliationNumber' | 'affiliations'>
  /** The federations of that club the member is part of (#877); absent = all of them. */
  own?: readonly string[]
  chosen?: string
}): PhaseScope<F> {
  const options = federationChoices(federations, club, own)
  const federationId = chosen && options.some((f) => f.id === chosen)
    ? chosen
    : options[0]?.id ?? FFTT_FEDERATION_ID
  const itsPhases = phasesOfFederation(phases, federationId)
  return { options, federationId, phases: orderPhases(itsPhases), defaultPhase: defaultPhase(itsPhases) }
}

/**
 * The same for one licensee's matches: the federations they played in, not
 * their club's — a member of Strasbourg St Jean with no AGR team is not asked,
 * and reads their FFTT phases whatever the rest of the site is on.
 * `opening` is the federation shown until somebody chose one.
 */
export function playedScope<F extends Pick<Federation, 'id'>>({
  federations, played, chosen, opening,
}: {
  federations: ReadonlyArray<F>
  /** The phases the licensee took part in. */
  played: Phase[]
  chosen?: string
  opening?: string
}): PhaseScope<F> {
  const ids = new Set(played.map(federationOfPhase))
  const options = federations.filter((f) => ids.has(f.id))
  const federationId = [chosen, opening, options[0]?.id].find((id) => id && ids.has(id))
    ?? [...ids][0] ?? FFTT_FEDERATION_ID
  const own = phasesOfFederation(played, federationId)
  return { options, federationId, phases: orderPhases(own), defaultPhase: defaultPhase(own) }
}
