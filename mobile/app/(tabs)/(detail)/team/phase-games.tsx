import {
  ScrollView, View, Text, StyleSheet,
  TouchableOpacity,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { useViewedPhase } from '@/contexts/FederationContext'
import { getTeamName } from '@/utils/roles'
import { teamPhaseEntries } from '@shared/lib/teamPhases'
import { gameDate, shortDate } from '@/utils/matchdays'
import { colors } from '@/constants/colors'
import { Screen, contentWidth } from '@/components/Screen'
import { Switcher } from '@/components/Switcher'
import { CompactGameCard } from '@/components/CompactGameCard'
import { useOpenPlayer, useOpenTeam } from '@/utils/openFiche'
import { PhaseAvailabilityPanel, PhaseAvailabilitySheet } from '@/components/PhaseAvailabilitySheet'
import { LIST_PANE_WIDTH, useLayout } from '@/constants/layout'
import { usePaneSelection } from '@/utils/paneSelection'
import { MatchDetail } from '@/components/MatchDetail'
import { fonts } from '@/constants/typography'

// ---------------------------------------------------------------------------
// A team's full phase view: every match of the phase, under two doors — the
// phase planning (#623) and the team's own page. A < > switcher pages through
// the phases this team (club + number) has played, in place — aligned with the
// Équipes / Mes matchs screens. The nav title shows the team name.
//
// It listed the roster with play-counts too, until the planning made that a
// second copy of one of its columns: «Sél.» says the same «3/7», beside the
// answers that explain it. The planning opens from here and not from the fiche
// équipe because it is about the matches — and «Tous les matchs» is where the
// accueil leads a captain with a phase to plan.
// ---------------------------------------------------------------------------
/** Ce que le rail sélectionne quand ce n'est pas un match : le planning. */
const PLANNING = 'planning'

export default function PhaseGamesScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>()
  const { teams, clubs, phases, divisions, matchDays, games } = useAppData()
  const navigation = useNavigation()
  const router = useRouter()
  const openTeam = useOpenTeam()
  const openPlayer = useOpenPlayer()
  const { isTwoPane } = useLayout()
  const { selectedId, select } = usePaneSelection()

  const [showPlanning, setShowPlanning] = useState(false)
  const [phaseId, setPhaseId] = useState<string | undefined>(undefined)

  // The tapped team identifies the logical team (club + number); its name and
  // games are stable across phases.
  const baseTeam = teams.find((t) => t.id === teamId)

  useEffect(() => {
    if (baseTeam) navigation.setOptions({ title: getTeamName(baseTeam, clubs) })
  }, [baseTeam, clubs, navigation])

  // Include the current phase even before its schedule is published, so a
  // team detail opened for that phase does not fall back to an older season.
  const entries = useMemo(
    () => (
      baseTeam
        ? teamPhaseEntries(baseTeam, teams, phases, matchDays, games, { includeEmpty: true, divisions })
        : []
    ),
    [baseTeam, teams, phases, matchDays, games, divisions],
  )
  const ordered = useMemo(
    () => [...entries].sort((a, b) => a.label.localeCompare(b.label)),
    [entries],
  )

  // Default: the tapped team's own phase, else the active one, else most recent.
  const fallbackPhaseId =
    entries.find((e) => e.phaseId === baseTeam?.phaseId)?.phaseId ??
    entries.find((e) => e.isActive)?.phaseId ??
    ordered[ordered.length - 1]?.phaseId

  const currentEntry =
    ordered.find((e) => e.phaseId === (phaseId ?? fallbackPhaseId)) ?? ordered[ordered.length - 1]
  const phaseIndex = ordered.findIndex((e) => e.phaseId === currentEntry?.phaseId)

  function selectPhase(i: number) {
    const e = ordered[i]
    if (e) setPhaseId(e.phaseId)
  }

  // The team record for the selected phase — everything below keys off it.
  const team = teams.find((t) => t.id === currentEntry?.teamId)
  useViewedPhase(team?.phaseId)
  const teamGames = currentEntry?.games ?? []

  // Lu sur la liste plutôt que gardé à part : le commutateur change de phase,
  // où le match sélectionné n'existe pas — le volet retombe alors sur
  // planning tout seul, et retrouve le match au retour.
  const selectedGame = teamGames.find((g) => g.id === selectedId)

  const totalGames = teamGames.length

  if (!baseTeam) {
    return (
      <Screen>
        <Text style={styles.empty}>Équipe introuvable.</Text>
      </Screen>
    )
  }

  const switcher = currentEntry ? (
    <Switcher
      title={currentEntry.label}
      onPrev={phaseIndex > 0 ? () => selectPhase(phaseIndex - 1) : undefined}
      onNext={phaseIndex < ordered.length - 1 ? () => selectPhase(phaseIndex + 1) : undefined}
    />
  ) : null

  /** Jamais un cul-de-sac : la fiche de l'équipe, et toute la phase, joueurs × journées (#623). */
  const doors = team ? (
    <View style={styles.doors}>
      <TouchableOpacity
        testID="phase-team-link"
        style={styles.door}
        onPress={() => openTeam(team.id)}
        accessibilityRole="button"
      >
        <Ionicons name="people-outline" size={16} color={colors.textSecondary} />
        <Text style={styles.doorText}>Fiche équipe</Text>
      </TouchableOpacity>
      {totalGames > 0 && (
        <TouchableOpacity
          testID="team-phase-planning"
          style={styles.door}
          onPress={() => setShowPlanning(true)}
          accessibilityRole="button"
          accessibilityLabel="Planning de la phase"
        >
          <Ionicons name="grid-outline" size={16} color={colors.textSecondary} />
          <Text style={styles.doorText}>Planning</Text>
        </TouchableOpacity>
      )}
    </View>
  ) : null

  const planning = showPlanning && team && (
    <PhaseAvailabilitySheet team={team} onClose={() => setShowPlanning(false)} />
  )

  // -------------------------------------------------------------------------
  // Deux volets, au-dessus du seuil tablette (#585)
  //
  // Le rail *est* la liste des matchs, donc le volet droit porte le match lui-
  // même — disponibilités, composition, feuille — plutôt qu'une carte qu'il
  // faudrait encore ouvrir. Sa première entrée est le planning de la phase
  // (#623), dessiné dans le volet même : la place qu'il demande sur un
  // téléphone, une tablette l'a, et une feuille par-dessus un volet qui n'a
  // rien d'autre à montrer serait une porte vers une pièce vide.
  //
  // Pas de rangée « Voir la fiche équipe » : le nom de l'équipe, en tête du
  // planning, y mène. On n'arrive pas toujours ici depuis la fiche — l'écran
  // d'un match y mène aussi —, donc le retour n'en tient pas lieu.
  // -------------------------------------------------------------------------
  if (isTwoPane) {
    return (
      <Screen style={styles.split}>
        <View style={styles.railPane}>
          <ScrollView contentContainerStyle={styles.railList}>
            {switcher}
            <TouchableOpacity
              testID="rail-planning"
              style={[styles.railRow, !selectedGame && styles.railRowSelected]}
              accessibilityState={!selectedGame ? { selected: true } : {}}
              onPress={() => select(PLANNING)}
            >
              <Text style={[styles.railResume, !selectedGame && styles.railTextSelected]}>
                Planning de la phase
              </Text>
            </TouchableOpacity>

            {teamGames.map((g) => {
              const md = g.matchDay
              if (!md || !team) return null
              const isHome = g.homeTeamId === team.id
              const opp = teams.find((t) => t.id === (isHome ? g.awayTeamId : g.homeTeamId))
              const isSelected = g.id === selectedGame?.id
              return (
                <TouchableOpacity
                  key={g.id}
                  testID={`rail-game-${g.id}`}
                  style={[styles.railRow, isSelected && styles.railRowSelected]}
                  accessibilityState={isSelected ? { selected: true } : {}}
                  onPress={() => select(g.id)}
                >
                  {/* L'adversaire et le côté, puis la journée et la date, et
                      rien d'autre : le reste est dans le volet à côté. */}
                  <View style={styles.railTop}>
                    <Ionicons
                      name={isHome ? 'home' : 'paper-plane-outline'}
                      size={13}
                      color={isSelected ? colors.accent : colors.textSecondary}
                    />
                    <Text
                      style={[styles.railOpponent, isSelected && styles.railTextSelected]}
                      numberOfLines={1}
                    >
                      {opp ? getTeamName(opp, clubs) : '—'}
                    </Text>
                  </View>
                  <Text style={styles.railMeta}>
                    J{md.number} · {shortDate(gameDate(g, md))}
                  </Text>
                </TouchableOpacity>
              )
            })}

            {totalGames === 0 && <Text style={styles.empty}>Aucun match trouvé.</Text>}
          </ScrollView>
        </View>

        <View style={styles.detailPane}>
          {selectedGame && team ? (
            <MatchDetail gameId={selectedGame.id} teamId={team.id} embedded />
          ) : team && totalGames > 0 ? (
            <PhaseAvailabilityPanel
              // Keyed on the phase's team: the switcher swaps the team record,
              // and the panel's measured width and popover belong to the old one.
              key={team.id}
              team={team}
              inline
              // A journée opens beside the rail, as its rail entry does.
              onGame={select}
              onPlayer={openPlayer}
              onTeam={() => openTeam(team.id)}
            />
          ) : (
            <Text style={styles.empty}>Aucun match trouvé.</Text>
          )}
        </View>
      </Screen>
    )
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={[styles.scroll, contentWidth()]}>
        {switcher}
        {doors}

        <Text style={styles.listLabel}>Matchs ({totalGames})</Text>
        {team && teamGames.map((g) => g.matchDay && (
          <CompactGameCard
            key={g.id}
            game={g}
            matchDay={g.matchDay}
            team={team}
            // This list is the team axis the match screen pages along (#552)
            // — same order, same games.
            onPress={() => router.push({
              pathname: '/match/[id]',
              params: { id: g.id, teamId: team.id, from: 'team' },
            })}
          />
        ))}
        {totalGames === 0 && <Text style={styles.empty}>Aucun match trouvé.</Text>}

      </ScrollView>

      {planning}
    </Screen>
  )
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const styles = StyleSheet.create({
  scroll: { gap: 12, padding: 16, paddingBottom: 32 },

  split: { flexDirection: 'row' },
  railPane: {
    width: LIST_PANE_WIDTH,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
  },
  detailPane: { flex: 1 },
  railList: { padding: 16, gap: 8 },
  railRow: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
    minHeight: 44,
    justifyContent: 'center',
  },
  // La surface rouge pâle dont l'app se sert déjà pour dire « celle-ci »
  // (#447) — la même que la liste des équipes à côté de sa fiche.
  railRowSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  railTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  railResume: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.textPrimary },
  railOpponent: { flex: 1, fontSize: 15, color: colors.textPrimary },
  railTextSelected: { color: colors.accent, fontFamily: fonts.semiBold },
  railMeta: { fontSize: 12, color: colors.textSecondary },
  empty: { fontSize: 14, color: colors.textSecondary, textAlign: 'center', padding: 24 },

  // Standalone label above the match-card list.
  listLabel: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5,
    paddingHorizontal: 4, marginTop: 4,
  },

  doors: { flexDirection: 'row', gap: 8 },
  door: {
    flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 8,
  },
  doorText: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
})
