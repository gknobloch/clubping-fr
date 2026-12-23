// FFTT club-teams import logic (#229, #853), shared by the API and the web UI.
//
// Source: GET https://fftt.dafunker.com/v1/proxy/xml_equipe.php?force=1&numclu=<affiliation>
//   <equipe><idepr>18368</idepr><idequipe>18098</idequipe>
//     <libequipe>RIXHEIM PPA (5) - Phase 1</libequipe>
//     <libdivision>GE 6 Phase 1 Poule 28</libdivision>
//     <liendivision><![CDATA[cx_poule=1502367&D1=234149&organisme_pere=14]]></liendivision>
//   </equipe>
// One element per engagement of the club this season: the team (FFTT id +
// label, phase in the label), its division (D1) and its poule (cx_poule — the
// same id smartping gives a pool). Read by the browser (ffttGamesXml.ts), as
// FFTT blocks Cloudflare; the parsed payload goes to our API. It replaced
// apiv2's GraphQL `poolOpponents` when FFTT closed that API (#853): the
// division's identifier and parent are not in it, and stay blank.

import { divisionDisplayName } from './ffttDivisions'
import { teamNumberFromName } from './ffttGames'

/** A parsed, importable club team engagement. */
export interface FfttClubTeam {
  /** FFTT team id (numeric text) — becomes the local team id on import. */
  id: string
  /** Team number within the club ("RIXHEIM PPA (5)" → 5). */
  number: number
  /** FFTT phase id (1..3); null when the division carries no phase. */
  phase: number | null
  /** FFTT division id = local division id (#219). */
  divisionId: string
  /** Division display name, phase marker stripped (#275): "GE 2 Phase 1" → "GE 2". */
  divisionName: string
  /** FFTT division identifier, e.g. "GE2P1"; '' since FFTT stopped publishing it (#853). */
  divisionIdentifier: string
  /** FFTT id of the division's parent (#236); null — no longer published (#853). */
  divisionParentId: string | null
  /** FFTT pool id (dafunker's cx_poule) — becomes the local group's FFTT pool id. */
  poolId: string
  /** Poule number ("… Poule 9" → 9); null when unreadable. */
  poolNumber: number | null
  /** Original team label, for display. */
  label: string
  /**
   * The FFTT contest (championship) it is engaged in, for the season: its id
   * and its FFTT name. A club's listing mixes the senior championship with
   * youth championships and cups (#853). Optional: older payloads lacked it.
   */
  contestId?: string
  contestName?: string
}

/** The text fields of one `<equipe>` of xml_equipe.php. */
export interface DafunkerEquipe {
  /** The contest's FFTT id for the season, and its name. */
  idepr?: string
  libepr?: string
  idequipe: string
  libequipe: string
  libdivision: string
  liendivision: string
}

const PHASE_IN_LABEL_RE = /\s*-\s*phase\s*([1-9])\s*$/i
const POULE_IN_DIVISION_RE = /\s*poule\s+(\d+)\s*$/i

/**
 * One engagement as an importable team, or null when it has no team id, no
 * readable number, or no poule — a cup draw ("Coupe du Haut-Rhin") lists an
 * empty `cx_poule`, and a team without a poule has no calendar to import.
 */
export function clubTeamFromDafunker(e: DafunkerEquipe): FfttClubTeam | null {
  const params = new URLSearchParams(e.liendivision)
  const divisionId = params.get('D1') ?? ''
  const poolId = params.get('cx_poule') ?? ''
  if (!/^\d{1,10}$/.test(e.idequipe) || !/^\d{1,10}$/.test(divisionId) || !/^\d{1,10}$/.test(poolId)) return null
  const rawLabel = e.libequipe.replace(/\s+/g, ' ').trim()
  const phase = rawLabel.match(PHASE_IN_LABEL_RE)
  const label = rawLabel.replace(PHASE_IN_LABEL_RE, '')
  const number = teamNumberFromName(label)
  if (number === null) return null
  const division = e.libdivision.replace(/\s+/g, ' ').trim()
  const poule = division.match(POULE_IN_DIVISION_RE)
  return {
    id: e.idequipe,
    number,
    phase: phase ? Number(phase[1]) : null,
    divisionId,
    divisionName: divisionDisplayName(division.replace(POULE_IN_DIVISION_RE, '')) || `Division ${divisionId}`,
    divisionIdentifier: '',
    divisionParentId: null,
    poolId,
    poolNumber: poule ? Number(poule[1]) : null,
    label,
    ...(e.idepr && /^\d{1,10}$/.test(e.idepr)
      ? { contestId: e.idepr, contestName: (e.libepr ?? '').replace(/\s+/g, ' ').trim() }
      : {}),
  }
}

/** Every importable engagement, one per FFTT team id, ordered by phase then number. */
export function clubTeamsFromDafunker(equipes: DafunkerEquipe[]): FfttClubTeam[] {
  const seen = new Set<string>()
  const teams = equipes.flatMap((e) => {
    const t = clubTeamFromDafunker(e)
    // One team can be engaged in several youth divisions at once: the import
    // keeps a team in one poule, so the first engagement listed wins.
    if (!t || seen.has(t.id)) return []
    seen.add(t.id)
    return [t]
  })
  return teams.sort((a, b) => (a.phase ?? 9) - (b.phase ?? 9) || a.number - b.number)
}
