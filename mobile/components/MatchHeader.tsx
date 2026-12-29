import type { ReactNode } from 'react'
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '@/constants/colors'
import { TeamBadge } from '@/components/TeamBadge'
import { todayIso } from '@/utils/weeks'
import { fonts } from '@/constants/typography'
import { openMaps } from '@/utils/club'
import { venueText, type MatchVenue } from '@shared/lib/venue'
import { divisionShortName } from '@shared/lib/divisionNames'

/**
 * Days-until label from a YYYY-MM-DD match date, and `null` for a match that
 * has been played — there is nothing left to count down, and a badge is not
 * the place to say so.
 *
 * It used to answer "Aujourd'hui" for everything at or before today (#561),
 * which is how a match played the day before came to announce itself as
 * today's, in orange, directly above its own printed date of the day before.
 * The accueil no longer hands it a past match, but a label that asserts the
 * day has to be right on its own: it is the only line on the card claiming to
 * know what day it is.
 */
function countdownLabel(dateStr: string): string | null {
  const today = new Date(todayIso() + 'T00:00:00')
  const d = new Date(dateStr + 'T00:00:00')
  const days = Math.round((d.getTime() - today.getTime()) / 86_400_000)
  if (days < 0) return null
  if (days === 0) return "Aujourd'hui"
  if (days === 1) return 'Demain'
  return `Dans ${days} jours`
}

// Shared match header — badges (J#, division, team), optional countdown,
// home/away matchup, date·time, and venue. Used by the Accueil next-match
// card and the match detail screen so they stay identical.
export function MatchHeader({
  matchDayNumber,
  divisionLabel,
  poolLabel,
  teamColor,
  teamNumber,
  clubOpponent,
  isHome,
  teamName,
  opponentName,
  matchDayDate,
  time,
  confirmed = true,
  venueLabel,
  venue,
  showCountdown,
  label,
  labelMine,
  onShare,
  result,
}: {
  matchDayNumber: number
  divisionLabel?: string
  poolLabel?: string
  teamColor?: string
  teamNumber: number
  /**
   * The other side, when it is the club's too (#886): one card stands for the
   * match, so it carries both badges, in the title's order, and reads as a
   * home match — the hall is the club's whichever side is looked at.
   */
  clubOpponent?: { color?: string; number: number }
  isHome: boolean
  teamName: string
  opponentName: string
  matchDayDate: string
  time?: string
  /**
   * False while the receiving club's playing day is unknown (#429): the FFTT's
   * nominal date is then a guess, so it is marked and no calendar is offered.
   */
  confirmed?: boolean
  venueLabel?: string
  /**
   * The venue in full (#611) — the hall's name and its address, or the home
   * club's town when no address is on file, and a tap that opens the maps app. Takes the place of `venueLabel`, which stays the short
   * form for the cards that list several matches.
   */
  venue?: MatchVenue
  showCountdown?: boolean
  /** Optional badge shown right of the team (e.g. "Mon équipe" / "Renfort"). */
  label?: string
  labelMine?: boolean
  /**
   * « Partager le match » (#747): an icon right of the date and venue lines.
   * « Ajouter à mon agenda » lives in its menu now, not beside it (#416, #426).
   */
  onShare?: () => void
  /**
   * The match's result (#801), right under the title whose order it follows —
   * `GameResult`, which says nothing before the day of the match.
   */
  result?: ReactNode
}) {
  const dateLabel = new Date(matchDayDate + 'T12:00:00').toLocaleDateString('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long',
  })
  const title = isHome ? `${teamName} – ${opponentName}` : `${opponentName} – ${teamName}`
  const countdown = showCountdown ? countdownLabel(matchDayDate) : null
  const venueInfo = venue ? venueText(venue) : null
  const opponentBadge = clubOpponent
    ? <TeamBadge color={clubOpponent.color} label={`Équipe ${clubOpponent.number}`} />
    : null

  return (
    <View style={s.wrap}>
      <View style={s.badgeRow}>
        <View style={[s.badges, clubOpponent && s.badgesWrap]}>
          <Text style={s.badge}>J{matchDayNumber}</Text>
          {divisionLabel ? <Text style={s.badge}>{divisionShortName(divisionLabel)}</Text> : null}
          {poolLabel ? <Text style={s.badge}>{poolLabel}</Text> : null}
          {isHome ? null : opponentBadge}
          <TeamBadge color={teamColor} label={`Équipe ${teamNumber}`} />
          {label ? (
            <View style={[s.label, labelMine && s.labelMine]}>
              <Text style={[s.labelTxt, labelMine && s.labelTxtMine]}>{label}</Text>
            </View>
          ) : null}
          {isHome ? opponentBadge : null}
        </View>
        {countdown ? (
          <View style={s.countdown}>
            <Ionicons name="time-outline" size={12} color={colors.warning} />
            <Text style={s.countdownTxt}>{countdown}</Text>
          </View>
        ) : null}
      </View>

      <View style={s.titleRow}>
        <Ionicons
          name={isHome || clubOpponent ? 'home' : 'paper-plane-outline'}
          size={15}
          color={colors.textSecondary}
          style={{ marginTop: 3 }}
        />
        <Text style={s.title}>{title}</Text>
      </View>

      {result}

      <View style={s.metaBlock}>
        <View style={s.metaLines}>
          <View style={s.metaRow}>
            <Ionicons
              name={confirmed ? 'calendar-outline' : 'alert-circle-outline'}
              size={14}
              color={confirmed ? colors.textSecondary : colors.warningText}
            />
            <Text style={[s.meta, !confirmed && s.metaUnconfirmed]}>
              {!confirmed ? 'Date à confirmer · ' : ''}{dateLabel}{time ? ` · ${time}` : ''}
            </Text>
          </View>
          {venueInfo ? (
            <TouchableOpacity
              style={[s.metaRow, venueInfo.name ? s.venueTwoLines : null]}
              onPress={() => void openMaps(venueInfo.query)}
              hitSlop={8}
              accessibilityRole="link"
              accessibilityLabel={`${venueInfo.name ? `${venueInfo.name}, ` : ''}${venueInfo.line} — ouvrir dans le plan`}
              testID="match-venue"
            >
              <Ionicons
                name="location-outline"
                size={14}
                color={colors.textSecondary}
                style={venueInfo.name ? s.venueIconTop : undefined}
              />
              {/* The hall, then where it is: two lines, the way an address is written. */}
              <View style={s.venueLines}>
                {venueInfo.name ? <Text style={s.meta}>{venueInfo.name}</Text> : null}
                <Text style={[s.meta, s.venueAddress]}>{venueInfo.line}</Text>
              </View>
            </TouchableOpacity>
          ) : venueLabel ? (
            <View style={s.metaRow}>
              <Ionicons name="location-outline" size={14} color={colors.textSecondary} />
              <Text style={s.meta}>{venueLabel}</Text>
            </View>
          ) : null}
        </View>
        {onShare ? (
          <TouchableOpacity
            style={s.shareBtn}
            onPress={onShare}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Partager le match"
            testID="match-share"
          >
            <Ionicons name="share-outline" size={22} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { gap: 8 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  // Two teams and « Mon équipe » are wider than a phone.
  badgesWrap: { flexWrap: 'wrap' },
  badge: {
    fontSize: 11, fontFamily: fonts.semiBold, color: colors.textSecondary,
    backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, overflow: 'hidden',
  },
  label: {
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8,
    backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border,
  },
  labelMine: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  labelTxt: { fontSize: 11, fontFamily: fonts.semiBold, color: colors.textSecondary },
  labelTxtMine: { color: colors.accent },
  countdown: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#fef3c7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8,
  },
  countdownTxt: { fontSize: 12, fontFamily: fonts.semiBold, color: colors.warning },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  title: { flex: 1, fontSize: 16, fontFamily: fonts.bold, color: colors.textPrimary, lineHeight: 21 },
  metaBlock: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  metaLines: { flex: 1, gap: 6 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meta: { fontSize: 13, color: colors.textSecondary, flexShrink: 1 },
  metaUnconfirmed: { color: colors.warningText },
  // Level with the first line rather than centred on both: centred, the pin
  // would point between the hall and its street.
  venueTwoLines: { alignItems: 'flex-start' },
  venueIconTop: { marginTop: 2 },
  venueLines: { flexShrink: 1, gap: 2 },
  // Underlined as the web's link is: the one line of the header that goes
  // somewhere, and nothing else about it says so.
  venueAddress: { textDecorationLine: 'underline', textDecorationColor: colors.border },
  // Bare, like the team header's WhatsApp icon — the app's icon buttons carry
  // no chrome, and hitSlop rather than padding gives them their target.
  shareBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
})
