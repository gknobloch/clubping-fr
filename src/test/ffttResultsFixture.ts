// dafunker answering for the mock data's GE 1 poule 1 (division 198609,
// group-1), as the browser would fetch it (#804): xml_equipe.php gives its
// cx_poule, xml_result_equ.php its rencontres and their scores.
import { vi } from 'vitest'

type Side = { name: string; id: string; club: string }

export const ETIVAL_1: Side = { name: 'ETIVAL 1', id: '9001', club: '06880123' }
export const RIXHEIM_1: Side = { name: 'RIXHEIM PPA 1', id: '9002', club: '06680011' }
export const ROSENAU_1: Side = { name: 'ROSENAU TT 1', id: '9003', club: '06680125' }
export const RCS_2: Side = { name: 'RC STRASBOURG 2', id: '9004', club: '06670045' }

export function tour(round: number, rencId: string, home: Side, away: Side, score?: [string, string]) {
  const [a, b] = score ?? ['', '']
  const link = `renc_id=${rencId}&is_retour=0&phase=1&res_1=${a}&res_2=${b}` +
    `&equip_1=${encodeURIComponent(home.name)}&equip_2=${encodeURIComponent(away.name)}` +
    `&equip_id1=${home.id}&equip_id2=${away.id}&clubnum_1=${home.club}&clubnum_2=${away.club}`
  return `<tour><libelle>Poule 1 - tour n°${round} du 27/09/2025</libelle>` +
    `<equa>${home.name}</equa><equb>${away.name}</equb>` +
    `<scorea>${a}</scorea><scoreb>${b}</scoreb>` +
    `<lien><![CDATA[${link}]]></lien><dateprevue>27/09/2025</dateprevue><datereelle>27/09/2025</datereelle></tour>`
}

const CLUB_TEAMS_XML =
  '<?xml version="1.0" encoding="ISO-8859-1"?><liste>' +
  '<equipe><idequipe>9002</idequipe><libequipe>RIXHEIM PPA 1 - Phase 1</libequipe>' +
  '<libdivision>GE 1 Phase 1 Poule 1</libdivision>' +
  '<liendivision><![CDATA[cx_poule=4242&D1=198609&organisme_pere=14]]></liendivision></equipe>' +
  '</liste>'

/** Stub `fetch` as dafunker answering with these rencontres; null: no network. */
export function stubDafunker(tours: string[] | null) {
  const fetchMock = vi.fn(async (url: string) => {
    if (tours === null) throw new TypeError('Failed to fetch')
    const body = url.includes('xml_equipe.php')
      ? CLUB_TEAMS_XML
      : url.includes('cx_poule=4242')
        ? `<?xml version="1.0" encoding="ISO-8859-1"?><liste>${tours.join('')}</liste>`
        : '<liste/>'
    return { ok: true, text: async () => body } as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
