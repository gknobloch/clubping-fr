import { View, Text, ScrollView, StyleSheet, TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useNavigation, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { useMatchLookup } from '@/contexts/partialData'
import {
  getTeamName,
} from '@/utils/roles'
import { answerOverride, mayAnswerFor, mayManageTeam, maySwapGameSides } from '@shared/lib/teamAuthority'
import { LINEUP_LOCKED_NOTE, isLineupLocked } from '@shared/lib/importedResults'
import { declinedPicks, declinedPicksWarning } from '@shared/lib/declinedPicks'
import { colors } from '@/constants/colors'
import { Screen, contentWidth } from '@/components/Screen'
import { TWO_COLUMNS_MIN_WIDTH } from '@/constants/layout'
import { MatchHeader } from '@/components/MatchHeader'
import { GamePager } from '@/components/GamePager'
import { usePagerSwipe } from '@/components/Pager'
import { PlayerRow } from '@/components/PlayerRow'
import { unlicensedIds } from '@shared/lib/seasonLicences'
import { PlayerQuickView } from '@/components/PlayerQuickView'
import { CaptainSelectionSheet } from '@/components/CaptainSelectionSheet'
import { MatchSheet } from '@/components/MatchSheet'
import { ShareGameSheet } from '@/components/ShareGameSheet'
import { GameSlotSheet } from '@/components/GameSlotSheet'
import { GameResult } from '@/components/GameResult'
import { buildMatchEvent } from '@/utils/calendar'
import { openMatchInCalendar } from '@/utils/addToCalendar'
import { gameDate, gameTime, isSlotConfirmed, playersCommittedElsewhere } from '@/utils/matchdays'
import { gameAxisFromParam, gameNeighbours, type GameStep } from '@shared/lib/gameNeighbours'
import { poolBadge } from '@shared/lib/poolLabel'
import { sortByName } from '@shared/lib/sortByName'
import { getMatchVenue, getVenue, getVenueAddress } from '@shared/lib/venue'
import { pointsFor } from '@shared/lib/phasePoints'
import { todayIso } from '@/utils/weeks'
import type { Player } from '@shared/types'
import { fonts } from '@/constants/typography'
import { federationOfTeam, licenceOf } from '@shared/lib/licences'
import { affiliationNumberIn } from '@shared/lib/federations'
import { activeSeasonId } from '@shared/lib/season'
import { viewerInPhase } from '@shared/lib/adminScope'

// ---------------------------------------------------------------------------
// Match detail — one team's view of a game: availabilities (editable by the
// captain / club-admin for everyone, by a player for themselves) and the
// line-up. Opened from a Journées card; back returns there.
//
// It is also a stop on an axis rather than a leaf (#552): the neighbouring
// matches are a swipe or a chevron away, and which matches those are is said
// by the screen that opened this one — see `axis` below.
// ---------------------------------------------------------------------------
export function MatchDetail({
  gameId: id,
  teamId,
  from,
  embedded = false,
}: {
  gameId: string
  teamId: string
  /** L'axe d'où l'on vient (#552) — sans objet dans un volet, qui a sa liste. */
  from?: string
  /**
   * Rendu dans le volet droit de « Tous les matchs » (#585) plutôt que poussé.
   * Un volet ne nomme pas l'écran (il n'y en a pas à nommer) et ne feuillette
   * pas : le rail à côté *est* la liste des matchs, donc un second geste pour
   * la même chose mettrait deux sens sur un même balayage.
   */
  embedded?: boolean
}) {
  const navigation = useNavigation()
  const router = useRouter()
  const { user } = useAuth()
  const {
    clubs, seasons, teams, players, matchDays, games, phases, divisions, groups,
    gameAvailabilities, gameSelections, playerPhasePoints, playerSeasonLicences,
    playerSeasonCategories, competitions, competitionGroups, memberGroups,
    setAvailability, clearAvailability, setGameSelection,
  } = useAppData()

  const [showCompose, setShowCompose] = useState(false)
  const [showSheet, setShowSheet] = useState(false)
  // The match being moved (#861), not a flag: a sheet never follows a swipe.
  const [movingGameId, setMovingGameId] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const [quickViewPlayer, setQuickViewPlayer] = useState<Player | null>(null)
  // The width the screen is given — the window when pushed, the pane beside
  // « Tous les matchs » when embedded — measured rather than read off the
  // window, so both split only when two columns actually fit (#820).
  const [paneWidth, setPaneWidth] = useState(0)
  const twoColumns = paneWidth >= TWO_COLUMNS_MIN_WIDTH
  const game = games.find((g) => g.id === id)
  const looking = useMatchLookup(id, !!game)
  const team = teams.find((t) => t.id === teamId)
  const matchDay = game ? matchDays.find((md) => md.id === game.matchDayId) : undefined

  useEffect(() => {
    if (matchDay && !embedded) navigation.setOptions({ title: `Journée ${matchDay.number}` })
  }, [matchDay, navigation, embedded])

  const today = todayIso()
  const myPlayerId = user?.isPlayer ? user.id : undefined

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])

  const roster = useMemo(
    () => (team ? sortByName(team.playerIds.map((pid) => playerMap.get(pid)).filter(Boolean) as Player[]) : []),
    [team, playerMap],
  )
  const clubTeamsInPhase = useMemo(
    () => (team ? teams.filter((t) => t.clubId === team.clubId && t.phaseId === team.phaseId) : []),
    [teams, team],
  )
  const allClubPlayers = useMemo(
    () => (team ? players.filter((p) => p.clubId === team.clubId) : []),
    [players, team],
  )

  // --- Le match d'à côté (#552) --------------------------------------------
  //
  // Which matches border this one is not a property of the match: a club
  // officer arriving from the Journées means the club's other fixtures of that
  // round, everybody else means this team's own calendar. The screen that
  // opened this one says which, and anything unsaid — the accueil, Mes matchs,
  // a push notification — gets the team's phase, the one axis that is always
  // there. Resolved in `@shared/lib/gameNeighbours` because the tab bar reads
  // the same param to decide which section stays lit, and the two must agree.
  const axis = gameAxisFromParam(from)
  const neighbours = useMemo(
    () => gameNeighbours({ gameId: id, teamId }, axis, { teams, games, matchDays, phases, divisions }),
    [id, teamId, axis, teams, games, matchDays, phases, divisions],
  )

  // In place, never pushed: back has to return to the list this match came
  // from, not replay every match walked through on the way. The sheets are
  // closed first — they are about the match being left.
  const goTo = useCallback(
    (step?: GameStep) => {
      if (!step) return
      setShowCompose(false)
      setShowSheet(false)
      setQuickViewPlayer(null)
      router.setParams({ id: step.gameId, teamId: step.teamId, from: axis })
    },
    [router, axis],
  )

  const swipe = usePagerSwipe((direction) =>
    goTo(direction === 1 ? neighbours?.next : neighbours?.previous),
  )
  const pager = embedded ? null : neighbours

  // A swipe to the right is "previous match" here, and the stack's own
  // swipe-back answers the same gesture: it popped the screen back to the team
  // instead of stepping to the previous match. While there is somewhere to
  // step, the screen owns the gesture; the header's back chevron still leaves.
  const hasPager = !embedded && neighbours !== null
  useEffect(() => {
    if (embedded) return
    navigation.setOptions({ gestureEnabled: !hasPager, fullScreenGestureEnabled: !hasPager })
  }, [navigation, embedded, hasPager])

  if (!game || !team || !matchDay) {
    return (
      <Screen pane={embedded}>
        <Text style={styles.notFound}>{looking ? 'Chargement du match…' : 'Match introuvable.'}</Text>
      </Screen>
    )
  }

  const isHome = game.homeTeamId === team.id
  const oppTeamId = isHome ? game.awayTeamId : game.homeTeamId
  const oppTeam = teams.find((t) => t.id === oppTeamId)
  const opponentName = oppTeam ? getTeamName(oppTeam, clubs) : '?'

  const grp = groups.find((g) => g.id === team.groupId)
  const div = grp ? divisions.find((d) => d.id === grp.divisionId) : undefined
  const playersPerGame = div?.playersPerGame ?? 4

  const homeTeam = teams.find((t) => t.id === game.homeTeamId)
  // The hall and its address, tappable into the maps app (#611); the calendar
  // event gets the same address (#416).
  const venue = getMatchVenue(homeTeam, clubs)

  const teamName = getTeamName(team, clubs)
  const matchup = isHome ? `${teamName} – ${opponentName}` : `${opponentName} – ${teamName}`

  const heldLineup = gameSelections.find((s) => s.teamId === team.id && s.gameId === game.id)
  const selection = heldLineup?.playerIds ?? []
  const selectedPlayers = selection.map((pid) => playerMap.get(pid)).filter(Boolean) as Player[]
  const rosterIds = new Set(roster.map((p) => p.id))
  // By name like the squad above: the line-up's own order is the match sheet's (#869).
  const borrowedSelected = sortByName(selectedPlayers.filter((p) => !rosterIds.has(p.id)))

  // Whose licence the federation has not listed this season (#488). Not a
  // filter: an unvalidated licence is usually a renewal in flight.
  // Not memoised: this sits past the screen's early returns, where a hook may
  // not go, and it is one pass over the club.
  // Said under an FFTT team only: the listing is the FFTT's.
  const unlicensed = unlicensedIds(
    playerSeasonLicences,
    activeSeasonId(seasons),
    allClubPlayers,
    federationOfTeam(team, divisions, competitions),
  )

  const pickedUnlicensed = allClubPlayers
    .filter((p) => selection.includes(p.id) && unlicensed.has(p.id))
    .map((p) => `${p.firstName} ${p.lastName}`)

  const committed = playersCommittedElsewhere(
    team.id, matchDay.number, clubTeamsInPhase, games, matchDays, gameSelections,
    // The AGR's art. 30 (#651).
    { divisions: divisions ?? [], competitions: competitions ?? [] },
  )

  // An administrator of the club's other side is a member here (#877).
  const viewer = user && viewerInPhase(user, team.phaseId, phases)
  const canManage = !!(viewer && mayManageTeam(viewer, team))
  // Corrected by hand until the published sheet is imported (#866).
  const lineupLocked = isLineupLocked(gameSelections, game.id, team.id)
  const canEditGame = !!(viewer && maySwapGameSides(viewer, homeTeam, teams.find((t) => t.id === game.awayTeamId)))
  const thisGameDate = gameDate(game, matchDay)
  // The receiving club's time (#287): the game's own, else the home team's
  // default, and none at all when that club's playing day is unknown.
  const thisGameTime = gameTime(game, matchDay, homeTeam)
  // Until that club's playing day is known, the date is the FFTT's guess (#429).
  const slotConfirmed = isSlotConfirmed(game, matchDay, homeTeam)
  const gameDatePast = thisGameDate < today
  const getAvail = (pid: string) =>
    gameAvailabilities.find((a) => a.playerId === pid && a.gameId === game.id)?.status

  // Picked, yet answered « Non » (#816): still allowed — they may have
  // confirmed some other way — but never a full line-up in silence. Whoever
  // may answer for them can turn it to « Oui »; not themselves, who just
  // answer on their own row.
  const declined = declinedPicks(selectedPlayers, (pid) => getAvail(pid))
  const mayConfirmPresence = (pid: string) => {
    const p = playerMap.get(pid)
    return !!viewer && !!p && pid !== viewer.id && mayAnswerFor(viewer, team, p) && !gameDatePast
  }
  const confirmPresence = (pids: string[]) => {
    for (const pid of pids) {
      const p = playerMap.get(pid)
      if (p) void setAvailability(pid, game.id, 'available', viewer ? answerOverride(viewer, team, p) : undefined)
    }
  }

  // Built out here rather than inside the handler: `game` and `matchDay` are
  // narrowed by the guard above, and that narrowing does not survive into a
  // nested function.
  const calendarEvent = buildMatchEvent({
    date: thisGameDate,
    time: thisGameTime,
    matchup,
    matchDayNumber: matchDay.number,
    divisionLabel: div?.displayName,
    playersPerGame,
    address: getVenueAddress(homeTeam, clubs),
    venueLabel: getVenue(homeTeam, clubs),
  })

  // The screen's blocks, laid out below in one column or two (#820).
  const summary = (
    <>
      {/* Summary */}
      <View style={styles.card}>
        <MatchHeader
          matchDayNumber={matchDay.number}
          divisionLabel={div?.displayName}
          poolLabel={poolBadge(team, groups, { divisions, competitions })}
          teamColor={team.color}
          teamNumber={team.number}
          isHome={isHome}
          teamName={teamName}
          opponentName={opponentName}
          matchDayDate={thisGameDate}
          time={thisGameTime || undefined}
          confirmed={slotConfirmed}
          venue={venue}
          onShare={() => setSharing(true)}
          // The result (#793, #801), under the title: read by all, entered
          // by either side's captain or club admin — keyed on the game, so
          // a sheet left open does not follow a swipe to the next match.
          result={<GameResult key={`result-${game.id}`} game={game} teamId={team.id} date={thisGameDate} large />}
        />
      </View>

      {/* Under the card, where the accueil's carousel puts its own dots —
          they belong to the header they page, not to the availabilities
          below. */}
      {pager && <GamePager neighbours={pager} />}
    </>
  )
  const lineupWarnings = (
    <>
      {/* The line-up as it stands, not only as it is being made (#488):
          nobody reopens the sheet to check, and this is the screen a captain
          lands on the morning of the match. */}
      {pickedUnlicensed.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.licenceWarning}>
            {pickedUnlicensed.length === 1
              ? `${pickedUnlicensed[0]} est aligné sans licence validée pour cette saison à la FFTT.`
              : `${pickedUnlicensed.length} joueurs alignés n’ont pas de licence validée pour cette saison à la FFTT : ${pickedUnlicensed.join(', ')}.`}
            {' '}Vérifiez avant la rencontre.
          </Text>
        </View>
      )}

      {/* #816 — a fact, not a form: whoever may answer for the player has
          the OUI of their row just below, which is the confirmation. */}
      {declined.length > 0 && (
        <View style={[styles.card, styles.declinedCard]} testID="match-declined">
          <Text style={styles.licenceWarning}>
            {declinedPicksWarning(declined.map((p) => `${p.firstName} ${p.lastName}`))}
          </Text>
        </View>
      )}

    </>
  )
  const availabilities = (
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Disponibilités</Text>
        {/* The line-up and the match sheet, above the answers they come from
            (#868). An imported line-up is the federation's (#866): the button
            stays, locked, for whoever would look for it. */}
        <View style={styles.actions}>
          {canManage && (
            <TouchableOpacity
              testID="match-compose"
              style={[styles.action, lineupLocked && styles.actionLocked]}
              onPress={() => setShowCompose(true)}
              disabled={lineupLocked}
              accessibilityRole="button"
              accessibilityState={{ disabled: lineupLocked }}
              accessibilityLabel={lineupLocked
                ? LINEUP_LOCKED_NOTE
                : `Composer l'équipe, ${selection.length} sur ${playersPerGame}`}
            >
              <Ionicons
                name={lineupLocked ? 'lock-closed-outline' : 'people-outline'}
                size={16}
                color={colors.textSecondary}
              />
              <Text style={[styles.actionTxt, lineupLocked && styles.actionTxtLocked]}>Composer</Text>
              <Text style={[styles.composeCount, {
                color: lineupLocked ? colors.textSecondary
                  : selection.length >= playersPerGame && declined.length === 0 ? colors.success : colors.warning,
              }]}>
                {selection.length}/{playersPerGame}
              </Text>
            </TouchableOpacity>
          )}
          {/* Read-only, for everyone — the whole row for who composes nothing. */}
          <TouchableOpacity
            testID="match-sheet-open"
            style={styles.action}
            onPress={() => setShowSheet(true)}
            accessibilityRole="button"
            accessibilityLabel="Feuille de match"
          >
            <Ionicons name="document-text-outline" size={16} color={colors.textSecondary} />
            <Text style={styles.actionTxt}>Feuille</Text>
          </TouchableOpacity>
        </View>
        {roster.map((p) => {
          const lockedTeam = !selection.includes(p.id) ? committed.get(p.id) : undefined
          if (lockedTeam !== undefined) {
            return (
              <PlayerRow
                key={p.id}
                player={p}
                availability={undefined}
                selected={false}
                isMe={p.id === myPlayerId}
                canEdit={false}
                gameDatePast={gameDatePast}
                lockedReason={`Joue en Équipe ${lockedTeam}`}
                unlicensed={unlicensed.has(p.id)}
                onPickAvailability={() => {}}
                onClear={() => {}}
                onPressName={() => setQuickViewPlayer(p)}
              />
            )
          }
          // `canManage` is the line-up rule; answering has its own, which
          // stops one step short of a general administrator (#462).
          const canEdit = !!viewer && mayAnswerFor(viewer, team, p) && !gameDatePast
          return (
            <PlayerRow
              key={p.id}
              player={p}
              availability={getAvail(p.id)}
              selected={selection.includes(p.id)}
              isMe={p.id === myPlayerId}
              canEdit={canEdit}
              unlicensed={unlicensed.has(p.id)}
              gameDatePast={gameDatePast}
              onPickAvailability={(status) =>
                setAvailability(
                  p.id,
                  game.id,
                  status,
                  viewer ? answerOverride(viewer, team, p) : undefined,
                )
              }
              onClear={() => clearAvailability(p.id, game.id)}
              onPressName={() => setQuickViewPlayer(p)}
            />
          )
        })}
        {borrowedSelected.map((p) => (
          <PlayerRow
            key={p.id}
            player={p}
            availability={undefined}
            selected
            isMe={p.id === myPlayerId}
            canEdit={false}
            gameDatePast={gameDatePast}
            borrowed
            onPickAvailability={() => {}}
            onClear={() => {}}
            onPressName={() => setQuickViewPlayer(p)}
          />
        ))}
      </View>
  )
  const lineup = (
    <>
      {/* The match's date and time (#861) for whoever may move it, and which
          side receives, for either club */}
      {canEditGame && (
        <TouchableOpacity
          testID="match-edit-slot"
          style={styles.compose}
          onPress={() => setMovingGameId(game.id)}
          accessibilityRole="button"
        >
          <View style={styles.composeLeft}>
            <Ionicons name="create-outline" size={16} color={colors.textSecondary} />
            <Text style={styles.composeTxt}>Modifier le match</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
        </TouchableOpacity>
      )}

      {/* Jump to the team's full phase view (roster + all matches).
          Absent dans un volet : c'est l'écran où l'on se trouve déjà, et
          le rail à côté *est* cette liste (#585). */}
      {!embedded && (
        <TouchableOpacity
          testID="match-phase-games"
          style={styles.compose}
          onPress={() =>
            router.push({
              pathname: '/team/phase-games',
              params: { teamId: team.id },
            })
          }
        >
          <View style={styles.composeLeft}>
            <Ionicons name="calendar-outline" size={16} color={colors.textSecondary} />
            <Text style={styles.composeTxt}>Tous les matchs de l&apos;équipe</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
        </TouchableOpacity>
      )}
    </>
  )

  return (
    <Screen pane={embedded}>
      <View style={styles.pan} {...(embedded ? {} : swipe)}>
        {/* Keyed on the game so paging lands at the top of the next match rather
            than halfway down it, where the finger left this one. */}
        <ScrollView
          key={game.id}
          testID="match-scroll"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.scroll, contentWidth(twoColumns ? 2 : 1)]}
          onLayout={(e) => setPaneWidth(e.nativeEvent.layout.width)}
        >
          {twoColumns ? (
            // Two columns on a tablet (#820): the match and who answered on
            // the left, who played and the ways on to the right. One column
            // of 640 pt left half a landscape iPad empty, and a wider one
            // would only stretch each row — a name at one end, its answer at
            // the other.
            <View style={styles.columns} testID="match-columns">
              <View style={styles.column} testID="match-column-left">{summary}{availabilities}</View>
              <View style={styles.column} testID="match-column-right">{lineupWarnings}{lineup}</View>
            </View>
          ) : (
            <>{summary}{lineupWarnings}{availabilities}{lineup}</>
          )}
        </ScrollView>
      </View>

      {showCompose && !lineupLocked && (
        <CaptainSelectionSheet
          team={team}
          teamPlayers={roster}
          clubs={clubs}
          playersPerGame={playersPerGame}
          getAvailability={(pid) => getAvail(pid)}
          initialSelection={selection}
          selectionData={{
            matchDayId: game.matchDayId,
            allClubPlayers,
            clubTeams: clubTeamsInPhase,
            matchDays,
            games,
            gameSelections,
            playerSeasonLicences,
            seasonId: activeSeasonId(seasons),
            // What this team's competition admits (#498).
            divisions,
            competitions,
            competitionGroups,
            memberGroups,
            playerSeasonCategories,
            // The AGR's brûlage counts the season (#651).
            teams,
            phases,
          }}
          mayConfirmPresence={mayConfirmPresence}
          onConfirmPresence={confirmPresence}
          onSave={(ids) => setGameSelection(team.id, game.id, ids)}
          onClose={() => setShowCompose(false)}
        />
      )}

      {quickViewPlayer && (
        <PlayerQuickView
          playerId={quickViewPlayer.id}
          // Their own team, not the one whose screen this is: an opponent's
          // roster is read from here too, and «Équipe» must name theirs.
          team={
            clubTeamsInPhase.find((t) => t.playerIds.includes(quickViewPlayer.id)) ?? team
          }
          onClose={() => setQuickViewPlayer(null)}
        />
      )}

      {movingGameId === game.id && canEditGame && (
        <GameSlotSheet
          game={game}
          matchDay={matchDay}
          homeTeam={homeTeam}
          awayTeam={teams.find((t) => t.id === game.awayTeamId)}
          seasonId={phases.find((p) => p.id === team.phaseId)?.seasonId}
          matchup={matchup}
          onClose={() => setMovingGameId(null)}
        />
      )}

      {sharing && (
        <ShareGameSheet
          game={game}
          matchDay={matchDay}
          team={team}
          teams={teams}
          clubs={clubs}
          // No agenda gets the FFTT's guess (#429), nor a match already played.
          onAddToCalendar={slotConfirmed && !gameDatePast ? () => openMatchInCalendar(calendarEvent) : undefined}
          onClose={() => setSharing(false)}
        />
      )}

      {showSheet && (() => {
        const club = clubs.find((c) => c.id === team.clubId)
        const sheetPlayers = (selection
          .map((pid) => playerMap.get(pid))
          .filter(Boolean) as Player[])
          .map((p) => ({
            id: p.id,
            firstName: p.firstName,
            lastName: p.lastName,
            // The licence of the federation this match is played in (#644).
            license: licenceOf(p, federationOfTeam(team, divisions, competitions)),
            // A renfort brings their own points: they hang off the phase, not
            // off whichever team fields them (#384).
            points: pointsFor(playerPhasePoints, team.phaseId, p.id),
          }))
        return (
          <MatchSheet
            matchup={matchup}
            clubName={club?.displayName ?? ''}
            affiliationNumber={affiliationNumberIn(club, federationOfTeam(team, divisions, competitions))}
            players={sheetPlayers}
            side={heldLineup?.sheetSide ?? (isHome ? 'home' : 'away')}
            locked={lineupLocked}
            onChange={canManage ? (ids, side) => void setGameSelection(team.id, game.id, ids, false, side) : undefined}
            federationId={federationOfTeam(team, divisions, competitions)}
            onClose={() => setShowSheet(false)}
          />
        )
      })()}
    </Screen>
  )
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 12 },
  // Holds the swipe for the whole screen, scroller included — the gesture is
  // only claimed once it is clearly sideways (see usePagerSwipe).
  pan: { flex: 1 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 16 },
  column: { flex: 1, minWidth: 0, gap: 12 },
  licenceWarning: { fontSize: 13, color: '#92400E' },
  declinedCard: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A', gap: 6 },
  notFound: { padding: 24, color: colors.textSecondary, textAlign: 'center' },

  card: {
    backgroundColor: colors.card, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 14, gap: 8,
  },
  sectionTitle: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2,
  },

  compose: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: 12, padding: 14,
  },
  composeLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  composeTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  composeCount: { fontSize: 14, fontFamily: fonts.bold },

  actions: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  action: {
    flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingHorizontal: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 10,
  },
  actionLocked: { backgroundColor: colors.bg },
  actionTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  actionTxtLocked: { color: colors.textSecondary },
})
