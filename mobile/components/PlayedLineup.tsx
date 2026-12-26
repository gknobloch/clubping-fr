import { useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { todayIso } from '@/utils/weeks'
import {
  checkLineup, isWholeSheet, matchSheetPlayers, type PlayedGameFetch, type PlayedPartie, type PlayedSide, type SheetPlayerMatch,
} from '@shared/lib/ffttGameSheet'
import {
  fetchPlayedGameFrom, playedGameMessage, playedSheetLabel, resultsGroupOf, sheetLicenceFederation, sheetPlayerRanking,
  sheetScoreConflict, sheetScoreFill, RESULTS_SOURCE_ARTICLE, mayImportPoolResults,
} from '@shared/lib/poolResults'
import { formatScore } from '@shared/lib/gameScore'
import { typedScoreWarning } from '@shared/lib/importedResults'
import { mayManageTeam } from '@shared/lib/teamAuthority'
import { RESULTS_FETCHERS } from '@/utils/poolResultsFetchers'
import type { Game, Team } from '@shared/types'

// ---------------------------------------------------------------------------
// « Qui a joué » (#807): a played rencontre's sheet — the FFTT's, or the
// AGR's Haut-Rhin (#848) — read from the phone on demand — each side's players, their points and their singles —
// and, for the team on screen, the sheet against its line-up. Whoever runs
// the team can take the sheet as the line-up: the brûlage counts line-ups
// (#651). Nothing is rewritten without that press. The web draws the same
// (src/components/PlayedLineup.tsx), from the same rules.
// ---------------------------------------------------------------------------
export function PlayedLineup({ game, team, date }: { game: Game; team: Team; date: string }) {
  const { user } = useAuth()
  const {
    groups, divisions, competitions, matchDays, games, teams, clubs, players, gameSelections,
    setGameSelection, fillGameScore, setGameScore,
  } = useAppData()
  const [fetch, setFetch] = useState<PlayedGameFetch | 'idle' | 'loading'>('idle')
  const [updated, setUpdated] = useState(false)

  const where = resultsGroupOf(game, { matchDays, groups, divisions, competitions })
  // A civil date against a civil date (#561).
  if (!where || date > todayIso()) return null

  // A sheet read for a game with no result brings its score along (#865).
  const fill = (fetched: PlayedGameFetch) => {
    const found = sheetScoreFill(game, fetched, user, { matchDays, groups, divisions, competitions, teams })
    if (found) void fillGameScore(game.id, found.score, found.save)
  }
  const open = async () => {
    setFetch('loading')
    const fetched = await fetchPlayedGameFrom(game, where, { groups, divisions, matchDays, games, teams, clubs }, RESULTS_FETCHERS)
    setFetch(fetched)
    fill(fetched)
  }

  const selection = gameSelections.find((s) => s.gameId === game.id && s.teamId === team.id)?.playerIds ?? []
  const nameOf = (id: string) => {
    const p = players.find((x) => x.id === id)
    return p ? `${p.firstName} ${p.lastName}` : '?'
  }

  if (fetch === 'idle' || fetch === 'loading') {
    return (
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Qui a joué</Text>
        <TouchableOpacity
          style={styles.fetch}
          onPress={() => void open()}
          disabled={fetch === 'loading'}
          accessibilityRole="button"
          testID="played-fetch"
        >
          <Ionicons name="cloud-download-outline" size={18} color={colors.accent} />
          <Text style={styles.fetchTxt}>
            {fetch === 'loading' ? 'Lecture de la feuille…' : playedSheetLabel(where.source)}
          </Text>
        </TouchableOpacity>
      </View>
    )
  }

  if (fetch.state !== 'found') {
    return (
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Qui a joué</Text>
        <Text style={styles.note} testID="played-status">{playedGameMessage(fetch, where.source)}</Text>
      </View>
    )
  }

  const ours = game.homeTeamId === team.id ? 'home' : 'away'
  const members = players.filter((p) => p.clubId === team.clubId)
  const matches = matchSheetPlayers(
    fetch.played[ours], members, new Set([...selection, ...team.playerIds]), sheetLicenceFederation(where.source),
  )
  const check = checkLineup(matches, selection)
  const mayManage = !!user && mayManageTeam(user, team)
  // A score entered otherwise is said, and replaced on request (#866).
  const conflict = sheetScoreConflict(game, fetch, { matchDays, groups, divisions })
  const mayReplaceScore = mayImportPoolResults(
    user, groups.find((g) => g.id === where.groupId), { teams, divisions, competitions })
  const nobody = check.unknown.filter((m) => !m.ambiguous)
  const several = check.unknown.filter((m) => m.ambiguous)

  const lines: string[] = updated
    ? ['Composition mise à jour d’après la feuille.']
    : check.agrees
      ? ['La composition correspond à la feuille.']
      : [
        ...(selection.length === 0 ? ['Aucune composition n’avait été faite.'] : []),
        ...(check.missing.length > 0 ? [`A joué sans être dans la composition : ${check.missing.map(nameOf).join(', ')}.`] : []),
        ...(check.extra.length > 0 && selection.length > 0
          ? [`Dans la composition sans avoir joué : ${check.extra.map(nameOf).join(', ')}.`] : []),
        ...(nobody.length > 0 ? [`Personne au club sous ce nom : ${nobody.map((m) => m.name).join(', ')} — à ajouter à la main.`] : []),
        ...(several.length > 0 ? [`Plusieurs membres du club portent ce nom : ${several.map((m) => m.name).join(', ')} — à choisir à la main.`] : []),
      ]

  return (
    <View style={styles.card} testID="played-lineup">
      <Text style={styles.sectionTitle}>Qui a joué</Text>
      <SideList side={fetch.played.home} label="Recevant" matches={ours === 'home' ? matches : undefined} testID="played-home" />
      <SideList side={fetch.played.away} label="Visiteur" matches={ours === 'away' ? matches : undefined} testID="played-away" />
      {conflict ? (
        <View style={styles.conflict} accessibilityRole="alert" testID="played-score-differs">
          <Text style={styles.conflictTxt}>
            {game.scoreImported
              ? `La feuille publie maintenant ${formatScore(conflict.sheet)}.`
              : typedScoreWarning(conflict.stored, conflict.sheet, RESULTS_SOURCE_ARTICLE[where.source])}
          </Text>
          {mayReplaceScore ? (
            <TouchableOpacity
              style={styles.update}
              onPress={() => void setGameScore(game.id, conflict.sheet, true)}
              accessibilityRole="button"
              testID="played-score-replace"
            >
              <Text style={styles.updateTxt}>Prendre le score de la feuille</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
      <View style={styles.check} testID="played-status">
        {lines.map((line) => <Text key={line} style={styles.checkTxt}>{line}</Text>)}
      </View>
      {!updated && !check.agrees && mayManage && check.playedIds.length > 0 ? (
        <TouchableOpacity
          style={styles.update}
          onPress={() => {
            // The app's setter takes the team first.
            void setGameSelection(team.id, game.id, check.playedIds, isWholeSheet(check))
            setUpdated(true)
          }}
          accessibilityRole="button"
          testID="played-update"
        >
          <Text style={styles.updateTxt}>Mettre la composition à jour</Text>
        </TouchableOpacity>
      ) : null}
      <PartiesList parties={fetch.played.parties} testID="played-parties" />
    </View>
  )
}

/** One side of a match sheet. Also the poule's rencontres' (#865, PoolRounds). */
export function SideList({ side, label, matches, testID }: {
  side: PlayedSide
  label: string
  matches?: SheetPlayerMatch[]
  testID: string
}) {
  return (
    <View style={styles.side} testID={testID}>
      <View style={styles.sideHead}>
        <Text style={styles.team} numberOfLines={1}>{side.teamName}</Text>
        <Text style={styles.meta}>{label}{side.score !== null ? ` · ${side.score}` : ''}</Text>
      </View>
      {side.players.map((p, i) => {
        const unknown = matches && !matches[i]?.playerId
        const ranking = sheetPlayerRanking(p)
        return (
          <View key={`${p.name}-${i}`} style={styles.player}>
            <Text style={[styles.name, unknown && styles.unknown]} numberOfLines={1}>{p.name}</Text>
            <Text style={styles.meta}>
              {ranking ? `${ranking} · ` : ''}{p.wins}/{p.singles}
            </Text>
          </View>
        )
      })}
    </View>
  )
}

/**
 * Who won against whom: each game of the sheet, home side first, the winner
 * ticked as well as bold — weight alone is easy to miss. The two names meet
 * in the middle, the tick outside, so a pairing reads at any width. Also the
 * poule's rencontres' (#865, PoolRounds). Nothing when the sheet prints no
 * game.
 */
export function PartiesList({ parties, testID }: { parties: PlayedPartie[]; testID: string }) {
  if (parties.length === 0) return null
  return (
    <View testID={testID}>
      <Text style={styles.partiesTitle}>Parties</Text>
      {parties.map((p, i) => {
        const home = p.home.join(' / ') || '—'
        const away = p.away.join(' / ') || '—'
        const winner = p.winner === 'home' ? home : p.winner === 'away' ? away : null
        const tick = <Ionicons name="checkmark" size={13} color={colors.successText} />
        return (
          <View
            key={i}
            style={styles.partie}
            accessible
            accessibilityLabel={`${home} contre ${away}${winner ? `, gagné par ${winner}` : ''}`}
          >
            <View style={[styles.partieSide, styles.partieHome]}>
              {p.winner === 'home' ? tick : null}
              <Text style={[styles.partieName, styles.partieHomeName, p.winner === 'home' && styles.partieWon]}>{home}</Text>
            </View>
            <View style={styles.partieSide}>
              <Text style={[styles.partieName, p.winner === 'away' && styles.partieWon]}>{away}</Text>
              {p.winner === 'away' ? tick : null}
            </View>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  partiesTitle: { fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary, marginBottom: 2, textAlign: 'center' },
  partie: { flexDirection: 'row', gap: 20, paddingVertical: 4 },
  partieSide: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  partieHome: { justifyContent: 'flex-end' },
  partieName: { flexShrink: 1, fontSize: 12, color: colors.textSecondary },
  partieHomeName: { textAlign: 'right' },
  partieWon: { fontFamily: fonts.semiBold, color: colors.textPrimary },
  card: {
    backgroundColor: colors.card, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 14, gap: 8,
  },
  sectionTitle: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2,
  },
  fetch: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 44 },
  fetchTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.accent },
  note: { fontSize: 14, color: colors.textSecondary },
  side: { borderWidth: 1, borderColor: colors.border, borderRadius: 10 },
  sideHead: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8,
    paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  team: { flex: 1, minWidth: 0, fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  player: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  name: { flex: 1, minWidth: 0, fontSize: 14, color: colors.textPrimary },
  unknown: { fontStyle: 'italic', color: colors.warningText },
  meta: { fontSize: 12, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  check: { backgroundColor: '#f8fafc', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, gap: 4 },
  conflict: { backgroundColor: '#FEF3C7', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, gap: 8 },
  conflictTxt: { fontSize: 14, color: colors.warningText },
  checkTxt: { fontSize: 14, color: colors.textPrimary },
  update: {
    alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16,
    borderRadius: 10, backgroundColor: colors.accent,
  },
  updateTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: '#fff' },
})
