import { View, Text, TouchableOpacity, StyleSheet, FlatList, RefreshControl } from 'react-native'
import { useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAppData } from '@/contexts/DataContext'
import { useFederationInUse, useOwnFederations, usePhaseInUse } from '@/contexts/FederationContext'
import { poolLabel } from '@shared/lib/poolLabel'
import { compareTeamsByCompetition, teamCompetitionTag } from '@shared/lib/teamCompetition'
import { phaseScope } from '@shared/lib/phaseScope'
import { federationOfPhase } from '@shared/lib/federations'
import { FederationSwitch } from '@/components/FederationSwitch'
import { useAuth } from '@/contexts/AuthContext'
import { getTeamName } from '@/utils/roles'
import { Screen, contentWidth } from '@/components/Screen'
import { Switcher } from '@/components/Switcher'
import { TeamColorBadge } from '@/components/TeamColorBadge'
import { TeamDetail } from '@/components/TeamDetail'
import { PoolStandingsSheet, standingsTitle } from '@/components/PoolStandingsSheet'
import { teamsWithStandings } from '@shared/lib/poolStandings'
import { colors } from '@/constants/colors'
import { HEADER_GAP, LIST_PANE_WIDTH, SCREEN_PADDING, useLayout } from '@/constants/layout'
import { paneDefault, usePaneSelection } from '@/utils/paneSelection'
import type { Team } from '@shared/types'
import { useEffect, useMemo, useRef, useState } from 'react'
import { fonts } from '@/constants/typography'

// ---------------------------------------------------------------------------
// Équipes, on a slab: the list and the fiche, side by side (#447)
//
// This is the section the two-pane layout is demonstrated on, and it is the
// one that needed it most: a club has half a dozen teams, so on a tablet the
// tab was six cards and then eight hundred points of background.
//
// The right pane is **not** the (detail) stack rendered beside the list. That
// was the obvious route — the shared detail screens already live in a Stack
// nested inside the Tabs so the menu survives a drill-in (#153) — and it is
// the one that costs the most: that Stack wipes itself on blur, which is the
// only thing keeping it from replaying every fiche ever opened as back
// history, and a pane is not something you blur. Rather than rewrite that rule
// for a layout it was never about, the pane renders `TeamDetail` directly, as
// the component it now is. The Stack keeps its meaning untouched: it is still
// where a fiche goes when it is *pushed over* the section — from a phone, or
// from anywhere on a tablet that is not this list (an opponent reached from a
// match), and those pushes still cover the two panes and still reset on the
// way out.
// ---------------------------------------------------------------------------
export default function EquipesScreen() {
  const { teams, clubs, phases, federations = [], divisions, competitions = [], groups, refreshing, refresh } = useAppData()
  const { user } = useAuth()
  const router = useRouter()
  const { isTwoPane } = useLayout()
  const listRef = useRef<FlatList<Team>>(null)

  const visibleTeams =
    user?.role === 'general_admin'
      ? teams
      : teams.filter((t) => t.clubId === user?.clubId)

  // The federation first, then its phases (#645): ordered for the < >
  // switcher (chronological by name), its active one by default.
  const viewerClub = user?.role === 'general_admin' ? undefined : clubs.find((c) => c.id === user?.clubId)
  const [chosenFederation, setChosenFederation] = useFederationInUse()
  const scope = phaseScope({
    federations, phases, club: viewerClub, own: useOwnFederations(viewerClub), chosen: chosenFederation,
  })
  const orderedPhases = scope.phases
  const [phase, setPhaseId] = usePhaseInUse(scope)
  const phaseIndex = orderedPhases.findIndex((p) => p.id === phase?.id)

  function selectPhase(next: number) {
    const p = orderedPhases[next]
    if (p) setPhaseId(p.id)
  }

  // The row a selection from elsewhere still owes the list. Held rather than
  // scrolled to on the spot, because the phase may have to move first and the
  // list only holds the team one render later.
  const [pendingScroll, setPendingScroll] = useState<string | null>(null)

  const { selectedId, select } = usePaneSelection({
    onArrival: (id) => {
      // Follow the team into its own phase: the matrix opens on the phase
      // being played, this tab on the active one. Done here, once, at the
      // moment the team is asked for — as a standing effect it would fight the
      // switcher instead, undoing every move off the selected team's phase.
      const team = visibleTeams.find((t) => t.id === id)
      if (team) {
        const teamPhase = phases.find((p) => p.id === team.phaseId)
        if (teamPhase) setChosenFederation(federationOfPhase(teamPhase))
        setPhaseId(team.phaseId)
      }
      setPendingScroll(id)
    },
  })

  const phaseTeams = useMemo(
    () =>
      visibleTeams
        .filter((t) => t.phaseId === phase?.id)
        .sort(compareTeamsByCompetition(divisions, competitions)),
    [visibleTeams, phase, divisions, competitions],
  )

  // « Classements » (#806): the standings of the poules the viewer's club
  // plays in this phase. The club's teams only, so a general admin, who sees
  // every team and has no club, is offered none.
  const [standingsOpen, setStandingsOpen] = useState(false)
  const standingTeams = useMemo(
    () => teamsWithStandings(
      phaseTeams.filter((t) => !!user?.clubId && t.clubId === user.clubId),
      { groups, divisions, competitions },
    ),
    [phaseTeams, user?.clubId, groups, divisions, competitions],
  )

  // Brought to the middle rather than the top: a team named from the Journées
  // matrix lands where the eye already is, with its neighbours either side to
  // say where in the list it sits.
  useEffect(() => {
    if (!pendingScroll) return
    const index = phaseTeams.findIndex((t) => t.id === pendingScroll)
    if (index < 0) return // the phase has not landed yet
    listRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 })
    setPendingScroll(null)
  }, [pendingScroll, phaseTeams])

  // Read from the list rather than held apart from it: the switcher moves the
  // list to another phase, where the selected team does not exist. Deriving it
  // means the pane leaves a fiche from a phase that is no longer on screen —
  // for this phase's default, below — and finds it again on the way back.
  //
  // Nothing chosen (#820), the viewer's own team of this phase, else its
  // first — for a member of a club. A general admin's list is every club's,
  // where « the first » would be nobody's, so the pane still asks.
  const selectedTeam = phaseTeams.find((t) => t.id === selectedId) ??
    (isTwoPane && user?.clubId
      ? paneDefault(phaseTeams, (t) => t.captainId === user.id || t.playerIds.includes(user.id))
      : null)

  function openTeam(id: string) {
    if (isTwoPane) select(id)
    else router.push(`/team/${id}`)
  }

  const list = (
    <FlatList
      ref={listRef}
      data={phaseTeams}
      keyExtractor={(t) => t.id}
      contentContainerStyle={[styles.list, contentWidth()]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      ListHeaderComponent={
        <View style={styles.header}>
        <FederationSwitch options={scope.options} value={scope.federationId} onChange={setChosenFederation} />
        {phase ? (
          <Switcher
            title={`Saison ${phase.displayName}`}
            prevLabel="Phase précédente"
            nextLabel="Phase suivante"
            onPrev={phaseIndex > 0 ? () => selectPhase(phaseIndex - 1) : undefined}
            onNext={
              phaseIndex < orderedPhases.length - 1
                ? () => selectPhase(phaseIndex + 1)
                : undefined
            }
          />
        ) : null}
        {standingTeams.length > 0 ? (
          <TouchableOpacity
            testID="standings-button"
            style={styles.standingsBtn}
            onPress={() => setStandingsOpen(true)}
            accessibilityRole="button"
          >
            <View style={styles.standingsLeft}>
              <Ionicons name="podium-outline" size={16} color={colors.textSecondary} />
              <Text style={styles.standingsTxt}>{standingsTitle(standingTeams.length)}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
        </View>
      }
      ListEmptyComponent={
        phase ? <Text style={styles.empty}>Aucune équipe pour cette phase.</Text> : null
      }
      // A row can be asked for before the list has measured it — an arrival on
      // mount, or one far enough down that nothing below the fold is laid out
      // yet. Let the list settle, then ask again.
      onScrollToIndexFailed={({ index }) => {
        setTimeout(
          () => listRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 }),
          0,
        )
      }}
      renderItem={({ item: team }) => {
        const division = divisions.find((d) => d.id === team.divisionId)
        const pool = poolLabel(team, groups, { divisions, competitions })
        // A club with youth and senior teams numbers each from 1 (#855).
        const competitionTag = teamCompetitionTag(team, phaseTeams, divisions, competitions)
        const isSelected = team.id === selectedTeam?.id
        return (
          <TouchableOpacity
            testID={`team-row-${team.id}`}
            style={[styles.card, isSelected && styles.cardSelected]}
            accessibilityState={isSelected ? { selected: true } : {}}
            onPress={() => openTeam(team.id)}
          >
            <TeamColorBadge color={team.color} number={team.number} size={40} />
            <View style={styles.cardBody}>
              <Text style={styles.teamName}>{getTeamName(team, clubs)}</Text>
              {division && (
                <View style={styles.levelRow}>
                  {competitionTag ? <Text style={styles.levelBadge}>{competitionTag}</Text> : null}
                  <Text style={styles.levelBadge}>{division.displayName}</Text>
                  {pool ? <Text style={styles.levelBadge}>{pool}</Text> : null}
                </View>
              )}
            </View>
            {/* The chevron promises a screen to come. Beside its own fiche it
                promises nothing — the highlight is what says which row is
                showing. */}
            {!isTwoPane && <Text style={styles.chevron}>›</Text>}
          </TouchableOpacity>
        )
      }}
    />
  )

  const standingsSheet = standingsOpen && phase ? (
    <PoolStandingsSheet
      teams={standingTeams}
      context={`Saison ${phase.displayName}`}
      onClose={() => setStandingsOpen(false)}
    />
  ) : null

  if (!isTwoPane) return <Screen>{list}{standingsSheet}</Screen>

  return (
    // One frame for the two panes: `Screen` takes the window's side insets
    // once, here, and each pane sits inside them.
    <Screen style={styles.split}>
      <View style={styles.listPane}>{list}</View>
      <View style={styles.detailPane}>
        {selectedTeam ? (
          <TeamDetail teamId={selectedTeam.id} embedded />
        ) : (
          <View style={styles.placeholder}>
            <Ionicons name="people-outline" size={44} color={colors.textSecondary} />
            <Text style={styles.placeholderText}>
              Choisissez une équipe pour afficher sa fiche.
            </Text>
          </View>
        )}
      </View>
      {standingsSheet}
    </Screen>
  )
}

const styles = StyleSheet.create({
  list: { padding: SCREEN_PADDING, gap: 8 },
  // With the list's own gap, HEADER_GAP above the first team too.
  header: { gap: HEADER_GAP, marginBottom: HEADER_GAP - 8 },
  // The app's full-width button, « Tous les matchs de l'équipe » on a match:
  // label left, chevron right. Only buttons side by side are centred.
  standingsBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: 12, padding: 14,
  },
  standingsLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  standingsTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },

  split: { flexDirection: 'row' },
  listPane: {
    width: LIST_PANE_WIDTH,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
  },
  detailPane: { flex: 1 },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 },
  placeholderText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 260,
  },

  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 12,
  },
  // The row showing in the pane beside it — the red-tinted surface the app
  // already uses to mark a thing as picked out.
  cardSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  cardBody: { flex: 1, gap: 4 },
  teamName: { fontSize: 16, fontFamily: fonts.semiBold, color: colors.textPrimary },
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
  chevron: { fontSize: 22, color: colors.textSecondary, paddingRight: 12 },
  empty: { fontSize: 14, color: colors.textSecondary },
})
