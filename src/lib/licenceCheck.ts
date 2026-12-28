// Whether a federation lists this licensee in this club, under this number (#870).
//
// Shared domain logic — keep it free of any browser/RN/Node deps: the pages are
// read by the caller's own fetchers.
//
// Adding somebody by hand from another club opens their contact details to this
// one, so a club may only do it for its own licensee. The federation says who
// that is; the number alone is only what somebody typed.
import type { Club } from '../types'
import { fetchAgrPlayers, type AgrDirectoryFetch } from './agrDirectory'
import { AGR_FEDERATION_ID, FFTT_FEDERATION_ID } from './federations'
import { sameClubNumber, type FfttLicence } from './ffttPlayers'
import { similarPeople } from './namesakes'

export interface LicenceFetchers {
  fftt: (licence: string) => Promise<FfttLicence | 'not_found' | null>
  agr: AgrDirectoryFetch
}

type Named = { firstName?: string; lastName?: string }

/** Give or take a letter: the FFTT's Rambeau is the AGR's Rambeaux (#733). */
const sameName = (a: Named, b: Named) =>
  similarPeople({ personId: 'a', ...a, profiles: [] }, [{ personId: 'b', ...b, profiles: [] }]).length > 0

/** The sentence that refuses, or null when the federation agrees. */
export async function licenceInClubRefusal(
  { federationId, number, club, player }: { federationId: string; number: string; club: Club; player: Named },
  fetchers: LicenceFetchers,
): Promise<string | null> {
  const wanted = number.trim()
  let found: FfttLicence | undefined
  if (federationId === FFTT_FEDERATION_ID) {
    const licence = await fetchers.fftt(wanted)
    if (licence === null) return 'Impossible de contacter la FFTT pour vérifier cette licence. Réessayez plus tard.'
    if (licence === 'not_found') return `La FFTT ne connaît pas la licence ${wanted}.`
    if (!sameClubNumber(licence.clubNumber, club.affiliationNumber)) {
      return `Pour la FFTT, la licence ${wanted} est à ${licence.clubName || `club n° ${licence.clubNumber}`}, pas à ${club.displayName}.`
    }
    found = licence
  } else if (federationId === AGR_FEDERATION_ID) {
    const answer = await fetchAgrPlayers(club, fetchers.agr)
    if (!answer.ok) return `${answer.message} Cette licence n’a pas pu être vérifiée.`
    found = answer.list.licences.find((l) => l.licence.trim() === wanted)
    if (!found) return `L’AGR ne liste pas la licence ${wanted} parmi les joueurs de ${club.displayName}.`
  } else {
    return null
  }
  return sameName(player, found) ? null
    : `La licence ${wanted} est celle de ${found.firstName} ${found.lastName}, pas de ${player.firstName ?? ''} ${player.lastName ?? ''}.`
}
