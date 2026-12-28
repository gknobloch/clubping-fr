import { describe, expect, it } from 'vitest'
import {
  clubPageFederations, coversFederation, coversMember, coversWholeMember, ownFederations, scopeOverClub, viewerIn, viewerInPhase,
} from './adminScope'

// #877 — an administrator runs their club for some of its federations. The API's
// side of it is functions/api/adminScope.test.ts.

const club = { id: 'c', affiliationNumber: '06680901', affiliations: [{ federationId: 'agr', affiliationNumber: '680901' }] }
const phases = [{ id: 'f1' }, { id: 'a1', federationId: 'agr' }]
const whole = { id: 'w', role: 'club_admin' as const, clubId: 'c' }
const fftt = { ...whole, id: 'f', adminFederations: ['fftt'] }
const player = { id: 'p', role: 'player' as const, clubId: 'c' }
const general = { id: 'g', role: 'general_admin' as const }

describe('a scope', () => {
  it('covers the federations named, and every one when none is', () => {
    expect([fftt, whole, general, player].map((v) => coversFederation(v, 'agr'))).toEqual([false, true, true, false])
    expect(coversFederation(fftt, 'fftt')).toBe(true)
  })

  it('makes them a member like any other on the other side', () => {
    expect(viewerIn(fftt, 'agr')).toEqual({ id: 'f', role: 'player', clubId: 'c' })
    expect(viewerIn(fftt, 'fftt')).toEqual({ id: 'f', role: 'club_admin', clubId: 'c' })
    expect(viewerInPhase(fftt, 'a1', phases).role).toBe('player')
    // A phase without a federation is the FFTT's, and so is one we do not hold.
    expect(viewerInPhase(fftt, 'f1', phases).role).toBe('club_admin')
    expect(viewerInPhase(general, 'a1', phases).role).toBe('general_admin')
  })

  it('is not written down when it is the whole club', () => {
    expect(scopeOverClub(['fftt', 'agr'], ['fftt', 'agr'])).toBeUndefined()
    expect(scopeOverClub(['agr'], ['fftt', 'agr'])).toEqual(['agr'])
    expect(scopeOverClub(undefined, ['fftt'])).toBeUndefined()
  })
})

describe('a licensee', () => {
  const agrOnly = { licences: [{ federationId: 'agr', number: '1' }] }
  const both = { licenseNumber: '2', ...agrOnly }

  it('is theirs with a licence of theirs, or with none at all', () => {
    expect([agrOnly, both, {}].map((m) => coversMember(fftt, m))).toEqual([false, true, true])
    expect(coversMember(whole, agrOnly)).toBe(true)
  })

  it('and theirs alone when nobody else’s federation has them', () => {
    expect([{ licenseNumber: '2' }, both].map((m) => coversWholeMember(fftt, m))).toEqual([true, false])
  })
})

describe('what the switch offers', () => {
  const data = {
    members: [{ id: 'p', licenseNumber: '1' }, { id: 'f', licences: [{ federationId: 'agr', number: '3' }] }],
    teams: [{ clubId: 'c', phaseId: 'a1', captainId: '', playerIds: ['q'], isArchived: false }],
    phases,
  }

  it('a member their federations: one alone, so no switch', () => {
    expect(ownFederations(player, club, data)).toEqual(['fftt'])
    // In a team without a licence of it.
    expect(ownFederations({ ...player, id: 'q' }, club, data)).toEqual(['agr'])
  })

  it('an administrator of one side that side, and the one they play in', () => {
    expect(ownFederations(fftt, club, { ...data, members: [] })).toEqual(['fftt'])
    expect(ownFederations(fftt, club, data)).toEqual(['fftt', 'agr'])
  })

  it('narrows nothing for whoever runs it all, nor for a member nothing is known of', () => {
    for (const viewer of [whole, general, null, { ...player, id: 'new' }, { ...player, clubId: 'other' }]) {
      expect(ownFederations(viewer, club, data)).toBeUndefined()
    }
  })

  it('on the club’s page, a federation nobody runs is there to be given one', () => {
    const alone = { ...data, members: [] }
    expect(clubPageFederations(fftt, club, { ...alone, users: [fftt] })).toEqual(['fftt', 'agr'])
    expect(clubPageFederations(fftt, club, { ...alone, users: [fftt, { ...fftt, adminFederations: ['agr'] }] })).toEqual(['fftt'])
  })
})
