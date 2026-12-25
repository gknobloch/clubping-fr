import { describe, expect, it } from 'vitest'
import { parseScheduleDocumentLines, type ParsedScheduleDocument } from '@/lib/ffttScheduleDocument'

const head = `CHAMPIONNAT GRAND EST 5 Poule 22
1ère phase 2026-2027
1 WILLER SUR THUR 1 Mercredi 20h 06680143
2 RIXHEIM PPA 4 Jeudi 19h30 06680011
3 KEMBS TT 2 Mardi 20h15 06680140
4 OSTHEIM CPPC 1 Lundi 20h 06680020`

// J5's header dropped, exactly as the real Poule 22 extraction did.
const missingHeader = `${head}
Journée 4 : du 02 au 08 novembre 2026
Lundi 20h OSTHEIM CPPC 1 contre RIXHEIM PPA 4 -
Mardi 20h15 KEMBS TT 2 contre WILLER SUR THUR 1 -
Mercredi 20h WILLER SUR THUR 1 contre OSTHEIM CPPC 1 -
Jeudi 19h30 RIXHEIM PPA 4 contre KEMBS TT 2 -`

describe('journée sanity checks', () => {
  it('refuses a document where a lost header merged two rounds', () => {
    // A team plays once per journée, always — so this is a proven mis-parse,
    // not a judgement call, and the entry must be unimportable (#299).
    const r = parseScheduleDocumentLines(missingHeader.split('\n')) as { errors: string[]; warnings: string[] }
    expect(r.errors.join(' ')).toMatch(/Journée 4 : 4 équipe\(s\) y jouent plusieurs fois, ce qui est impossible/)
    expect(r.errors.join(' ')).toMatch(/ne peut pas être importé/)
  })

  it('warns about a gap in the journée numbering', () => {
    const gapped = `${head}
Journée 1 : du 14 au 20 septembre 2026
Lundi 20h OSTHEIM CPPC 1 contre RIXHEIM PPA 4 -
Journée 3 : du 12 au 18 octobre 2026
Lundi 20h OSTHEIM CPPC 1 contre RIXHEIM PPA 4 -`
    const r = parseScheduleDocumentLines(gapped.split('\n')) as { warnings: string[] }
    expect(r.warnings.join(' ')).toMatch(/Journée 2 absente/)
  })

  it('stays quiet on a well-formed document', () => {
    const ok = `${head}
Journée 1 : du 14 au 20 septembre 2026
Lundi 20h OSTHEIM CPPC 1 contre RIXHEIM PPA 4 -
Mardi 20h15 KEMBS TT 2 contre WILLER SUR THUR 1 -
Journée 2 : du 28 sept au 04 octobre 2026
Mercredi 20h WILLER SUR THUR 1 contre OSTHEIM CPPC 1 -
Jeudi 19h30 RIXHEIM PPA 4 contre KEMBS TT 2 -`
    const r = parseScheduleDocumentLines(ok.split('\n')) as { warnings: string[]; errors: string[] }
    expect(r.warnings).toEqual([])
    expect(r.errors).toEqual([])
  })
})

describe('a journée printed in the wrong year', () => {
  const j = (n: number, date: string) => `Journée ${n} : ${date}
Lundi 20h OSTHEIM CPPC 1 contre RIXHEIM PPA 4 -`
  const parse = (...rounds: string[]) =>
    parseScheduleDocumentLines([head, ...rounds].join('\n').split('\n')) as ParsedScheduleDocument

  it("takes the season's year, and says so", () => {
    const r = parse(j(1, '16 janvier 2027'), j(2, '22 mai 2026'), j(3, '29 mai 2027'))
    expect(r.journees.map((x) => x.date)).toEqual(['2027-01-16', '2027-05-22', '2027-05-29'])
    expect(r.journees[1].matches[0].date).toBe('2027-05-22')
    expect(r.warnings).toEqual([
      'Journée 2 : le document indique 22/05/2026, hors de la saison 2026-2027. Date lue comme 22/05/2027.',
    ])
  })

  it('resolves the days of a week in the right year', () => {
    const r = parse(j(1, 'du 11 au 17 janvier 2027'), j(2, 'du 17 au 23 mai 2026'), j(3, 'du 24 au 30 mai 2027'))
    expect(r.journees[1].matches[0].date).toBe('2027-05-17') // a Monday
  })

  it('leaves the dates alone when most disagree with the header', () => {
    const r = parse(j(1, '17 janvier 2026'), j(2, '23 mai 2026'), j(3, '29 mai 2027'))
    expect(r.journees.map((x) => x.date)).toEqual(['2026-01-17', '2026-05-23', '2027-05-29'])
    expect(r.warnings.join(' ')).toMatch(/ne correspondent pas à la saison 2026-2027/)
  })
})
