import { useCallback, useMemo, useState } from 'react'
import { Alert, ScrollView, View, Text, TouchableOpacity, StyleSheet, RefreshControl } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { useFederationInUse, useOwnFederations, usePhaseInUse } from '@/contexts/FederationContext'
import { phaseScope } from '@shared/lib/phaseScope'
import { FederationSwitch } from '@/components/FederationSwitch'
import { getTeamName } from '@/utils/roles'
import { colors } from '@/constants/colors'
import { mayPlayBothInRound } from '@shared/lib/matchdays'
import { getPhaseMatchDays, activeMatchDayNumber, formatMatchDayRange, gameDate, gameTime, isSlotConfirmed } from '@/utils/matchdays'
import { Screen, contentWidth } from '@/components/Screen'
import { MatchHeader } from '@/components/MatchHeader'
import { GameResult } from '@/components/GameResult'
import { todayIso } from '@/utils/weeks'
import { Switcher } from '@/components/Switcher'
import { ShareRoundSheet } from '@/components/ShareRoundSheet'
import { PoolStandingsSheet } from '@/components/PoolStandingsSheet'
import { teamsWithStandings } from '@shared/lib/poolStandings'
import { AvailabilitySheet } from '@/components/AvailabilitySheet'
import { CompositionSheet, type CompositionOption } from '@/components/CompositionSheet'
import { PlayerQuickView } from '@/components/PlayerQuickView'
import { useOpenTeam } from '@/utils/openFiche'
import {
  MatchDayMatrix,
  matrixColumns,
  visibleMatchDayCount,
  type MatrixDay,
  type MatrixRow,
} from '@/components/MatchDayMatrix'
import { HEADER_GAP, SCREEN_PADDING, useLayout } from '@/constants/layout'
import { isLineupLocked } from '@shared/lib/importedResults'
import { answerOverride, mayAnswerFor, mayManageTeam } from '@shared/lib/teamAuthority'
import { declinedPickQuestion } from '@shared/lib/declinedPicks'
import { sortByName } from '@shared/lib/sortByName'
import { poolLabel as poolLabelOf } from '@shared/lib/poolLabel'
import { PLAYER_SEARCH_THRESHOLD, filterPlayersBySearch } from '@shared/lib/playerSearch'
import { computeBrulage, isPlayerEligibleForTeam } from '@shared/lib/brulage'
import { pointsFor } from '@shared/lib/phasePoints'
import { unlicensedIds } from '@shared/lib/seasonLicences'
import { categoryFromIndex, seasonCategoryIndex } from '@shared/lib/seasonCategories'
import { teamEligibility } from '@shared/lib/competitionEligibility'
import type { AvailabilityStatus, Game, MatchDay, Player, Team } from '@shared/types'
import type { MatchDayGroup } from '@/utils/matchdays'
import { fonts } from '@/constants/typography'
import { federationOfTeam, licenceOf } from '@shared/lib/licences'
import { FFTT_FEDERATION_ID, federationOfPhase } from '@shared/lib/federations'
import { activeSeasonId } from '@shared/lib/season'
import { viewerIn } from '@shared/lib/adminScope'

// ---------------------------------------------------------------------------
// Match card — consistent with the Accueil next-match header
// ---------------------------------------------------------------------------
function MatchCard({
  game, team, teamName, label, mine, divisionLabel, poolLabel, playersPerGame,
  matchDayNumber, matchDayDate, time, confirmed, opponentName, isHome, selectedCount, availableCount, clubOpponent, onPress,
}: {
  game: Game
  team: Team; teamName: string; label?: string; mine?: boolean
  divisionLabel?: string; poolLabel?: string; playersPerGame: number
  matchDayNumber: number; matchDayDate: string
  /** The receiving club's time — absent when its playing day is unknown (#287). */
  time?: string
  confirmed: boolean
  opponentName: string; isHome: boolean
  selectedCount: number; availableCount: number | null
  /** The other side, when it is the club's too (#886), with its own line-up count. */
  clubOpponent?: { team: Team; selectedCount: number }
  onPress: () => void
}) {
  // One line per side of ours, in the title's order; each names its team only
  // when there are two to tell apart.
  const own = { team, selectedCount, availableCount }
  const other = clubOpponent && { ...clubOpponent, availableCount: null }
  const sides = !other ? [own] : isHome ? [own, other] : [other, own]
  // Once the match is played, its result says what the availabilities and the
  // line-up no longer need to (#801).
  const played = matchDayDate <= todayIso()
  return (
    <TouchableOpacity style={[mc.card, mine && mc.cardMine]} onPress={onPress} activeOpacity={0.7}>
      <View style={mc.body}>
        <MatchHeader
          matchDayNumber={matchDayNumber}
          divisionLabel={divisionLabel}
          poolLabel={poolLabel}
          teamColor={team.color}
          teamNumber={team.number}
          clubOpponent={clubOpponent?.team}
          isHome={isHome}
          teamName={teamName}
          opponentName={opponentName}
          matchDayDate={matchDayDate}
          time={time}
          confirmed={confirmed}
          label={label}
          labelMine={!!mine && label === 'Mon équipe'}
          result={<GameResult game={game} teamId={team.id} date={matchDayDate} />}
        />
        {!played && sides.map((side) => {
          const short = side.selectedCount < playersPerGame
            || (side.availableCount !== null && side.availableCount < playersPerGame)
          return (
            <Text key={side.team.id} style={[mc.status, short && mc.statusWarn]}>
              {clubOpponent ? `Équipe ${side.team.number} : ` : ''}
              {side.availableCount !== null ? `${side.availableCount} dispo · ` : ''}Compo {side.selectedCount}/{playersPerGame}
            </Text>
          )
        })}
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  )
}

const mc = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.card, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 14,
  },
  cardMine: { borderWidth: 2, borderColor: colors.accent },
  body: { flex: 1, gap: 8 },
  status: { fontSize: 13, color: colors.textSecondary },
  statusWarn: { color: colors.warning, fontFamily: fonts.semiBold },
})

/** «sam. 17 janv.» — the slot's own date, once the receiving club has set one. */
function shortDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------
export default function JourneesScreen() {
  const { user } = useAuth()
  const {
    clubs, seasons, federations = [], teams, players, matchDays, games, phases, divisions, groups,
    gameAvailabilities, gameSelections, playerPhasePoints, playerSeasonLicences,
    playerSeasonCategories, competitions, competitionGroups, memberGroups,
    setAvailability, clearAvailability, setGameSelection, refreshing, refresh,
  } = useAppData()

  // Members the federation has not listed a licence for this season (#488).
  // The matrix is where a captain reads his squad, so the fact rides with the
  // name here as it does on a match's own screen.
  const unlicensed = useMemo(
    () => unlicensedIds(
      playerSeasonLicences,
      activeSeasonId(seasons),
      players.filter((p) => p.clubId === user?.clubId),
      // Each row then says it only under an FFTT team.
      FFTT_FEDERATION_ID,
    ),
    [playerSeasonLicences, seasons, players, user?.clubId],
  )
  const router = useRouter()
  const openTeam = useOpenTeam()

  const myClubId = user?.clubId
  const myPlayerId = user?.isPlayer ? user.id : undefined

  // Opened on one journée (#608): the accueil's « Prochaines journées » pushes
  // this screen with the round it names. Read once, as the starting point —
  // the switchers are the member's from then on.
  const opened = useLocalSearchParams<{ phase?: string; journee?: string }>()
  // The federation first, then its phases (#645) — the phase a link names
  // opens on its own federation. Ordered for the < > switcher, active first.
  const myClub = clubs.find((c) => c.id === user?.clubId)
  const openedPhase = opened.phase ? phases.find((p) => p.id === opened.phase) : undefined
  const [chosenFederation, setChosenFederation] = useFederationInUse(openedPhase && federationOfPhase(openedPhase))
  const ownFederationIds = useOwnFederations(myClub)
  // A link may open the club's other federation: it is then offered, with the way back.
  const own = ownFederationIds && openedPhase ? [...ownFederationIds, federationOfPhase(openedPhase)] : ownFederationIds
  const scope = phaseScope({
    federations, phases, club: user?.role === 'general_admin' ? undefined : myClub, own, chosen: chosenFederation,
  })
  // An administrator of the club's other federation is a member here (#877).
  const viewer = user && viewerIn(user, scope.federationId)
  const orderedPhases = scope.phases
  const [phase, setPhaseId] = usePhaseInUse(scope, openedPhase?.id)
  const phaseIndex = orderedPhases.findIndex((p) => p.id === phase?.id)

  const clubTeams = useMemo(
    () => (phase ? teams.filter((t) => t.clubId === myClubId && t.phaseId === phase.id) : []),
    [phase, teams, myClubId],
  )
  // The federation decides the brûlage rule — the AGR's counts the season (#651).
  const brulageCtx = useMemo(
    () => ({ teams, phases, divisions: divisions ?? [], competitions: competitions ?? [] }),
    [teams, phases, divisions, competitions],
  )

  // --- Competition eligibility (#498) ----------------------------------------
  //
  // The app fields people too, so it asks the same question the web does: a
  // licensee the club has excluded from a championship is not offered for a
  // team that plays it. Same rule, same module — the verdict must not depend on
  // which screen you happen to be holding.
  //
  // A category is a fact about a season, and the season being played is the one
  // that decides (#482).
  const eligibilitySeasonId = activeSeasonId(seasons)
  const categoryIndex = useMemo(
    () => seasonCategoryIndex(playerSeasonCategories),
    [playerSeasonCategories],
  )
  // The competition, and the club's group for it when it set one (#604).
  const eligibility = useMemo(
    () => teamEligibility(clubTeams, { divisions, competitions, competitionGroups, memberGroups }),
    [clubTeams, divisions, competitions, competitionGroups, memberGroups],
  )
  /** A licensee as the rule reads them — the category resolved for the season.
   *  Memoised because `otherPlayers` depends on it: rebuilt every render, it
   *  would make that memo run every render too. */
  const asEligible = useCallback(
    (playerId: string) => ({
      id: playerId,
      category: categoryFromIndex(categoryIndex, eligibilitySeasonId, playerId),
    }),
    [categoryIndex, eligibilitySeasonId],
  )

  // Scoped to the club's teams and their games' own dates: the switcher's
  // subtitle has to describe the cards below it, not every poule of the phase
  // (#450).
  const matchDayGroups = useMemo(
    () =>
      phase
        ? getPhaseMatchDays(phase.id, matchDays, groups, divisions, {
            games,
            teamIds: clubTeams.map((t) => t.id),
          })
        : [],
    [phase, matchDays, groups, divisions, games, clubTeams],
  )

  const [mdNumber, setMdNumber] = useState<number | null>(
    opened.journee && Number.isFinite(Number(opened.journee)) ? Number(opened.journee) : null,
  )
  // The tab stays mounted while another screen changes the phase (#852): a
  // journée number of the one left is not this one's.
  const [numberedIn, setNumberedIn] = useState(phase?.id)
  if (numberedIn !== phase?.id) {
    setNumberedIn(phase?.id)
    if (numberedIn) setMdNumber(null)
  }
  // Default (and re-default on phase change) to the active match-day.
  const effectiveMdNumber = mdNumber ?? activeMatchDayNumber(matchDayGroups)
  const mdIndex = matchDayGroups.findIndex((g) => g.number === effectiveMdNumber)
  const mdGroup = matchDayGroups[mdIndex]

  // « Partager la journée » (#783), for every member: an icon on the phone's
  // journée card, on the journée it shares; on a tablet, whose matrix shows
  // several journées and selects none, a button at the end of the season row,
  // opening on the active journée. The phase on screen, so the federation on
  // screen (#645).
  const [sharingRound, setSharingRound] = useState(false)
  const shareJournee = effectiveMdNumber ?? matchDayGroups[0]?.number ?? null
  const canShareRound = !!myClubId && !!phase && clubTeams.length > 0 && shareJournee !== null
  const shareButton = canShareRound ? (
    <TouchableOpacity
      testID="share-round-button"
      style={styles.shareBtn}
      onPress={() => setSharingRound(true)}
      accessibilityRole="button"
      accessibilityLabel="Partager la journée"
    >
      <Ionicons name="share-outline" size={18} color={colors.textSecondary} />
      <Text style={styles.shareTxt}>Partager la journée</Text>
    </TouchableOpacity>
  ) : null
  const shareSheet =
    sharingRound && myClubId && phase && shareJournee !== null ? (
      <ShareRoundSheet
        clubId={myClubId}
        phaseId={phase.id}
        numbers={matchDayGroups.map((g) => g.number)}
        initialNumber={shareJournee}
        onClose={() => setSharingRound(false)}
      />
    ) : null

  // « Classement » (#806): the standings of each FFTT poule the club plays in
  // the phase on screen — the web's Journées dialog. Standings are a phase's,
  // not a journée's, so on a phone the icon sits on the season switcher; on a
  // tablet, a labelled button in the season row beside « Partager ».
  const [standingsOpen, setStandingsOpen] = useState(false)
  const standingTeams = useMemo(
    () => teamsWithStandings(clubTeams, { groups, divisions, competitions }),
    [clubTeams, groups, divisions, competitions],
  )
  const standingsButton = standingTeams.length > 0 ? (
    <TouchableOpacity
      testID="standings-button"
      style={styles.shareBtn}
      onPress={() => setStandingsOpen(true)}
      accessibilityRole="button"
      accessibilityLabel="Classement"
    >
      <Ionicons name="trophy-outline" size={18} color={colors.textSecondary} />
      <Text style={styles.shareTxt}>Classement</Text>
    </TouchableOpacity>
  ) : null
  const standingsSheet = standingsOpen && phase ? (
    <PoolStandingsSheet
      teams={standingTeams}
      context={`Saison ${phase.displayName}`}
      onClose={() => setStandingsOpen(false)}
    />
  ) : null

  function selectPhase(next: number) {
    const p = orderedPhases[next]
    if (!p) return
    setPhaseId(p.id) // the journée follows, on the new phase's active one
  }

  // Division / playersPerGame helpers
  const divLabel = (team: Team) => {
    const g = groups.find((x) => x.id === team.groupId)
    return g ? divisions.find((d) => d.id === g.divisionId)?.displayName : undefined
  }
  const perGame = (team: Team) => {
    const g = groups.find((x) => x.id === team.groupId)
    return (g ? divisions.find((d) => d.id === g.divisionId)?.playersPerGame : undefined) ?? 4
  }

  // Club teams + their games for the selected match-day.
  const clubGames = useMemo(() => {
    if (!phase || !mdGroup) return [] as { team: Team; game: Game }[]
    const roundMdIds = new Set(mdGroup.matchDays.map((m) => m.id))
    const result: { team: Team; game: Game }[] = []
    for (const team of clubTeams) {
      const game = games.find(
        (g) => roundMdIds.has(g.matchDayId) && (g.homeTeamId === team.id || g.awayTeamId === team.id),
      )
      if (game) result.push({ team, game })
    }
    return result.sort((a, b) => a.team.number - b.team.number)
  }, [phase, mdGroup, clubTeams, games])

  // Which teams am I playing for this match-day (roster team + any that borrowed me)?
  const mineLabel = useMemo(() => {
    const map = new Map<string, string>()
    if (!myPlayerId) return map
    for (const { team, game } of clubGames) {
      if (team.playerIds.includes(myPlayerId)) map.set(team.id, 'Mon équipe')
      else {
        const sel = gameSelections.find((s) => s.teamId === team.id && s.gameId === game.id)
        if (sel?.playerIds.includes(myPlayerId)) map.set(team.id, 'Renfort')
      }
    }
    return map
  }, [clubGames, gameSelections, myPlayerId])

  // One card per match: two of the club's teams meeting each other is one
  // match, not two (#886). It is the viewer's own side's card, else the first
  // team's — which is also the side a tap opens.
  const sideRank = (t: Team) => (mineLabel.get(t.id) === 'Mon équipe' ? 0 : mineLabel.has(t.id) ? 1 : 2)
  const cards = clubGames.flatMap(({ team, game }) => {
    const sides = clubGames.filter((cg) => cg.game.id === game.id).map((cg) => cg.team)
      .sort((a, b) => sideRank(a) - sideRank(b))
    return sides[0].id === team.id ? [{ team, game, other: sides[1] as Team | undefined }] : []
  })
  const mine = cards.filter((c) => mineLabel.has(c.team.id))
  const others = cards.filter((c) => !mineLabel.has(c.team.id))

  // -------------------------------------------------------------------------
  // La matrice, au-dessus du seuil tablette (#468)
  //
  // The phone shows one journée at a time; a slab shows two or three at once,
  // per team, which is the whole point — «qui est dispo sur les prochaines
  // journées» is a question the stepper cannot answer.
  // -------------------------------------------------------------------------
  const { isTablet } = useLayout()
  // Measured, not derived: #446 learned that the formula and the real column
  // stop agreeing the moment either end moves — an inset, a cap, a padding.
  const [paneWidth, setPaneWidth] = useState<number | null>(null)
  const [dayOffset, setDayOffset] = useState<number | null>(null)
  const [otherQuery, setOtherQuery] = useState('')
  const [editing, setEditing] = useState<{ player: Player; team: Team; game: Game; day: MatrixDay } | null>(null)
  const [composing, setComposing] = useState<{ player: Player; day: MatrixDay; group: MatchDayGroup } | null>(null)
  const [quickViewId, setQuickViewId] = useState<string | null>(null)

  const dayCount = visibleMatchDayCount(paneWidth ?? 0)
  const maxOffset = Math.max(0, matchDayGroups.length - dayCount)
  // Opens on [précédente, courante, suivante], like the web — the active
  // journée in the middle rather than the season's first at the left.
  const smartOffset = Math.min(Math.max(0, mdIndex - 1), maxOffset)
  const offset = Math.min(dayOffset ?? smartOffset, maxOffset)
  const visibleGroups = matchDayGroups.slice(offset, offset + dayCount)
  const columns = matrixColumns(paneWidth ?? 0, dayCount)

  /** This team's fixture for a journée — absent when it sits the round out. */
  const teamGame = (team: Team, mds: MatchDay[]): { matchDay?: MatchDay; game?: Game } => {
    for (const md of mds) {
      const game = games.find(
        (g) => g.matchDayId === md.id && (g.homeTeamId === team.id || g.awayTeamId === team.id),
      )
      if (game) return { matchDay: md, game }
    }
    return { matchDay: mds.find((m) => m.groupId === team.groupId) }
  }

  /** Every fixture this team has in the phase — the denominator of the counts. */
  const teamGames = (team: Team): Game[] => {
    const ids = new Set(
      matchDayGroups.flatMap((g) => g.matchDays).filter((m) => m.groupId === team.groupId).map((m) => m.id),
    )
    return games.filter(
      (g) => ids.has(g.matchDayId) && (g.homeTeamId === team.id || g.awayTeamId === team.id),
    )
  }

  function matrixDays(team: Team): MatrixDay[] {
    const required = perGame(team)
    return visibleGroups.map((group) => {
      const { matchDay, game } = teamGame(team, group.matchDays)
      const homeTeam = game ? teams.find((t) => t.id === game.homeTeamId) : undefined
      const isHome = !!game && game.homeTeamId === team.id
      const opp = game ? teams.find((t) => t.id === (isHome ? game.awayTeamId : game.homeTeamId)) : undefined
      const time = game && matchDay ? gameTime(game, matchDay, homeTeam) : ''
      const confirmed = !!game && !!matchDay && isSlotConfirmed(game, matchDay, homeTeam)
      const date = game && matchDay ? gameDate(game, matchDay) : matchDay?.date
      return {
        number: group.number,
        matchDay,
        game,
        dateLabel: confirmed && date
          ? `${shortDate(date)}${time ? ` · ${time}` : ''}`
          : formatMatchDayRange(group.startDate, group.endDate),
        unconfirmed: !!game && !confirmed,
        isHome,
        opponentName: opp ? getTeamName(opp, clubs) : '?',
        // Résumé (#580). The two counts are read from different places on
        // purpose, as the web's footer reads them: availability over the
        // *roster*, because that is who was asked, and the line-up over
        // `selectionOf`, because that is who is fielded — which can include a
        // player from «Autres joueurs du club», listed in no roster and in no
        // row of this section. Counting the section's own rows would report
        // 4/4 on the very compo that has five names in it.
        totals: game
          ? {
              available: team.playerIds.filter(
                (pid) => availabilityOf(pid, game.id) === 'available',
              ).length,
              selected: selectionOf(team.id, game.id).length,
              required,
            }
          : undefined,
      }
    })
  }

  function matrixRows(team: Team, days: MatrixDay[]): MatrixRow[] {
    const roster = sortByName(
      team.playerIds
        .map((pid) => players.find((p) => p.id === pid))
        .filter((p): p is Player => !!p),
    )
    const fixtures = teamGames(team)
    const clubTeamsInPhase = clubTeams
    // The team's federation decides which licence the row prints (#644).
    const federationId = federationOfTeam(team, divisions, competitions)
    return roster.map((player) => {
      const brulageInfo = computeBrulage(player.id, clubTeamsInPhase, matchDays, games, gameSelections, null, brulageCtx)
      const burnedInto = brulageInfo.burnedIntoTeamId
        ? teams.find((t) => t.id === brulageInfo.burnedIntoTeamId)
        : undefined
      return {
        player,
        isCaptain: team.captainId === player.id,
        licence: licenceOf(player, federationId),
        unlicensed: unlicensed.has(player.id) && federationId === FFTT_FEDERATION_ID,
        points: pointsFor(playerPhasePoints, team.phaseId, player.id) || undefined,
        availableCount: fixtures.filter(
          (g) => availabilityOf(player.id, g.id) === 'available',
        ).length,
        playedCount: fixtures.filter((g) => selectionOf(team.id, g.id).includes(player.id)).length,
        totalGames: fixtures.length,
        brulage: burnedInto ? { teamNumber: burnedInto.number, color: burnedInto.color } : undefined,
        cells: days.map((day, i) => ({
          status: day.game ? availabilityOf(player.id, day.game.id) : undefined,
          canEdit: !!viewer && mayAnswerFor(viewer, team, player),
          selectedTeam: selectedTeamFor(player.id, i),
          // The line-up rule, not the availability one. `mayManageTeam` is what
          // the match screen asks before it lets anybody compose, and asking a
          // different question here would make the same action mean two things.
          canCompose: !!viewer && mayManageTeam(viewer, team) && !pickLocked(player.id, visibleGroups[i]),
        })),
      }
    })
  }

  /**
   * «Autres joueurs du club» (#476) — the club's active players who are in no
   * roster of the phase. The web's last section, and the only place either app
   * lets you field one of them without knowing their name in advance.
   */
  const otherPlayers = useMemo(() => {
    if (!myClubId) return [] as Player[]
    const inRoster = new Set(clubTeams.flatMap((t) => t.playerIds ?? []))
    // Already named on a line-up of the phase: such a player stays listed even
    // when no competition admits them any more, because this section is the
    // only place either app lets you take them back out (#498).
    const teamIds = new Set(clubTeams.map((t) => t.id))
    const alreadyPicked = new Set(
      gameSelections.filter((sel) => teamIds.has(sel.teamId)).flatMap((sel) => sel.playerIds),
    )
    return sortByName(
      players.filter(
        (p) => p.clubId === myClubId && p.status === 'active' && !inRoster.has(p.id)
          // Nobody the club could field: this section is nothing but the
          // "équipe retenue" picker, so a name no team may take is noise.
          && (alreadyPicked.has(p.id)
            || clubTeams.some((t) => eligibility.mayField(t.id, asEligible(p.id)))),
      ),
    )
  }, [players, myClubId, clubTeams, gameSelections, eligibility, asEligible])

  /** The club minus the rosters is the longest list here; filter it past ten. */
  const searchOtherPlayers = otherPlayers.length > PLAYER_SEARCH_THRESHOLD
  const shownOtherPlayers = searchOtherPlayers
    ? filterPlayersBySearch(otherPlayers, otherQuery)
    : otherPlayers

  /**
   * The journées, without a team's fixture behind them: these players have no
   * match of their own that round, only the club's.
   */
  function otherMatrixDays(): MatrixDay[] {
    return visibleGroups.map((group) => ({
      number: group.number,
      dateLabel: formatMatchDayRange(group.startDate, group.endDate),
      unconfirmed: false,
      isHome: false,
      opponentName: '',
    }))
  }

  function otherMatrixRows(days: MatrixDay[]): MatrixRow[] {
    // Whether the viewer may field anybody that round: the club's teams that
    // actually play it, and `mayManageTeam` over them — the web's
    // `ourClubTeamsThisDay.some(canEditGameSelection)`.
    const composable = visibleGroups.map((group) =>
      clubTeams.some((t) => {
        const { game } = teamGame(t, group.matchDays)
        return !!game && !!viewer && mayManageTeam(viewer, t) && !isLineupLocked(gameSelections, game.id, t.id)
      }),
    )
    // Nobody's team: the club's teams of this phase decide (#644).
    const federationId = federationOfTeam(clubTeams[0], divisions, competitions)
    return shownOtherPlayers.map((player) => {
      const brulageInfo = computeBrulage(player.id, clubTeams, matchDays, games, gameSelections, null, brulageCtx)
      const burnedInto = brulageInfo.burnedIntoTeamId
        ? teams.find((t) => t.id === brulageInfo.burnedIntoTeamId)
        : undefined
      return {
        player,
        isCaptain: false,
        licence: licenceOf(player, federationId),
        unlicensed: unlicensed.has(player.id) && federationId === FFTT_FEDERATION_ID,
        // Read on the phase, not on a team (#384): these players are in none,
        // and they have points all the same.
        points: phase ? pointsFor(playerPhasePoints, phase.id, player.id) || undefined : undefined,
        availableCount: 0,
        playedCount: 0,
        totalGames: 0,
        brulage: burnedInto ? { teamNumber: burnedInto.number, color: burnedInto.color } : undefined,
        cells: days.map((_, i) => ({
          status: undefined,
          canEdit: false,
          selectedTeam: selectedTeamFor(player.id, i),
          canCompose: (composable[i] ?? false) && !pickLocked(player.id, visibleGroups[i]),
        })),
      }
    })
  }

  const availabilityOf = (playerId: string, gameId: string): AvailabilityStatus | undefined =>
    gameAvailabilities.find((a) => a.playerId === playerId && a.gameId === gameId)?.status

  const selectionOf = (teamId: string, gameId: string): string[] =>
    gameSelections.find((sel) => sel.teamId === teamId && sel.gameId === gameId)?.playerIds ?? []

  /**
   * Whether an imported line-up names this player that journée (#866): the
   * sheet says where they played, so the picker has nothing left to change.
   */
  function pickLocked(playerId: string, group: MatchDayGroup | undefined): boolean {
    return !!group && clubTeams.some((t) => {
      const { game } = teamGame(t, group.matchDays)
      return !!game && isLineupLocked(gameSelections, game.id, t.id) && selectionOf(t.id, game.id).includes(playerId)
    })
  }

  /**
   * Which of the club's teams fielded this player that journée, if any — the
   * whole round, not this team's fixture: a player lent to another team is
   * exactly what the column is there to show.
   */
  function selectedTeamFor(playerId: string, groupIndex: number) {
    const group = visibleGroups[groupIndex]
    if (!group) return undefined
    for (const t of clubTeams) {
      const { game } = teamGame(t, group.matchDays)
      if (game && selectionOf(t.id, game.id).includes(playerId)) {
        return { number: t.number, color: t.color }
      }
    }
    return undefined
  }

  /**
   * Where this player may be fielded that journée: the club's teams that
   * actually play the round and that the brûlage rules still leave open — the
   * web's `orderedTeamOptionIds`, same helper. The team they are already in
   * stays listed whatever those rules now say, or there would be no undoing it.
   */
  function compositionOptions(group: MatchDayGroup, playerId: string): CompositionOption[] {
    const current = selectedTeamIdFor(playerId, group)
    return clubTeams
      .slice()
      .sort((a, b) => a.number - b.number)
      .flatMap((t) => {
        const { matchDay, game } = teamGame(t, group.matchDays)
        if (!game || !matchDay || isLineupLocked(gameSelections, game.id, t.id)) return []
        // `t.id === current` keeps whatever this round already holds on the
        // list, for the brûlage and the competition alike: a line-up made
        // before an exclusion stays undoable rather than becoming a dead end.
        const eligible =
          t.id === current ||
          (isPlayerEligibleForTeam(playerId, t, clubTeams, matchDays, games, gameSelections, matchDay.id, brulageCtx)
            && eligibility.mayField(t.id, asEligible(playerId)))
        if (!eligible) return []
        const isHome = game.homeTeamId === t.id
        const opp = teams.find((x) => x.id === (isHome ? game.awayTeamId : game.homeTeamId))
        return [{
          teamId: t.id,
          number: t.number,
          color: t.color,
          isHome,
          opponentName: opp ? getTeamName(opp, clubs) : '?',
        }]
      })
  }

  /** The club team this player is fielded in that journée, if any. */
  function selectedTeamIdFor(playerId: string, group: MatchDayGroup): string | undefined {
    for (const t of clubTeams) {
      const { game } = teamGame(t, group.matchDays)
      if (game && selectionOf(t.id, game.id).includes(playerId)) return t.id
    }
    return undefined
  }

  /**
   * Field this player in one of the club's teams for the round, or in none.
   *
   * A journée is one game per club team, so moving somebody means two writes at
   * most — out of the old line-up, into the new. The web batches every game of
   * the day; here only the lists that actually change are sent, which comes to
   * the same thing without a batch endpoint the app does not have.
   */
  async function compose(group: MatchDayGroup, playerId: string, targetTeamId: string | null) {
    setComposing(null)
    // Fielding somebody who answered « Non » for that game is allowed — they
    // may have confirmed some other way — but whoever composes is asked first,
    // and « Présence confirmée » turns the answer to « Oui » (#816). Either
    // answer, or dismissing the question, keeps the pick.
    const target = clubTeams.find((t) => t.id === targetTeamId)
    const targetGame = target ? teamGame(target, group.matchDays).game : undefined
    const player = players.find((p) => p.id === playerId)
    if (target && targetGame && player && viewer && playerId !== viewer.id
      && selectedTeamIdFor(playerId, group) !== target.id
      && availabilityOf(playerId, targetGame.id) === 'unavailable'
      && mayAnswerFor(viewer, target, player)) {
      const q = declinedPickQuestion(`${player.firstName} ${player.lastName}`)
      const confirmed = await new Promise<boolean>((resolve) => {
        Alert.alert(q.title, q.message, [
          { text: q.cancelLabel, style: 'cancel', onPress: () => resolve(false) },
          { text: q.confirmLabel, onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) })
      })
      if (confirmed) {
        await setAvailability(playerId, targetGame.id, 'available', answerOverride(viewer, target, player))
      }
    }
    await writeLineUps(group, playerId, targetTeamId)
  }

  async function writeLineUps(group: MatchDayGroup, playerId: string, targetTeamId: string | null) {
    // At the AGR a second line-up of the same journée may be allowed (art. 30,
    // #651) — made from the match's sheet; picking a team here keeps it, as on
    // the web. Choosing none still clears them all.
    const target = clubTeams.find((t) => t.id === targetTeamId)
    const roundCtx = { divisions: divisions ?? [], competitions: competitions ?? [] }
    for (const t of clubTeams) {
      const { game } = teamGame(t, group.matchDays)
      if (!game || isLineupLocked(gameSelections, game.id, t.id)) continue
      if (target && t.id !== target.id && mayPlayBothInRound(target, t, group.number, roundCtx)) continue
      const current = selectionOf(t.id, game.id)
      const next =
        t.id === targetTeamId
          ? (current.includes(playerId) ? current : [...current, playerId])
          : current.filter((id) => id !== playerId)
      if (next.length !== current.length) await setGameSelection(t.id, game.id, next)
    }
  }

  async function answer(status: AvailabilityStatus | null) {
    if (!editing || !viewer) return
    const { player, team, game } = editing
    setEditing(null)
    if (status === null) await clearAvailability(player.id, game.id)
    else await setAvailability(player.id, game.id, status, answerOverride(viewer, team, player))
  }

  function renderCard({ team, game, other }: { team: Team; game: Game; other?: Team }) {
    const md = matchDays.find((m) => m.id === game.matchDayId)
    if (!md) return null
    const isHome = game.homeTeamId === team.id
    const oppId = isHome ? game.awayTeamId : game.homeTeamId
    const opp = teams.find((t) => t.id === oppId)
    const isMine = mineLabel.has(team.id)
    const selectedCountOf = (t: Team) =>
      gameSelections.find((s) => s.teamId === t.id && s.gameId === game.id)?.playerIds.length ?? 0
    const availableCount = isMine
      ? team.playerIds.filter((pid) => gameAvailabilities.find((a) => a.playerId === pid && a.gameId === game.id)?.status === 'available').length
      : null
    return (
      <MatchCard
        key={game.id}
        game={game}
        team={team}
        teamName={getTeamName(team, clubs)}
        label={mineLabel.get(team.id)}
        mine={isMine}
        divisionLabel={divLabel(team)}
        poolLabel={poolLabelOf(team, groups)}
        playersPerGame={perGame(team)}
        matchDayNumber={md.number}
        matchDayDate={gameDate(game, md)}
        time={gameTime(game, md, teams.find((t) => t.id === game.homeTeamId)) || undefined}
        confirmed={isSlotConfirmed(game, md, teams.find((t) => t.id === game.homeTeamId))}
        opponentName={opp ? getTeamName(opp, clubs) : '?'}
        isHome={isHome}
        selectedCount={selectedCountOf(team)}
        availableCount={availableCount}
        clubOpponent={other && { team: other, selectedCount: selectedCountOf(other) }}
        // `from` names the axis the match screen pages along (#552): opened
        // from here, the neighbours are the club's other matches of this
        // journée.
        onPress={() =>
          router.push({
            pathname: '/match/[id]',
            params: { id: game.id, teamId: team.id, from: 'round' },
          })
        }
      />
    )
  }

  const federationSwitch = (
    <FederationSwitch options={scope.options} value={scope.federationId} onChange={setChosenFederation} />
  )
  const seasonSwitcher = (withStandings: boolean) => phase ? (
    <Switcher
      title={`Saison ${phase.displayName}`}
      onPrev={phaseIndex > 0 ? () => selectPhase(phaseIndex - 1) : undefined}
      onNext={phaseIndex < orderedPhases.length - 1 ? () => selectPhase(phaseIndex + 1) : undefined}
      titleAction={
        withStandings && standingTeams.length > 0
          ? { icon: 'trophy-outline', label: 'Classement', onPress: () => setStandingsOpen(true), testID: 'standings-button' }
          : undefined
      }
    />
  ) : null
  const phaseSwitcher = (
    <>
      {federationSwitch}
      {seasonSwitcher(true)}
    </>
  )

  const sheet = editing && (
    <AvailabilitySheet
      title={`${editing.player.firstName} ${editing.player.lastName}`}
      subtitle={`J${editing.day.number} · ${editing.day.dateLabel}`}
      value={availabilityOf(editing.player.id, editing.game.id)}
      onPick={(status) => answer(status)}
      onClear={() => answer(null)}
      onClose={() => setEditing(null)}
    />
  )

  const composeSheet = composing && (
    <CompositionSheet
      title={`${composing.player.firstName} ${composing.player.lastName}`}
      subtitle={`J${composing.day.number} · ${composing.day.dateLabel}`}
      options={compositionOptions(composing.group, composing.player.id)}
      value={selectedTeamIdFor(composing.player.id, composing.group)}
      onPick={(teamId) => compose(composing.group, composing.player.id, teamId)}
      onClose={() => setComposing(null)}
    />
  )

  /** L'aperçu d'un joueur, ouvert depuis son nom dans la grille (#581). */
  const quickView = quickViewId ? (
    <PlayerQuickView
      playerId={quickViewId}
      // The phase team whose roster holds them — «Autres joueurs du club» is
      // precisely nobody's, and the sheet says less for them.
      team={clubTeams.find((t) => t.playerIds.includes(quickViewId)) ?? null}
      phaseId={phase?.id}
      onClose={() => setQuickViewId(null)}
    />
  ) : null

  /** One pager for the screen: every section shows the same journées. */
  const pager =
    matchDayGroups.length > dayCount
      ? {
          label: `${offset + 1}–${Math.min(offset + dayCount, matchDayGroups.length)} / ${matchDayGroups.length}`,
          onPrev: offset > 0 ? () => setDayOffset(offset - 1) : undefined,
          onNext: offset < maxOffset ? () => setDayOffset(offset + 1) : undefined,
        }
      : undefined

  // ---- La matrice (#468) --------------------------------------------------
  if (isTablet) {
    return (
      <Screen>
        <ScrollView
          contentContainerStyle={styles.matrix}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        >
          {/* The grid measures this, so its width is the one the screen really
              gives it — rail, insets and padding already taken out. */}
          <View
            testID="matrix-column"
            style={styles.matrixColumn}
            onLayout={(e) => setPaneWidth(e.nativeEvent.layout.width)}
          >
            <View style={styles.header}>
            {federationSwitch}
            {/* The share button at the end of the season row, not a row of
                its own above the grids. */}
            <View style={styles.seasonRow}>
              <View style={styles.seasonSwitcher}>{seasonSwitcher(false)}</View>
              {standingsButton}
              {shareButton}
            </View>
            </View>

            {matchDayGroups.length === 0 && (
              <Text style={styles.empty}>Aucune journée pour cette phase.</Text>
            )}
            {matchDayGroups.length > 0 && clubTeams.length === 0 && (
              <Text style={styles.empty}>Aucune équipe pour cette phase.</Text>
            )}

            {paneWidth !== null &&
              clubTeams
                .slice()
                .sort((a, b) => a.number - b.number)
                .map((team) => {
                  const days = matrixDays(team)
                  return (
                    <MatchDayMatrix
                      key={team.id}
                      team={team}
                      title={getTeamName(team, clubs)}
                      divisionLabel={divLabel(team)}
                      poolLabel={poolLabelOf(team, groups)}
                      days={days}
                      rows={matrixRows(team, days)}
                      columns={columns}
                      pager={pager}
                      onEditAvailability={(playerId, game, dayIndex) => {
                        const player = players.find((p) => p.id === playerId)
                        const day = days[dayIndex]
                        if (player && day) setEditing({ player, team, game, day })
                      }}
                      onEditComposition={(playerId, dayIndex) => {
                        const player = players.find((p) => p.id === playerId)
                        const day = days[dayIndex]
                        const group = visibleGroups[dayIndex]
                        if (player && day && group) setComposing({ player, day, group })
                      }}
                      // La journée, pas seulement ce match : ce qu'on tient en
                      // cliquant une colonne, ce sont les rencontres du club ce
                      // jour-là (#585).
                      onOpenGame={(game) =>
                        router.push({
                          pathname: '/round',
                          params: { gameId: game.id, teamId: team.id },
                        })
                      }
                      onOpenPlayer={setQuickViewId}
                      onOpenTeam={() => openTeam(team.id)}
                    />
                  )
                })}

            {/* Les autres joueurs du club (#476) — last, after the rosters, as
                on the web: they belong to no team, so they follow all of them. */}
            {paneWidth !== null && otherPlayers.length > 0 && clubTeams.length > 0 &&
              matchDayGroups.length > 0 && (() => {
              const days = otherMatrixDays()
              return (
                <MatchDayMatrix
                  title="Autres joueurs du club"
                  subtitle="Joueurs non rattachés à une équipe ; uniquement la composition."
                  days={days}
                  rows={otherMatrixRows(days)}
                  columns={columns}
                  pager={pager}
                  search={
                    searchOtherPlayers
                      ? { value: otherQuery, onChange: setOtherQuery }
                      : undefined
                  }
                  onEditComposition={(playerId, dayIndex) => {
                    const player = players.find((p) => p.id === playerId)
                    const day = days[dayIndex]
                    const group = visibleGroups[dayIndex]
                    if (player && day && group) setComposing({ player, day, group })
                  }}
                  // No `onOpenTeam`: this section is the club's leftovers and
                  // has no fiche. The names still lead somewhere.
                  onOpenPlayer={setQuickViewId}
                />
              )
            })()}
          </View>
        </ScrollView>
        {sheet}
        {composeSheet}
        {quickView}
        {shareSheet}
        {standingsSheet}
      </Screen>
    )
  }

  // ---- Un téléphone : une journée, en cartes ------------------------------
  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[styles.scroll, contentWidth()]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {phaseSwitcher}

        {mdGroup ? (
          <Switcher
            large
            title={`Journée ${mdGroup.number}`}
            subtitle={formatMatchDayRange(mdGroup.startDate, mdGroup.endDate)}
            onPrev={mdIndex > 0 ? () => setMdNumber(matchDayGroups[mdIndex - 1].number) : undefined}
            onNext={mdIndex < matchDayGroups.length - 1 ? () => setMdNumber(matchDayGroups[mdIndex + 1].number) : undefined}
            titleAction={
              canShareRound && clubGames.length > 0
                ? {
                    icon: 'share-outline',
                    label: `Partager la journée ${mdGroup.number}`,
                    onPress: () => setSharingRound(true),
                    testID: 'share-round-button',
                  }
                : undefined
            }
          />
        ) : (
          <Text style={styles.empty}>Aucune journée pour cette phase.</Text>
        )}

        {mdGroup && clubGames.length === 0 && (
          <Text style={styles.empty}>Aucun match cette journée.</Text>
        )}

        {mine.map(renderCard)}
        {others.map(renderCard)}
      </ScrollView>
      {shareSheet}
      {standingsSheet}
    </Screen>
  )
}

const styles = StyleSheet.create({
  scroll: { padding: SCREEN_PADDING, gap: HEADER_GAP },
  // Accueil's margins, so the grid sits on the same rails as the rest of the
  // app — and no reading cap: the grid is the width, that is its whole point.
  matrix: { padding: SCREEN_PADDING },
  matrixColumn: { gap: 16 },
  header: { gap: HEADER_GAP },
  empty: { fontSize: 14, color: colors.textSecondary },
  shareBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
    paddingHorizontal: 14,
  },
  seasonRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  seasonSwitcher: { flex: 1 },
  shareTxt: { fontSize: 14, fontFamily: fonts.medium, color: colors.textPrimary },
})
