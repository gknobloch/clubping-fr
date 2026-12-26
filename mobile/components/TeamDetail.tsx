import {
  ScrollView, View, Text, StyleSheet,
  TouchableOpacity, Modal, FlatList, Linking, TextInput, Alert,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useNavigation, useRouter } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useAppData } from '@/contexts/DataContext'
import { useAuth } from '@/contexts/AuthContext'
import { getTeamName } from '@/utils/roles'
import { mayManageTeam } from '@shared/lib/teamAuthority'
import { poolLabel, poolTitle } from '@shared/lib/poolLabel'
import { sortByName } from '@shared/lib/sortByName'
import { teamPhaseEntries } from '@shared/lib/teamPhases'
import {
  PLAYER_SEARCH_LABEL,
  PLAYER_SEARCH_THRESHOLD,
  filterPlayersBySearch,
} from '@shared/lib/playerSearch'
import { selectablePlayers } from '@shared/lib/playerVisibility'
import { colors } from '@/constants/colors'
import { LicenceTag } from '@/components/LicenceTag'
import { unlicensedIds } from '@shared/lib/seasonLicences'
import { categoryFromIndex, seasonCategoryIndex } from '@shared/lib/seasonCategories'
import { teamEligibility } from '@shared/lib/competitionEligibility'
import { Screen, contentWidth } from '@/components/Screen'
import { ClubLogo } from '@/components/ClubLogo'
import { TeamColorBadge } from '@/components/TeamColorBadge'
import { PlayerQuickView } from '@/components/PlayerQuickView'
import { PoolRounds } from '@/components/PoolRounds'
import { PoolStandings } from '@/components/PoolStandings'
import { MODAL_ORIENTATIONS } from '@/components/Sheet'
import type { Player } from '@shared/types'
import { fonts } from '@/constants/typography'
import { activeSeasonId } from '@shared/lib/season'
import { PagerPosition, usePagerSwipe } from '@/components/Pager'
import { PhaseAvailabilitySheet } from '@/components/PhaseAvailabilitySheet'
import { useLayout } from '@/constants/layout'
import { teamNeighbours } from '@shared/lib/teamNeighbours'
import { pointsFor } from '@shared/lib/phasePoints'
import { formatRankingShort } from '@shared/lib/ranking'
import { federationOfPhase } from '@shared/lib/federations'

function openUrl(url: string) {
  Linking.openURL(url).catch(() => {
    /* no app to handle it — nothing useful to say beyond not crashing */
  })
}

// ---------------------------------------------------------------------------
// La fiche équipe (#447)
//
// This was the `(detail)/team/[id]` screen and nothing else. It is a component
// now because a tablet shows it *beside* the Équipes list rather than pushed
// over it, and the same fiche has to serve both — a second, pane-shaped copy
// would drift from this one within a release.
//
// Only two things depend on which of the two it is, both collected in
// `embedded`: the header title (there is no pushed screen to name), and the
// safe-area frame (the pane sits inside one already).
// ---------------------------------------------------------------------------
export function TeamDetail({
  teamId,
  /** Rendered in a section's detail pane rather than pushed on a stack. */
  embedded = false,
}: {
  teamId?: string
  embedded?: boolean
}) {
  const id = teamId
  const {
    teams, players, clubs, seasons, phases, divisions, groups, matchDays, games, playerSeasonLicences, playerSeasonCategories,
    competitions, competitionGroups, memberGroups, playerPhasePoints = [], updateTeam,
  } = useAppData()
  const { user } = useAuth()
  const navigation = useNavigation()
  const router = useRouter()
  const [showRosterPicker, setShowRosterPicker] = useState(false)
  // Draft line-up edited inside the modal; only committed on "Enregistrer".
  const [draftPlayerIds, setDraftPlayerIds] = useState<string[]>([])
  const [draftCaptainId, setDraftCaptainId] = useState<string>('')
  const [whatsappDraft, setWhatsappDraft] = useState('')
  const [rosterQuery, setRosterQuery] = useState('')
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null)
  const [showPlanning, setShowPlanning] = useState(false)
  const { isTwoPane } = useLayout()

  const team = teams.find((t) => t.id === id)
  const club = clubs.find((c) => c.id === team?.clubId)
  const division = divisions.find((d) => d.id === team?.divisionId)
  const pool = team ? poolLabel(team, groups, { divisions, competitions }) : undefined
  const group = groups.find((g) => g.id === team?.groupId)
  const isCaptain = !!(user && team && mayManageTeam(user, team))

  // The FFTT did not list these licences this season (#488): a squad list is
  // exactly where a captain would otherwise not notice.
  const unlicensed = useMemo(
    () => unlicensedIds(
      playerSeasonLicences,
      activeSeasonId(seasons),
      players.filter((p) => p.clubId === team?.clubId),
    ),
    [playerSeasonLicences, seasons, players, team?.clubId],
  )

  const members = useMemo(
    () =>
      sortByName(
        (team?.playerIds ?? [])
          .map((pid) => players.find((p) => p.id === pid))
          .filter(Boolean) as Player[],
      ),
    [team, players],
  )

  // The matches this team (club + number) has, across phases: they decide
  // which doors « Calendrier » offers. The planning is this phase's alone.
  const entries = useMemo(
    () => (team ? teamPhaseEntries(team, teams, phases, matchDays, games, { divisions }) : []),
    [team, teams, phases, matchDays, games, divisions],
  )
  const hasGames = entries.length > 0
  const hasPhaseGames = entries.some((e) => e.teamId === team?.id && e.games.length > 0)

  // The points of the phase this team plays in (#646) — a classement at the
  // AGR. Nothing rather than a dash for whoever has none recorded.
  const phase = phases.find((p) => p.id === team?.phaseId)
  const rankingOf = (playerId: string) => {
    const value = pointsFor(playerPhasePoints, team?.phaseId, playerId)
    return value?.trim() ? formatRankingShort(value, phase ? federationOfPhase(phase) : undefined) : null
  }

  // --- L'équipe d'à côté (#868) --------------------------------------------
  // The match screen's step (#552), along the club's teams of this phase: in
  // place, so back still returns to the list. Not in a pane, whose list is
  // right beside it.
  const neighbours = useMemo(
    () => (embedded ? null : teamNeighbours(id, { teams, divisions, competitions })),
    [embedded, id, teams, divisions, competitions],
  )
  const swipe = usePagerSwipe((direction) => {
    const next = direction === 1 ? neighbours?.nextId : neighbours?.previousId
    if (next) router.setParams({ id: next })
  })
  // As on the match screen: a swipe to the right is « previous team » here,
  // not the stack's own swipe-back.
  const hasPager = neighbours !== null
  useEffect(() => {
    if (embedded) return
    navigation.setOptions({ gestureEnabled: !hasPager, fullScreenGestureEnabled: !hasPager })
  }, [navigation, embedded, hasPager])

  // Players available to join this team: active, same club, not on another team
  // in the same phase, and admitted by the competition its division belongs to
  // (#482, #498). An archived player already on the roster stays listed,
  // otherwise the captain could not take them off it (#454) — and so does one
  // the competition no longer admits, for the same reason: the roster is where
  // the restriction belongs, but it never empties a squad already picked.
  const eligiblePlayers = useMemo(() => {
    if (!team) return []
    const takenElsewhere = new Set(
      teams
        .filter((t) => t.phaseId === team.phaseId && t.id !== team.id)
        .flatMap((t) => t.playerIds),
    )
    const eligibility = teamEligibility([team], {
      divisions,
      competitions,
      competitionGroups,
      memberGroups,
    })
    // The season being played decides: a category is a fact about a season.
    const seasonId = activeSeasonId(seasons)
    const categoryIndex = seasonCategoryIndex(playerSeasonCategories)
    return sortByName(
      selectablePlayers(
        players.filter(
          (p) => p.clubId === team.clubId && !takenElsewhere.has(p.id)
            && eligibility.mayField(team.id, {
              id: p.id,
              category: categoryFromIndex(categoryIndex, seasonId, p.id),
            }),
        ),
        team.playerIds,
      ),
    )
  }, [team, teams, players, divisions, competitions, competitionGroups, memberGroups,
      seasons, playerSeasonCategories])

  // Past a dozen licenciés this is the whole club to scroll through (#454).
  const rosterSearchable = eligiblePlayers.length > PLAYER_SEARCH_THRESHOLD
  const shownEligiblePlayers = rosterSearchable
    ? filterPlayersBySearch(eligiblePlayers, rosterQuery)
    : eligiblePlayers

  // The pushed screen names itself after the team. In a pane there is no such
  // header to set — the one above belongs to the section, and is «Équipes».
  useEffect(() => {
    if (team && !embedded) navigation.setOptions({ title: getTeamName(team, clubs) })
  }, [team, clubs, navigation, embedded])

  if (!team) {
    return (
      <Screen pane={embedded}>
        <Text style={styles.notFound}>Équipe introuvable.</Text>
      </Screen>
    )
  }

  function openRosterPicker() {
    setDraftPlayerIds(team!.playerIds)
    setDraftCaptainId(team!.captainId)
    setWhatsappDraft(team!.whatsappLink ?? '')
    setRosterQuery('')
    setShowRosterPicker(true)
  }

  function toggleDraftPlayer(pid: string) {
    const removing = draftPlayerIds.includes(pid)
    setDraftPlayerIds(removing ? draftPlayerIds.filter((x) => x !== pid) : [...draftPlayerIds, pid])
    // Removing the draft captain leaves the draft without one (warned on save).
    if (removing && pid === draftCaptainId) setDraftCaptainId('')
  }

  function toggleDraftCaptain(pid: string) {
    setDraftCaptainId((prev) => (prev === pid ? '' : pid))
  }

  function saveRoster() {
    const apply = () => {
      const link = whatsappDraft.trim()
      updateTeam(team!.id, {
        playerIds: draftPlayerIds,
        captainId: draftCaptainId,
        whatsappLink: link || null,
      })
      setShowRosterPicker(false)
    }

    // A captain is required — block saving without one.
    if (!draftCaptainId) {
      Alert.alert(
        'Capitaine requis',
        "Veuillez désigner un capitaine (★) avant d'enregistrer.",
        [{ text: 'OK' }],
      )
      return
    }

    // Captain changed — warn that the outgoing captain loses team management.
    if (draftCaptainId !== team!.captainId) {
      const next = players.find((p) => p.id === draftCaptainId)
      const current = players.find((p) => p.id === team!.captainId)
      const nextName = next ? `${next.firstName} ${next.lastName}` : 'Ce joueur'
      const msg = current
        ? `${nextName} deviendra capitaine. ${current.firstName} ${current.lastName} perdra la gestion de l'équipe.`
        : `${nextName} deviendra capitaine.`
      Alert.alert('Changer de capitaine ?', msg, [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Confirmer', onPress: apply },
      ])
      return
    }

    apply()
  }

  return (
    <Screen pane={embedded}>
      <View style={styles.pan} {...(embedded ? {} : swipe)}>
      {/* Keyed on the team: a swipe lands at the top of the next one. */}
      <ScrollView key={team.id} contentContainerStyle={[styles.scroll, contentWidth()]}>

        {/* Identity header — mirrors the player header: a round team-colour
            badge (the team number) on the left, where a player's avatar sits.
            The WhatsApp group hangs off it as a discreet icon, as on the web
            team cards (#388): joining is occasional, not worth a section. */}
        <View style={styles.identityCard}>
          <TeamColorBadge color={team.color} number={team.number} size={48} />
          <View style={styles.identityText}>
            <Text style={styles.teamName} numberOfLines={1}>{getTeamName(team, clubs)}</Text>
            {division && (
            <View style={styles.levelRow}>
              <Text style={styles.levelBadge}>{division.displayName}</Text>
              {pool ? <Text style={styles.levelBadge}>{pool}</Text> : null}
            </View>
          )}
          </View>
          {!!team.whatsappLink && (
            <TouchableOpacity
              style={styles.whatsappIconBtn}
              onPress={() => openUrl(team.whatsappLink!)}
              hitSlop={8}
              accessibilityRole="link"
              accessibilityLabel="Groupe WhatsApp"
            >
              <Ionicons name="logo-whatsapp" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
          {club && (
            <ClubLogo
              clubId={club.id}
              logoUpdatedAt={club.logoUpdatedAt}
              name={club.displayName}
              size={48}
            />
          )}
        </View>

        {neighbours && <PagerPosition testID="team-dots" index={neighbours.index} total={neighbours.total} />}

        {/* Roster */}
        <View style={styles.sectionList}>
          <Text style={styles.sectionListTitle}>Joueurs ({members.length})</Text>
          {members.map((p) => (
            <TouchableOpacity
              key={p.id}
              testID={`squad-player-${p.id}`}
              style={styles.playerRow}
              onPress={() => setSelectedPlayer(p)}
            >
              <Text style={styles.playerName} numberOfLines={1}>{p.firstName} {p.lastName}</Text>
              {p.id === team.captainId && <Text style={styles.badge}>Cap.</Text>}
              {unlicensed.has(p.id) && <LicenceTag />}
              <Text style={styles.points}>{rankingOf(p.id)}</Text>
            </TouchableOpacity>
          ))}
          {members.length === 0 && (
            <Text style={[styles.empty, { paddingHorizontal: 16, paddingBottom: 16 }]}>
              Aucun joueur dans cette équipe.
            </Text>
          )}
          {isCaptain && (
            <TouchableOpacity style={styles.addBtn} onPress={openRosterPicker}>
              <Text style={styles.addBtnText}>Modifier l'équipe</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Schedule: when they play, then the phase as a planning and as a
            list of matches (#868), which was at the very foot, under the
            poule. A tablet has one screen for the two — the planning in
            the pane beside the rail of matches — hence one button. */}
        {((team.defaultDay && team.defaultTime) || hasGames) && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Calendrier</Text>
            {team.defaultDay && team.defaultTime && (
              <View style={styles.scheduleRow}>
                <Ionicons name="time-outline" size={15} color={colors.textSecondary} />
                <Text style={styles.infoText}>{team.defaultDay} {team.defaultTime}</Text>
              </View>
            )}
            {hasGames && (
              <View style={styles.doors}>
                {!isTwoPane && hasPhaseGames && (
                  <TouchableOpacity
                    testID="team-planning"
                    style={styles.door}
                    onPress={() => setShowPlanning(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Planning de la phase"
                  >
                    <Ionicons name="grid-outline" size={16} color={colors.textSecondary} />
                    <Text style={styles.doorText}>Planning</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  testID="team-games"
                  style={styles.door}
                  onPress={() => router.push({ pathname: '/team/phase-games', params: { teamId: team.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={isTwoPane ? 'Planning et matchs' : 'Tous les matchs de cette équipe'}
                >
                  <Ionicons name="calendar-outline" size={16} color={colors.textSecondary} />
                  <Text style={styles.doorText}>{isTwoPane ? 'Planning et matchs' : 'Matchs'}</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* What the federation's calendar says about the poule (#647): where a
            club plays when not at home, where the sheets go, the deadline for
            postponements. It was on every match screen (#718), between the
            header and the availabilities, saying the same thing on each: it is
            about the poule, so it lives with the team that plays in it. */}
        {group?.note ? (
          <View style={styles.section} accessibilityLabel="À savoir sur la poule" testID="team-pool-note">
            <Text style={styles.sectionTitle}>{poolTitle(group, { divisions, competitions })}</Text>
            {group.note.split('\n').map((line) => (
              <Text key={line} style={styles.poolNote}>{line}</Text>
            ))}
          </View>
        ) : null}

        {/* The poule's standings (#806), computed from the scores we hold. */}
        {group ? <PoolStandings key={group.id} groupId={group.id} highlightTeamId={team.id} /> : null}

        {/* Every rencontre of the poule, and who played (#865). */}
        {group ? <PoolRounds key={`rounds-${group.id}`} groupId={group.id} clubId={team.clubId} /> : null}

      </ScrollView>
      </View>

      {showPlanning && <PhaseAvailabilitySheet team={team} onClose={() => setShowPlanning(false)} />}

      {/* Player quick view */}
      {selectedPlayer && (
        <PlayerQuickView
          playerId={selectedPlayer.id}
          team={team}
          onClose={() => setSelectedPlayer(null)}
        />
      )}

      {/* Team edit modal (captain only): line-up + WhatsApp group link — the
          app's only place to set that link, so it lives with the other team
          edits rather than on the read-only fiche (#388). */}
      {isCaptain && (
        <Modal
          visible={showRosterPicker}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setShowRosterPicker(false)}
          supportedOrientations={MODAL_ORIENTATIONS}
        >
          {/* The sides too: on a phone on its side a page sheet is the whole
              screen, and its header would start under the notch (#625). */}
          <SafeAreaView style={styles.modalContainer} edges={['top', 'bottom', 'left', 'right']}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Modifier l'équipe</Text>
            </View>
            <FlatList
              style={styles.modalList}
              data={shownEligiblePlayers}
              keyExtractor={(p) => p.id}
              contentContainerStyle={[styles.listContent, contentWidth()]}
              keyboardShouldPersistTaps="handled"
              ListHeaderComponent={
                <View style={styles.modalFields}>
                  <Text style={styles.fieldLabel}>Groupe WhatsApp</Text>
                  <TextInput
                    style={styles.whatsappInput}
                    value={whatsappDraft}
                    onChangeText={setWhatsappDraft}
                    placeholder="https://chat.whatsapp.com/..."
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                  />
                  <Text style={styles.fieldHint}>
                    Laissez vide pour retirer le lien de la fiche.
                  </Text>
                  <Text style={styles.fieldLabel}>Composition</Text>
                  <Text style={styles.fieldHint}>Touchez ★ pour le capitaine</Text>
                  {rosterSearchable && (
                    <TextInput
                      style={styles.searchInput}
                      value={rosterQuery}
                      onChangeText={setRosterQuery}
                      placeholder={PLAYER_SEARCH_LABEL}
                      placeholderTextColor={colors.textSecondary}
                      autoCapitalize="none"
                      autoCorrect={false}
                      clearButtonMode="while-editing"
                      returnKeyType="search"
                    />
                  )}
                </View>
              }
              ListEmptyComponent={
                rosterQuery.trim() !== '' ? (
                  <Text style={styles.pickerEmpty}>
                    Aucun joueur ne correspond à « {rosterQuery.trim()} ».
                  </Text>
                ) : null
              }
              renderItem={({ item: p }) => {
                const selected = draftPlayerIds.includes(p.id)
                const isCap = p.id === draftCaptainId
                return (
                  <TouchableOpacity
                    style={[styles.pickerRow, selected && styles.pickerRowSelected]}
                    onPress={() => toggleDraftPlayer(p.id)}
                  >
                    <Text style={styles.pickerCheck}>{selected ? '✓' : ''}</Text>
                    <Text style={[styles.playerName, selected && styles.pickerNameSelected]}>
                      {p.firstName} {p.lastName}
                    </Text>
                    <Text style={styles.points}>{rankingOf(p.id)}</Text>
                    {selected ? (
                      <TouchableOpacity
                        onPress={() => toggleDraftCaptain(p.id)}
                        hitSlop={8}
                        style={styles.captainBtn}
                      >
                        <Ionicons
                          name={isCap ? 'star' : 'star-outline'}
                          size={20}
                          color={isCap ? colors.accent : colors.textSecondary}
                        />
                      </TouchableOpacity>
                    ) : (
                      // Reserve the star slot so every row has the same height.
                      <View style={styles.captainBtn} />
                    )}
                  </TouchableOpacity>
                )
              }}
            />
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={[styles.footerBtn, styles.footerCancel]}
                onPress={() => setShowRosterPicker(false)}
              >
                <Text style={styles.footerCancelText}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.footerBtn, styles.footerSave]} onPress={saveRoster}>
                <Text style={styles.footerSaveText}>Enregistrer</Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        </Modal>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  scroll: { gap: 12, paddingTop: 16, paddingBottom: 24 },
  notFound: { padding: 24, color: colors.textSecondary, textAlign: 'center' },

  // Identity header — mirrors the player header card
  identityCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    marginHorizontal: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  identityText: { flex: 1, gap: 6 },
  teamName: { fontSize: 16, fontFamily: fonts.bold, color: colors.textPrimary },
  levelRow: { flexDirection: 'row', gap: 4 },
  levelBadge: {
    alignSelf: 'flex-start',
    fontSize: 11,
    fontFamily: fonts.semiBold,
    color: colors.textSecondary,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },

  // Sections with internal padding + gap (Calendrier)
  section: {
    backgroundColor: colors.card,
    marginHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 10,
  },
  sectionTitle: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  // List-style section (Joueurs): no padding/gap so border-separated rows are symmetric
  sectionList: {
    backgroundColor: colors.card,
    marginHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  sectionListTitle: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
  },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  playerName: { flexShrink: 1, fontSize: 15, color: colors.textPrimary },
  badge: {
    fontSize: 11,
    fontFamily: fonts.semiBold,
    color: colors.accent,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  empty: { fontSize: 14, color: colors.textSecondary },
  infoText: { fontSize: 14, color: colors.textPrimary },
  scheduleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  poolNote: { fontSize: 13, color: colors.textSecondary, lineHeight: 18 },

  // WhatsApp — an icon in the identity banner, as on the web team cards
  whatsappIconBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  whatsappInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.textPrimary,
    backgroundColor: colors.bg,
    // iOS renders TextInput placeholders with stray letter-spacing unless an
    // explicit value is set; pin it to 0 so they track normally (#118).
    letterSpacing: 0,
  },
  searchInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    minHeight: 44,
    fontSize: 15,
    color: colors.textPrimary,
    backgroundColor: colors.bg,
    marginTop: 4,
    // iOS renders TextInput placeholders with stray letter-spacing unless an
    // explicit value is set; pin it to 0 so they track normally (#118).
    letterSpacing: 0,
  },
  pickerEmpty: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingVertical: 24,
  },

  // Roster button
  addBtn: {
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 12,
  },
  addBtnText: { fontSize: 14, color: colors.accent, fontFamily: fonts.medium },

  // Holds the swipe for the whole screen, scroller included.
  pan: { flex: 1 },
  points: {
    marginLeft: 'auto', fontSize: 13, color: colors.textSecondary, fontVariant: ['tabular-nums'],
  },

  // « Planning » and « Matchs », side by side
  doors: { flexDirection: 'row', gap: 8 },
  door: {
    flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderColor: colors.border, borderRadius: 10,
  },
  doorText: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },

  // Modal shared (roster picker)
  modalContainer: { flex: 1, backgroundColor: colors.bg },
  modalHeader: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: { fontSize: 17, fontFamily: fonts.semiBold, color: colors.textPrimary },
  modalList: { flex: 1 },
  listContent: { padding: 16, gap: 1 },

  // Fields above the roster list (WhatsApp link, then the roster heading)
  modalFields: { gap: 6, marginBottom: 10 },
  fieldLabel: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 6,
  },
  fieldHint: { fontSize: 12, color: colors.textSecondary },

  // Cancel / Save footer — mirrors the PlayerSheet footer.
  modalFooter: {
    flexDirection: 'row',
    gap: 10,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  footerBtn: { flex: 1, borderRadius: 10, padding: 14, alignItems: 'center' },
  footerCancel: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  footerSave: { backgroundColor: colors.accent },
  footerCancelText: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.textPrimary },
  footerSaveText: { fontSize: 15, fontFamily: fonts.semiBold, color: '#fff' },

  // Roster picker rows
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 8,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  pickerRowSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  pickerCheck: { width: 20, fontSize: 14, color: colors.accent, fontFamily: fonts.bold },
  pickerNameSelected: { fontFamily: fonts.semiBold },
  captainBtn: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
