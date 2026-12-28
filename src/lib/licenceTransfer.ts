// A licensee who changed club (#852).
//
// Shared domain logic — the import review (web and app) says what the API then
// does. Keep it free of any browser/RN/Node deps.
//
// One federation, one licence, one club: when a federation lists in our club a
// licence another club's profile still carries, the licensee has left that
// club. Their profile there is archived — unless something else holds it: they
// play another federation there (Kembs is in both), or they administer the
// club. Then only this licence leaves it.
import type { User } from '../types'
import { licencesOf } from './licences'

export type TransferEffect = 'archived' | 'licence'

export function transferEffect(
  source: Pick<User, 'role' | 'licenseNumber' | 'licences'>,
  /** The federations of the club being left. */
  clubFederationIds: readonly string[],
  /** The federation whose list says so. */
  federationId: string,
): TransferEffect {
  const playsAnother = licencesOf(source)
    .some((l) => l.federationId !== federationId && clubFederationIds.includes(l.federationId))
  return source.role !== 'player' || playsAnother ? 'licence' : 'archived'
}
