import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native'
import { useMemo, useState } from 'react'
import { Sheet } from '@/components/Sheet'
import {
  SelectMark, SelectionActions, SelectionList, SelectionSearch, selection as shared,
} from '@/components/Selection'
import { PlayerQuickView } from '@/components/PlayerQuickView'
import { getTeamName } from '@/utils/roles'
import { colors } from '@/constants/colors'
import { AVAIL } from '@/constants/availability'
import { agrPickNote, agrTitularityWarning, isPlayerEligibleForTeam } from '@shared/lib/brulage'
import { PLAYER_SEARCH_THRESHOLD, filterPlayersBySearch } from '@shared/lib/playerSearch'
import { selectablePlayers } from '@shared/lib/playerVisibility'
import { federationOfTeam } from '@shared/lib/licences'
import { unlicensedIds } from '@shared/lib/seasonLicences'
import { categoryFromIndex, seasonCategoryIndex } from '@shared/lib/seasonCategories'
import { teamEligibility } from '@shared/lib/competitionEligibility'
import { LicenceTag } from '@/components/LicenceTag'
import {
  CONFIRM_PRESENCE_LABEL, declinedPickQuestion, declinedPicks, declinedPicksWarning,
} from '@shared/lib/declinedPicks'
import { playersCommittedElsewhere } from '@/utils/matchdays'
import type {
  AvailabilityStatus, Club, Player, Team, MatchDay, Game, GameSelection, PlayerSeasonLicence,
  Division, Competition, CompetitionGroup, MemberGroup, PlayerSeasonCategory, Phase,
} from '@shared/types'
import { fonts } from '@/constants/typography'

export interface SelectionData {
  matchDayId: string
  allClubPlayers: Player[]
  clubTeams: Team[]
  matchDays: MatchDay[]
  games: Game[]
  gameSelections: GameSelection[]
  /** Licences the FFTT listed, and the season to read them for (#488). */
  playerSeasonLicences?: PlayerSeasonLicence[]
  seasonId?: string
  /**
   * What the team's competition admits (#498). A team reaches its competition
   * through its division, and the categories through the season — so all four
   * travel together. Absent, nothing is restricted, which is what an offline
   * cache written before #498 hands over.
   */
  divisions?: Division[]
  competitions?: Competition[]
  /** The club's group for a competition, when it set one (#604). */
  competitionGroups?: CompetitionGroup[]
  memberGroups?: MemberGroup[]
  playerSeasonCategories?: PlayerSeasonCategory[]
  /** Every team and phase: the AGR's brûlage counts the whole season (#651). */
  teams?: Team[]
  phases?: Phase[]
}

// Bottom-sheet line-up picker for captains: this team's roster plus other
// club players still eligible (brûlage) for the match-day. Shared by the
// Accueil hero card and the Mes matchs game cards.
export function CaptainSelectionSheet({
  team,
  teamPlayers,
  clubs,
  playersPerGame,
  getAvailability,
  initialSelection,
  selectionData,
  mayConfirmPresence,
  onConfirmPresence,
  onSave,
  onClose,
}: {
  team: Team
  teamPlayers: Player[]
  clubs: Club[]
  playersPerGame: number
  getAvailability: (pid: string) => AvailabilityStatus | undefined
  initialSelection: string[]
  selectionData: SelectionData
  /**
   * Whether the viewer may turn this player's « Non » into « Oui » (#816) —
   * `mayAnswerFor`, which stops short of a general administrator (#462).
   * Absent, nobody is asked and the warning has no button.
   */
  mayConfirmPresence?: (playerId: string) => boolean
  /** The picked players whose presence was confirmed: written before the line-up. */
  onConfirmPresence?: (playerIds: string[]) => void
  onSave: (playerIds: string[]) => void
  onClose: () => void
}) {
  const [selection, setSelection] = useState<string[]>(initialSelection)
  const [quickViewId, setQuickViewId] = useState<string | null>(null)
  // « Présence confirmée », held like the line-up itself: written on
  // Enregistrer, dropped on Annuler (#816).
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(() => new Set())
  const confirmPresence = (pid: string) => setConfirmed((prev) => new Set(prev).add(pid))
  const answerOf = (pid: string): AvailabilityStatus | undefined =>
    confirmed.has(pid) && selection.includes(pid) ? 'available' : getAvailability(pid)

  const [query, setQuery] = useState('')
  const {
    matchDayId, allClubPlayers, clubTeams, matchDays, games, gameSelections,
    playerSeasonLicences = [], seasonId,
    divisions = [], competitions = [], competitionGroups = [], memberGroups = [],
    playerSeasonCategories = [], teams = [], phases = [],
  } = selectionData
  const brulageCtx = useMemo(() => ({ teams, phases, divisions, competitions }), [teams, phases, divisions, competitions])

  // Not a filter: an unvalidated licence is usually a renewal in flight, so the
  // sheet flags it beside the name rather than hiding the player (#488).
  // Under an FFTT team only: the listing is the FFTT's.
  const unlicensed = useMemo(
    () => unlicensedIds(playerSeasonLicences, seasonId, allClubPlayers, federationOfTeam(team, divisions, competitions)),
    [allClubPlayers, playerSeasonLicences, seasonId, team, divisions, competitions],
  )
  // Named, not counted: a captain needs to know *who* to check on, and this
  // sheet is where the mistake would be made (#488).
  const pickedUnlicensed = useMemo(
    () => allClubPlayers
      .filter((p) => selection.includes(p.id) && unlicensed.has(p.id))
      .map((p) => `${p.firstName} ${p.lastName}`),
    [selection, allClubPlayers, unlicensed],
  )

  // Archived players have left the club and are not offered (#454); the web
  // sheet has always filtered them out, this one did not. `initialSelection`
  // rather than the live selection, so no row disappears mid-tap.
  const fieldableRoster = useMemo(
    () => selectablePlayers(teamPlayers, initialSelection),
    [teamPlayers, initialSelection],
  )

  // Who the team's competition admits (#498), on top of the brûlage. Ineligible
  // licensees are left out rather than shown disabled: this sheet is the
  // line-up itself, not a browse of the club. Someone already picked stays —
  // `selectablePlayers` keeps the current selection, and `mayField` keeps the
  // roster, so an exclusion decided afterwards never empties a squad.
  const eligibility = useMemo(
    () => teamEligibility([team], {
      divisions,
      competitions,
      competitionGroups,
      memberGroups,
    }),
    [team, divisions, competitions, competitionGroups, memberGroups],
  )
  const categoryIndex = useMemo(
    () => seasonCategoryIndex(playerSeasonCategories),
    [playerSeasonCategories],
  )

  const eligibleOthers = useMemo(() => {
    const teamPlayerIds = new Set(teamPlayers.map((p) => p.id))
    return selectablePlayers(allClubPlayers, initialSelection).filter((p) => {
      if (teamPlayerIds.has(p.id)) return false
      if (initialSelection.includes(p.id)) return true
      if (!eligibility.mayField(team.id, {
        id: p.id,
        category: categoryFromIndex(categoryIndex, seasonId, p.id),
      })) return false
      return isPlayerEligibleForTeam(p.id, team, clubTeams, matchDays, games, gameSelections, matchDayId, brulageCtx)
    })
  }, [allClubPlayers, teamPlayers, initialSelection, team, clubTeams, matchDays, games,
      gameSelections, matchDayId, eligibility, categoryIndex, seasonId, brulageCtx])

  // The filter earns its row of screen and its keyboard only on a long list,
  // so it is the whole sheet that is counted, not one section (#454).
  const searchable = fieldableRoster.length + eligibleOthers.length > PLAYER_SEARCH_THRESHOLD
  const shownRoster = searchable ? filterPlayersBySearch(fieldableRoster, query) : fieldableRoster
  const shownOthers = searchable ? filterPlayersBySearch(eligibleOthers, query) : eligibleOthers

  // Players already fielded by another club team this same journée — can't be
  // picked again. Keyed by playerId → that team's number.
  const committedElsewhere = useMemo(() => {
    const round = matchDays.find((md) => md.id === matchDayId)?.number
    if (round === undefined) return new Map<string, number>()
    // The AGR lets a player play twice in one journée from the fourth (#651).
    return playersCommittedElsewhere(team.id, round, clubTeams, games, matchDays, gameSelections, { divisions, competitions })
  }, [team.id, clubTeams, games, matchDays, gameSelections, matchDayId, divisions, competitions])

  // At the AGR, how many times each player would now have played above their
  // team this season — and, for the fourth, the titularity it moves (#683).
  const pickNotes = useMemo(() => new Map(allClubPlayers.map((p) => [
    p.id,
    agrPickNote(p.id, team, clubTeams, matchDays, games, gameSelections, matchDayId, brulageCtx),
  ])), [allClubPlayers, team, clubTeams, matchDays, games, gameSelections, matchDayId, brulageCtx])
  const titularityWarning = agrTitularityWarning(allClubPlayers
    .filter((p) => selection.includes(p.id))
    .flatMap((p) => {
      const to = pickNotes.get(p.id)?.becomesTitularOf
      return to ? [{ name: `${p.firstName} ${p.lastName}`, team: to }] : []
    }))

  // Picked, yet answered « Non » (#816): still allowed — they may have
  // confirmed some other way — but named, like an unvalidated licence.
  const declined = declinedPicks(
    allClubPlayers.filter((p) => selection.includes(p.id)),
    (pid) => (confirmed.has(pid) ? 'available' : getAvailability(pid)),
  )

  function toggle(pid: string) {
    if (committedElsewhere.has(pid) && !selection.includes(pid)) return
    const adding = !selection.includes(pid) && selection.length < playersPerGame
    if (adding && getAvailability(pid) === 'unavailable' && !confirmed.has(pid) && mayConfirmPresence?.(pid)) {
      // Asked first; either answer keeps the pick, and so does dismissing it —
      // the question only decides the availability.
      const p = allClubPlayers.find((x) => x.id === pid)
      const q = declinedPickQuestion(p ? `${p.firstName} ${p.lastName}` : 'Ce joueur')
      const pick = () => setSelection((prev) => (prev.includes(pid) ? prev : [...prev, pid]))
      Alert.alert(q.title, q.message, [
        { text: q.cancelLabel, style: 'cancel', onPress: pick },
        { text: q.confirmLabel, onPress: () => { confirmPresence(pid); pick() } },
      ], { cancelable: true, onDismiss: pick })
      return
    }
    setSelection((prev) => {
      if (prev.includes(pid)) return prev.filter((id) => id !== pid)
      if (prev.length >= playersPerGame) {
        Alert.alert('Limite atteinte', `Maximum ${playersPerGame} joueurs par match.`)
        return prev
      }
      return [...prev, pid]
    })
  }

  function renderPlayerRow(p: Player) {
    const avail = answerOf(p.id)
    const picked = selection.includes(p.id)
    const cfg = avail ? AVAIL[avail] : null
    const lockedTeam = !picked ? committedElsewhere.get(p.id) : undefined
    const locked = lockedTeam !== undefined
    const note = locked ? null : pickNotes.get(p.id)
    return (
      // Two targets, not one (#585). The box alone picks; the name opens the
      // aperçu, as a name does everywhere else in the app. The row used to be
      // one big toggle, so there was nowhere left to ask «who is this?» —
      // which is the question a captain has while composing, not after.
      <View key={p.id} style={[shared.row, locked && sel.playerRowLocked]}>
        <TouchableOpacity
          testID={`selection-toggle-${p.id}`}
          style={shared.checkTarget}
          onPress={() => toggle(p.id)}
          disabled={locked}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: picked, disabled: locked }}
          accessibilityLabel={`${p.firstName} ${p.lastName}`}
        >
          <SelectMark picked={picked} />
        </TouchableOpacity>
        <TouchableOpacity
          testID={`selection-open-${p.id}`}
          style={sel.nameTarget}
          onPress={() => setQuickViewId(p.id)}
          accessibilityRole="button"
        >
          <View style={sel.nameCell}>
            <Text style={[shared.name, picked && shared.namePicked]} numberOfLines={1}>
              {p.firstName} {p.lastName}
            </Text>
            {unlicensed.has(p.id) && <LicenceTag />}
            {note && (
              <Text style={[sel.pickNote, note.becomesTitularOf !== null && sel.pickNoteFourth]} numberOfLines={1}>
                {note.label}
              </Text>
            )}
          </View>
          {locked ? (
            <Text style={sel.lockedTxt}>Équipe {lockedTeam}</Text>
          ) : cfg ? (
            <View style={[sel.availChip, { backgroundColor: cfg.bg }]}>
              <Text style={[sel.availTxt, { color: cfg.color }]}>{cfg.short}</Text>
            </View>
          ) : (
            <Text style={sel.noAvail}>—</Text>
          )}
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <Sheet onClose={onClose} testID="selection-sheet">
      <Text style={shared.title}>
        Sélection — {getTeamName(team, clubs)} ({selection.length}/{playersPerGame})
      </Text>
      {pickedUnlicensed.length > 0 && (
        <Text style={sel.licenceWarning}>
          {pickedUnlicensed.length === 1
            ? `${pickedUnlicensed[0]} n’a pas de licence validée pour cette saison à la FFTT.`
            : `${pickedUnlicensed.length} joueurs alignés n’ont pas de licence validée pour cette saison à la FFTT : ${pickedUnlicensed.join(', ')}.`}
          {' '}Vérifiez avant la rencontre.
        </Text>
      )}
      {declined.length > 0 && (
        <View style={sel.declined} testID="selection-declined">
          <Text style={sel.declinedTxt}>
            {declinedPicksWarning(declined.map((p) => `${p.firstName} ${p.lastName}`))}
          </Text>
          {declined.filter((p) => mayConfirmPresence?.(p.id)).map((p) => (
            <View key={p.id} style={sel.declinedRow}>
              <Text style={[sel.declinedTxt, sel.declinedName]} numberOfLines={1}>
                {p.firstName} {p.lastName}
              </Text>
              <TouchableOpacity
                testID={`selection-confirm-${p.id}`}
                style={sel.confirmBtn}
                onPress={() => confirmPresence(p.id)}
                accessibilityRole="button"
                accessibilityLabel={`${CONFIRM_PRESENCE_LABEL} — ${p.firstName} ${p.lastName}`}
              >
                <Text style={sel.confirmTxt}>{CONFIRM_PRESENCE_LABEL}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
      {titularityWarning && <Text style={sel.licenceWarning}>{titularityWarning}</Text>}
      {searchable && <SelectionSearch value={query} onChangeText={setQuery} />}
      <SelectionList>
        {shownRoster.length > 0 && (
          <>
            <Text style={shared.sectionLabel}>Cette équipe</Text>
            {shownRoster.map(renderPlayerRow)}
          </>
        )}
        {shownOthers.length > 0 && (
          <>
            <Text style={shared.sectionLabel}>Autres joueurs</Text>
            {shownOthers.map(renderPlayerRow)}
          </>
        )}
        {shownRoster.length === 0 && shownOthers.length === 0 && query.trim() !== '' && (
          <Text style={shared.empty}>Aucun joueur ne correspond à « {query.trim()} ».</Text>
        )}
      </SelectionList>
      <SelectionActions
        cancelTestID="selection-cancel"
        onCancel={onClose}
        onSave={() => {
          const nowYes = selection.filter((id) => confirmed.has(id))
          if (nowYes.length > 0) onConfirmPresence?.(nowYes)
          onSave(selection)
          onClose()
        }}
      />
      {/* Rendu **dans** cette feuille, et non à côté d'elle : `Sheet` est un
          `Modal`, et iOS ne présente pas un second modal par-dessus un modal
          déjà présenté — en frère, l'aperçu s'ouvrait sans jamais se voir.

          Sans « Profil » : partir d'ici abandonnerait la composition en cours.
          La question qu'on se pose en composant est « qui est-ce ? », et elle
          se referme là où elle s'est posée (#585). */}
      {quickViewId && (
        <PlayerQuickView
          playerId={quickViewId}
          team={team}
          showProfile={false}
          onClose={() => setQuickViewId(null)}
        />
      )}
    </Sheet>
  )
}

const sel = StyleSheet.create({
  nameCell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  licenceWarning: {
    marginBottom: 8, borderRadius: 8, backgroundColor: '#FEF3C7',
    paddingHorizontal: 12, paddingVertical: 8, fontSize: 12, color: '#92400E',
  },
  // Everything else on the row, so «qui est-ce ?» has the space the box does
  // not need.
  nameTarget: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44,
  },
  availChip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10 },
  availTxt: { fontSize: 11, fontFamily: fonts.semiBold },
  noAvail: { fontSize: 12, color: colors.border },
  playerRowLocked: { opacity: 0.45 },
  lockedTxt: { fontSize: 11, fontStyle: 'italic', color: colors.textSecondary },
  declined: {
    marginBottom: 8, borderRadius: 8, backgroundColor: '#FEF3C7',
    paddingHorizontal: 12, paddingVertical: 8, gap: 6,
  },
  declinedTxt: { fontSize: 12, color: '#92400E' },
  declinedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  declinedName: { flexShrink: 1 },
  confirmBtn: {
    minHeight: 44, justifyContent: 'center', paddingHorizontal: 12,
    borderRadius: 8, backgroundColor: colors.card,
  },
  confirmTxt: { fontSize: 13, fontFamily: fonts.semiBold, color: '#92400E', letterSpacing: 0 },
  pickNote: { fontSize: 11, color: colors.textSecondary, flexShrink: 0 },
  pickNoteFourth: { color: '#92400e', fontFamily: fonts.semiBold },
})
