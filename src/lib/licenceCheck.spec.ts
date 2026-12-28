import { describe, expect, it } from 'vitest'
import type { Club } from '../types'
import { agrPage } from './__fixtures__/agrDirectory'
import { licenceInClubRefusal } from './licenceCheck'

// #870 — the AGR's side; the FFTT's is in AddToClubDialog.test.tsx.
const landser: Club = {
  id: 'landser', affiliationNumber: '', displayName: 'Landser ASL', isArchived: false, addresses: [], channels: [],
  affiliations: [{ federationId: 'agr', affiliationNumber: '680036', organizationId: 'agr-68' }],
}
const ask = (number: string, firstName: string, lastName: string, answers = true) => licenceInClubRefusal(
  { federationId: 'agr', number, club: landser, player: { firstName, lastName } },
  { fftt: async () => null, agr: async (ref) => (answers ? agrPage(ref) : null) })

describe('licenceInClubRefusal, on the AGR’s list', () => {
  it('admits who is on it under that number, give or take a letter of the name', async () => {
    expect(await ask(' 351101 ', 'Gregory', 'Dupont')).toBeNull()
    expect(await ask('351101', 'Grégory', 'Dupond')).toBeNull()
  })
  it('refuses anybody else, and says why', async () => {
    expect(await ask('351101', 'Lucas', 'Martin')).toMatch(/celle de Gregory Dupont/)
    expect(await ask('999', 'Lucas', 'Martin')).toMatch(/ne liste pas la licence 999/)
    expect(await ask('351101', 'Gregory', 'Dupont', false)).toMatch(/n’a pas pu être vérifiée/)
  })
})
