import { describe, expect, it } from 'vitest'
import type { Club, ClubAffiliation } from '../types'
import {
  agrOrganizationId, awaitsSomeone, draftRefusal, EMPTY_DRAFT, findInvitedClub, invitationLinksCsv, invitationStatus,
  inviteeStatus, linksOf,
  parseCsv, parseInvitationCsv, planInvitedPerson, possibleClub, sameInvitedClub,
  type InvitedClub, type InvitedPersonFacts,
} from './clubInvitations'

const club = (id: string, displayName: string, affiliationNumber = '', affiliations: ClubAffiliation[] = []): Club => ({
  id, displayName, affiliationNumber, affiliations, isArchived: false, addresses: [], channels: [],
})
const invited = (o: Partial<InvitedClub>): InvitedClub => ({
  clubName: 'Valmont TT', ffttNumber: '', agrNumber: '', agrName: '', organizationId: '', ...o,
})
const agr = (o: Partial<ClubAffiliation> = {}): ClubAffiliation => ({ federationId: 'agr', affiliationNumber: '', ...o })

describe('the club an invitation means (#852)', () => {
  const both = club('club-fftt-06680901', 'Valmont TT', '06680901', [agr({ affiliationNumber: '680901' })])
  const agrOnly = club('club-agr-680902', 'Beauval TT', '', [agr({ affiliationNumber: '680902' })])

  it('finds it by either number', () => {
    expect(findInvitedClub(invited({ ffttNumber: '06680901' }), [both, agrOnly])).toEqual({ kind: 'found', clubId: both.id })
    expect(findInvitedClub(invited({ agrNumber: '680901' }), [both, agrOnly])).toEqual({ kind: 'found', clubId: both.id })
    expect(findInvitedClub(invited({ agrNumber: '680902' }), [both, agrOnly])).toEqual({ kind: 'found', clubId: agrOnly.id })
  })

  it('finds an AGR club that has since an FFTT number to give', () => {
    expect(findInvitedClub(invited({ ffttNumber: '06680902', agrNumber: '680902' }), [agrOnly]))
      .toEqual({ kind: 'found', clubId: agrOnly.id })
  })

  it('finds a club a calendar import created, by the name the AGR prints', () => {
    const bare = club('club-1-x', 'Beauval', '', [agr({ name: 'BEAUVAL T.T.', organizationId: 'agr-68' })])
    const one = invited({ clubName: 'Beauval TT', agrNumber: '680902', organizationId: 'agr-68' })
    expect(findInvitedClub(one, [bare])).toEqual({ kind: 'found', clubId: 'club-1-x' })
    expect(findInvitedClub({ ...one, organizationId: 'agr-67' }, [bare])).toMatchObject({ kind: 'create' })
  })

  it('names the id the imports will look for when there is none', () => {
    expect(findInvitedClub(invited({ ffttNumber: '06680903', agrNumber: '680903' }), [])).toEqual({ kind: 'create', clubId: 'club-fftt-06680903' })
    expect(findInvitedClub(invited({ agrNumber: '680903' }), [])).toEqual({ kind: 'create', clubId: 'club-agr-680903' })
  })

  it('refuses to choose between two records of one club', () => {
    const fftt = club('club-fftt-06680902', 'Beauval', '06680902')
    expect(findInvitedClub(invited({ ffttNumber: '06680902', agrNumber: '680902' }), [fftt, agrOnly]))
      .toEqual({ kind: 'duplicates', clubIds: [fftt.id, agrOnly.id] })
  })

  it('does not take a club that has another FFTT number', () => {
    expect(findInvitedClub(invited({ ffttNumber: '06680999', agrNumber: '680901' }), [both]))
      .toEqual({ kind: 'conflict', clubId: both.id })
  })

  it('only suggests a club found by its town', () => {
    const plain = club('club-2-y', 'Beauval Tennis de Table')
    const one = invited({ clubName: 'BEAUVAL TT', agrNumber: '680902' })
    expect(findInvitedClub(one, [plain]).kind).toBe('create')
    expect(possibleClub(one, [plain])?.id).toBe('club-2-y')
    expect(findInvitedClub({ ...one, clubId: 'club-2-y' }, [plain])).toEqual({ kind: 'found', clubId: 'club-2-y' })
    expect(possibleClub(one, [{ ...plain, affiliations: [agr({ affiliationNumber: '680111' })] }])).toBeUndefined()
  })

  it('reads two invitations as one club on either number', () => {
    expect(sameInvitedClub(invited({ ffttNumber: '1' }), invited({ ffttNumber: '1', agrNumber: '2' }))).toBe(true)
    expect(sameInvitedClub(invited({}), invited({}))).toBe(false)
  })
})

describe('who the invited person is (#852)', () => {
  const facts = (o: Partial<InvitedPersonFacts> = {}): InvitedPersonFacts =>
    ({ firstName: 'Léa', lastName: 'Dubois', owner: null, licenceHolder: null, ...o })
  const lea = { personId: 'p-lea', firstName: 'Lea', lastName: 'DUBOIS' }
  const here = { userId: 'u-lea', role: 'player', status: 'active' }

  it('is somebody new when nobody has the address', () => {
    expect(planInvitedPerson(facts())).toEqual({ kind: 'new_person' })
  })
  it('gets one more profile when known elsewhere', () => {
    expect(planInvitedPerson(facts({ owner: lea }))).toEqual({ kind: 'new_profile', personId: 'p-lea', fillName: false })
  })
  it('is promoted on the profile they have here', () => {
    expect(planInvitedPerson(facts({ owner: { ...lea, here } }))).toMatchObject({ kind: 'promote', userId: 'u-lea', giveAddress: false })
  })
  it('is refused under another name', () => {
    expect(planInvitedPerson(facts({ firstName: 'Paul', owner: lea }))).toEqual({ kind: 'refused', reason: 'address_taken' })
  })
  it('gives their name to a person written without one', () => {
    expect(planInvitedPerson(facts({ owner: { personId: 'p', firstName: '', lastName: '' } }))).toMatchObject({ kind: 'new_profile', fillName: true })
  })
  it('finds an imported player by licence, only under their own name and without an address', () => {
    const holder = { ...lea, ...here, email: '' }
    expect(planInvitedPerson(facts({ licenceHolder: holder }))).toMatchObject({ kind: 'promote', userId: 'u-lea', giveAddress: true })
    expect(planInvitedPerson(facts({ firstName: 'Paul', licenceHolder: holder }))).toEqual({ kind: 'refused', reason: 'licence_taken' })
    expect(planInvitedPerson(facts({ licenceHolder: { ...holder, email: 'autre@example.fr' } }))).toEqual({ kind: 'refused', reason: 'licence_taken' })
  })
  it('never reopens an archived profile, nor stands down a general admin', () => {
    expect(planInvitedPerson(facts({ owner: { ...lea, here: { ...here, status: 'archived' } } }))).toMatchObject({ reason: 'archived' })
    expect(planInvitedPerson(facts({ owner: { ...lea, here: { ...here, role: 'general_admin' } } }))).toMatchObject({ reason: 'general_admin' })
  })
})

describe('the CSV of clubs to invite (#852)', () => {
  it('reads a spreadsheet export: BOM, semicolons, several addresses', () => {
    const csv = '\uFEFFClub;Fédération(s);N° FFTT;N° AGR;Correspondant;Emails;Remarque\r\n'
      + 'VALMONT TT;FFTT + AGR;06680901;680901;Léa Dubois;"lea.dubois@example.fr, club@example.fr";\r\n'
      + 'BEAUVAL;AGR;;670902;;beauval@example.fr;"une ""note"""\r\n'
    const parsed = parseInvitationCsv(csv)
    expect(parsed).toMatchObject({ ok: true, drafts: [
      { clubName: 'VALMONT TT', ffttNumber: '06680901', agrNumber: '680901', organizationId: 'agr-68', people: [{ email: 'lea.dubois@example.fr', firstName: 'Léa', lastName: 'Dubois' }, { email: 'club@example.fr', firstName: '', lastName: '' }] },
      { clubName: 'BEAUVAL', ffttNumber: '', agrNumber: '670902', organizationId: 'agr-67', people: [{ email: 'beauval@example.fr' }] },
    ] })
  })
  it('gives back the zero a spreadsheet dropped', () => {
    expect(parseInvitationCsv('club,fftt,email\nA,6680901,a@example.fr')).toMatchObject({ drafts: [{ ffttNumber: '06680901' }] })
  })
  it('says which columns are missing', () => {
    expect(parseInvitationCsv('ville;pays\nA;B')).toEqual({ ok: false, missing: ['Club', 'N° FFTT ou N° AGR', 'Emails'] })
    expect(parseInvitationCsv('')).toMatchObject({ ok: false })
  })
  it('keeps a line break inside quotes', () => {
    expect(parseCsv('a;b\n"x\ny";z')).toEqual([['a', 'b'], ['x\ny', 'z']])
  })
  it('reads organisations loosely', () => {
    expect(agrOrganizationId('Bas-Rhin', '680901')).toBe('agr-67')
    expect(agrOrganizationId('', '680901')).toBe('agr-68')
  })
  it('refuses what could not be found or reached', () => {
    const ok = { clubName: 'A', ffttNumber: '06680901', agrNumber: '', people: [{ email: 'a@example.fr', firstName: '', lastName: '' }] }
    expect(draftRefusal(ok)).toBeNull()
    expect(draftRefusal({ ...ok, clubName: ' ' })).toBe('missing_name')
    expect(draftRefusal({ ...ok, ffttNumber: '' })).toBe('missing_number')
    expect(draftRefusal({ ...ok, ffttNumber: '668' })).toBe('invalid_number')
    expect(draftRefusal({ ...ok, people: [] })).toBe('missing_email')
  })
  it('writes one line per person, and flags a club that had refused', () => {
    const people = [{ email: 'a@example.fr', firstName: 'Léa', lastName: 'Dubois' }, { email: 'b@example.fr', firstName: '', lastName: '' }]
    const draft = { ...EMPTY_DRAFT, clubName: 'A;B', ffttNumber: '06680901', people }
    const links = linksOf('https://x.fr', 'i', draft, [{ email: 'a@example.fr', token: 't' }, { email: 'b@example.fr', token: 'u' }], true)
    const [header, ...lines] = invitationLinksCsv(links).trimEnd().split('\r\n')
    expect(header).toBe('\uFEFFclub;n_fftt;n_agr;prenom;nom;email;administre;lien;remarque')
    expect(lines).toEqual([
      '"A;B";06680901;;Léa;Dubois;a@example.fr;FFTT;https://x.fr/invitation/t;A demandé à ne plus être contacté',
      '"A;B";06680901;;;;b@example.fr;FFTT;https://x.fr/invitation/u;A demandé à ne plus être contacté',
    ])
  })
})

it('a club that accepted leaves the others’ links open, until their date', () => {
  expect(inviteeStatus('accepted', true, 1, 10)).toBe('accepted')
  expect(inviteeStatus('accepted', false, 11, 10)).toBe('opened')
  expect(inviteeStatus('accepted', false, 10, 10)).toBe('expired')
  expect(inviteeStatus('revoked', false, 11, 10)).toBe('revoked')
  const p = { email: 'a@example.fr', firstName: '', lastName: '' }
  const i = { status: 'accepted' as const, expiresAt: '2027-02-01T00:00:00Z', people: [{ ...p, acceptedAt: '2026-12-02T00:00:00Z' }, p] }
  expect(awaitsSomeone(i, Date.parse('2027-01-01'))).toBe(true)
  expect(awaitsSomeone(i, Date.parse('2027-03-01'))).toBe(false)
  expect(awaitsSomeone({ ...i, people: [i.people[0]] }, Date.parse('2027-01-01'))).toBe(false)
})

it('an unanswered invitation expires; an answered one does not', () => {
  expect(invitationStatus('opened', 10, 10)).toBe('expired')
  expect(invitationStatus('opened', 11, 10)).toBe('opened')
  expect(invitationStatus('accepted', 1, 10)).toBe('accepted')
})
