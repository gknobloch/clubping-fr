import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  RefreshControl,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useMemo, useState, type ReactNode } from 'react'
import { useRouter } from 'expo-router'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { getTeamName } from '@/utils/roles'
import { isLineupLocked } from '@shared/lib/importedResults'
import { answerOverride, mayAnswerFor, mayManageTeam } from '@shared/lib/teamAuthority'
import { colors } from '@/constants/colors'
import { useLayout } from '@/constants/layout'
import { Screen, contentWidth } from '@/components/Screen'
import { PlayerIdentityCard } from '@/components/PlayerIdentityCard'
import { CARD_SPLIT_MIN_WIDTH, NextMatchCard } from '@/components/NextMatchCard'
import { CaptainSelectionSheet } from '@/components/CaptainSelectionSheet'
import { ShareGameSheet } from '@/components/ShareGameSheet'
import { PlayerQuickView } from '@/components/PlayerQuickView'
import { NextTrainingSection } from '@/components/NextTrainingSection'
import { sortByName } from '@shared/lib/sortByName'
import { poolBadge } from '@shared/lib/poolLabel'
import { buildMatchEvent, type MatchEvent } from '@/utils/calendar'
import { openMatchInCalendar } from '@/utils/addToCalendar'
import { getMatchVenue, getVenue, getVenueAddress, type MatchVenue } from '@shared/lib/venue'
import {
  formatRoundDates, gameDate, gameTime, isSlotConfirmed, upcomingRounds, upcomingTeamGames,
} from '@/utils/matchdays'
import { todayIso } from '@/utils/weeks'
import type { AvailabilityStatus, Game, MatchDay, Player, Team } from '@shared/types'
import { fonts } from '@/constants/typography'
import { activeSeasonId } from '@shared/lib/season'
import { activeTeamOf, NO_TEAM_BODY, NO_TEAM_TITLE } from '@shared/lib/activeTeam'
import { clubTrainings } from '@shared/lib/trainings'
import { availabilityToGiveLabel } from '@shared/lib/accueilTodos'
import { viewerInPhase } from '@shared/lib/adminScope'
import { AccueilTodoCard } from '@/components/AccueilTodoCard'

// ---------------------------------------------------------------------------
// Home screen — player dashboard
// ---------------------------------------------------------------------------
export default function HomeScreen() {
  const router = useRouter()
  const { user, displayName } = useAuth()
  const {
    clubs, seasons, teams, players, matchDays, games,
    phases, divisions, groups,
    gameAvailabilities, gameSelections, playerSeasonLicences,
    playerSeasonCategories, competitions, competitionGroups, memberGroups,
    setAvailability, clearAvailability, setGameSelection, trainings,
    refreshing, refresh,
  } = useAppData()

  const { width, contentMaxWidth, isTablet } = useLayout()

  const [composeGameId, setComposeGameId] = useState<string | null>(null)
  const [quickViewId, setQuickViewId] = useState<string | null>(null)
  // The match whose « Partager » menu is open (#747).
  const [shareGameId, setShareGameId] = useState<string | null>(null)
  const [matchPage, setMatchPage] = useState(0)

  const today = todayIso()

  const myPlayerId = user?.isPlayer ? user.id : undefined

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])

  // The card speaks in ids and the rule reads rows: a licensee's club is half
  // of `mayAnswerFor` (#569), so it has to be looked up before asking.
  const answerableBy = (team: Team, playerId: string) => {
    const player = playerMap.get(playerId)
    return !!user && !!player && mayAnswerFor(viewerInPhase(user, team.phaseId, phases), team, player)
  }
  const overrideFor = (team: Team, playerId: string) => {
    const player = playerMap.get(playerId)
    return user && player ? answerOverride(viewerInPhase(user, team.phaseId, phases), team, player) : undefined
  }
  const mdMap = useMemo(() => new Map(matchDays.map((md) => [md.id, md])), [matchDays])
  const divMap = useMemo(() => new Map(divisions.map((d) => [d.id, d])), [divisions])
  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  // Venue for a game = the home team's game-location address ("Label, City"),
  // falling back to the home club's city when there's no address. Shared with
  // the web, which prints the same label and hands the calendar the whole
  // address behind it (#426).
  const venueFor = (homeTeam: Team | undefined): string | undefined => getVenue(homeTeam, clubs)

  const activeSeason = seasons.find((s) => s.id === activeSeasonId(seasons))
  // In the active phase of any federation, not the FFTT's alone (#711).
  const myActiveTeam = useMemo(
    () => activeTeamOf(myPlayerId, teams, phases, games, mdMap, today),
    [myPlayerId, teams, phases, games, mdMap, today],
  )
  const activePhase = phases.find((p) => p.id === myActiveTeam?.phaseId)
  const isCaptain = !!(user && myActiveTeam && mayManageTeam(viewerInPhase(user, myActiveTeam.phaseId, phases), myActiveTeam))
  const isPlayer = !!myPlayerId && !!myActiveTeam

  // The match card runs the width of the content and splits inside itself
  // (#459), so the dashboard is one column again — a wide one. The generic
  // view takes the same width (#608): it used to keep a phone's column, which
  // was defensible while it was a short stack of cards, but the trainings now
  // sit two to a page below it, and the same block at two widths depending on
  // whether the member plays read as two different screens.
  const dashColumns = isTablet ? 2 : 1
  // The carousel pages by its own width, so the card and the scroller are the
  // same number by construction — `onMomentumScrollEnd` below divides the
  // offset by it to find the page, and a scroller wider than its cards would
  // put the dots on the wrong one. That number is the column it sits in, never
  // the window: `width - 32` was a 992pt letterbox on a slab.
  // Measured, not derived. The content column is capped and centred by
  // `contentWidth()`, and the safe-area insets come off it before that — deriving
  // the same number a second time from the window means two formulas that have
  // to agree, and they stopped agreeing the moment either end moved. The card
  // asks the column how wide it is, so it is exactly as wide as the identity
  // card above it and the counters below, at every size, by construction.
  //
  // The fallback covers the first frame, before the layout event lands.
  const [columnWidth, setColumnWidth] = useState(0)
  const cardWidth =
    columnWidth || Math.min(width, contentMaxWidth * dashColumns) - SCREEN_PADDING * 2
  // The card's own width decides whether it splits — not the window's, and not
  // the device's.
  const splitCard = cardWidth >= CARD_SPLIT_MIN_WIDTH

  function getTeamGames(teamId: string) {
    return games.filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId)
  }
  function getOpponentName(oppTeamId: string): string {
    const opp = teams.find((t) => t.id === oppTeamId)
    return opp ? getTeamName(opp, clubs) : '?'
  }
  function getDivisionLabel(team: Team): string | undefined {
    const grp = groupMap.get(team.groupId)
    return grp ? divMap.get(grp.divisionId)?.displayName : undefined
  }
  function getPoolLabel(team: Team): string | undefined {
    return poolBadge(team, groups, { divisions, competitions })
  }
  function getPlayersPerGame(team: Team): number {
    const grp = groupMap.get(team.groupId)
    return (grp ? divMap.get(grp.divisionId)?.playersPerGame : undefined) ?? 4
  }
  function getAvailability(playerId: string, gameId: string): AvailabilityStatus | undefined {
    return gameAvailabilities.find((a) => a.playerId === playerId && a.gameId === gameId)?.status
  }
  function getSelectedForGame(teamId: string, gameId: string): string[] {
    return gameSelections.find((s) => s.teamId === teamId && s.gameId === gameId)?.playerIds ?? []
  }

  const activeTeamGames = myActiveTeam ? getTeamGames(myActiveTeam.id) : []
  const upcomingGames = useMemo(
    () => (myActiveTeam ? upcomingTeamGames(getTeamGames(myActiveTeam.id), mdMap, today) : []),
    [myActiveTeam, games, mdMap, today], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Roster sorted (used by every hero card + the compose sheet).
  const roster = useMemo(
    () => myActiveTeam
      ? sortByName(myActiveTeam.playerIds.map((id) => playerMap.get(id)).filter(Boolean) as Player[])
      : [],
    [myActiveTeam, playerMap],
  )

  const activeClubTeams = useMemo(() => {
    if (!myActiveTeam || !activePhase) return []
    return teams.filter((t) => t.clubId === myActiveTeam.clubId && t.phaseId === activePhase.id)
  }, [teams, myActiveTeam, activePhase])

  const allClubPlayers = useMemo(() => {
    if (!myActiveTeam) return []
    return players.filter((p) => p.clubId === myActiveTeam.clubId)
  }, [players, myActiveTeam])

  // Metric tiles — "joués" is out of games already played (past), not the
  // whole season, so an upcoming game isn't counted in the denominator.
  const pastTeamGames = activeTeamGames.filter((g) => {
    const md = mdMap.get(g.matchDayId)
    return md && gameDate(g, md) < today
  })
  const playedCount = myActiveTeam && myPlayerId
    ? pastTeamGames.filter((g) => getSelectedForGame(myActiveTeam.id, g.id).includes(myPlayerId)).length
    : 0
  const playedTotal = pastTeamGames.length
  const toConfirm = myPlayerId
    ? upcomingGames.filter((g) => getAvailability(myPlayerId, g.id) === undefined).length
    : 0

  // Logged-in player's record + club (welcome header)
  const me = myPlayerId ? playerMap.get(myPlayerId) : undefined
  const myClubId = me?.clubId ?? user?.clubId
  const myClub = myClubId ? clubs.find((c) => c.id === myClubId) : undefined

  // ── Generic view: the rounds coming up, for whoever is not playing them ──
  //
  // Scoped to the viewer's own club (#522). `matchDays` is the whole table —
  // GET /api/data carries every club's — so listing it raw showed a club admin
  // three "Journée 1" rows at three dates, none of them theirs. A general admin
  // oversees the lot and keeps the whole list; anyone else sees their club and
  // nothing else, including nothing at all when it has no team yet.
  //
  // Same derivation as the web's accueil (#474): a round is per *phase*, and a
  // club playing in three poules has three rows of that number to merge, or the
  // card repeats "Journée 1 — 1 match" once per poule.
  const upcomingAdminRounds = useMemo(
    () =>
      upcomingRounds(matchDays, games, teams, {
        scope: user?.role === 'general_admin' ? 'all' : { clubId: user?.clubId ?? '' },
        today,
        phaseOf: (md) => divMap.get(groupMap.get(md.groupId)?.divisionId ?? '')?.phaseId ?? '',
      }),
    [matchDays, games, teams, user?.role, user?.clubId, today, divMap, groupMap],
  )

  // ── Hero view-models (one per upcoming game, for the carousel) ──
  type Hero = {
    game: Game; md: MatchDay; isHome: boolean; oppId: string
    /** The hall and its address, as the match screen shows them (#611). */
    venue?: MatchVenue
    /** The receiving club's time — '' when its playing day is unknown (#287). */
    time: string
    /** False while that club's playing day is unknown: the date is a guess (#429). */
    confirmed: boolean
    /** Pre-built so the share menu's agenda row has nothing left to decide (#426, #747). */
    calendarEvent: MatchEvent
    availablePlayers: Player[]; availableCount: number; noResponseCount: number; selectedCount: number
  }
  const heroes: Hero[] = myActiveTeam
    ? (upcomingGames
        .map((game): Hero | null => {
          const md = mdMap.get(game.matchDayId)
          if (!md) return null
          const isHome = game.homeTeamId === myActiveTeam.id
          const homeTeam = teams.find((t) => t.id === game.homeTeamId)
          const rosterAvail = roster.map((p) => getAvailability(p.id, game.id))
          const availablePlayers = roster.filter((_, i) => rosterAvail[i] === 'available')
          const opponentName = getOpponentName(isHome ? game.awayTeamId : game.homeTeamId)
          const teamName = getTeamName(myActiveTeam, clubs)
          // The receiving club's, never this team's when it travels (#287).
          const time = gameTime(game, md, homeTeam)
          return {
            game, md, isHome, time,
            confirmed: isSlotConfirmed(game, md, homeTeam),
            oppId: isHome ? game.awayTeamId : game.homeTeamId,
            venue: getMatchVenue(homeTeam, clubs),
            calendarEvent: buildMatchEvent({
              date: gameDate(game, md),
              time,
              matchup: isHome ? `${teamName} – ${opponentName}` : `${opponentName} – ${teamName}`,
              matchDayNumber: md.number,
              divisionLabel: getDivisionLabel(myActiveTeam),
              playersPerGame: getPlayersPerGame(myActiveTeam),
              address: getVenueAddress(homeTeam, clubs),
              venueLabel: venueFor(homeTeam),
            }),
            availablePlayers,
            availableCount: availablePlayers.length,
            noResponseCount: rosterAvail.filter((s) => s === undefined).length,
            selectedCount: getSelectedForGame(myActiveTeam.id, game.id).length,
          }
        })
        .filter(Boolean) as Hero[])
    : []

  const composeGame = upcomingGames.find((g) => g.id === composeGameId)

  // Under the card, at either size: that is where a carousel puts them, and
  // where the thumb that swipes expects to find them. It costs the two columns
  // an exact match at the bottom — the counters run 18pt past the card — which
  // is the cheaper of the two prices.
  const dots =
    heroes.length > 1 ? (
      <View style={styles.dots}>
        {heroes.map((h, i) => (
          <View
            key={h.game.id}
            style={[styles.dot, i === Math.min(matchPage, heroes.length - 1) && styles.dotActive]}
          />
        ))}
      </View>
    ) : null

  // Season facts, not match facts: they read as a footer under the card rather
  // than as a column beside it (#459). Two across, one line each above the
  // threshold — the label and its figure at either end of the row.
  const counter = (label: string, value: ReactNode) => (
    <View key={label} style={[styles.tile, splitCard && styles.tileRow]}>
      <Text style={styles.tileLabel}>{label}</Text>
      {value}
    </View>
  )

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[styles.scroll, contentWidth(dashColumns)]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {/* Identity header — shared with the player detail screen */}
        <PlayerIdentityCard
          style={styles.welcomeCard}
          playerId={me?.id ?? user?.id ?? ''}
          avatarUpdatedAt={me?.avatarUpdatedAt}
          firstName={me?.firstName ?? user?.firstName}
          lastName={me?.lastName ?? user?.lastName}
          name={displayName}
          club={myClub}
        />

        {/* What this member has to do — a captain's teams, an admin's club
            (#817). Renders nothing when there is nothing. */}
        <AccueilTodoCard today={today} />

        {/* ── Player dashboard ── */}
        {isPlayer && myActiveTeam && (
          <>
            {/* The section exists to be measured as much as to group: it spans
                the content column, so its width is the width the card gets. */}
            <View
              testID="match-column"
              style={styles.column}
              onLayout={(e) => setColumnWidth(e.nativeEvent.layout.width)}
            >
              <Text style={styles.sectionLabel}>
                {heroes.length > 1 ? 'Prochains matchs' : 'Prochain match'}
              </Text>
              {heroes.length === 0 ? (
                <View style={styles.card}>
                  <Text style={styles.empty}>Pas de prochain match prévu.</Text>
                </View>
              ) : (
                <>
                  <ScrollView
                    horizontal
                    pagingEnabled
                    testID="next-match-carousel"
                    style={{ width: cardWidth }}
                    showsHorizontalScrollIndicator={false}
                    scrollEnabled={heroes.length > 1}
                    onMomentumScrollEnd={(e) =>
                      setMatchPage(Math.round(e.nativeEvent.contentOffset.x / cardWidth))
                    }
                  >
                    {heroes.map((h) => (
                      <View key={h.game.id} testID="next-match-page" style={{ width: cardWidth }}>
                        <NextMatchCard
                          matchDayNumber={h.md.number}
                          matchDayDate={gameDate(h.game, h.md)}
                          time={h.time || undefined}
                          confirmed={h.confirmed}
                          divisionLabel={getDivisionLabel(myActiveTeam)}
                          poolLabel={getPoolLabel(myActiveTeam)}
                          teamColor={myActiveTeam.color}
                          teamNumber={myActiveTeam.number}
                          isHome={h.isHome}
                          teamName={getTeamName(myActiveTeam, clubs)}
                          opponentName={getOpponentName(h.oppId)}
                          venue={h.venue}
                          myAvailability={myPlayerId ? getAvailability(myPlayerId, h.game.id) : undefined}
                          canSetAvailability={!!myPlayerId}
                          onPickAvailability={(status) => myPlayerId && setAvailability(myPlayerId, h.game.id, status)}
                          onClearAvailability={() => myPlayerId && clearAvailability(myPlayerId, h.game.id)}
                          availableCount={h.availableCount}
                          noResponseCount={h.noResponseCount}
                          availablePlayers={h.availablePlayers}
                          playersPerGame={getPlayersPerGame(myActiveTeam)}
                          selectedCount={h.selectedCount}
                          declinedCount={getSelectedForGame(myActiveTeam.id, h.game.id)
                            .filter((pid) => getAvailability(pid, h.game.id) === 'unavailable').length}
                          isCaptain={isCaptain && !isLineupLocked(gameSelections, h.game.id, myActiveTeam.id)}
                          wide={splitCard}
                          team={{
                            roster,
                            mePlayerId: myPlayerId,
                            availabilityOf: (pid) => getAvailability(pid, h.game.id),
                            selectedIds: getSelectedForGame(myActiveTeam.id, h.game.id),
                            // Answering is its own rule, not the line-up's:
                            // yourself, your captain, your club's admin — and
                            // the answer carries who gave it (#462).
                            canEdit: (pid) => answerableBy(myActiveTeam, pid),
                            onSet: (pid, status) =>
                              setAvailability(
                                pid,
                                h.game.id,
                                status,
                                overrideFor(myActiveTeam, pid),
                              ),
                            onClear: (pid) => clearAvailability(pid, h.game.id),
                            // The aperçu first, as everywhere else (#585):
                            // this was the last screen that pushed straight
                            // past it into a full fiche.
                            onOpenPlayer: setQuickViewId,
                          }}
                          onCompose={() => setComposeGameId(h.game.id)}
                          onOpenDetail={() => router.push({ pathname: '/match/[id]', params: { id: h.game.id, teamId: myActiveTeam.id } })}
                          onShare={() => setShareGameId(h.game.id)}
                        />
                      </View>
                    ))}
                  </ScrollView>
                  {dots}
                </>
              )}
            </View>

            {/* Season counters, two across under the card. */}
            <View style={styles.tiles}>
              {counter(
                'Matchs joués',
                <Text style={styles.tileValue}>{playedCount} / {playedTotal}</Text>,
              )}
              {counter(
                // « À confirmer » did not say whose answer (#817): it is the
                // member's own, on the upcoming matches not answered yet.
                'Dispo à donner',
                <Text style={[styles.tileValue, toConfirm > 0 && { color: colors.warning }]}>
                  {availabilityToGiveLabel(toConfirm)}
                </Text>,
              )}
            </View>

            {/* All matches */}
            <TouchableOpacity style={styles.allMatches} onPress={() => router.push('/mes-matchs')}>
              <View style={styles.allMatchesLeft}>
                <Ionicons name="calendar-outline" size={18} color={colors.textSecondary} />
                <View>
                  <Text style={styles.allMatchesTitle}>Tous mes matchs</Text>
                  {activeSeason ? (
                    <Text style={styles.allMatchesSub} numberOfLines={1}>Saison {activeSeason.displayName}</Text>
                  ) : null}
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </>
        )}

        {/* ── Generic view: non-players, and players with no team ── */}
        {!isPlayer && (
          <>
            {myPlayerId ? (
              // A player with no team this phase (#818), as on the web: the
              // season's name said nothing, and the empty home read as matches
              // that failed to load. What is still theirs follows.
              <View style={styles.card} testID="home-no-team">
                <Text style={styles.noTeamTitle}>{NO_TEAM_TITLE}</Text>
                <Text style={styles.noTeamBody}>{NO_TEAM_BODY}</Text>
                <TouchableOpacity
                  testID="home-no-team-journees"
                  style={styles.matchDayRow}
                  onPress={() => router.push('/journee')}
                  accessibilityRole="link"
                >
                  <Ionicons name="calendar-outline" size={18} color={colors.textSecondary} />
                  <Text style={[styles.matchDayName, styles.noTeamLink]}>Journées du club</Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
                {clubTrainings(trainings, user?.clubId).length > 0 && (
                  <TouchableOpacity
                    testID="home-no-team-trainings"
                    style={styles.matchDayRow}
                    onPress={() => router.push('/seances')}
                    accessibilityRole="link"
                  >
                    <Ionicons name="barbell-outline" size={18} color={colors.textSecondary} />
                    <Text style={[styles.matchDayName, styles.noTeamLink]}>Entraînements</Text>
                    <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>
            ) : activeSeason && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Saison en cours</Text>
                <Text style={styles.seasonName}>{activeSeason.displayName}</Text>
              </View>
            )}
            {upcomingAdminRounds.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Prochaines journées</Text>
                {upcomingAdminRounds.map((round) => (
                  // Opens that journée in the Journées screen, pushed so the
                  // chevron comes back here (#608).
                  <TouchableOpacity
                    key={round.id}
                    testID={`home-round-${round.number}`}
                    style={styles.matchDayRow}
                    onPress={() =>
                      router.push({
                        pathname: '/journee',
                        params: { phase: round.phaseId, journee: String(round.number) },
                      })
                    }
                    accessibilityRole="link"
                    accessibilityLabel={`Journée ${round.number}, ${formatRoundDates(round)}`}
                  >
                    <View style={styles.matchDayBody}>
                      <Text style={styles.matchDayName}>Journée {round.number}</Text>
                      <Text style={styles.matchDayDate}>{formatRoundDates(round)}</Text>
                    </View>
                    <Text style={styles.matchCount}>
                      {round.games} match{round.games > 1 ? 's' : ''}
                    </Text>
                    <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </>
        )}

        {/* The trainings, as a group of their own after everything about
            matches (#608) — the two never interleave. For anyone expected,
            player or not: belonging to « Jeunes dirigé » does not take a team. */}
        <NextTrainingSection />
      </ScrollView>

      {quickViewId && (
        <PlayerQuickView
          playerId={quickViewId}
          team={myActiveTeam ?? null}
          onClose={() => setQuickViewId(null)}
        />
      )}

      {/* Captain line-up sheet for the selected upcoming match */}
      {(() => {
        const h = heroes.find((x) => x.game.id === shareGameId)
        if (!h || !myActiveTeam) return null
        return (
          <ShareGameSheet
            game={h.game}
            matchDay={h.md}
            team={myActiveTeam}
            teams={teams}
            clubs={clubs}
            // No agenda gets the FFTT's guess (#429).
            onAddToCalendar={h.confirmed ? () => openMatchInCalendar(h.calendarEvent) : undefined}
            onClose={() => setShareGameId(null)}
          />
        )
      })()}

      {composeGame && myActiveTeam && (
        <CaptainSelectionSheet
          team={myActiveTeam}
          teamPlayers={roster}
          clubs={clubs}
          playersPerGame={getPlayersPerGame(myActiveTeam)}
          getAvailability={(pid) => getAvailability(pid, composeGame.id)}
          initialSelection={getSelectedForGame(myActiveTeam.id, composeGame.id)}
          selectionData={{
            matchDayId: composeGame.matchDayId,
            allClubPlayers,
            clubTeams: activeClubTeams,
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
          // A pick who answered « Non » is asked about (#816).
          mayConfirmPresence={(pid) => pid !== user?.id && answerableBy(myActiveTeam, pid)}
          onConfirmPresence={(pids) => {
            for (const pid of pids) {
              void setAvailability(pid, composeGame.id, 'available', overrideFor(myActiveTeam, pid))
            }
          }}
          onSave={(ids) => setGameSelection(myActiveTeam.id, composeGame.id, ids)}
          onClose={() => setComposeGameId(null)}
        />
      )}
    </Screen>
  )
}

/** The screen's own padding — shared with the carousel maths above. */
const SCREEN_PADDING = 16
/** Between stacked cards, and between the two dashboard columns. */
const GAP = 12

const styles = StyleSheet.create({
  scroll: { padding: SCREEN_PADDING, gap: GAP },
  column: { gap: GAP },

  welcomeCard: { marginBottom: 4 },

  sectionLabel: { fontSize: 13, color: colors.textSecondary, marginBottom: -4 },
  empty: { fontSize: 14, color: colors.textSecondary },
  card: {
    backgroundColor: colors.card, borderRadius: 12, padding: 16,
    borderWidth: 1, borderColor: colors.border, gap: 6,
  },
  cardTitle: {
    fontSize: 13, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5,
  },
  seasonName: { fontSize: 18, fontFamily: fonts.semiBold, color: colors.textPrimary },

  // Carousel dots
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: -2 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.border },
  dotActive: { backgroundColor: colors.accent, width: 18 },

  // Metric tiles
  tiles: { flexDirection: 'row', gap: GAP },
  tile: {
    flex: 1, backgroundColor: colors.card, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 14, gap: 2,
  },
  // Wide enough to split the card, wide enough to put the figure at the end of
  // the label's own line instead of under it: half the height, same two facts.
  tileRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tileLabel: { fontSize: 13, color: colors.textSecondary },
  tileValue: { fontSize: 24, fontFamily: fonts.bold, color: colors.textPrimary, marginLeft: 'auto' },

  // All matches row
  allMatches: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.card, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 14,
  },
  allMatchesLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 },
  allMatchesTitle: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  allMatchesSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },

  // Non-player view
  matchDayRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    minHeight: 44, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border,
  },
  matchDayBody: { flex: 1 },
  matchDayName: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.textPrimary },
  noTeamTitle: { fontSize: 16, fontFamily: fonts.semiBold, color: colors.textPrimary },
  noTeamBody: { fontSize: 14, color: colors.textSecondary, marginBottom: 4 },
  noTeamLink: { flex: 1 },
  matchDayDate: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  matchCount: { fontSize: 13, color: colors.textSecondary },
})
