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

/**
 * A rencontre's sheet as xml_chp_renc.php prints it: side A first, which is
 * not necessarily the home side (#807). Each player wins their first single.
 */
export function sheet(a: { team: string; score: number; players: string[] }, b: { team: string; score: number; players: string[] }) {
  const rows = Array.from({ length: Math.max(a.players.length, b.players.length) }, (_, i) =>
    `<joueur><xja>${a.players[i] ?? ''}</xja><xca>M 1500pts</xca><xjb>${b.players[i] ?? ''}</xjb><xcb>M 1500pts</xcb></joueur>`)
  const games = a.players.map((name, i) =>
    `<partie><ja>${name}</ja><scorea>1</scorea><jb>${b.players[i] ?? ''}</jb><scoreb>-</scoreb><detail>05 05 05</detail></partie>`)
  return '<?xml version="1.0" encoding="ISO-8859-1"?><liste>' +
    `<resultat><equa>${a.team}</equa><equb>${b.team}</equb><resa>${a.score}</resa><resb>${b.score}</resb></resultat>` +
    rows.join('') + games.join('') + '</liste>'
}

/**
 * Stub `fetch` as dafunker answering with these rencontres and this sheet —
 * one for every rencontre, or one per renc_id; null: no network.
 */
export function stubDafunker(tours: string[] | null, gameSheet?: string | Record<string, string>) {
  const sheetFor = (url: string) => typeof gameSheet === 'string'
    ? gameSheet
    : gameSheet?.[new URL(url).searchParams.get('renc_id') ?? '']
  const fetchMock = vi.fn(async (url: string) => {
    if (tours === null) throw new TypeError('Failed to fetch')
    const body = url.includes('xml_chp_renc.php')
      ? sheetFor(url) ?? '<liste/>'
      : url.includes('xml_equipe.php')
        ? CLUB_TEAMS_XML
        : url.includes('cx_poule=4242')
          ? `<?xml version="1.0" encoding="ISO-8859-1"?><liste>${tours.join('')}</liste>`
          : '<liste/>'
    return { ok: true, text: async () => body } as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
