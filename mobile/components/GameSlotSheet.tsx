import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { Sheet } from '@/components/Sheet'
import { SelectionActions, selection } from '@/components/Selection'
import { Chip, ChipRow, DateField, FieldLabel, TimeField } from '@/components/TrainingFields'
import { trainingFieldStyles as f } from '@/utils/trainingForm'
import { gameDate, gameTime, isSlotConfirmed } from '@/utils/matchdays'
import { todayIso } from '@/utils/weeks'
import { parseGameTime } from '@shared/lib/calendar'
import { longDate } from '@shared/lib/pushNotifications'
import { dateInSeason, seasonBounds } from '@shared/lib/seasonDates'
import type { Game, MatchDay, Team } from '@shared/types'

// ---------------------------------------------------------------------------
// « Modifier le match » (#861) — its date and its time, for whoever may move it
// (`mayMoveGame`). The opponent, who receives, and creating a match stay on the
// web.
//
// The calendar holds the match's season and nothing else: a year typed wrong is
// exactly what sent a J6 a year back, ahead of J1 (#859). A match already
// stored outside its season opens on the date it should have, and says so.
// ---------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0')

/** "20h", "19h30" → "20:00", "19:30", as `TimeField` holds it; '' if unknown. */
function toField(time: string): string {
  const parsed = parseGameTime(time)
  return parsed ? `${pad(parsed.hours)}:${pad(parsed.minutes)}` : ''
}

export function GameSlotSheet({
  game, matchDay, homeTeam, seasonId, matchup, onClose,
}: {
  game: Game
  matchDay: MatchDay
  homeTeam: Team | undefined
  seasonId: string | undefined
  matchup: string
  onClose: () => void
}) {
  const { moveGame } = useAppData()
  const storedDate = gameDate(game, matchDay)
  const storedTime = toField(gameTime(game, matchDay, homeTeam))
  const [date, setDate] = useState(() => dateInSeason(storedDate, seasonId))
  const [time, setTime] = useState(storedTime)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const season = seasonBounds(seasonId)
  const misdated = dateInSeason(storedDate, seasonId) !== storedDate
  // Stored the way every import and the web write it: « 19h30 ».
  const slot = { date, ...(time ? { time: time.replace(':', 'h') } : {}) }
  // A date alone at a club whose playing day is unknown would still print as
  // « à confirmer » (#287): the hour is what makes it a slot.
  const needsTime = !time && !isSlotConfirmed({ ...slot, source: 'manual' }, matchDay, homeTeam)
  const changed = date !== storedDate || time !== storedTime

  async function save() {
    setError(null)
    setSaving(true)
    const refusal = await moveGame(game.id, slot)
    setSaving(false)
    if (refusal) setError(refusal)
    else onClose()
  }

  return (
    <Sheet onClose={onClose} testID="game-slot-sheet" maxHeight="92%">
      <View style={s.frame}>
        <Text style={selection.title}>Modifier le match</Text>
        <Text style={s.matchup}>Journée {matchDay.number} · {matchup}</Text>
        <ScrollView style={s.body} contentContainerStyle={s.bodyContent} keyboardShouldPersistTaps="handled">
          {misdated && (
            <Text testID="game-slot-misdated" style={s.warning}>
              La date enregistrée, le {longDate(storedDate)} {storedDate.slice(0, 4)}, n’est pas dans la saison.
              Vérifiez celle proposée ici.
            </Text>
          )}
          <DateField
            testID="game-slot-date"
            label="Date"
            value={date}
            onChange={setDate}
            today={todayIso()}
            min={season?.start ?? storedDate}
            max={season?.end}
          />
          {time ? (
            <TimeField label="Heure" value={time} onChange={setTime} testID="game-slot-time" />
          ) : (
            <View style={f.field}>
              <FieldLabel>Heure</FieldLabel>
              <ChipRow>
                <Chip testID="game-slot-time-set" label="Choisir une heure" on={false} onPress={() => setTime('20:00')} />
              </ChipRow>
              {needsTime && <Text style={f.hint}>Indiquez l’heure pour confirmer la date.</Text>}
            </View>
          )}
        </ScrollView>
        {error && <Text testID="game-slot-error" style={s.error}>{error}</Text>}
        <SelectionActions
          onCancel={onClose}
          onSave={save}
          saveDisabled={saving || !changed || needsTime}
          cancelTestID="game-slot-cancel"
          saveTestID="game-slot-save"
        />
      </View>
    </Sheet>
  )
}

const s = StyleSheet.create({
  frame: { flexShrink: 1 },
  body: { flexShrink: 1, marginBottom: 12 },
  bodyContent: { gap: 16, paddingBottom: 8 },
  matchup: { fontSize: 14, color: colors.textSecondary, marginBottom: 12 },
  warning: { fontSize: 13, color: '#92400E' },
  error: { fontSize: 14, color: colors.danger, fontFamily: fonts.medium, marginBottom: 8 },
})
