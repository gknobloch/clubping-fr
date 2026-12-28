// Whom an import's list already names in another club (#870).
//
// Shared domain logic — web, app and API. Keep it free of any browser/RN/Node
// deps.
//
// A club no longer reads another club's licences, and an import still has to
// recognise a licensee another club holds: they changed club (#852), or they
// play the other federation there (#731). So the review asks the server about
// the names and numbers its list carries, and only those. The answer tells a
// number the list already names, and of anything else no more than that there
// is a licence, and in which federation.
import type { FederationLicence, User } from '../types'
import { FFTT_FEDERATION_ID } from './federations'
import { licencesOf } from './licences'
import { personNameKey } from './namesakes'

/** One line of a federation's list, as far as the question goes. */
export interface ListedLicence {
  licence: string
  firstName: string
  lastName: string
}

export interface LicenceHolder {
  /** A profile of another club. */
  id: string
  /** `number` only when the list asked names it. */
  licences: Array<{ federationId: string; number: string | null }>
}

/** The API did not say: importing anyway would create those people a second time. */
export const HOLDERS_UNREACHABLE =
  'Impossible de vérifier qui, sur cette liste, joue déjà dans un autre club.'

/** Stands for a number the server keeps to itself: a licence, never one a list could match. */
export const UNSTATED_LICENCE = '•'

/** What the server says of everybody else's profiles, for a list of `federationId`. */
export function licenceHolders<P extends Pick<User, 'id' | 'licenseNumber' | 'licences' | 'firstName' | 'lastName' | 'personId'>>(
  profiles: readonly P[], listed: readonly ListedLicence[], federationId: string,
): LicenceHolder[] {
  const numbers = new Set(listed.map((l) => l.licence.trim()).filter(Boolean))
  const names = new Set(listed.map((l) => personNameKey(l.firstName, l.lastName)).filter(Boolean))
  const states = (l: FederationLicence) => l.federationId === federationId && numbers.has(l.number.trim())
  const held = profiles.map((p) => ({ p, licences: licencesOf(p) })).filter(({ licences }) => licences.length > 0)
  const named = held.filter(({ p, licences }) => licences.some(states) || names.has(personNameKey(p.firstName, p.lastName)))
  // Every profile of a person named: what they hold in a third club counts too.
  const persons = new Set(named.map(({ p }) => p.personId).filter(Boolean))
  return held
    .filter((h) => named.includes(h) || (!!h.p.personId && persons.has(h.p.personId)))
    .map(({ p, licences }) => ({
      id: p.id,
      licences: licences.map((l) => ({ federationId: l.federationId, number: states(l) ? l.number.trim() : null })),
    }))
}

/** The members, with what the server said of other clubs' — for the review alone, never kept. */
export function withLicenceHolders(users: User[], holders: readonly LicenceHolder[]): User[] {
  if (holders.length === 0) return users
  const byId = new Map(holders.map((h) => [h.id, h.licences]))
  return users.map((u) => {
    const said = byId.get(u.id)
    // Read already: a general admin's, or the viewer's own person.
    if (!said || licencesOf(u).length > 0) return u
    const licences = said.map((l) => ({ federationId: l.federationId, number: l.number ?? UNSTATED_LICENCE }))
    return {
      ...u,
      licenseNumber: licences.find((l) => l.federationId === FFTT_FEDERATION_ID)?.number ?? '',
      licences: licences.filter((l) => l.federationId !== FFTT_FEDERATION_ID),
    }
  })
}
