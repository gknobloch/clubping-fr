import { useState, useMemo, useCallback, Fragment, useRef, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { poolLabel, poolTitle } from '@/lib/poolLabel'
import type { MatchDay, AvailabilityStatus, Player } from '@/types'
import { federationOfTeam, licenceOf } from '@/lib/licences'
import { FFTT_FEDERATION_ID } from '@/lib/federations'
import { useAuth } from '@/contexts/AuthContext'
import { importableGroupIds as importableGroupIdsFor } from '@/lib/importScope'
import { useAppData } from '@/contexts/DataContext'
import { useFederationInUse, useOwnFederations } from '@/contexts/FederationContext'
import { computeBrulage, isPlayerEligibleForTeam } from '@/lib/brulage'
import {
  gameDate,
  gameSchedule,
  gameTime,
  isSlotConfirmed,
  getPhaseMatchDays,
  activeMatchDayNumber,
  formatMatchDayRange,
} from '@/lib/matchdays'
import { ShareGameButton } from '@/components/ShareGameButton'
import { GameScoreLine } from '@/components/GameScoreLine'
import { GameQuickView } from '@/components/GameQuickView'
import { MatchDayCards, type MatchDayCardEntry } from '@/components/MatchDayCards'
import { Switcher } from '@/components/Switcher'
import { ShareRoundDialog } from '@/components/ShareRoundDialog'
import { sortByName } from '@/lib/sortByName'
import {
  PLAYER_SEARCH_LABEL,
  PLAYER_SEARCH_THRESHOLD,
  filterPlayersBySearch,
} from '@/lib/playerSearch'
import { pointsFor } from '@/lib/phasePoints'
import { activeSeasonId } from '@/lib/season'
import { categoryFromIndex, seasonCategoryIndex } from '@/lib/seasonCategories'
import { teamEligibility } from '@/lib/competitionEligibility'
import { isLineupLocked } from '@/lib/importedResults'
import { answerOverride, mayAnswerFor, mayManageTeam, mayMoveGame, maySwapGameSides } from '@/lib/teamAuthority'
import { unlicensedIds } from '@/lib/seasonLicences'
import { declinedPickQuestion } from '@/lib/declinedPicks'
import { useConfirm } from '@/components/useConfirm'
import { phaseScope } from '@/lib/phaseScope'
import { federationOfPhase } from '@/lib/federations'
import { FederationSwitch } from '@/components/FederationSwitch'
import { PageHeader } from '@/components/PageHeader'
import { ImportGamesModal } from '@/components/ImportGamesModal'
import { ImportPoolResultsModal } from '@/components/ImportPoolResultsModal'
import { PoolStandingsModal } from '@/components/PoolStandingsModal'
import { teamsWithStandings } from '@/lib/poolStandings'
import { RESULTS_SOURCE_NAME, mayImportPoolResults, resultsSourceOf } from '@/lib/poolResults'
import { coversFederation, viewerInPhase } from '@/lib/adminScope'
import { ModalShell } from '@/components/ModalShell'
import { DownloadIcon, ImportIcon, ShareIcon, TrophyIcon } from '@/components/icons'
import { PhasePager } from '@/components/PhasePager'
import { HeaderAction, NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import {
  AVAILABILITY_COLORS,
  AVAILABILITY_LABELS,
  AvailabilitySelect,
  ReadOnlyCompo,
  TeamSelect,
} from '@/components/availabilityControls'

/** Number of match-day columns visible at once before pagination kicks in. */
const VISIBLE_MATCH_DAY_COUNT = 3

/** Get Monday 00:00 local time of the week containing the given date. */
function getWeekMonday(date: Date): Date {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  const day = d.getDay() // 0=Sun, 1=Mon, ...
  const diff = (day + 6) % 7 // days since Monday
  d.setDate(d.getDate() - diff)
  return d
}

/**
 * Compute the smart default offset so columns show [previous, current, next].
 * "Current" = the match day whose date falls in the current Mon-Sun week.
 */
function computeSmartOffset(sortedMatchDays: { date: string }[]): number {
  if (sortedMatchDays.length === 0) return 0
  const today = new Date()
  const thisMonday = getWeekMonday(today)

  // Find the index of the match day in the current week
  let currentIdx = -1
  for (let i = 0; i < sortedMatchDays.length; i++) {
    const mdDate = new Date(sortedMatchDays[i].date + 'T00:00:00')
    const mdMonday = getWeekMonday(mdDate)
    if (mdMonday.getTime() === thisMonday.getTime()) {
      currentIdx = i
      break
    }
  }

  if (currentIdx === -1) {
    // No match day this week — find the next upcoming one
    const todayTime = today.getTime()
    const nextIdx = sortedMatchDays.findIndex(
      (md) => new Date(md.date + 'T00:00:00').getTime() >= todayTime
    )
    if (nextIdx === -1) {
      // All in the past: show last 3
      return Math.max(0, sortedMatchDays.length - VISIBLE_MATCH_DAY_COUNT)
    }
    // Show previous + next upcoming
    currentIdx = nextIdx
  }

  // Position so current is the middle column: offset = currentIdx - 1
  const offset = Math.max(0, currentIdx - 1)
  const maxOffset = Math.max(0, sortedMatchDays.length - VISIBLE_MATCH_DAY_COUNT)
  return Math.min(offset, maxOffset)
}

/** A match day is "past" if the current week is strictly after its week. */
function isMatchDayDatePast(dateStr: string): boolean {
  const mdDate = new Date(dateStr + 'T00:00:00')
  const mdMonday = getWeekMonday(mdDate)
  const thisMonday = getWeekMonday(new Date())
  return thisMonday.getTime() > mdMonday.getTime()
}

/** Fixed column widths so team tables and Other players table stay aligned. */
const TABLE_COL_WIDTHS = {
  joueur: 180,
  dispo: 64,
  joues: 64,
  brulage: 80,
  matchDayDispo: 96,
  matchDayCompo: 96,
} as const

function MatchDayColgroup({ matchDayCount }: { matchDayCount: number }) {
  return (
    <colgroup>
      <col style={{ width: TABLE_COL_WIDTHS.joueur }} />
      <col style={{ width: TABLE_COL_WIDTHS.dispo }} />
      <col style={{ width: TABLE_COL_WIDTHS.joues }} />
      <col style={{ width: TABLE_COL_WIDTHS.brulage }} />
      {Array.from({ length: matchDayCount * 2 }, (_, i) => (
        <col
          key={i}
          style={{
            width: i % 2 === 0 ? TABLE_COL_WIDTHS.matchDayDispo : TABLE_COL_WIDTHS.matchDayCompo,
          }}
        />
      ))}
    </colgroup>
  )
}

/**
 * The licence line under a name in the matrix: the number, and whether the
 * federation listed it at all this season (#488).
 *
 * The marker goes here rather than beside the name because this line is already
 * about the licence, and because a pill next to the name would widen the one
 * column the matrix cannot afford to widen.
 */
function LicenceLine({
  player,
  federationId,
  unlicensed: unlicensedByFftt,
}: {
  player: Pick<Player, 'licenseNumber' | 'licences'>
  /** The federation of the team the row is about — its licence is the one printed (#644). */
  federationId: string
  unlicensed: boolean
}) {
  const licenseNumber = licenceOf(player, federationId)
  // "Sans licence" is the FFTT's listing (#488): it says nothing of an AGR team.
  const unlicensed = unlicensedByFftt && federationId === FFTT_FEDERATION_ID
  if (!licenseNumber && !unlicensed) return null
  return (
    <span className="block text-xs">
      {licenseNumber && <span className="text-slate-400">{licenseNumber}</span>}
      {unlicensed && (
        <span
          className={`font-semibold text-amber-700 ${licenseNumber ? 'ml-1' : ''}`}
          title="La FFTT n’a pas listé sa licence pour cette saison."
        >
          Sans licence
        </span>
      )}
    </span>
  )
}

export function MatchDaysPage() {
  const { user } = useAuth()
  const {
    phases,
    divisions,
    groups,
    matchDays,
    games,
    teams,
    clubs,
    players,
    competitions,
    competitionGroups,
    memberGroups,
    gameAvailabilities,
    gameSelections,
    playerPhasePoints,
    playerSeasonCategories,
    playerSeasonLicences,
    seasons,
    federations = [],
    setGameAvailability,
    clearGameAvailability,
    getGameSelectionPlayerIds,
    setGameSelectionBatch,
    addMatchDay,
    updateMatchDay,
    addGame,
    updateGame,
  } = useAppData()
  const hasClubScope = (user?.role === 'club_admin' || user?.role === 'player') && !!user?.clubId
  const scopedClub = hasClubScope ? clubs.find((c) => c.id === user?.clubId) : undefined
  // Deep link into one fixture (#347). Read once: the params stay in the URL so
  // the view survives a reload, but re-applying them would fight the user's own
  // navigation afterwards.
  const [deepLinkParams] = useSearchParams()
  const deepLinkTeamId = deepLinkParams.get('equipe')
  const deepLinkGameId = deepLinkParams.get('match')
  // Or into one journée (`?phase=…&journee=…`, #608): a row of the accueil's
  // « Prochaines journées ». Read once too, as the starting point.
  const openedPhaseId = deepLinkParams.get('phase')
  const openedJournee = Number(deepLinkParams.get('journee')) || null

  // The federation first, then its phases (#645): a club in both has two
  // active phases. A link naming a phase opens on that phase's federation.
  const openedPhase = openedPhaseId ? phases.find((p) => p.id === openedPhaseId) : undefined
  const [chosenFederation, setChosenFederation] = useFederationInUse(openedPhase && federationOfPhase(openedPhase))
  const ownFederationIds = useOwnFederations(scopedClub)
  // A link may open the club's other federation: it is then offered, with the way back.
  const own = ownFederationIds && openedPhase ? [...ownFederationIds, federationOfPhase(openedPhase)] : ownFederationIds
  const scope = phaseScope({ federations, phases, club: scopedClub, own, chosen: chosenFederation })
  // An administrator of the club's other federation is a member here (#877).
  const isAdmin = !!user && coversFederation(user, scope.federationId)

  // Opens on the federation's active phase, or the one a link names; a deep
  // link to a fixture overrides it below.
  const [selectedPhaseId, setSelectedPhaseId] = useState<string>(
    () => (openedPhaseId && phases.some((p) => p.id === openedPhaseId) ? openedPhaseId : scope.defaultPhase?.id ?? ''),
  )
  const [importGamesOpen, setImportGamesOpen] = useState(false)
  const [importResultsOpen, setImportResultsOpen] = useState(false)
  const [highlight, setHighlight] = useState<{ teamId: string; matchDayId: string } | null>(null)

  /** Groups of the selected phase that contain at least one team — the FFTT
   *  calendar import scope for this page (#231). */
  const importScopeClubId = hasClubScope ? user?.clubId : undefined
  const importableGroupIds = useMemo(
    () => importableGroupIdsFor({
      phaseId: selectedPhaseId, divisions, competitions, groups, teams, clubId: importScopeClubId,
    }),
    [divisions, competitions, groups, teams, selectedPhaseId, importScopeClubId],
  )

  /** The phase's poules whose results this viewer may import — the FFTT's
   *  (#804), the AGR's (#831): those with a team they run —
   *  captain, club admin, general admin (`mayImportPoolResults`). A phase is
   *  one federation's (#645), so they share one source. */
  const resultsGroupIds = useMemo(() => {
    const phaseDivisions = new Set(divisions.filter((d) => d.phaseId === selectedPhaseId).map((d) => d.id))
    return groups
      .filter((g) => phaseDivisions.has(g.divisionId) && mayImportPoolResults(user, g, { teams, divisions, competitions }))
      .map((g) => g.id)
  }, [selectedPhaseId, groups, divisions, competitions, teams, user])
  const resultsSource = resultsSourceOf(groups.find((g) => g.id === resultsGroupIds[0]), { divisions, competitions })

  /** All teams of the user's club in the selected phase (one block per team; each team has its own group's match-days). */
  const userClubId = user?.clubId

  // The federation decides the brûlage rule — the AGR's counts the season (#651).
  const brulageCtx = useMemo(() => ({ teams, phases, divisions, competitions }), [teams, phases, divisions, competitions])
  const myClubTeamsInPhase = useMemo(() => {
    if (!selectedPhaseId || !userClubId) return []
    return teams
      .filter((t) => t.phaseId === selectedPhaseId && t.clubId === userClubId)
      .sort((a, b) => {
        const clubA = clubs.find((c) => c.id === a.clubId)?.displayName ?? a.clubId
        const clubB = clubs.find((c) => c.id === b.clubId)?.displayName ?? b.clubId
        const nameA = `${clubA} ${a.number}`
        const nameB = `${clubB} ${b.number}`
        return nameA.localeCompare(nameB)
      })
  }, [teams, clubs, selectedPhaseId, userClubId])

  // The club's teams whose poule has standings (#806, #831).
  const standingTeams = useMemo(
    () => teamsWithStandings(myClubTeamsInPhase, { groups, divisions, competitions }),
    [myClubTeamsInPhase, groups, divisions, competitions],
  )

  // --- Competition eligibility (#482) ----------------------------------------
  //
  // The matrix is the third way a club fields somebody — the roster picker and
  // the match sheet are the other two, and both already ask — so it has to ask
  // the same question or the answer means nothing: a licensee the club has
  // excluded from a championship was still offered here, and still listed under
  // "Autres joueurs du club".
  //
  // A category is a fact about a season and eligibility is a question about
  // now, so the season being played is the one that decides (#482).
  const eligibilitySeasonId = activeSeasonId(seasons)
  const categoryIndex = useMemo(
    () => seasonCategoryIndex(playerSeasonCategories),
    [playerSeasonCategories],
  )

  /** The shared rule, bound to this club's teams so each one's competition —
   *  and the club's group for it (#604) — is resolved once rather than once
   *  per cell. */
  const eligibility = useMemo(
    () => teamEligibility(myClubTeamsInPhase, {
      divisions, competitions, competitionGroups, memberGroups,
    }),
    [myClubTeamsInPhase, divisions, competitions, competitionGroups, memberGroups],
  )

  /** A licensee as the rule reads them: the category comes off the season. */
  const asEligible = useCallback(
    (playerId: string) => ({
      id: playerId,
      category: categoryFromIndex(categoryIndex, eligibilitySeasonId, playerId),
    }),
    [categoryIndex, eligibilitySeasonId],
  )

  const teamAdmits = useCallback(
    (teamId: string, playerId: string) => eligibility.mayField(teamId, asEligible(playerId)),
    [eligibility, asEligible],
  )

  /** Match-days for a given team (its group). */
  const getMatchDaysForTeam = useCallback(
    (teamId: string) => {
      const team = teams.find((t) => t.id === teamId)
      if (!team) return []
      return matchDays
        .filter((m) => m.groupId === team.groupId)
        .sort((a, b) => a.number - b.number)
    },
    [teams, matchDays],
  )

  /** For "Other players" we use the first team's group match-days. */
  const otherGroupMatchDays = useMemo(() => {
    const first = myClubTeamsInPhase[0]
    if (!first) return []
    return getMatchDaysForTeam(first.id)
  }, [myClubTeamsInPhase, getMatchDaysForTeam])

  /** Club players (active) not in any of the phase's team rosters; for "Other players" section. */
  // Members the federation has not listed a licence for this season (#488).
  // The matrix is the screen a captain works from, so the fact rides with the
  // name here too — not only on a match's own page.
  const unlicensed = useMemo(
    () => unlicensedIds(
      playerSeasonLicences,
      activeSeasonId(seasons),
      players.filter((p) => p.clubId === userClubId),
      // Each row then says it only under an FFTT team (`LicenceLine`).
      FFTT_FEDERATION_ID,
    ),
    [playerSeasonLicences, seasons, players, userClubId],
  )

  const otherPlayers = useMemo(() => {
    if (!userClubId) return []
    const inRoster = new Set(myClubTeamsInPhase.flatMap((t) => t.playerIds ?? []))
    // Already named on a line-up of the phase. Such a player stays listed even
    // when no competition admits them any more: the table is the only place
    // either app lets you take them back out, and an exclusion decided after
    // the fact never erases a line-up already made (#482).
    const teamIdsInPhase = new Set(myClubTeamsInPhase.map((t) => t.id))
    const alreadyPicked = new Set(
      gameSelections
        .filter((s) => teamIdsInPhase.has(s.teamId))
        .flatMap((s) => s.playerIds),
    )
    return sortByName(
      players.filter(
        (p) =>
          p.clubId === userClubId &&
          p.status === 'active' &&
          !inRoster.has(p.id) &&
          // Nobody the club could field: this table is nothing but the
          // "équipe retenue" picker, so a name no team may take is noise.
          (alreadyPicked.has(p.id) || myClubTeamsInPhase.some((t) => teamAdmits(t.id, p.id))),
      ),
    )
  }, [players, userClubId, myClubTeamsInPhase, gameSelections, teamAdmits])

  // Name filter for "Autres joueurs du club": that table is the whole club
  // minus the rosters, so in a big club it is the longest list on the page (#454).
  const [otherPlayersQuery, setOtherPlayersQuery] = useState('')
  const shownOtherPlayers =
    otherPlayers.length > PLAYER_SEARCH_THRESHOLD
      ? filterPlayersBySearch(otherPlayers, otherPlayersQuery)
      : otherPlayers

  const [editingMatchDay, setEditingMatchDay] = useState<MatchDay | null>(null)
  const [creatingMatchDay, setCreatingMatchDay] = useState(false)
  const [matchDayForm, setMatchDayForm] = useState({ groupId: '', number: 1, date: '' })

  /** Opened by clicking a match-day header (J1, J2, …): edit or create game for that team + match-day. */
  const [gameEditModal, setGameEditModal] = useState<{ teamId: string; matchDayId: string } | null>(null)
  // The match window a header cell opens (#793).
  const [quickGame, setQuickGame] = useState<{ gameId: string; teamId: string; matchDayId: string; canEditSlot: boolean } | null>(null)
  const [gameEditForm, setGameEditForm] = useState({
    date: '',
    time: '',
    isHome: true,
    opponentTeamId: '',
  })
  /** Sliding window: which match-days are visible per team (index into that team's group match-days). */
  const [matchDayOffsetByTeamId, setMatchDayOffsetByTeamId] = useState<Record<string, number>>({})
  const [otherMatchDayOffset, setOtherMatchDayOffset] = useState(0)

  /** Global match-day offset applied to all teams at once. */
  const [globalMatchDayOffset, setGlobalMatchDayOffset] = useState(0)
  const globalMaxMatchDays = useMemo(
    () =>
      Math.max(0, ...myClubTeamsInPhase.map((t) => getMatchDaysForTeam(t.id).length)),
    [myClubTeamsInPhase, getMatchDaysForTeam]
  )
  const globalMaxOffset = Math.max(0, globalMaxMatchDays - VISIBLE_MATCH_DAY_COUNT)

  const setGlobalOffset = (newOffset: number) => {
    const clamped = Math.max(0, Math.min(globalMaxOffset, newOffset))
    setGlobalMatchDayOffset(clamped)
    const byTeam: Record<string, number> = {}
    for (const t of myClubTeamsInPhase) {
      const teamMax = Math.max(0, getMatchDaysForTeam(t.id).length - VISIBLE_MATCH_DAY_COUNT)
      byTeam[t.id] = Math.min(clamped, teamMax)
    }
    setMatchDayOffsetByTeamId(byTeam)
    const otherMax = Math.max(0, otherGroupMatchDays.length - VISIBLE_MATCH_DAY_COUNT)
    setOtherMatchDayOffset(Math.min(clamped, otherMax))
  }

  /** Whether a match day is in a past week (read-only). */
  const isMatchDayPast = (matchDayId: string): boolean => {
    const md = matchDays.find((m) => m.id === matchDayId)
    return md ? isMatchDayDatePast(md.date) : false
  }

  // Auto-position to smart offset on phase change
  const autoPositionedPhaseRef = useRef<string | null>(null)
  // A journée named by the link (#608) positions the window once, then the
  // smart offset is back in charge.
  const openedJourneeUsedRef = useRef(false)
  useEffect(() => {
    if (!selectedPhaseId || myClubTeamsInPhase.length === 0) return
    if (autoPositionedPhaseRef.current === selectedPhaseId) return
    autoPositionedPhaseRef.current = selectedPhaseId
    // Use the first team's match days as reference
    const refMatchDays = getMatchDaysForTeam(myClubTeamsInPhase[0].id)
    const opened =
      !openedJourneeUsedRef.current && openedJournee !== null && selectedPhaseId === openedPhaseId
        ? refMatchDays.findIndex((m) => m.number === openedJournee)
        : -1
    openedJourneeUsedRef.current = true
    // One column in, so its neighbours give it context — as a fixture's deep link does.
    setGlobalOffset(opened >= 0 ? opened - 1 : computeSmartOffset(refMatchDays))
  }, [selectedPhaseId, myClubTeamsInPhase.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const getTeamLabel = (teamId: string) => {
    const team = teams.find((t) => t.id === teamId)
    if (!team) return teamId
    const club = clubs.find((c) => c.id === team.clubId)
    return `${club?.displayName ?? team.clubId} ${team.number}`
  }

  const getTeamSelectLabel = (teamId: string) => {
    const team = teams.find((t) => t.id === teamId)
    if (!team) return teamId
    return `Éq. ${team.number}`
  }

  const getTeamColor = (teamId: string): string | undefined =>
    teams.find((t) => t.id === teamId)?.color

  /** Team options for selection: player's team first (if any), then empty, then all other club teams.
   *  Filters out teams the player is not eligible for — brûlage on the given
   *  match-day, and the competition the team's division belongs to (#482).
   *  `selectedTeamId` is whatever this cell already holds: a line-up made before
   *  an exclusion stays on the list, so clearing it by accident is not final. */
  const orderedTeamOptionIds = (
    playerTeamId: string | null,
    playerId?: string,
    matchDayId?: string,
    selectedTeamId?: string | null,
  ): (string | null)[] => {
    let all = myClubTeamsInPhase.map((t) => t.id)
    if (matchDayId) {
      // Only include teams that actually have a game on this round
      const correspondingMdIds = getCorrespondingMatchDayIds(matchDayId)
      const roundGames = games.filter((g) => correspondingMdIds.includes(g.matchDayId))
      // An imported line-up takes nobody else (#866).
      const teamsWithGame = new Set(roundGames.flatMap((g) =>
        [g.homeTeamId, g.awayTeamId].filter((side) => !isLineupLocked(gameSelections, g.id, side))))
      all = all.filter((tid) => teamsWithGame.has(tid))
    }
    if (playerId && matchDayId) {
      all = all.filter((tid) => {
        const t = teams.find((x) => x.id === tid)
        return t ? isPlayerEligibleForTeam(playerId, t, myClubTeamsInPhase, matchDays, games, gameSelections, matchDayId, brulageCtx) : false
      })
    }
    if (playerId) {
      all = all.filter((tid) => tid === selectedTeamId || teamAdmits(tid, playerId))
    }
    if (playerTeamId && all.includes(playerTeamId)) {
      const rest = all.filter((id) => id !== playerTeamId)
      return [playerTeamId, null, ...rest]
    }
    return [null, ...all]
  }

  const getGroupLabel = (groupId: string) => {
    const g = groups.find((x) => x.id === groupId)
    if (!g) return groupId
    const div = divisions.find((d) => d.id === g.divisionId)
    // « Poule A » at the AGR (#696).
    const name = poolTitle(g, { divisions, competitions })
    return div ? `${div.displayName} – ${name}` : name
  }

  const getAvailability = (gameId: string, playerId: string): AvailabilityStatus | undefined => {
    const a = gameAvailabilities.find((x) => x.gameId === gameId && x.playerId === playerId)
    return a?.status
  }

  /**
   * The rules live in `@/lib/teamAuthority` (#569) — shared with the app and
   * with the API that now refuses the write. This matrix held a second copy of
   * them, beside `useMatchDayEditing`'s; what stays is the lookup from ids to
   * rows.
   */
  const authority = (playerId: string, teamId: string) => {
    const team = teams.find((t) => t.id === teamId)
    const player = players.find((p) => p.id === playerId)
    return user && team && player ? { user: viewerInPhase(user, team.phaseId, phases), team, player } : null
  }

  /** Only player (self), captain (their team), or club_admin (their club). Global admin has no edit. */
  const canEditAvailability = (playerId: string, teamId: string): boolean => {
    const ctx = authority(playerId, teamId)
    return !!ctx && mayAnswerFor(ctx.user, ctx.team, ctx.player)
  }

  const isOverride = (playerId: string, teamId: string): 'captain' | 'club_admin' | undefined => {
    const ctx = authority(playerId, teamId)
    return ctx ? answerOverride(ctx.user, ctx.team, ctx.player) : undefined
  }

  /** Captain (their team), club admin (their club), or a general admin. */
  const canEditGameSelection = (teamId: string): boolean => {
    const team = teams.find((t) => t.id === teamId)
    return !!user && !!team && mayManageTeam(viewerInPhase(user, team.phaseId, phases), team)
  }

  /** Which team (home or away) this player is selected for in this game; null if none. */
  const getSelectedTeamForGame = (gameId: string, playerId: string): string | null => {
    const game = games.find((g) => g.id === gameId)
    if (!game) return null
    if (getGameSelectionPlayerIds(gameId, game.homeTeamId).includes(playerId)) return game.homeTeamId
    if (getGameSelectionPlayerIds(gameId, game.awayTeamId).includes(playerId)) return game.awayTeamId
    return null
  }

  /** Group IDs belonging to the selected phase (via divisions). */
  const phaseGroupIds = useMemo(() => {
    const divIds = new Set(divisions.filter((d) => d.phaseId === selectedPhaseId).map((d) => d.id))
    return new Set(groups.filter((g) => divIds.has(g.divisionId)).map((g) => g.id))
  }, [divisions, groups, selectedPhaseId])

  /**
   * Find all match-days with the same number across groups in the current phase
   * (same "round" in different groups).
   * A player can only play in one team per round, even if teams are in different groups.
   */
  const getCorrespondingMatchDayIds = (matchDayId: string): string[] => {
    const md = matchDays.find((m) => m.id === matchDayId)
    if (!md) return [matchDayId]
    return matchDays
      .filter((m) => m.number === md.number && phaseGroupIds.has(m.groupId))
      .map((m) => m.id)
  }

  /** Which team this player is selected for on this match-day round (across all groups); null if none. */
  const getSelectedTeamForMatchDay = (matchDayId: string, playerId: string): string | null => {
    const correspondingIds = getCorrespondingMatchDayIds(matchDayId)
    for (const mdId of correspondingIds) {
      for (const g of games.filter((x) => x.matchDayId === mdId)) {
        const t = getSelectedTeamForGame(g.id, playerId)
        if (t) return t
      }
    }
    return null
  }

  /**
   * Whether an imported line-up names this player that round (#866): the sheet
   * says where they played, so the picker has nothing left to change.
   */
  const isPickLocked = (matchDayId: string, playerId: string): boolean => {
    const roundIds = getCorrespondingMatchDayIds(matchDayId)
    return games.some((g) => roundIds.includes(g.matchDayId) && [g.homeTeamId, g.awayTeamId].some((side) =>
      isLineupLocked(gameSelections, g.id, side) && getGameSelectionPlayerIds(g.id, side).includes(playerId)))
  }

  /**
   * Set which team this player is selected for on this match-day round.
   * Player can only be in one team's selection per round: we update all games across
   * corresponding match-days (same number, all groups) in one batch.
   */
  const setPlayerSelectedForMatchDay = (
    matchDayId: string,
    playerId: string,
    teamId: string | null
  ) => {
    const correspondingIds = getCorrespondingMatchDayIds(matchDayId)
    const allDayGames = games.filter((g) => correspondingIds.includes(g.matchDayId))
    // Only the club's own line-ups are rewritten (#569). This used to send both
    // sides of every fixture in the round: the opponent's row went out
    // unchanged, a no-op that nonetheless wrote on another club's line-up — and
    // the API now refuses it, which would have taken the whole batch with it. A
    // player can only be picked for their own club's teams anyway.
    const mine = new Set(myClubTeamsInPhase.map((t) => t.id))
    const updates: Array<{ gameId: string; teamId: string; playerIds: string[] }> = []
    for (const game of allDayGames) {
      for (const side of [game.homeTeamId, game.awayTeamId]) {
        if (!mine.has(side) || isLineupLocked(gameSelections, game.id, side)) continue
        const ids = getGameSelectionPlayerIds(game.id, side).filter((id) => id !== playerId)
        if (teamId === side) ids.push(playerId)
        updates.push({ gameId: game.id, teamId: side, playerIds: ids })
      }
    }
    if (updates.length > 0) setGameSelectionBatch(updates)
  }

  // Fielding somebody who answered « Non » for that game is allowed — they may
  // have confirmed some other way — but whoever composes is asked first, and
  // « Présence confirmée » turns the answer to « Oui » (#816). Either answer
  // keeps the pick; the question only decides the availability.
  const [confirm, confirmDialog] = useConfirm()
  const pickForMatchDay = async (matchDayId: string, playerId: string, teamId: string | null) => {
    if (teamId && teamId !== getSelectedTeamForMatchDay(matchDayId, playerId)) {
      const roundIds = getCorrespondingMatchDayIds(matchDayId)
      const game = games.find(
        (g) => roundIds.includes(g.matchDayId) && (g.homeTeamId === teamId || g.awayTeamId === teamId),
      )
      const player = players.find((p) => p.id === playerId)
      if (game && player && getAvailability(game.id, playerId) === 'unavailable'
        && playerId !== user?.id && canEditAvailability(playerId, teamId)) {
        const yes = await confirm({
          ...declinedPickQuestion(`${player.firstName} ${player.lastName}`),
          tone: 'accent',
        })
        if (yes) setGameAvailability(game.id, playerId, 'available', isOverride(playerId, teamId))
      }
    }
    setPlayerSelectedForMatchDay(matchDayId, playerId, teamId)
  }

  // --- Mobile view (#306) -------------------------------------------------
  // Below md: the matrix is replaced by one card per team for a single
  // journée, so the two paginators collapse into one switcher over journée
  // numbers. Desktop keeps the matrix and its own controls untouched.
  // Scoped to the club's teams and their games' own dates: the switcher's
  // subtitle has to describe the cards below it, not every poule of the phase
  // (#450).
  const matchDayGroups = useMemo(
    () =>
      selectedPhaseId
        ? getPhaseMatchDays(selectedPhaseId, matchDays, groups, divisions, {
            games,
            teamIds: myClubTeamsInPhase.map((t) => t.id),
          })
        : [],
    [selectedPhaseId, matchDays, groups, divisions, games, myClubTeamsInPhase]
  )
  const [mobileMatchDayNumber, setMobileMatchDayNumber] = useState<number | null>(
    () => (openedPhaseId && openedPhaseId === selectedPhaseId ? openedJournee : null),
  )
  // Default — and re-default on phase change — to the active journée.
  const effectiveMatchDayNumber = mobileMatchDayNumber ?? activeMatchDayNumber(matchDayGroups)
  const mobileMatchDayIndex = matchDayGroups.findIndex((g) => g.number === effectiveMatchDayNumber)
  const mobileMatchDayGroup = matchDayGroups[mobileMatchDayIndex]

  // « Partager la journée » (#783): the journée the phone shows, or the active
  // one under the matrix, which shows three. Opens on the phase on screen,
  // hence the federation on screen (#645).
  const [shareRoundOpen, setShareRoundOpen] = useState(false)
  const [standingsOpen, setStandingsOpen] = useState(false)
  const canShareRound = !!userClubId && myClubTeamsInPhase.length > 0 && effectiveMatchDayNumber !== null

  const mobileEntries = useMemo<MatchDayCardEntry[]>(() => {
    if (!mobileMatchDayGroup) return []
    const roundIds = new Set(mobileMatchDayGroup.matchDays.map((m) => m.id))
    const entries: MatchDayCardEntry[] = []
    for (const team of myClubTeamsInPhase) {
      const game = games.find(
        (g) => roundIds.has(g.matchDayId) && (g.homeTeamId === team.id || g.awayTeamId === team.id)
      )
      if (!game) continue
      const matchDay = matchDays.find((m) => m.id === game.matchDayId)
      if (!matchDay) continue
      const isHome = game.homeTeamId === team.id
      const opponentId = isHome ? game.awayTeamId : game.homeTeamId
      const roster = (team.playerIds ?? [])
      entries.push({
        team,
        game,
        matchDay,
        opponentName: getTeamLabel(opponentId),
        teamName: getTeamLabel(team.id),
        divisionName: divisions.find((d) => d.id === team.divisionId)?.displayName,
        poolLabel: poolLabel(team, groups, { divisions, competitions }),
        isMine: !!user?.id && roster.includes(user.id),
        isHome,
        dateLabel: formatMatchDayRange(gameDate(game, matchDay), gameDate(game, matchDay)),
        time: gameTime(game, matchDay, teams.find((t) => t.id === game.homeTeamId)) || undefined,
        confirmed: isSlotConfirmed(game, matchDay, teams.find((t) => t.id === game.homeTeamId)),
        availableCount: roster.filter((pid) => getAvailability(game.id, pid) === 'available').length,
        selectedCount: getGameSelectionPlayerIds(game.id, team.id).length,
        playersPerGame: divisions.find((d) => d.id === team.divisionId)?.playersPerGame ?? 4,
      })
    }
    // The signed-in player's own match first — it is the one they came for.
    // Stable otherwise, so the rest keep their team order.
    return entries.sort((a, b) => Number(b.isMine ?? false) - Number(a.isMine ?? false))
  }, [mobileMatchDayGroup, myClubTeamsInPhase, games, matchDays, divisions, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const closeMatchDayModal = () => {
    setEditingMatchDay(null)
    setCreatingMatchDay(false)
  }

  const handleSaveMatchDay = () => {
    if (creatingMatchDay && matchDayForm.groupId && matchDayForm.date) {
      addMatchDay({
        groupId: matchDayForm.groupId,
        number: matchDayForm.number,
        date: matchDayForm.date,
      })
      closeMatchDayModal()
    } else if (editingMatchDay) {
      updateMatchDay(editingMatchDay.id, {
        number: matchDayForm.number,
        date: matchDayForm.date,
      })
      closeMatchDayModal()
    }
  }

  const openGameEditModal = (teamId: string, matchDayId: string) => {
    const md = matchDays.find((m) => m.id === matchDayId)
    const team = teams.find((t) => t.id === teamId)
    const game = games.find(
      (g) =>
        g.matchDayId === matchDayId &&
        (g.homeTeamId === teamId || g.awayTeamId === teamId)
    )
    if (!md || !team) return
    setGameEditForm({
      date: game ? gameDate(game, md) : md.date,
      // The home club's time, never the viewing team's (#287).
      time: game
        ? gameSchedule(game, md, teams.find((t) => t.id === game.homeTeamId)).time
        : team.defaultTime ?? '',
      isHome: game ? game.homeTeamId === teamId : true,
      opponentTeamId: game
        ? game.homeTeamId === teamId
          ? game.awayTeamId
          : game.homeTeamId
        : '',
    })
    setGameEditModal({ teamId, matchDayId })
  }

  const closeGameEditModal = () => setGameEditModal(null)

  // The date, the time and the opponent belong to whoever receives (#294) — as
  // the form now says, so they open once « Domicile » is chosen.
  const canMoveEditedGame = !!user && !!gameEditModal && mayMoveGame(
    viewerInPhase(user, selectedPhaseId, phases), teams.find((t) => t.id === (gameEditForm.isHome ? gameEditModal.teamId : gameEditForm.opponentTeamId)),
  )

  const handleSaveGameEdit = () => {
    if (!gameEditModal) return
    const { teamId, matchDayId } = gameEditModal
    const team = teams.find((t) => t.id === teamId)
    const matchDay = matchDays.find((m) => m.id === matchDayId)
    const game = games.find(
      (g) =>
        g.matchDayId === matchDayId &&
        (g.homeTeamId === teamId || g.awayTeamId === teamId)
    )
    if (!team || !matchDay) return
    const homeTeamId = gameEditForm.isHome ? teamId : gameEditForm.opponentTeamId
    const awayTeamId = gameEditForm.isHome ? gameEditForm.opponentTeamId : teamId
    if (!homeTeamId || !awayTeamId) {
      closeGameEditModal()
      return
    }
    if (game) {
      // Still away: neither the slot nor the opponent is ours to write.
      if (canMoveEditedGame) {
        updateGame(game.id, {
          homeTeamId,
          awayTeamId,
          time: gameEditForm.time || undefined,
          date: gameEditForm.date || undefined,
        })
      } else if (homeTeamId === game.awayTeamId && awayTeamId === game.homeTeamId) {
        updateGame(game.id, { homeTeamId, awayTeamId })
      }
    } else {
      addGame({
        matchDayId,
        homeTeamId,
        awayTeamId,
        time: gameEditForm.time || undefined,
        date: gameEditForm.date || undefined,
      })
    }
    closeGameEditModal()
  }

  const gameEditModalTeam = gameEditModal
    ? teams.find((t) => t.id === gameEditModal.teamId)
    : null
  const gameEditModalMatchDay = gameEditModal
    ? matchDays.find((m) => m.id === gameEditModal!.matchDayId)
    : null
  // The group's own team list, not `team.groupId` (#422): that list is what an
  // import prunes when a team leaves the poule, so filtering on the team side
  // kept offering opponents the poule no longer holds.
  const gameEditOpponentOptions = gameEditModalTeam
    ? (groups.find((g) => g.id === gameEditModalTeam.groupId)?.teamIds ?? [])
        .filter((id) => id !== gameEditModalTeam.id)
        .flatMap((id) => teams.find((t) => t.id === id) ?? [])
    : []

  const orderedPhases = scope.phases
  const selectedPhaseIndex = orderedPhases.findIndex((p) => p.id === selectedPhaseId)
  const selectedPhase = orderedPhases[selectedPhaseIndex]
  const previousPhase = selectedPhaseIndex > 0 ? orderedPhases[selectedPhaseIndex - 1] : undefined
  const nextPhase =
    selectedPhaseIndex >= 0 ? orderedPhases[selectedPhaseIndex + 1] : undefined

  const handlePhaseChange = (phaseId: string) => {
    autoPositionedPhaseRef.current = null // allow auto-positioning for new phase
    setSelectedPhaseId(phaseId)
    setMatchDayOffsetByTeamId({})
    setOtherMatchDayOffset(0)
    setGlobalMatchDayOffset(0)
    // Re-default the mobile journée to the new phase's active one, rather than
    // carrying over a number that may not exist there (#306).
    setMobileMatchDayNumber(null)
  }

  // Another federation is another set of phases: open on its own default.
  const handleFederationChange = (federationId: string) => {
    setChosenFederation(federationId)
    const next = phaseScope({ federations, phases, club: scopedClub, own, chosen: federationId }).defaultPhase
    if (next) handlePhaseChange(next.id)
    else setSelectedPhaseId('')
  }

  const scrollToTeam = (teamId: string) => {
    const anchor = `team-${teamId}`
    window.history.replaceState(null, '', `#${anchor}`)
    document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth' })
  }

  const scrollToOtherPlayers = () => {
    window.history.replaceState(null, '', '#other-players')
    document.getElementById('other-players')?.scrollIntoView({ behavior: 'smooth' })
  }

  // Scroll to hash target or user's team on initial load. Skipped when a deep
  // link named a fixture — that effect below does its own, better-aimed scroll.
  useEffect(() => {
    if (deepLinkGameId && deepLinkTeamId) return
    const hash = window.location.hash.slice(1)
    let target = hash
    if (!target && user?.isPlayer) {
      const userTeam = myClubTeamsInPhase.find((t) => t.playerIds?.includes(user.id))
      if (userTeam) target = `team-${userTeam.id}`
    }
    if (!target) return
    const timer = setTimeout(() => {
      document.getElementById(target)?.scrollIntoView({ behavior: 'smooth' })
    }, 300)
    return () => clearTimeout(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Deep link from a game elsewhere in the app (`?equipe=…&match=…`, #347):
   * select the fixture's phase, slide that team's window onto its journée,
   * scroll the team into view and ring the fixture so it is findable in a
   * matrix of otherwise identical cells.
   *
   * Runs once, and only once the data it needs has arrived — DataContext
   * hydrates asynchronously, so on a cold load the first render has no games.
   */
  const deepLinkDoneRef = useRef(false)
  useEffect(() => {
    if (deepLinkDoneRef.current) return
    if (!deepLinkGameId || !deepLinkTeamId) return
    const game = games.find((g) => g.id === deepLinkGameId)
    const team = teams.find((t) => t.id === deepLinkTeamId)
    const matchDay = game ? matchDays.find((m) => m.id === game.matchDayId) : undefined
    if (!game || !team || !matchDay) return
    deepLinkDoneRef.current = true

    setSelectedPhaseId(team.phaseId)
    const teamPhase = phases.find((p) => p.id === team.phaseId)
    if (teamPhase) setChosenFederation(federationOfPhase(teamPhase))
    // Claim the phase so the smart-offset effect does not re-centre on the
    // current week and undo the positioning below.
    autoPositionedPhaseRef.current = team.phaseId
    setMobileMatchDayNumber(matchDay.number)

    // Put the journée inside the visible window, one column in where possible
    // so its neighbours give it context.
    const teamMatchDays = matchDays
      .filter((m) => m.groupId === team.groupId)
      .sort((a, b) => a.number - b.number)
    const index = teamMatchDays.findIndex((m) => m.id === matchDay.id)
    if (index >= 0) {
      const maxOffset = Math.max(0, teamMatchDays.length - VISIBLE_MATCH_DAY_COUNT)
      const offset = Math.max(0, Math.min(maxOffset, index - 1))
      setMatchDayOffsetByTeamId((prev) => ({ ...prev, [team.id]: offset }))
      setGlobalMatchDayOffset(offset)
    }

    setHighlight({ teamId: team.id, matchDayId: matchDay.id })
  }, [deepLinkGameId, deepLinkTeamId, games, teams, matchDays, phases, seasons, setChosenFederation])

  /**
   * Scroll to the deep-linked team, once. Deliberately not folded into the
   * effect above: that one re-runs whenever DataContext hands back new array
   * identities, and its cleanup would clear this timer before it ever fired
   * while the `done` guard skipped scheduling a replacement.
   */
  const deepLinkScrolledRef = useRef(false)
  useEffect(() => {
    if (!highlight) return
    // Poll for the section rather than guessing a delay: the matrix renders
    // only once DataContext has the games, which on a cold load is well after
    // any fixed timeout would have fired — and firing early once would burn
    // the "only once" guard on a scroll that never happened.
    //
    // The guard is read inside the tick, not around the interval: StrictMode
    // runs this effect, cleans up, then runs it again, so a ref set up front
    // would let the cleanup cancel the only scroll ever scheduled.
    let tries = 0
    const tick = setInterval(() => {
      if (deepLinkScrolledRef.current || tries++ > 40) {
        clearInterval(tick)
        return
      }
      const el = document.getElementById(`team-${highlight.teamId}`)
      if (!el) return
      deepLinkScrolledRef.current = true
      clearInterval(tick)
      el.scrollIntoView({ behavior: 'smooth' })
    }, 100)
    return () => clearInterval(tick)
  }, [highlight])

  /**
   * The ring is a "look here", not a state: the first click or scroll means the
   * user has found it. Listeners are armed only after the smooth scroll above
   * has settled — otherwise that very scroll clears the highlight before it is
   * ever seen.
   */
  useEffect(() => {
    if (!highlight) return
    const clear = () => setHighlight(null)
    const arm = setTimeout(() => {
      window.addEventListener('click', clear, { once: true })
      window.addEventListener('wheel', clear, { once: true })
      window.addEventListener('touchmove', clear, { once: true })
      window.addEventListener('keydown', clear, { once: true })
      window.addEventListener('scroll', clear, { once: true })
    }, 1200)
    return () => {
      clearTimeout(arm)
      window.removeEventListener('click', clear)
      window.removeEventListener('wheel', clear)
      window.removeEventListener('touchmove', clear)
      window.removeEventListener('keydown', clear)
      window.removeEventListener('scroll', clear)
    }
  }, [highlight])

  /** Groups in this phase where we have at least one team (for "add match day" modal). */
  const groupOptionsInPhase = useMemo(() => {
    return groups.filter((g) => {
      const div = divisions.find((d) => d.id === g.divisionId)
      if (div?.phaseId !== selectedPhaseId) return false
      return g.teamIds.some((tid) => myClubTeamsInPhase.some((t) => t.id === tid))
    })
  }, [groups, divisions, selectedPhaseId, myClubTeamsInPhase])

  return (
    <div className="flex flex-col gap-6">
      {confirmDialog}
      <PageHeader
        title="Journées"
        club={scopedClub}
        actions={
          canShareRound || standingTeams.length > 0 || resultsGroupIds.length > 0 || (isAdmin && importableGroupIds.length > 0) ? (
            <>
              {/* Every member shares (#783): it is the club's calendar, which
                  every member already reads here. */}
              {canShareRound && (
                <HeaderAction
                  variant="secondary"
                  icon={<ShareIcon />}
                  label="Partager la journée"
                  onClick={() => setShareRoundOpen(true)}
                />
              )}
              {/* The poules' standings, computed from the scores (#806). */}
              {standingTeams.length > 0 && (
                <HeaderAction
                  variant="secondary"
                  icon={<TrophyIcon />}
                  label="Classement"
                  onClick={() => setStandingsOpen(true)}
                />
              )}
              {/* Beside the score typed on a match (#804), not instead of it. */}
              {resultsSource && (
                <HeaderAction
                  variant="secondary"
                  icon={<DownloadIcon />}
                  label={`Résultats ${RESULTS_SOURCE_NAME[resultsSource]}`}
                  onClick={() => setImportResultsOpen(true)}
                />
              )}
              {isAdmin && importableGroupIds.length > 0 && (
                <HeaderAction
                  desktopOnly
                  icon={<ImportIcon />}
                  label="Importer les matchs FFTT"
                  onClick={() => setImportGamesOpen(true)}
                />
              )}
            </>
          ) : undefined
        }
        controls={
          <>
            {/* Phase and journée, below md: — two stacked switchers, the form
                the mobile app draws (#432). The phase was a native `<select>`
                here, the only one of its kind in a toolbar: side by side the
                two controls did not fit 375px, so one of them had to shrink.
                Stacked, neither has to, and the journée regains the week it
                covers. The band is two rows tall on a phone; PageHeader
                measures it, so the sticky offset follows. */}
            <div className="flex w-full flex-col gap-2 md:hidden">
              <FederationSwitch options={scope.options} value={scope.federationId} onChange={handleFederationChange} />
              <Switcher
                title={selectedPhase ? `Saison ${selectedPhase.displayName}` : '—'}
                onPrev={previousPhase ? () => handlePhaseChange(previousPhase.id) : undefined}
                onNext={nextPhase ? () => handlePhaseChange(nextPhase.id) : undefined}
              />
              {mobileMatchDayGroup && (
                <Switcher
                  large
                  title={`Journée ${mobileMatchDayGroup.number}`}
                  subtitle={formatMatchDayRange(
                    mobileMatchDayGroup.startDate,
                    mobileMatchDayGroup.endDate,
                  )}
                  prevLabel="Journée précédente"
                  nextLabel="Journée suivante"
                  onPrev={
                    mobileMatchDayIndex > 0
                      ? () => setMobileMatchDayNumber(matchDayGroups[mobileMatchDayIndex - 1].number)
                      : undefined
                  }
                  onNext={
                    mobileMatchDayIndex >= 0 && mobileMatchDayIndex < matchDayGroups.length - 1
                      ? () => setMobileMatchDayNumber(matchDayGroups[mobileMatchDayIndex + 1].number)
                      : undefined
                  }
                />
              )}
            </div>

            {/* Phase switcher, md: and up — the same pill as Équipes, down to
                the wording: one control, one label, on both screens. The
                federation comes before it, for a club in two (#645). */}
            <div className="hidden md:flex">
              <FederationSwitch options={scope.options} value={scope.federationId} onChange={handleFederationChange} />
            </div>
            <PhasePager
              className="hidden md:flex"
              label={selectedPhase ? `Saison ${selectedPhase.displayName}` : '—'}
              onPrev={previousPhase ? () => handlePhaseChange(previousPhase.id) : undefined}
              onNext={nextPhase ? () => handlePhaseChange(nextPhase.id) : undefined}
            />

            {/* Team shortcuts — matrix-only: they jump between the per-team
                tables, which do not exist below md:. */}
            {myClubTeamsInPhase.length > 0 && (
              <div className="hidden items-center gap-1 md:flex">
                <span className="mr-1 whitespace-nowrap text-xs text-slate-500">Aller à</span>
                {myClubTeamsInPhase.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => scrollToTeam(t.id)}
                    className="h-11 min-w-11 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition-colors hover:border-accent-300 hover:bg-accent-50 hover:text-accent-700 md:h-9 md:min-w-0"
                  >
                    {t.number}
                  </button>
                ))}
                {otherPlayers.length > 0 && (
                  <button
                    type="button"
                    onClick={scrollToOtherPlayers}
                    className="h-11 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition-colors hover:border-accent-300 hover:bg-accent-50 hover:text-accent-700 md:h-9"
                  >
                    Autres
                  </button>
                )}
              </div>
            )}

            {/* Global match-day switcher — matrix-only, see above. Pushed to
                the right so it lines up with the per-team paginator each table
                carries: the same control, one scope down, and the eye reads
                them as a pair.

                The 17px is that card's inner edge — its 1px border plus 1rem of
                header padding — since the toolbar is a full-bleed band with
                neither. It only has to hold on desktop, where both are visible
                at once; below md: the toolbar scrolls sideways and the tables
                are not rendered at all. */}
            {globalMaxMatchDays > VISIBLE_MATCH_DAY_COUNT && (
              <div className="hidden h-9 items-center gap-2 rounded border border-slate-200 bg-white px-2 md:ml-auto md:mr-[17px] md:flex">
                <button
                  type="button"
                  onClick={() => setGlobalOffset(globalMatchDayOffset - 1)}
                  disabled={globalMatchDayOffset <= 0}
                  className="flex h-11 w-11 items-center justify-center rounded text-slate-500 hover:bg-slate-100 disabled:opacity-40 md:h-7 md:w-7"
                  aria-label="Journées précédentes (toutes équipes)"
                >
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <span className="whitespace-nowrap text-xs text-slate-600 tabular-nums">
                  {globalMatchDayOffset + 1}–{Math.min(globalMatchDayOffset + VISIBLE_MATCH_DAY_COUNT, globalMaxMatchDays)} / {globalMaxMatchDays}
                </span>
                <button
                  type="button"
                  onClick={() => setGlobalOffset(globalMatchDayOffset + 1)}
                  disabled={globalMatchDayOffset >= globalMaxOffset}
                  className="flex h-11 w-11 items-center justify-center rounded text-slate-500 hover:bg-slate-100 disabled:opacity-40 md:h-7 md:w-7"
                  aria-label="Journées suivantes (toutes équipes)"
                >
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>
            )}
          </>
        }
      />

      {shareRoundOpen && userClubId && selectedPhaseId && effectiveMatchDayNumber !== null && (
        <ShareRoundDialog
          clubId={userClubId}
          phaseId={selectedPhaseId}
          numbers={matchDayGroups.map((g) => g.number)}
          initialNumber={effectiveMatchDayNumber}
          onClose={() => setShareRoundOpen(false)}
        />
      )}

      {standingsOpen && (
        <PoolStandingsModal
          teams={standingTeams}
          context={selectedPhase ? `Saison ${selectedPhase.displayName}` : ''}
          onClose={() => setStandingsOpen(false)}
        />
      )}

      {importResultsOpen && resultsSource && (
        <ImportPoolResultsModal
          source={resultsSource}
          groupIds={resultsGroupIds}
          context={selectedPhase ? `Saison ${selectedPhase.displayName}` : ''}
          onClose={() => setImportResultsOpen(false)}
        />
      )}

      {importGamesOpen && (
        <ImportGamesModal
          onClose={() => setImportGamesOpen(false)}
          groupIds={importableGroupIds}
          clubId={importScopeClubId}
          context={`${selectedPhase?.displayName ?? ''} — toutes les poules avec équipes`}
        />
      )}

      {selectedPhaseId && myClubTeamsInPhase.length === 0 && (
        <p className="text-sm text-slate-600">Aucune équipe de votre club dans cette phase.</p>
      )}

      {/* Mobile: one card per team for the selected journée. The matrix below
          is 964px of columns and cannot fit a phone (#306). */}
      {myClubTeamsInPhase.length > 0 && (
        <div className="md:hidden">
          <MatchDayCards entries={mobileEntries} />
        </div>
      )}

      {/* Desktop: the per-team matrix, unchanged. */}
      <div className="hidden flex-col gap-6 md:flex">

      {myClubTeamsInPhase.map((team) => {
        const groupMatchDays = getMatchDaysForTeam(team.id)
        const offset = matchDayOffsetByTeamId[team.id] ?? 0
        const visibleMatchDays = groupMatchDays.slice(offset, offset + VISIBLE_MATCH_DAY_COUNT)
        const maxOffset = Math.max(0, groupMatchDays.length - VISIBLE_MATCH_DAY_COUNT)
        const roster = sortByName(
          (team.playerIds ?? [])
            .map((pid) => players.find((p) => p.id === pid))
            .filter((p): p is Player => p != null),
        )

        const teamGamesCount = groupMatchDays.filter((md) =>
          games.some(
            (g) =>
              g.matchDayId === md.id && (g.homeTeamId === team.id || g.awayTeamId === team.id)
          )
        ).length

        return (
          <section
            key={team.id}
            id={`team-${team.id}`}
            className="overflow-hidden rounded-xl border border-slate-200 bg-white scroll-mt-[var(--page-scroll-offset)]"
          >
            <div
              className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between gap-4"
              style={
                team.color
                  ? { borderLeftWidth: '4px', borderLeftColor: team.color }
                  : undefined
              }
            >
              <h2 className="font-display text-lg font-medium text-slate-800 flex items-center gap-2">
                {team.color && (
                  <span
                    className="inline-block w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: team.color }}
                    aria-hidden
                  />
                )}
                {getTeamLabel(team.id)}
              </h2>
              {groupMatchDays.length > VISIBLE_MATCH_DAY_COUNT && (
                <div className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2 py-1">
                  <button
                    type="button"
                    onClick={() =>
                      setMatchDayOffsetByTeamId((prev) => ({
                        ...prev,
                        [team.id]: Math.max(0, (prev[team.id] ?? 0) - 1),
                      }))
                    }
                    disabled={offset <= 0}
                    className="flex h-11 w-11 items-center justify-center rounded text-slate-500 hover:bg-slate-100 disabled:opacity-40 md:h-7 md:w-7"
                    aria-label="Journées précédentes"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <span className="text-xs text-slate-600 tabular-nums">
                    {offset + 1}–{Math.min(offset + VISIBLE_MATCH_DAY_COUNT, groupMatchDays.length)} / {groupMatchDays.length}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setMatchDayOffsetByTeamId((prev) => ({
                        ...prev,
                        [team.id]: Math.min(maxOffset, (prev[team.id] ?? 0) + 1),
                      }))
                    }
                    disabled={offset >= maxOffset}
                    className="flex h-11 w-11 items-center justify-center rounded text-slate-500 hover:bg-slate-100 disabled:opacity-40 md:h-7 md:w-7"
                    aria-label="Journées suivantes"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
            {groupMatchDays.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-slate-500">
                Aucune journée pour cette équipe. Ajoutez une journée au groupe concerné.
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table
                    className="w-full border-collapse text-sm table-fixed"
                    style={{
                      minWidth:
                        TABLE_COL_WIDTHS.joueur +
                        TABLE_COL_WIDTHS.dispo +
                        TABLE_COL_WIDTHS.joues +
                        TABLE_COL_WIDTHS.brulage +
                        visibleMatchDays.length *
                          (TABLE_COL_WIDTHS.matchDayDispo + TABLE_COL_WIDTHS.matchDayCompo),
                    }}
                  >
                    <MatchDayColgroup matchDayCount={visibleMatchDays.length} />
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80">
                        <th className="whitespace-nowrap px-3 py-2 text-left font-medium text-slate-700">
                          Joueur
                        </th>
                        <th className="whitespace-nowrap px-3 py-2 text-center font-medium text-slate-700">
                          Dispo
                        </th>
                        <th className="whitespace-nowrap px-3 py-2 text-center font-medium text-slate-700">
                          Joués
                        </th>
                        <th className="whitespace-nowrap px-3 py-2 text-center font-medium text-slate-700">
                          Brûlage
                        </th>
                        {visibleMatchDays.map((md) => {
                          const game = games.find(
                            (g) =>
                              g.matchDayId === md.id &&
                              (g.homeTeamId === team.id || g.awayTeamId === team.id)
                          )
                          const opponentId = game
                            ? game.homeTeamId === team.id
                              ? game.awayTeamId
                              : game.homeTeamId
                            : null
                          const isHome = game ? game.homeTeamId === team.id : false
                          // An away fixture is played at the opponent's venue
                          // on their day, so its slot is not this club's to
                          // set (#294): there, a club admin may only say the
                          // match now takes place at home, which the form keeps
                          // to. Creating one stays a general admin's.
                          const canEditSlot = !!user && maySwapGameSides(
                            viewerInPhase(user, selectedPhaseId, phases),
                            game ? teams.find((t) => t.id === game.homeTeamId) : undefined,
                            game ? teams.find((t) => t.id === game.awayTeamId) : undefined,
                          )
                          // A match opens its window, for everyone (#793): the
                          // same one as the accueil and the team page — result,
                          // availabilities, line-up — with « Modifier le match »
                          // in it for whoever may move the slot. A journée with
                          // no match yet goes straight to creating one.
                          const openCell = game
                            ? () => setQuickGame({ gameId: game.id, teamId: team.id, matchDayId: md.id, canEditSlot })
                            : canEditSlot
                              ? () => openGameEditModal(team.id, md.id)
                              : null
                          return (
                            <th
                              key={md.id}
                              colSpan={2}
                              {...(openCell ? {
                                role: 'button',
                                tabIndex: 0,
                                onClick: openCell,
                                onKeyDown: (e: React.KeyboardEvent) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    openCell()
                                  }
                                },
                                // A column holds one header per team: the opponent tells them apart.
                                'aria-label': game
                                  ? `Voir le match de la journée ${md.number}${opponentId ? ` contre ${getTeamLabel(opponentId)}` : ''}`
                                  : `Créer le match de la journée ${md.number}`,
                              } : {})}
                              className={`whitespace-nowrap border-l border-slate-200 px-2 py-2 text-center font-medium text-slate-700 ${openCell ? 'cursor-pointer hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-accent-400 focus:ring-inset' : ''} ${
                                highlight?.teamId === team.id && highlight?.matchDayId === md.id
                                  ? 'bg-accent-50 ring-2 ring-inset ring-accent-500'
                                  : ''
                              }`}
                            >
                              <span className="block">J{md.number}</span>
                              {game ? (
                                <>
                                  {/* A fixture only has a real slot once the
                                      HOME club's playing day is known (#287).
                                      Otherwise all we honestly have is the
                                      journée's week — showing the FFTT nominal
                                      date next to the viewing team's default
                                      time claimed a slot nobody confirmed. */}
                                  {(() => {
                                    const sched = gameSchedule(
                                      game, md, teams.find((t) => t.id === game.homeTeamId),
                                    )
                                    const short = (iso: string) =>
                                      new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', {
                                        weekday: 'short', day: 'numeric', month: 'short',
                                      })
                                    return sched.date ? (
                                      <span className="flex items-center justify-center gap-1 text-xs font-normal text-slate-500">
                                        <span>
                                          {short(sched.date)}
                                          {sched.time && <span className="ml-1">{sched.time}</span>}
                                          {/* Agreed between clubs rather than imported (#294) — worth
                                              seeing, since no import will overwrite it. */}
                                          {game.source === 'manual' && (
                                            <span
                                              className="ml-1 text-accent-600"
                                              title="Date et heure fixées manuellement : conservées lors des imports."
                                            >
                                              <span aria-hidden="true">✎</span>
                                              <span className="sr-only">Modifié manuellement</span>
                                            </span>
                                          )}
                                        </span>
                                        {/* The one route from this screen to a player's own agenda
                                            (#426) — the « Partager » menu since #747: the cell is
                                            inert for a member, and for an admin it opens the slot
                                            editor — neither leads to a calendar. Where the calendar
                                            icon was, on a confirmed slot only. */}
                                        <ShareGameButton game={game} matchDay={md} team={team} compact />
                                      </span>
                                    ) : sched.week ? (
                                      <span
                                        className="block text-xs font-normal text-amber-700"
                                        title="Date et heure non confirmées : le jour de jeu du club recevant n’est pas connu."
                                      >
                                        <span aria-hidden="true">⚠ </span>
                                        <span className="sr-only">Date à confirmer, </span>
                                        {short(sched.week.start)} – {short(sched.week.end)}
                                      </span>
                                    ) : null
                                  })()}
                                  {opponentId && (
                                    <span className="mt-0.5 flex items-center justify-center gap-1 text-xs text-slate-600">
                                      <span
                                        className="shrink-0 text-slate-500"
                                        title={isHome ? 'Domicile' : 'Extérieur'}
                                      >
                                        {isHome ? (
                                          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                                            <path d="M10.707 2.293a1 1 0 00-1.414 0l-7 7a1 1 0 001.414 1.414L4 10.414V17a1 1 0 001 1h2a1 1 0 001-1v-2a1 1 0 011-1h2a1 1 0 011 1v2a1 1 0 001 1h2a1 1 0 001-1v-6.586l.293.293a1 1 0 001.414-1.414l-7-7z" />
                                          </svg>
                                        ) : (
                                          <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
                                          </svg>
                                        )}
                                      </span>
                                      {getTeamLabel(opponentId)}
                                    </span>
                                  )}
                                  {/* The result (#793), at a glance: entered from
                                      the match window this cell opens. */}
                                  <GameScoreLine game={game} teamId={team.id} />
                                </>
                              ) : (
                                <span className="block text-xs font-normal text-slate-400 italic">Exempt</span>
                              )}
                            </th>
                          )
                        })}
                      </tr>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-xs text-slate-600">
                        <th colSpan={4} className="px-3 py-1"></th>
                        {visibleMatchDays.map((md) => (
                          <Fragment key={md.id}>
                            <th className="border-l border-slate-200 px-1 py-1 text-center font-normal">
                              Dispo
                            </th>
                            <th className="border-l border-slate-200 px-1 py-1 text-center font-normal">
                              Compo
                            </th>
                          </Fragment>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {roster.map((player) => {
                        const availCount = groupMatchDays.filter((md) => {
                          const game = games.find(
                            (g) =>
                              g.matchDayId === md.id &&
                              (g.homeTeamId === team.id || g.awayTeamId === team.id)
                          )
                          if (!game) return false
                          const s = getAvailability(game.id, player.id)
                          return s === 'available'
                        }).length
                        const selectedCount = groupMatchDays.filter((md) => {
                          const game = games.find(
                            (g) =>
                              g.matchDayId === md.id &&
                              (g.homeTeamId === team.id || g.awayTeamId === team.id)
                          )
                          return game && getGameSelectionPlayerIds(game.id, team.id).includes(player.id)
                        }).length
                        const brulage = computeBrulage(
                          player.id,
                          myClubTeamsInPhase,
                          matchDays,
                          games,
                          gameSelections,
                          null,
                          brulageCtx,
                        )
                        const brulageColor = brulage.burnedIntoTeamId
                          ? getTeamColor(brulage.burnedIntoTeamId)
                          : undefined
                        const brulageTeam = brulage.burnedIntoTeamId
                          ? teams.find((t) => t.id === brulage.burnedIntoTeamId)
                          : null
                        return (
                          <tr key={player.id} className="border-b border-slate-100 hover:bg-slate-50/50">
                            <td className="px-3 py-1.5 text-slate-800">
                              <span className={`block font-medium ${player.id === team.captainId ? 'font-bold' : ''}`}>
                                {player.firstName} {player.lastName}
                                {(() => {
                                  const pts = pointsFor(playerPhasePoints, team.phaseId, player.id)
                                  return pts ? <span className="ml-1 text-slate-500 font-normal">({pts})</span> : null
                                })()}
                              </span>
                              <LicenceLine
                                player={player}
                                federationId={federationOfTeam(team, divisions, competitions)}
                                unlicensed={unlicensed.has(player.id)}
                              />
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-center text-slate-600">
                              {availCount}/{teamGamesCount}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-center text-slate-600">
                              {selectedCount}/{teamGamesCount}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-center text-slate-600 text-xs">
                              {brulageTeam ? (
                                <span className="inline-flex items-center gap-1">
                                  {brulageColor && (
                                    <span
                                      className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                                      style={{ backgroundColor: brulageColor }}
                                      aria-hidden
                                    />
                                  )}
                                  Équipe {brulageTeam.number}
                                </span>
                              ) : '—'}
                            </td>
                            {visibleMatchDays.map((md) => {
                              const game = games.find(
                                (g) =>
                                  g.matchDayId === md.id &&
                                  (g.homeTeamId === team.id || g.awayTeamId === team.id)
                              )
                              if (!game) {
                                const correspondingMdIds = getCorrespondingMatchDayIds(md.id)
                                const dayGames = games.filter((g) => correspondingMdIds.includes(g.matchDayId))
                                const ourClubTeamsThisDay = [
                                  ...new Set(
                                    dayGames.flatMap((g) =>
                                      [g.homeTeamId, g.awayTeamId].filter(
                                        (tid) => teams.find((t) => t.id === tid)?.clubId === user?.clubId
                                      )
                                    )
                                  ),
                                ]
                                const selectedTeamId = getSelectedTeamForMatchDay(md.id, player.id)
                                const canEditSel = ourClubTeamsThisDay.some((tid) =>
                                  canEditGameSelection(tid)
                                )
                                return (
                                  <Fragment key={md.id}>
                                    <td className="border-l border-slate-100 px-2 py-1.5 text-center text-slate-400">
                                      —
                                    </td>
                                    <td className="border-l border-slate-100 px-2 py-1.5">
                                      {canEditSel && !isPickLocked(md.id, player.id) && myClubTeamsInPhase.length > 0 ? (
                                        <TeamSelect
                                          value={selectedTeamId}
                                          onChange={(v) =>
                                            void pickForMatchDay(md.id, player.id, v)
                                          }
                                          optionIds={orderedTeamOptionIds(team.id, player.id, md.id, selectedTeamId)}
                                          getLabel={getTeamSelectLabel}
                                          getColor={getTeamColor}
                                        />
                                      ) : (
                                        <ReadOnlyCompo teamId={selectedTeamId} getLabel={getTeamSelectLabel} getColor={getTeamColor} />
                                      )}
                                    </td>
                                  </Fragment>
                                )
                              }
                              const status = getAvailability(game.id, player.id)
                              const mdPast = isMatchDayPast(md.id)
                              const canEditAv = !mdPast && canEditAvailability(player.id, team.id)
                              const selectedTeamId = getSelectedTeamForMatchDay(md.id, player.id)
                              const canEditSel = canEditGameSelection(team.id)
                              return (
                                <Fragment key={md.id}>
                                  <td className="border-l border-slate-100 px-2 py-1.5">
                                    {canEditAv ? (
                                      <AvailabilitySelect
                                        value={status}
                                        onChange={(v) => {
                                          if (v) setGameAvailability(game.id, player.id, v, isOverride(player.id, team.id))
                                          else if (status) clearGameAvailability(game.id, player.id)
                                        }}
                                      />
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                                        {status ? (
                                          <>
                                            <span
                                              className="shrink-0 w-2.5 h-2.5 rounded-full"
                                              style={{ backgroundColor: AVAILABILITY_COLORS[status] }}
                                              aria-hidden
                                            />
                                            {AVAILABILITY_LABELS[status]}
                                          </>
                                        ) : '—'}
                                      </span>
                                    )}
                                  </td>
                                  <td key={`${md.id}-sel`} className="border-l border-slate-100 px-2 py-1.5">
                                    {canEditSel && !isPickLocked(md.id, player.id) && myClubTeamsInPhase.length > 0 ? (
                                      <TeamSelect
                                        value={selectedTeamId}
                                        onChange={(v) =>
                                          void pickForMatchDay(md.id, player.id, v)
                                        }
                                        optionIds={orderedTeamOptionIds(team.id, player.id, md.id, selectedTeamId)}
                                        getLabel={getTeamSelectLabel}
                                        getColor={getTeamColor}
                                      />
                                    ) : (
                                      <ReadOnlyCompo teamId={selectedTeamId} getLabel={getTeamSelectLabel} getColor={getTeamColor} />
                                    )}
                                  </td>
                                </Fragment>
                              )
                            })}
                          </tr>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-700">
                        <td colSpan={4} className="px-3 py-2">
                          Résumé
                        </td>
                        {visibleMatchDays.map((md) => {
                          const game = games.find(
                            (g) =>
                              g.matchDayId === md.id &&
                              (g.homeTeamId === team.id || g.awayTeamId === team.id)
                          )
                          const required =
                            divisions.find((d) => d.id === team.divisionId)?.playersPerGame ?? 4
                          if (!game) {
                            return (
                              <Fragment key={md.id}>
                                <td className="border-l border-slate-200 px-2 py-2 text-center">—</td>
                                <td className="border-l border-slate-200 px-2 py-2 text-center">—</td>
                              </Fragment>
                            )
                          }
                          const availableCount = roster.filter(
                            (p) => getAvailability(game.id, p.id) === 'available'
                          ).length
                          const selectedCount = getGameSelectionPlayerIds(game.id, team.id).length
                          const availOk = availableCount >= required
                          const compoOk = selectedCount === required
                          return (
                            <Fragment key={md.id}>
                              <td
                                className={`border-l border-slate-200 px-2 py-2 text-center font-medium ${
                                  availOk ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                                }`}
                              >
                                {availableCount}/{required}
                              </td>
                              <td
                                className={`border-l border-slate-200 px-2 py-2 text-center font-medium ${
                                  compoOk ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                                }`}
                              >
                                {selectedCount}/{required}
                              </td>
                            </Fragment>
                          )
                        })}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
          </section>
        )
      })}
      </div>


      {/* Other players (club, not in any team roster). Another matrix, so it is
          desktop-only like the per-team ones; on mobile a borrowed player shows
          up in the detail of the team they were picked for (#306). */}
      {otherPlayers.length > 0 && otherGroupMatchDays.length > 0 && (
        <div className="hidden md:block">
        <section id="other-players" className="overflow-hidden rounded-xl border border-slate-200 bg-white scroll-mt-[var(--page-scroll-offset)]">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
            <h2 className="font-display text-lg font-medium text-slate-800">
              Autres joueurs du club
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Joueurs non rattachés à une équipe ; uniquement la composition (équipe retenue) par match.
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2">
            {otherPlayers.length > PLAYER_SEARCH_THRESHOLD ? (
              <>
                <label htmlFor="other-players-search" className="sr-only">
                  {PLAYER_SEARCH_LABEL}
                </label>
                <input
                  id="other-players-search"
                  type="search"
                  value={otherPlayersQuery}
                  onChange={(e) => setOtherPlayersQuery(e.target.value)}
                  placeholder={PLAYER_SEARCH_LABEL}
                  autoComplete="off"
                  className="w-56 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                />
              </>
            ) : (
              <span />
            )}
            <span className="flex items-center gap-2">
            {otherGroupMatchDays.length > VISIBLE_MATCH_DAY_COUNT && (
              <>
                <button
                  type="button"
                  onClick={() => setOtherMatchDayOffset((o) => Math.max(0, o - 1))}
                  disabled={otherMatchDayOffset <= 0}
                  className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                  aria-label="Journées précédentes"
                >
                  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <span className="text-xs text-slate-500">
                  {otherMatchDayOffset + 1}–{Math.min(otherMatchDayOffset + VISIBLE_MATCH_DAY_COUNT, otherGroupMatchDays.length)} / {otherGroupMatchDays.length}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setOtherMatchDayOffset((o) =>
                      Math.min(Math.max(0, otherGroupMatchDays.length - VISIBLE_MATCH_DAY_COUNT), o + 1)
                    )
                  }
                  disabled={otherMatchDayOffset >= Math.max(0, otherGroupMatchDays.length - VISIBLE_MATCH_DAY_COUNT)}
                  className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                  aria-label="Journées suivantes"
                >
                  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </>
            )}
            </span>
          </div>
          <div className="overflow-x-auto">
            {(() => {
              const otherVisibleMatchDays = otherGroupMatchDays.slice(
                otherMatchDayOffset,
                otherMatchDayOffset + VISIBLE_MATCH_DAY_COUNT
              )
              const otherMinWidth =
                TABLE_COL_WIDTHS.joueur +
                TABLE_COL_WIDTHS.dispo +
                TABLE_COL_WIDTHS.joues +
                TABLE_COL_WIDTHS.brulage +
                otherVisibleMatchDays.length *
                  (TABLE_COL_WIDTHS.matchDayDispo + TABLE_COL_WIDTHS.matchDayCompo)
              return (
            <table
              className="w-full border-collapse text-sm table-fixed"
              style={{ minWidth: otherMinWidth }}
            >
              <MatchDayColgroup matchDayCount={otherVisibleMatchDays.length} />
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80">
                  <th className="whitespace-nowrap px-3 py-2 text-left font-medium text-slate-700">
                    Joueur
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-center font-medium text-slate-700">
                    Dispo
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-center font-medium text-slate-700">
                    Joués
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 text-center font-medium text-slate-700">
                    Brûlage
                  </th>
                  {otherVisibleMatchDays.map((md) => (
                      <th
                        key={md.id}
                        colSpan={2}
                        className="whitespace-nowrap border-l border-slate-200 px-2 py-2 text-center font-medium text-slate-700"
                      >
                        J{md.number}
                        <span className="block text-xs font-normal text-slate-500">
                          {new Date(md.date + 'T12:00:00').toLocaleDateString('fr-FR', {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                          })}
                        </span>
                      </th>
                    ))}
                </tr>
                <tr className="border-b border-slate-200 bg-slate-50/50 text-xs text-slate-600">
                  <th colSpan={4} className="px-3 py-1"></th>
                  {otherVisibleMatchDays.map((md) => (
                    <Fragment key={md.id}>
                      <th className="border-l border-slate-200 px-1 py-1 text-center font-normal">
                        Dispo
                      </th>
                      <th className="border-l border-slate-200 px-1 py-1 text-center font-normal">
                        Compo
                      </th>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shownOtherPlayers.length === 0 && (
                  <tr>
                    <td
                      colSpan={4 + otherVisibleMatchDays.length * 2}
                      className="px-3 py-8 text-center text-sm text-slate-500"
                    >
                      Aucun joueur ne correspond à « {otherPlayersQuery.trim()} ».
                    </td>
                  </tr>
                )}
                {shownOtherPlayers.map((player) => (
                  <tr key={player.id} className="border-b border-slate-100 hover:bg-slate-50/50">
                    <td className="px-3 py-1.5 text-slate-800">
                      <span className="block font-medium">
                        {player.firstName} {player.lastName}
                        {/* Points read on the phase, not on a team (#384): these
                            players are in none, and they have points all the same. */}
                        {(() => {
                          const pts = pointsFor(playerPhasePoints, selectedPhaseId, player.id)
                          return pts ? <span className="ml-1 text-slate-500 font-normal">({pts})</span> : null
                        })()}
                      </span>
                      <LicenceLine
                        player={player}
                        // Nobody's team: the club's teams of this phase decide.
                        federationId={federationOfTeam(myClubTeamsInPhase[0], divisions, competitions)}
                        unlicensed={unlicensed.has(player.id)}
                      />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-center text-slate-400">—</td>
                    <td className="whitespace-nowrap px-3 py-2 text-center text-slate-400">—</td>
                    <td className="whitespace-nowrap px-3 py-2 text-center text-slate-600 text-xs">
                      {(() => {
                        const b = computeBrulage(player.id, myClubTeamsInPhase, matchDays, games, gameSelections, null, brulageCtx)
                        if (!b.burnedIntoTeamId) return '—'
                        const bTeam = teams.find((t) => t.id === b.burnedIntoTeamId)
                        const bColor = getTeamColor(b.burnedIntoTeamId)
                        return bTeam ? (
                          <span className="inline-flex items-center gap-1">
                            {bColor && (
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: bColor }}
                                aria-hidden
                              />
                            )}
                            Équipe {bTeam.number}
                          </span>
                        ) : '—'
                      })()}
                    </td>
                    {otherVisibleMatchDays.map((md) => {
                        const dayGames = games.filter((g) => g.matchDayId === md.id)
                        const ourClubTeamsThisDay = [
                          ...new Set(
                            dayGames.flatMap((g) =>
                              [g.homeTeamId, g.awayTeamId].filter(
                                (tid) => teams.find((t) => t.id === tid)?.clubId === user?.clubId
                              )
                            )
                          ),
                        ]
                        const selectedTeamId = getSelectedTeamForMatchDay(md.id, player.id)
                        const canEditSel = ourClubTeamsThisDay.some((tid) =>
                          canEditGameSelection(tid)
                        )
                        return (
                          <Fragment key={md.id}>
                            <td className="border-l border-slate-100 px-2 py-1.5 text-center text-slate-400">
                              —
                            </td>
                            <td className="border-l border-slate-100 px-2 py-1.5">
                              {canEditSel && !isPickLocked(md.id, player.id) && myClubTeamsInPhase.length > 0 ? (
                                <TeamSelect
                                  value={selectedTeamId}
                                  onChange={(v) =>
                                    void pickForMatchDay(md.id, player.id, v)
                                  }
                                  optionIds={orderedTeamOptionIds(null, player.id, md.id, selectedTeamId)}
                                  getLabel={getTeamSelectLabel}
                                  getColor={getTeamColor}
                                />
                              ) : (
                                <ReadOnlyCompo teamId={selectedTeamId} getLabel={getTeamSelectLabel} getColor={getTeamColor} />
                              )}
                            </td>
                          </Fragment>
                        )
                      })}
                  </tr>
                ))}
              </tbody>
            </table>
              );
            })()}
          </div>
        </section>
        </div>
      )}

      {/* Create / Edit match-day modal */}
      {(editingMatchDay || creatingMatchDay) && (
        <ModalShell
          onClose={closeMatchDayModal}
          labelledBy="matchday-modal-title"
        >
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-lg">
            <h2 id="matchday-modal-title" className="font-display text-lg font-semibold text-slate-800">
              {creatingMatchDay ? 'Ajouter une journée' : 'Modifier la journée'}
            </h2>
            <div className="mt-4 space-y-4">
              {creatingMatchDay && (
                <div>
                  <label htmlFor="md-group" className="block text-sm font-medium text-slate-700">
                    Groupe
                  </label>
                  <select
                    id="md-group"
                    value={matchDayForm.groupId}
                    onChange={(e) =>
                      setMatchDayForm((f) => ({ ...f, groupId: e.target.value }))
                    }
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    <option value="">—</option>
                    {groupOptionsInPhase.map((g) => (
                      <option key={g.id} value={g.id}>
                        {getGroupLabel(g.id)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {!creatingMatchDay && editingMatchDay && (
                <div>
                  <span className="block text-sm font-medium text-slate-700">Groupe</span>
                  <p className="mt-1 text-sm text-slate-900">
                    {getGroupLabel(editingMatchDay.groupId)}
                  </p>
                </div>
              )}
              <div>
                <label htmlFor="md-number" className="block text-sm font-medium text-slate-700">
                  Numéro de journée
                </label>
                <input
                  id="md-number"
                  type="number"
                  min={1}
                  value={matchDayForm.number}
                  onChange={(e) =>
                    setMatchDayForm((f) => ({ ...f, number: Number(e.target.value) || 1 }))
                  }
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                />
              </div>
              <div>
                <label htmlFor="md-date" className="block text-sm font-medium text-slate-700">
                  Date
                </label>
                <input
                  id="md-date"
                  type="date"
                  value={matchDayForm.date}
                  onChange={(e) => setMatchDayForm((f) => ({ ...f, date: e.target.value }))}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeMatchDayModal}
                className={NEUTRAL_BUTTON_CLASS}
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleSaveMatchDay}
                className={PRIMARY_BUTTON_CLASS}
              >
                Enregistrer
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {quickGame && (
        <GameQuickView
          gameId={quickGame.gameId}
          teamId={quickGame.teamId}
          onClose={() => setQuickGame(null)}
          fromMatrix
          onEdit={quickGame.canEditSlot ? () => {
            const { teamId, matchDayId } = quickGame
            setQuickGame(null)
            openGameEditModal(teamId, matchDayId)
          } : undefined}
        />
      )}

      {/* Game edit modal — « Modifier le match » in the match window, or a
          journée with no match yet in a team table */}
      {gameEditModal && gameEditModalTeam && gameEditModalMatchDay && (
        <ModalShell
          onClose={closeGameEditModal}
          labelledBy="game-edit-modal-title"
        >
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-lg">
            <h2 id="game-edit-modal-title" className="font-display text-lg font-semibold text-slate-800">
              {games.some(
                (g) =>
                  g.matchDayId === gameEditModal.matchDayId &&
                  (g.homeTeamId === gameEditModal.teamId || g.awayTeamId === gameEditModal.teamId)
              )
                ? 'Modifier le match'
                : 'Créer le match'
              }
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {getTeamLabel(gameEditModal.teamId)} — J{gameEditModalMatchDay.number}
            </p>
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="game-edit-date" className="block text-sm font-medium text-slate-700">
                  Date
                </label>
                <input
                  id="game-edit-date"
                  disabled={!canMoveEditedGame}
                  type="date"
                  value={gameEditForm.date}
                  onChange={(e) =>
                    setGameEditForm((f) => ({ ...f, date: e.target.value }))
                  }
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div>
                <label htmlFor="game-edit-time" className="block text-sm font-medium text-slate-700">
                  Heure
                </label>
                <input
                  id="game-edit-time"
                  disabled={!canMoveEditedGame}
                  type="text"
                  placeholder="20h00"
                  value={gameEditForm.time}
                  onChange={(e) =>
                    setGameEditForm((f) => ({ ...f, time: e.target.value }))
                  }
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div>
                <span className="block text-sm font-medium text-slate-700 mb-1">Domicile / Extérieur</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setGameEditForm((f) => ({ ...f, isHome: true }))}
                    className={`flex-1 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      gameEditForm.isHome
                        ? 'border-accent-600 bg-accent-50 text-accent-700'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M10.707 2.293a1 1 0 00-1.414 0l-7 7a1 1 0 001.414 1.414L4 10.414V17a1 1 0 001 1h2a1 1 0 001-1v-2a1 1 0 011-1h2a1 1 0 011 1v2a1 1 0 001 1h2a1 1 0 001-1v-6.586l.293.293a1 1 0 001.414-1.414l-7-7z" />
                    </svg>
                    Domicile
                  </button>
                  <button
                    type="button"
                    onClick={() => setGameEditForm((f) => ({ ...f, isHome: false }))}
                    className={`flex-1 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      !gameEditForm.isHome
                        ? 'border-accent-600 bg-accent-50 text-accent-700'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
                    </svg>
                    Extérieur
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="game-edit-opponent" className="block text-sm font-medium text-slate-700">
                  Adversaire
                </label>
                <select
                  id="game-edit-opponent"
                  disabled={!canMoveEditedGame}
                  value={gameEditForm.opponentTeamId}
                  onChange={(e) =>
                    setGameEditForm((f) => ({ ...f, opponentTeamId: e.target.value }))
                  }
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="">—</option>
                  {gameEditOpponentOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {getTeamLabel(t.id)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeGameEditModal}
                className={NEUTRAL_BUTTON_CLASS}
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleSaveGameEdit}
                disabled={!gameEditForm.opponentTeamId}
                className={PRIMARY_BUTTON_CLASS}
              >
                Enregistrer
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  )
}
