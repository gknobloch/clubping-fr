import { describe, expect, it } from 'vitest'
import { parseCsv, parseInvitationCsv } from './invitationCsv'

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
})

describe('who administers which federation (#907)', () => {
  const HEADER = 'Club;N° FFTT;N° AGR;Correspondant;Emails;Correspondant FFTT;Emails FFTT;Correspondant AGR;Emails AGR\n'
  const people = (line: string) => {
    const parsed = parseInvitationCsv(HEADER + line)
    if (!parsed.ok) throw new Error(parsed.missing.join())
    return parsed.drafts[0].people
  }

  it('gives each correspondent the side that names them', () => {
    expect(people('VALMONT TT;06680901;680901;;;Léa Dubois;lea@example.fr;Paul SIMON;paul@example.fr')).toEqual([
      { email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois', federations: ['fftt'] },
      { email: 'paul@example.fr', firstName: 'Paul', lastName: 'Simon', federations: ['agr'] },
    ])
  })
  it('one named by both runs both, on a single link — by the address, or by the name', () => {
    const lea = [{ email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois' }]
    expect(people('VALMONT TT;06680901;680901;;;Léa Dubois;lea@example.fr;;Lea@example.fr')).toEqual(lea)
    expect(people('VALMONT TT;06680901;680901;;;Léa Dubois;lea@example.fr;DUBOIS Léa;autre@example.fr')).toEqual(lea)
  })
  it('keeps the AGR’s own correspondent when its page also lists the FFTT’s', () => {
    expect(people('VALMONT TT;06680901;680901;;;Léa Dubois;lea@example.fr;Paul Simon;lea@example.fr, paul.simon@example.fr')).toEqual([
      { email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois' },
      { email: 'paul.simon@example.fr', firstName: 'Paul', lastName: 'Simon', federations: ['agr'] },
    ])
  })
  it('says nothing of a side for a club that has one', () => {
    expect(people('BEAUVAL;;680902;;;;;Paul Simon;paul@example.fr')).toEqual([{ email: 'paul@example.fr', firstName: 'Paul', lastName: 'Simon' }])
  })
  it('a line that fills neither is read by « Emails », for the whole club', () => {
    expect(people('VALMONT TT;06680901;680901;Léa Dubois / Paul Simon;lea@example.fr, paul@example.fr;;;;')).toEqual([
      { email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois' }, { email: 'paul@example.fr', firstName: 'Paul', lastName: 'Simon' },
    ])
  })
  it('needs no « Emails » column beside them', () => {
    expect(parseInvitationCsv('Club;N° FFTT;Emails FFTT\nA;06680901;a@example.fr')).toMatchObject({ ok: true, drafts: [{ people: [{ email: 'a@example.fr' }] }] })
  })
})
