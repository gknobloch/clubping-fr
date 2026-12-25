import { useMemo, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { SideList } from '@/components/PlayedLineup'
import { Switcher } from '@/components/Switcher'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { formatMatchDayRange } from '@/utils/matchdays'
import { RESULTS_FETCHERS } from '@/utils/poolResultsFetchers'
import { getTeamName } from '@/utils/roles'
import type { PlayedGame, PlayedGameFetch } from '@shared/lib/ffttGameSheet'
import { fetchPlayedGameFrom, mayImportPoolResults, playedGameMessage, resultsSourceOf } from '@shared/lib/poolResults'
import { missingRoundGames, poolGameWhen, poolRounds, type PoolRoundGame } from '@shared/lib/poolRounds'
import type { Game } from '@shared/types'

/**
 * « Rencontres de la poule » (#865): every rencontre of the poule, one
 * journée at a time, the other clubs' included — the web's `PoolRounds`, from
 * the same rule (`poolRounds`). A played one opens its match sheet, read from
 * the phone on demand: who played, and each game. Read-only.
 */
export function PoolRounds({ groupId, clubId }: { groupId: string; clubId?: string }) {
  const { user } = useAuth()
  const { groups, divisions, competitions, matchDays, games, teams, clubs } = useAppData()
  const { rounds, active } = useMemo(
    () => poolRounds(groupId, { groups, matchDays, games, teams }),
    [groupId, groups, matchDays, games, teams],
  )
  const [chosen, setChosen] = useState<number | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  // Kept per game, so leafing back to a journée does not read a sheet twice.
  const [sheets, setSheets] = useState<Record<string, PlayedGameFetch | 'loading'>>({})
  const group = groups.find((g) => g.id === groupId)
  const index = Math.max(0, rounds.findIndex((r) => r.number === (chosen ?? active)))
  const round = rounds[index]
  if (!group || !round) return null

  const source = resultsSourceOf(group, { divisions, competitions })
  const missing = missingRoundGames(
    round.missing, mayImportPoolResults(user, group, { teams, divisions, competitions }))
  const teamOf = (id: string) => teams.find((t) => t.id === id)
  const nameOf = (id: string) => {
    const t = teamOf(id)
    return t ? getTeamName(t, clubs) : '?'
  }

  const toggle = async (game: Game) => {
    if (open === game.id) return setOpen(null)
    setOpen(game.id)
    const known = sheets[game.id]
    // Anything but a sheet is asked again: it may be there by now.
    if (!source || known === 'loading' || (known && known.state === 'found')) return
    setSheets((s) => ({ ...s, [game.id]: 'loading' }))
    const fetched = await fetchPlayedGameFrom(
      game, { groupId, source }, { groups, divisions, matchDays, games, teams, clubs }, RESULTS_FETCHERS)
    setSheets((s) => ({ ...s, [game.id]: fetched }))
  }
  const go = (to: number) => {
    setChosen(rounds[to].number)
    setOpen(null)
  }

  const whenOf = ({ score, schedule, played }: PoolRoundGame) =>
    score ? null : played ? 'Résultat à venir' : poolGameWhen(schedule)

  const line = (entry: PoolRoundGame) => {
    const { game, score } = entry
    const when = whenOf(entry)
    return (
      <>
        <View style={styles.teams}>
          {([[game.homeTeamId, score?.home, score?.away], [game.awayTeamId, score?.away, score?.home]] as const)
            .map(([id, own, other]) => {
              const won = own !== undefined && other !== undefined && own > other
              const ours = !!clubId && teamOf(id)?.clubId === clubId
              return (
                <View key={id} style={styles.teamRow}>
                  <Text style={[styles.team, won && styles.won, ours && styles.ours]} numberOfLines={1}>{nameOf(id)}</Text>
                  {own !== undefined ? <Text style={[styles.score, won && styles.won]}>{own}</Text> : null}
                </View>
              )
            })}
        </View>
        {when ? <Text style={styles.when}>{when}</Text> : null}
      </>
    )
  }
  const spoken = (entry: PoolRoundGame) => {
    const { game, score } = entry
    return score
      ? `${nameOf(game.homeTeamId)} ${score.home}, ${nameOf(game.awayTeamId)} ${score.away}`
      : `${nameOf(game.homeTeamId)}, ${nameOf(game.awayTeamId)}, ${whenOf(entry)}`
  }

  return (
    <View style={styles.card} testID="pool-rounds">
      <Text style={styles.title}>Rencontres de la poule</Text>
      <View style={styles.switcher}>
        <Switcher
          title={`Journée ${round.number}`}
          subtitle={formatMatchDayRange(round.startDate, round.endDate)}
          onPrev={index > 0 ? () => go(index - 1) : undefined}
          onNext={index < rounds.length - 1 ? () => go(index + 1) : undefined}
          prevLabel="Journée précédente"
          nextLabel="Journée suivante"
        />
      </View>
      {round.games.map((entry) => {
        const { game, played } = entry
        if (!source || !played) {
          return (
            <View key={game.id} style={styles.row} accessible accessibilityLabel={spoken(entry)} testID={`pool-game-${game.id}`}>
              {line(entry)}
            </View>
          )
        }
        const expanded = open === game.id
        const fetched = sheets[game.id]
        return (
          <View key={game.id}>
            <TouchableOpacity
              style={styles.row}
              onPress={() => void toggle(game)}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={spoken(entry)}
              accessibilityHint="Affiche la feuille de match"
              testID={`pool-game-${game.id}`}
            >
              {line(entry)}
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
            </TouchableOpacity>
            {expanded && fetched ? (
              <View style={styles.sheet} testID={`pool-game-sheet-${game.id}`}>
                {fetched === 'loading'
                  ? <Text style={styles.note}>Lecture de la feuille…</Text>
                  : fetched.state !== 'found'
                    ? <Text style={styles.note}>{playedGameMessage(fetched, source)}</Text>
                    : <MatchSheetLines played={fetched.played} />}
              </View>
            ) : null}
          </View>
        )
      })}
      {round.games.length === 0 && !missing ? <Text style={styles.foot}>Aucune rencontre.</Text> : null}
      {missing ? <Text style={styles.foot} testID="pool-rounds-missing">{missing}</Text> : null}
    </View>
  )
}

function MatchSheetLines({ played }: { played: PlayedGame }) {
  return (
    <>
      <SideList side={played.home} label="Recevant" testID="pool-sheet-home" />
      <SideList side={played.away} label="Visiteur" testID="pool-sheet-away" />
      {played.parties.length > 0 ? (
        <View testID="pool-sheet-parties">
          <Text style={styles.partiesTitle}>Parties</Text>
          {played.parties.map((p, i) => {
            const home = p.home.join(' / ') || '—'
            const away = p.away.join(' / ') || '—'
            const winner = p.winner === 'home' ? home : p.winner === 'away' ? away : null
            return (
              <View
                key={i}
                style={styles.partie}
                accessible
                accessibilityLabel={`${home} contre ${away}${winner ? `, gagné par ${winner}` : ''}`}
              >
                <Text style={[styles.partieName, p.winner === 'home' && styles.partieWon]}>{home}</Text>
                <Text style={[styles.partieName, styles.partieAway, p.winner === 'away' && styles.partieWon]}>{away}</Text>
              </View>
            )
          })}
        </View>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card, marginHorizontal: 16, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, paddingVertical: 14,
  },
  title: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5, paddingHorizontal: 16, marginBottom: 6,
  },
  switcher: { paddingHorizontal: 8, paddingBottom: 8 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44,
    paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border,
  },
  teams: { flex: 1, minWidth: 0, gap: 2 },
  teamRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  team: { flex: 1, minWidth: 0, fontSize: 14, color: colors.textPrimary },
  score: { fontSize: 14, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  won: { fontFamily: fonts.semiBold },
  ours: { color: colors.accent },
  when: { fontSize: 12, color: colors.textSecondary },
  sheet: { paddingHorizontal: 16, paddingBottom: 14, gap: 8 },
  note: { fontSize: 14, color: colors.textSecondary },
  foot: { fontSize: 12, color: colors.textSecondary, paddingHorizontal: 16, paddingTop: 10 },
  partiesTitle: { fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary, marginBottom: 2 },
  partie: { flexDirection: 'row', gap: 12, paddingVertical: 4 },
  partieName: { flex: 1, minWidth: 0, fontSize: 12, color: colors.textSecondary },
  partieAway: { textAlign: 'right' },
  partieWon: { fontFamily: fonts.semiBold, color: colors.textPrimary },
})
