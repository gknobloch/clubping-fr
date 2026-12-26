import { describe, expect, it } from 'vitest'
import { championshipNameFor, competitionsForCalendar, knownAgrOrganization, organizationOfCompetition } from './calendarChampionship'

const organizations = [{ id: 'agr-68', name: 'Haut-Rhin' }, { id: 'agr-67', name: 'Bas-Rhin' }]
const c = (id: string, displayName: string) => ({ id, displayName })
const haut = c('haut', 'Championnat du Haut-Rhin'), bas = c('bas', 'Championnat du BAS RHIN')
const neutral = c('n', 'Championnat Messieurs'), youth = c('j', 'Championnat Jeunes du Haut-Rhin')

describe('the championship a calendar goes in (#852)', () => {
  it('reads whose a competition is on its name, else on its divisions', () => {
    // Its name wins over a division somebody misfiled in it.
    expect(organizationOfCompetition(haut, organizations, [{ competitionId: 'haut', organizationId: 'agr-67' }])).toBe('agr-68')
    expect(organizationOfCompetition(bas, organizations, [])).toBe('agr-67')
    expect(organizationOfCompetition(neutral, organizations, [])).toBeNull()
    expect(organizationOfCompetition(neutral, organizations, [{ competitionId: 'n', organizationId: 'agr-67' }])).toBe('agr-67')
    expect(organizationOfCompetition(neutral, organizations,
      [{ competitionId: 'n', organizationId: 'agr-67' }, { competitionId: 'n', organizationId: 'agr-68' }])).toBeNull()
  })

  it('offers its own first, then what nobody uses, never another’s', () => {
    const offered = (place: Parameters<typeof competitionsForCalendar>[0]) =>
      competitionsForCalendar(place, [haut, neutral, bas, youth], organizations, []).map((x) => x.id)
    expect(offered({ organizationId: 'agr-67', championship: 'Championnat Messieurs' })).toEqual(['bas', 'n'])
    expect(offered({ organizationId: 'agr-68', championship: 'Championnat JEUNES' })).toEqual(['j'])
    expect(offered({ organizationId: 'agr-67', championship: 'Championnat JEUNES' })).toEqual([])
    // Not said which: nothing is ruled out on that account.
    expect(offered({ organizationId: 'agr-68' })).toEqual(['haut', 'j', 'n'])
  })

  it('names the one to create', () => {
    expect(championshipNameFor({ organizationId: 'agr-67', championship: 'Championnat Jeunes' }, organizations)).toBe('Championnat Jeunes du Bas-Rhin')
    expect(championshipNameFor({}, organizations)).toBe('Championnat')
  })

  it('knows a club’s organisation by its number, and nothing from no number', () => {
    const of = (affiliationNumber: string, organizationId?: string, federationId = 'agr') =>
      knownAgrOrganization({ federationId, affiliationNumber, organizationId })
    expect(of('670012')).toBe('agr-67')
    expect(of('680036')).toBe('agr-68')
    expect(of('680036', 'agr-67')).toBe('agr-67')
    expect(of('')).toBeNull()
    expect(of('06680011', undefined, 'fftt')).toBeNull()
  })
})
