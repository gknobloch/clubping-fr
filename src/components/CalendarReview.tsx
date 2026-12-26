import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useState } from 'react'
import { scoreTotalFor } from '@/lib/gameScore'
import type { Club, Competition } from '@/types'
import { useAppData, type FederationScheduleImportSummary } from '@/contexts/DataContext'
import { CaptainSelect } from '@/components/CaptainSelect'
import type { AgrScheduleDocument } from '@/lib/agrScheduleDocument'
import {
  AGR_SITE_ORGANIZATIONS, agrFormatOf, agrSectorCode, agrSectorName, agrSectorOf, agrSiteOf, divisionTitle,
  matchAgrDivision, type MatchFormat,
} from '@/lib/agrSites'
import {
  championshipNameFor, competitionsForCalendar, divisionAdmits, isYouthChampionship, knownAgrOrganization, misfiledDivision, misfiledMessage,
  organizationOfCompetition,
} from '@/lib/calendarChampionship'
import { agrNumberOfName, type AgrPublishedCalendar, type AgrTeamMember } from '@/lib/agrDirectory'
import { matchFederationClub } from '@/lib/federationClubMatch'
import { clubNameFromFederation } from '@/lib/ffttNames'
import { affiliationNumberIn, clubAffiliations, federationOfDivision, phasesOfFederation } from '@/lib/federations'
import { licenceOf } from '@/lib/licences'
import { phaseIdFor, ffttPhaseIdForName } from '@/lib/ffttPhases'
import { orderPhases } from '@/lib/phases'
import { poolTitle } from '@/lib/poolLabel'
import { teamsLeavingTheirPoule } from '@/lib/scheduleTeamMoves'
import { pickByCompetition, teamCompetitionId } from '@/lib/teamCompetition'
import { useTeamRecruits } from '@/lib/useTeamRecruits'

const SELECT_CLASS =
  'mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 disabled:bg-slate-50 disabled:text-slate-600'

const key = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** The formats the AGR plays, one or the other site (#858). */
const FORMATS: MatchFormat[] = [{ playersPerGame: 4 }, { playersPerGame: 3 }, { playersPerGame: 6 }, { playersPerGame: 4, scoreTotal: 18 }]
/** « 4 joueurs et 18 parties ». */
const formatText = (f: MatchFormat) => {
  const total = scoreTotalFor(f.playersPerGame, f.scoreTotal)
  return `${f.playersPerGame} joueurs${total ? ` et ${total} parties` : ''}`
}
const formatKey = (f: MatchFormat) => `${f.playersPerGame}${f.scoreTotal ? `/${f.scoreTotal}` : ''}`

/** What an imported calendar left behind, for the dialog's last word. */
export interface CalendarOutcome {
  title: string
  summary: FederationScheduleImportSummary
  /** Its return leg waits for a phase 2 nobody has created (#649). */
  awaitsPhase2: boolean
}

export interface CalendarReviewHandle {
  /** Imports it; null when it was refused, which the review then says. */
  submit: () => Promise<CalendarOutcome | null>
}

/** What the dialog has to know of each review. */
export interface CalendarReviewState {
  ready: boolean
  /** Every captain it shows, proposed ones included. */
  captainIds: string[]
  /** Those somebody chose. */
  chosenIds: string[]
}

const NO_CAPTAINS: readonly string[] = []

/**
 * One calendar's review: what the document cannot say — the phase and the
 * competition it belongs to, how many play a match, and which club each name
 * is, found by name or number where the app knows it, to create otherwise.
 *
 * What the calendar does say is not a club admin's to change (#852): its
 * organisation, phase, championship, division and the clubs its numbers name
 * are shown, not asked. And nobody files it in another organisation's
 * championship (`calendarChampionship`): with none of its own, it waits.
 *
 * Several are reviewed together (#852), each `folded` to a line until there is
 * something to look at: one that is not ready, or that moves teams, opens.
 */
export const CalendarReview = forwardRef<CalendarReviewHandle, {
  federationId: string
  viewerClubId?: string
  doc: AgrScheduleDocument
  /** What the AGR's site says beside the calendar (#857); null for a PDF. */
  published: AgrPublishedCalendar | null
  /** One of several: a card that opens and closes, and can be left out. */
  folded?: { onRemove: () => void }
  /**
   * Who the other calendars already have: chosen in any, or proposed by one
   * listed before. Never proposed by a later one — two that both propose the
   * same person would each give way to the other, without end.
   */
  takenCaptains?: readonly string[]
  onState: (state: CalendarReviewState) => void
}>(function CalendarReview({ federationId, viewerClubId, doc, published, folded, takenCaptains = NO_CAPTAINS, onState }, ref) {
  const {
    clubs, phases, competitions, divisions, federations = [], organizations = [], importFederationSchedule,
    teams, groups, matchDays, games, gameAvailabilities, gameSelections, players,
  } = useAppData()
  const uid = useId()
  const federation = federations.find((f) => f.id === federationId)

  const fedPhases = useMemo(() => orderPhases(phasesOfFederation(phases, federationId)), [phases, federationId])
  const fedCompetitions = useMemo(
    () => competitions.filter((c) => c.federationId === federationId && !c.isArchived),
    [competitions, federationId],
  )
  // The federation's organisations (#692).
  const fedOrganizations = useMemo(
    () => organizations.filter((o) => o.federationId === federationId),
    [organizations, federationId],
  )
  const placeOf = (parsed: AgrScheduleDocument, orgId: string) => ({ organizationId: orgId, championship: parsed.championship })
  // The phase's divisions the poule may go in: of this championship, its
  // organisation and its sector — never one of another.
  const phaseDivisions = (pid: string) => divisions
    .filter((d) => d.phaseId === pid && !d.isArchived && federationOfDivision(d, competitions) === federationId)
    .sort((a, b) => a.rank - b.rank)
  const divisionsOf = (pid: string, parsed: AgrScheduleDocument, orgId: string, compId: string) => phaseDivisions(pid)
    .filter((d) => divisionAdmits(d, { competitionId: compId, organizationId: orgId, sector: agrSectorCode(parsed.sector) }))
  // « Prom. HONNEUR » is our « Promotion Honneur » (#647): proposed, never forced.
  // In its organisation and its sector (#858): the Bas-Rhin has four « Division
  // 1 ». One whose sector nobody knows is proposed if this poule could be its
  // own — it has no poule of that number, or one with clubs of the calendar.
  const matchedDivision = (
    pid: string, parsed: AgrScheduleDocument, orgId: string, compId: string, ids: Record<string, string>,
  ) => matchAgrDivision(parsed.division, { organizationId: orgId, sector: agrSectorCode(parsed.sector) }, divisionsOf(pid, parsed, orgId, compId), (d) => {
    const poule = groups.find((g) => g.divisionId === d.id && g.number === parsed.poolNumber)
    const named = new Set(Object.values(ids).filter(Boolean))
    return !poule || teams.some((t) => t.groupId === poule.id && named.has(t.clubId))
  })

  // The organisation this calendar is presumably from: the viewer's club's.
  const viewerClub = clubs.find((c) => c.id === viewerClubId)
  const viewerAffiliation = viewerClub && clubAffiliations(viewerClub).find((a) => a.federationId === federationId)
  const viewerOrganizationId = knownAgrOrganization(viewerAffiliation) ?? undefined
  // The championship of that organisation — « Championnat du Haut-Rhin » —,
  // the youth's never the seniors' (#855). None: nothing is chosen, where the
  // first of the list used to be, and was another organisation's (#852).
  const competitionsOf = (parsed: AgrScheduleDocument, orgId: string) =>
    competitionsForCalendar(placeOf(parsed, orgId), fedCompetitions, fedOrganizations, divisions)
  const isOwnChampionship = (c: Competition, orgId: string) =>
    !!orgId && organizationOfCompetition(c, fedOrganizations, divisions) === orgId
  const competitionFor = (parsed: AgrScheduleDocument, orgId: string) => {
    const list = competitionsOf(parsed, orgId)
    const championship = key(parsed.championship.replace(/^championnat\s*/i, ''))
    return list.find((c) => isOwnChampionship(c, orgId))
      ?? list.find((c) => championship && key(c.displayName).includes(championship)) ?? list[0]
  }
  // By its number first, where the site gave one; by its name otherwise.
  const matchClubs = (names: readonly string[], orgId: string) =>
    Object.fromEntries(names.map((name) => {
      const number = published ? agrNumberOfName(name, published.directory) : ''
      const holder = number && clubs.find((c) => !c.isArchived
        && clubAffiliations(c).some((a) => a.federationId === federationId && a.affiliationNumber === number))
      // An entente of the viewer's club is filed under it (#858), as the FFTT's are (#842).
      const entente = !!viewerClubId && !!published?.teams.some((t) => t.entente && key(t.entente) === key(name))
      return [name, entente ? viewerClubId : (holder || matchFederationClub(name, clubs, federationId, orgId || undefined))?.id ?? '']
    }))
  const formatFor = (orgId: string, parsed: AgrScheduleDocument) =>
    agrFormatOf(agrSiteOf(orgId), agrSectorCode(parsed.sector), parsed.championship, parsed.division)

  /** What the review opens on: what the calendar and its source say. */
  const [start] = useState(() => {
    // The phase its header names — that season, that number — and no other:
    // a phase-2 calendar filed under phase 1 would number its journées on
    // top of phase 1's. Not there yet, nothing is chosen, and the review says so.
    const seasonId = String(doc.seasonEndYear - 2000)
    const named = fedPhases.find((p) => p.id === phaseIdFor(federationId, seasonId, doc.phaseNumber))
      ?? fedPhases.find((p) => p.seasonId === seasonId && ffttPhaseIdForName(p.name) === String(doc.phaseNumber))
    const siteOrganizationId = published && AGR_SITE_ORGANIZATIONS[published.site]
    const organizationId = siteOrganizationId && fedOrganizations.some((o) => o.id === siteOrganizationId)
      ? siteOrganizationId
      : viewerOrganizationId ?? (fedOrganizations.length === 1 ? fedOrganizations[0].id : '')
    const competitionId = competitionFor(doc, organizationId)?.id ?? ''
    const clubIds = matchClubs(doc.clubs, organizationId)
    const division = named && matchedDivision(named.id, doc, organizationId, competitionId, clubIds)
    return {
      phaseId: named?.id ?? '', organizationId, competitionId, clubIds, divisionId: division?.id ?? '',
      format: formatFor(organizationId, doc),
      // What phase 2 is (#649): what the division already says, else what the
      // calendar's notes say — the AGR writes « phase retour » when it is one.
      secondPhase: division?.secondPhase ?? (doc.notes.some((n) => /\bretour\b/i.test(n)) ? 'return_leg' as const : '' as const),
    }
  })
  const [phaseId, setPhaseId] = useState(start.phaseId)
  /** The division the poule goes in: one of the phase's, or '' to create it under the calendar's name. */
  const [divisionId, setDivisionId] = useState(start.divisionId)
  /** The organisation the poule is played in (#692): the Haut-Rhin or the Bas-Rhin. */
  const [organizationId, setOrganizationId] = useState(start.organizationId)
  const [competitionId, setCompetitionId] = useState(start.competitionId)
  const [format, setFormat] = useState<MatchFormat>(start.format)
  const [secondPhase, setSecondPhase] = useState<'' | 'return_leg' | 'new_groups'>(start.secondPhase)
  const [clubIds, setClubIds] = useState<Record<string, string>>(start.clubIds)
  /** Captains named here, by « club|number » as the calendar prints them (#852). */
  const [captains, setCaptains] = useState<Record<string, string>>({})
  const [takeRosters, setTakeRosters] = useState(true)
  const [error, setError] = useState('')

  const changePhase = (pid: string) => {
    setPhaseId(pid)
    setDivisionId(matchedDivision(pid, doc, organizationId, competitionId, clubIds)?.id ?? '')
  }

  const changeOrganization = (orgId: string) => {
    setOrganizationId(orgId)
    const ids = matchClubs(doc.clubs, orgId)
    setClubIds(ids)
    setFormat(formatFor(orgId, doc))
    const compId = competitionFor(doc, orgId)?.id ?? ''
    setCompetitionId(compId)
    setDivisionId(matchedDivision(phaseId, doc, orgId, compId, ids)?.id ?? '')
  }
  const changeCompetition = (compId: string) => {
    setCompetitionId(compId)
    setDivisionId(matchedDivision(phaseId, doc, organizationId, compId, clubIds)?.id ?? '')
  }


  // The clubs a name may be attached to: those of the federation first, then
  // every other (#730). Listing only the federation's left the FFTT's « Kembs
  // TT » out of reach, and « Créer » made a second Kembs beside it.
  const { fedClubs, otherClubs } = useMemo(() => {
    const live = clubs
      .filter((c) => !c.isArchived)
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'fr'))
    const inFed = (c: Club) => (c.affiliations ?? []).some((a) => a.federationId === federationId)
    return { fedClubs: live.filter(inFed), otherClubs: live.filter((c) => !inFed(c)) }
  }, [clubs, federationId])

  const chosenDivision = divisions.find((d) => d.id === divisionId)
  const place = { competitionId, organizationId, sector: agrSectorCode(doc.sector) }
  // Its division exists, but under another organisation's championship: a
  // second one beside it would double its teams.
  const misfiled = phaseId && competitionId && !divisionId
    ? misfiledDivision(doc.division, place, phaseDivisions(phaseId), competitions, fedOrganizations) : undefined
  // What the calendar settles is not a club admin's to change; what the site
  // itself settles — which of the two it is —, nobody's.
  const isClubAdmin = !!viewerClubId
  const knownOrganizationId = published ? AGR_SITE_ORGANIZATIONS[published.site] : isClubAdmin ? viewerOrganizationId : undefined
  const eligible = competitionsOf(doc, organizationId)
  const chosenCompetition = eligible.find((c) => c.id === competitionId)
  const lockCompetition = isClubAdmin && !!chosenCompetition && isOwnChampionship(chosenCompetition, organizationId)
  const lockDivision = isClubAdmin && !!divisionId
    && matchedDivision(phaseId, doc, organizationId, competitionId, clubIds)?.id === divisionId
  /** The club a name's number is, where the site gave one and we hold it. */
  const holderOf = (name: string) => {
    const number = published ? agrNumberOfName(name, published.directory) : ''
    return number ? clubs.find((c) => !c.isArchived && affiliationNumberIn(c, federationId) === number) : undefined
  }
  const matchCount = doc.journees.reduce((n, j) => n + j.matches.length, 0)

  // The teams this calendar takes out of another poule of the phase (#763):
  // the same rows a wrong import made (#282), moved with their fixtures there
  // (#422). Said here before the API is asked to — a wrong division chosen
  // above would pull a team out of the poule it does play in.
  const moving = useMemo(() => {
    if (!phaseId) return null
    const targetDivisionId = divisionId
      || matchAgrDivision(doc.division, { organizationId, sector: agrSectorCode(doc.sector) },
        divisions.filter((d) => d.phaseId === phaseId && !d.isArchived
          && divisionAdmits(d, { competitionId, organizationId, sector: agrSectorCode(doc.sector) })))?.id
    const target = targetDivisionId
      ? groups.find((g) => g.divisionId === targetDivisionId && g.number === doc.poolNumber)?.id ?? null
      : null
    const sides = doc.journees.flatMap((j) => j.matches.flatMap((m) => [m.home, m.away]))
      .filter((sd) => clubIds[sd.club])
      .map((sd) => ({ clubId: clubIds[sd.club], number: sd.number }))
    // Of this championship only: the club's youth 1 is not its senior 1 (#855).
    const inPhase = teams.filter((t) => t.phaseId === phaseId).map((t) => ({ ...t, competitionId: teamCompetitionId(t, divisions) }))
    const meant = new Set(sides.map((sd) => pickByCompetition(
      inPhase.filter((t) => t.clubId === sd.clubId && t.number === sd.number), competitionId)?.id))
    const leaving = teamsLeavingTheirPoule(sides, inPhase.filter((t) => meant.has(t.id)), target)
    if (!leaving.length) return null
    const leavingIds = new Set(leaving.map((t) => t.id))
    const outside = new Set(matchDays.filter((md) => md.groupId !== target).map((md) => md.id))
    const gameIds = new Set(games
      .filter((g) => outside.has(g.matchDayId) && (leavingIds.has(g.homeTeamId) || leavingIds.has(g.awayTeamId)))
      .map((g) => g.id))
    const answered = gameAvailabilities.some((a) => gameIds.has(a.gameId))
      || gameSelections.some((sel) => gameIds.has(sel.gameId) && sel.playerIds.length > 0)
    const context = { divisions, competitions }
    return {
      teams: leaving.map((t) => {
        const from = groups.find((g) => g.id === t.groupId)
        const division = divisions.find((d) => d.id === from?.divisionId)
        return {
          id: t.id,
          name: `${clubs.find((c) => c.id === t.clubId)?.displayName ?? ''} ${t.number}`.trim(),
          from: from ? `${division?.displayName ?? ''} · ${poolTitle(from, context)}` : '',
        }
      }),
      games: gameIds.size,
      answered,
    }
  }, [doc, phaseId, divisionId, competitionId, organizationId, divisions, competitions, groups, clubIds, teams, matchDays, games, gameAvailabilities, gameSelections, clubs])
  // The club's own teams in this calendar that have no captain yet: this is
  // where they are created, so this is where one is named (#852).
  const ownSides = useMemo(() => {
    if (!viewerClubId) return []
    const sides = new Map(doc.journees.flatMap((j) => j.matches.flatMap((m) => [m.home, m.away]))
      .filter((sd) => clubIds[sd.club] === viewerClubId).map((sd) => [`${sd.club}|${sd.number}`, sd]))
    return [...sides].sort(([, a], [, b]) => a.number - b.number).map(([id, sd]) => {
      const here = pickByCompetition(
        teams.filter((t) => t.clubId === viewerClubId && t.phaseId === phaseId && t.number === sd.number)
          .map((t) => ({ ...t, competitionId: teamCompetitionId(t, divisions) })),
        competitionId,
      )
      return { id, ...sd, captainId: here?.captainId ?? '', roster: here?.playerIds ?? [] }
    })
  }, [doc, viewerClubId, clubIds, teams, phaseId, divisions, competitionId])
  const ownTeams = ownSides.filter((t) => !t.captainId)
  const recruits = useTeamRecruits({ clubId: viewerClubId ?? '', phaseId, divisionId, competitionId })
  /** The member of the club a team's page names, by their AGR licence. */
  const memberOf = (m: AgrTeamMember) =>
    players.find((p) => p.clubId === viewerClubId && p.status === 'active' && licenceOf(p, federationId) === m.licence)
  const publishedOf = (number: number) => published?.teams.find((t) => t.number === number)
  // Each team's captain: the one chosen here, else the one the AGR has — when
  // the list would offer them, and no other team already has them.
  const captainOf: Record<string, string> = {}
  for (const t of ownTeams) {
    const named = publishedOf(t.number)?.captain
    const id = captains[t.id] ?? (named ? memberOf(named)?.id : undefined) ?? ''
    captainOf[t.id] = id === '' || captains[t.id] !== undefined
      || (recruits.some((p) => p.id === id) && !Object.values(captainOf).includes(id) && !Object.values(captains).includes(id) && !takenCaptains.includes(id)) ? id : ''
  }
  // The published players of a team whose roster nobody has made: empty, or
  // its captain alone (#857). Who cannot be taken is named, with the reason.
  const rosters = ownSides.filter((t) => t.roster.every((id) => id === t.captainId)).flatMap((t) => {
    const listed = publishedOf(t.number)?.titulaires ?? []
    if (!listed.length) return []
    const members = listed.map((m) => ({ m, player: memberOf(m) }))
    const free = members.flatMap(({ player }) => (player && (recruits.some((p) => p.id === player.id) || player.id === t.captainId) ? [player] : []))
    return [{
      ...t, players: free,
      unknown: members.filter(({ player }) => !player).map(({ m }) => m.name),
      engaged: members.flatMap(({ player }) => (player && !free.includes(player) ? [player] : [])),
    }]
  })
  const ownClubName = viewerClub?.displayName ?? ''
  const ownClubMissing = !!viewerClubId && !Object.values(clubIds).includes(viewerClubId)
  const ready = !!phaseId && !!competitionId && !misfiled && !ownClubMissing
    && (!!organizationId || fedOrganizations.length === 0)


  const title = [doc.division, `Poule ${doc.poolLetter}`, `Phase ${doc.phaseNumber}`, agrSectorName(agrSectorCode(doc.sector))]
    .filter(Boolean).join(' · ')

  const submit = async (): Promise<CalendarOutcome | null> => {
    setError('')
    const result = await importFederationSchedule({
      federationId, phaseId, competitionId, division: doc.division, poolNumber: doc.poolNumber,
      ...(divisionId ? { divisionId } : {}),
      ...(organizationId ? { organizationId } : {}),
      championship: doc.championship, seasonId: String(doc.seasonEndYear - 2000), phaseNumber: doc.phaseNumber,
      ...(agrSectorCode(doc.sector) ? { sector: agrSectorCode(doc.sector) } : {}),
      ...format, notes: doc.notes,
      ...(doc.phaseNumber === 1 && secondPhase ? { secondPhase } : {}),
      clubs: doc.clubs.map((name) => {
        const number = published ? agrNumberOfName(name, published.directory) : ''
        return { name, clubId: clubIds[name] || null, ...(number ? { number } : {}) }
      }),
      ...(moving ? { moveTeams: true } : {}),
      captains: ownTeams.filter((t) => captainOf[t.id]).map((t) => ({ club: t.club, number: t.number, playerId: captainOf[t.id] })),
      ...(takeRosters ? {
        rosters: rosters.filter((r) => r.players.length > 0)
          .map((r) => ({ club: r.club, number: r.number, playerIds: r.players.map((p) => p.id) })),
      } : {}),
      journees: doc.journees,
    })
    if (!result.ok) { setError(result.message); return null }
    return { title, summary: result.summary, awaitsPhase2: secondPhase === 'return_leg' && doc.phaseNumber === 1 && !result.summary.returnLeg }
  }

  useImperativeHandle(ref, () => ({ submit }))

  const captainIds = Object.values(captainOf).filter(Boolean)
  const chosenIds = ownTeams.flatMap((t) => captains[t.id] || [])
  const captainKey = JSON.stringify([captainIds, chosenIds])
  useEffect(() => {
    onState({ ready, captainIds, chosenIds })
    // Told when it changes, not each time the dialog renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, captainKey])

  const attention = !ready || !!moving || doc.unread.length > 0 || !!error
  const [opened, setOpened] = useState<boolean | null>(null)
  const open = !folded || (opened ?? attention)
  const playerName = (id: string) => {
    const p = players.find((x) => x.id === id)
    return p ? `${p.firstName} ${p.lastName}` : ''
  }
  /** What a folded card says of the club's own teams in it. */
  const teamLine = ownSides.map((t) => {
    const captain = playerName(captainOf[t.id] || t.captainId)
    const taken = takeRosters ? rosters.find((r) => r.id === t.id)?.players.length ?? 0 : 0
    return `${ownClubName} ${t.number} : ${captain ? `capitaine ${captain}` : 'capitaine à désigner'}${taken ? `, ${taken} titulaire${taken > 1 ? 's' : ''}` : ''}`
  })

  const heading = (
    <div className="min-w-0">
      <p className="font-medium text-slate-800">{title}</p>
      <p className="text-sm text-slate-500">
        {doc.journees.length} journées (J{doc.journees[0].number} à J{doc.journees[doc.journees.length - 1].number}),
        {' '}{matchCount} rencontres, {doc.clubs.length} clubs.
      </p>
    </div>
  )
  const details = (
    <div className="space-y-4">
        {fedOrganizations.length > 0 && (
          <div>
            <label htmlFor={`${uid}-organization`} className="block text-sm font-medium text-slate-700">Organisation</label>
            <select
              id={`${uid}-organization`}
              value={organizationId}
              disabled={!!knownOrganizationId && knownOrganizationId === organizationId}
              onChange={(e) => changeOrganization(e.target.value)}
              className={SELECT_CLASS}
            >
              {!organizationId && <option value="">Choisir une organisation…</option>}
              {fedOrganizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={`${uid}-phase`} className="block text-sm font-medium text-slate-700">Phase</label>
            <select id={`${uid}-phase`} value={phaseId} disabled={isClubAdmin} onChange={(e) => changePhase(e.target.value)} className={SELECT_CLASS}>
              {!phaseId && <option value="">{fedPhases.length === 0 ? 'Aucune phase' : 'Choisir une phase…'}</option>}
              {fedPhases.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-competition`} className="block text-sm font-medium text-slate-700">Compétition</label>
            <select id={`${uid}-competition`} value={competitionId} disabled={lockCompetition} onChange={(e) => changeCompetition(e.target.value)} className={SELECT_CLASS}>
              {eligible.length === 0
                ? <option value="">Aucune compétition</option>
                : !competitionId && <option value="">Choisir une compétition…</option>}
              {eligible.map((c) => <option key={c.id} value={c.id}>{c.displayName}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-players`} className="block text-sm font-medium text-slate-700">Joueurs par rencontre</label>
            <select id={`${uid}-players`} value={formatKey(format)} onChange={(e) => setFormat(FORMATS.find((f) => formatKey(f) === e.target.value)!)} className={SELECT_CLASS}>
              {FORMATS.map((f) => (
                <option key={formatKey(f)} value={formatKey(f)}>{f.playersPerGame} ({scoreTotalFor(f.playersPerGame, f.scoreTotal)} parties)</option>
              ))}
            </select>
          </div>
        </div>
        {fedOrganizations.length > 0 && !organizationId && (
          <p role="alert" className="text-sm text-amber-800">
            Dites d’abord de quelle organisation est ce calendrier : son championnat et sa division en dépendent.
          </p>
        )}
        {fedCompetitions.length > 0 && eligible.length === 0 && (
          <p role="alert" className="text-sm text-amber-800">
            « {championshipNameFor(placeOf(doc, organizationId), fedOrganizations)} » n’existe pas encore :
            l’administrateur général le crée d’abord (Compétitions). Ce calendrier ne va dans aucun autre championnat
            {isYouthChampionship(doc.championship)
              ? ' : dans celui des adultes, ces équipes seraient prises pour les vôtres du même numéro.' : '.'}
          </p>
        )}
        {misfiled && (
          <p role="alert" className="text-sm text-amber-800">
            {misfiledMessage(divisionTitle(misfiled), competitions.find((c) => c.id === misfiled.competitionId)?.displayName ?? '')}
          </p>
        )}
        {(() => {
          // The phase the calendar is: missing, or another one chosen by hand.
          const chosen = fedPhases.find((p) => p.id === phaseId)
          const season = `${doc.seasonEndYear - 1}/${doc.seasonEndYear}`
          if (!phaseId) {
            return (
              <p role="alert" className="text-sm text-amber-800">
                La phase {doc.phaseNumber} {season} de l’{federation?.shortName ?? 'AGR'} n’existe pas encore :
                l’administrateur général la crée d’abord (Phases){isClubAdmin ? '' : ', ou choisissez-en une autre'}.
              </p>
            )
          }
          return chosen && ffttPhaseIdForName(chosen.name) !== String(doc.phaseNumber) ? (
            <p role="alert" className="text-sm text-amber-800">
              Ce calendrier est celui de la phase {doc.phaseNumber}, pas de {chosen.displayName}.
            </p>
          ) : null
        })()}
        {phaseId && (
          <div>
            <label htmlFor={`${uid}-division`} className="block text-sm font-medium text-slate-700">Division</label>
            <select
              id={`${uid}-division`}
              value={divisionId}
              disabled={lockDivision}
              onChange={(e) => setDivisionId(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="">Créer « {doc.division} »</option>
              {divisionsOf(phaseId, doc, organizationId, competitionId).map((d) => <option key={d.id} value={d.id}>{divisionTitle(d)}</option>)}
            </select>
            {divisionId && (
              <p className="mt-1 text-xs text-slate-500">
                La poule {doc.poolLetter} y sera ajoutée, ou retrouvée si elle y est déjà.
              </p>
            )}
            {chosenDivision && !agrSectorOf(chosenDivision) && agrSectorName(agrSectorCode(doc.sector)) && (
              <p className="mt-1 text-xs text-slate-500">
                Son secteur n’était pas précisé : elle prendra celui du calendrier, {agrSectorName(agrSectorCode(doc.sector))}.
              </p>
            )}
            {chosenDivision && formatText(chosenDivision) !== formatText(format) && (
              <p className="mt-1 text-xs text-amber-800">
                Elle est enregistrée à {formatText(chosenDivision)} par rencontre, et l’import ne la change pas :
                si c’est {formatText(format)}, corrigez-la sur Divisions.
              </p>
            )}
          </div>
        )}
        {doc.phaseNumber === 1 && (
          <div>
            <label htmlFor={`${uid}-second-phase`} className="block text-sm font-medium text-slate-700">Phase 2</label>
            <select
              id={`${uid}-second-phase`}
              value={secondPhase}
              onChange={(e) => setSecondPhase(e.target.value as typeof secondPhase)}
              className={SELECT_CLASS}
            >
              <option value="">Pas encore connue</option>
              <option value="return_leg">Phase retour : mêmes poules, réception inversée</option>
              <option value="new_groups">Nouvelles poules</option>
            </select>
            {secondPhase === 'return_leg' && (
              <p className="mt-1 text-xs text-slate-500">
                Les matchs retour sont préparés en phase 2, dates à confirmer ; le calendrier de la phase 2 les datera.
              </p>
            )}
          </div>
        )}
        {(fedPhases.length === 0 || fedCompetitions.length === 0) && (
          <p role="alert" className="text-sm text-red-600">
            {fedPhases.length === 0 ? 'Aucune phase de cette fédération : ' : 'Aucune compétition de cette fédération : '}
            l’administrateur général la crée d’abord.
          </p>
        )}

        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Clubs</legend>
          <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
            {doc.clubs.map((name, i) => (
              <li key={name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <label htmlFor={`${uid}-club-${i}`} className="text-sm text-slate-800">{name}</label>
                <select
                  id={`${uid}-club-${i}`}
                  value={clubIds[name] ?? ''}
                  disabled={isClubAdmin && !!clubIds[name] && holderOf(name)?.id === clubIds[name]}
                  onChange={(e) => setClubIds((m) => ({ ...m, [name]: e.target.value }))}
                  className="min-h-[44px] md:min-h-0 w-full sm:w-64 rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
                >
                  {/* The names the import writes (#704, #708): a club is created
                      spelled for people, and one still in capitals is renamed
                      when the import uses it. The printed name, beside, is the
                      one the federation knows it by. */}
                  <option value="">Créer « {clubNameFromFederation(name)} »</option>
                  {fedClubs.length > 0 && (
                    <optgroup label={`Clubs ${federation?.shortName ?? ''}`.trim()}>
                      {fedClubs.map((c) => (
                        <option key={c.id} value={c.id}>{clubNameFromFederation(c.displayName)}</option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label={fedClubs.length > 0 ? 'Autres clubs' : 'Clubs'}>
                    {otherClubs.map((c) => (
                      <option key={c.id} value={c.id}>{clubNameFromFederation(c.displayName)}</option>
                    ))}
                  </optgroup>
                </select>
              </li>
            ))}
          </ul>
          {ownClubMissing && (
            <p role="alert" className="mt-1 text-sm text-red-600">
              Votre club doit figurer dans ce calendrier : rattachez-le au nom sous lequel l’AGR l’écrit.
            </p>
          )}
        </fieldset>

        {ownTeams.length > 0 && viewerClubId && (
          <fieldset>
            <legend className="text-sm font-medium text-slate-700">Capitaines</legend>
            <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
              {ownTeams.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="text-sm text-slate-800">{ownClubName} {t.number}</span>
                  <CaptainSelect
                    clubId={viewerClubId}
                    phaseId={phaseId}
                    divisionId={divisionId}
                    competitionId={competitionId}
                    value={captainOf[t.id]}
                    taken={[...takenCaptains, ...ownTeams.filter((o) => o.id !== t.id).flatMap((o) => captainOf[o.id] || [])]}
                    onChange={(playerId) => setCaptains((c) => ({ ...c, [t.id]: playerId }))}
                    label={`Capitaine — ${ownClubName} ${t.number}`}
                    className="min-h-[44px] md:min-h-0 w-full sm:w-64 rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
                  />
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        {rosters.length > 0 && (
          <fieldset className="text-sm">
            <legend className="font-medium text-slate-700">Effectif</legend>
            {rosters.some((r) => r.players.length > 0) && (
              <label className="mt-1 flex min-h-11 items-center gap-2 text-slate-700 md:min-h-0">
                <input type="checkbox" checked={takeRosters} onChange={(e) => setTakeRosters(e.target.checked)} className="h-4 w-4" />
                Reprendre les titulaires publiés par l’AGR
              </label>
            )}
            <ul className="mt-1 space-y-1 text-slate-600">
              {rosters.map((r) => (
                <li key={r.id}>
                  {ownClubName} {r.number} : {r.players.map((p) => `${p.firstName} ${p.lastName}`).join(', ') || 'personne à reprendre'}.
                  {r.unknown.length > 0 && ` Pas encore dans le club : ${r.unknown.join(', ')} — importez d’abord la liste des joueurs.`}
                  {r.engaged.length > 0
                    && ` Déjà dans une autre équipe, ou hors de cette compétition : ${r.engaged.map((p) => `${p.firstName} ${p.lastName}`).join(', ')}.`}
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        {moving && (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {moving.teams.length === 1 ? 'Cette équipe est' : 'Ces équipes sont'} déjà dans une autre poule de la phase.
            L’import {moving.teams.length === 1 ? 'la' : 'les'} retire de cette poule pour {moving.teams.length === 1 ? 'la' : 'les'} placer dans celle-ci :
            <ul className="mt-1 list-disc pl-5">
              {moving.teams.map((t) => <li key={t.id}>{t.name}{t.from ? ` — ${t.from}` : ''}</li>)}
            </ul>
            {moving.games > 0 && (
              <p className="mt-1">
                Leurs {moving.games} rencontre(s) dans l’ancienne poule sont supprimées
                {moving.answered ? ', avec les disponibilités et compositions déjà saisies' : ''}.
              </p>
            )}
          </div>
        )}
        {doc.notes.length > 0 && (
          <div>
            <p className="text-sm font-medium text-slate-700">Notes de la poule</p>
            <ul className="mt-1 list-disc pl-5 text-sm text-slate-600">
              {doc.notes.map((n) => <li key={n}>{n}</li>)}
            </ul>
          </div>
        )}
        {doc.unread.length > 0 && (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Lignes non lues, à saisir à la main ensuite :
            <ul className="mt-1 list-disc pl-5">{doc.unread.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        )}
    </div>
  )
  const problem = error && <p role="alert" className="text-sm text-red-600">{error}</p>
  if (!folded) return <div className="space-y-4">{heading}{details}{problem}</div>
  return (
    <section aria-label={title} className={`space-y-2 rounded-lg border px-3 py-3 ${attention ? 'border-amber-300' : 'border-slate-200'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        {heading}
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ready ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
          {ready ? 'Prêt' : 'À compléter'}
        </span>
      </div>
      {!open && teamLine.map((line) => <p key={line} className="text-sm text-slate-600">{line}</p>)}
      <div className="flex gap-4 text-sm">
        <button type="button" aria-expanded={open} onClick={() => setOpened(!open)} className="min-h-11 font-medium text-accent-700 underline md:min-h-0">
          {open ? 'Replier' : 'Vérifier'}
        </button>
        <button type="button" onClick={folded.onRemove} className="min-h-11 font-medium text-slate-600 underline md:min-h-0">Retirer</button>
      </div>
      {/* Folded, not gone: what was chosen in it stays. */}
      {open && details}
      {problem}
    </section>
  )
})
