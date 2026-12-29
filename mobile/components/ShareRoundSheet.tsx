import { useEffect, useMemo, useRef, useState } from 'react'
import { Linking, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import { Sheet } from '@/components/Sheet'
import { SelectionList, selection } from '@/components/Selection'
import { Switcher } from '@/components/Switcher'
import { RoundFlyer, type RoundFlyerHandle } from '@/components/RoundFlyer'
import { useAppData } from '@/contexts/DataContext'
import { apiUrl } from '@/constants/api'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { sharePng } from '@/utils/imageShare'
import { whatsAppShareUrl } from '@shared/lib/gameShare'
import {
  roundFlyer, roundHasResults, roundMessage, roundShare, roundShareUrl, type RoundShareKind,
} from '@shared/lib/roundShare'

const WHATSAPP_GREEN = '#25D366'
/** How long a logo may take before the flyer goes without it. */
const LOGO_TIMEOUT_MS = 4000

type Notice = 'text' | 'link' | 'update' | 'failed' | null

/**
 * « Partager la journée » (#783) — the web's `ShareRoundDialog`, row for row:
 * the text with a line per match, the link alone, or the flyer as a picture —
 * of its programme, or once a score is in, of its results (#793).
 *
 * Opens on the journée the screen is on, with its own switcher: the tablet's
 * matrix shows several and has none selected. One phase, so one federation —
 * the one on screen (#645).
 */
export function ShareRoundSheet({ clubId, phaseId, numbers, initialNumber, onClose }: {
  clubId: string
  phaseId: string
  /** The journées of the phase, in order. */
  numbers: number[]
  initialNumber: number
  onClose: () => void
}) {
  const { teams, games, matchDays, groups, divisions, clubs } = useAppData()
  const [number, setNumber] = useState(initialNumber)
  const [notice, setNotice] = useState<Notice>(null)
  const [sharing, setSharing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const flyerRef = useRef<RoundFlyerHandle>(null)

  const club = clubs.find((c) => c.id === clubId)
  const logoUri = club?.logoUpdatedAt
    ? `${apiUrl(`/clubs/${clubId}/logo`)}?v=${encodeURIComponent(club.logoUpdatedAt)}`
    : null
  // The snapshot does not wait for an image: the flyer is offered once the
  // logo has drawn — or without it, if it never does.
  const [logo, setLogo] = useState<'loading' | 'ready' | 'none'>(logoUri ? 'loading' : 'none')
  useEffect(() => {
    if (logo !== 'loading') return
    const timer = setTimeout(() => setLogo('none'), LOGO_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [logo])

  const round = useMemo(
    () => roundShare({ clubId, phaseId, number, teams, games, matchDays, groups, divisions: divisions ?? [], clubs }),
    [clubId, phaseId, number, teams, games, matchDays, groups, divisions, clubs],
  )
  // The results once there is one to share (#793), the programme before —
  // and whichever the member picked, while this journée has both.
  const hasResults = roundHasResults(round)
  const [picked, setPicked] = useState<RoundShareKind | null>(null)
  const kind: RoundShareKind = hasResults ? (picked ?? 'resultats') : 'programme'
  const layout = useMemo(() => roundFlyer(round, kind, { hasLogo: logo !== 'none' }), [round, kind, logo])
  const url = roundShareUrl({ phaseId, number })
  const message = roundMessage(round, kind, url)
  const preview = roundMessage(round, kind, '')
  const empty = round.games.length === 0
  // Collapsed to the thumbnail's height, as on the web: nine matches of text
  // pushed the choices off the sheet. React Native says nothing reliable of
  // how many lines a truncated text would have taken (`onTextLayout` differs
  // by platform), so the toggle is offered past what six lines hold — the
  // title and two matches, each of which may wrap once.
  const collapsible = round.games.length > 2
  const index = numbers.indexOf(number)

  const go = (n: number) => {
    setNumber(n)
    setNotice(null)
  }

  async function copy(text: string, what: 'text' | 'link') {
    await Clipboard.setStringAsync(text)
    setNotice(what)
  }

  async function shareText() {
    try {
      const result = await Share.share({ message })
      if (result.action === Share.sharedAction) onClose()
    } catch {
      /* nothing to share to: stay on the choices */
    }
  }

  // The system sheet is presented over this one, which closes once it is
  // done: iOS presents on the topmost controller not being dismissed (#747).
  async function shareFlyer() {
    if (!flyerRef.current || sharing) return
    setSharing(true)
    setNotice(null)
    try {
      const png = await flyerRef.current.toPng()
      const result = kind === 'resultats'
        ? await sharePng(png, `resultats-journee-${number}.png`, `Résultats journée ${number}`)
        : await sharePng(png, `journee-${number}.png`, `Journée ${number}`)
      if (result === 'shared') onClose()
      else setNotice(result === 'unavailable' ? 'update' : 'failed')
    } catch {
      setNotice('failed')
    } finally {
      setSharing(false)
    }
  }

  return (
    <Sheet onClose={onClose} testID="share-round-sheet">
      <Text style={selection.title}>Partager la journée</Text>
      {numbers.length > 1 ? (
        <Switcher
          testID="share-round-journee"
          title={`Journée ${number}`}
          onPrev={index > 0 ? () => go(numbers[index - 1]) : undefined}
          onNext={index >= 0 && index < numbers.length - 1 ? () => go(numbers[index + 1]) : undefined}
        />
      ) : null}
      {hasResults ? (
        <View style={s.segments} accessibilityRole="radiogroup" accessibilityLabel="Que partager">
          {([['programme', 'Programme'], ['resultats', 'Résultats']] as const).map(([value, label]) => (
            <TouchableOpacity
              key={value}
              testID={`share-round-kind-${value}`}
              style={[s.segment, kind === value && s.segmentOn]}
              onPress={() => { setPicked(value); setNotice(null) }}
              accessibilityRole="radio"
              accessibilityState={{ selected: kind === value }}
            >
              <Text style={[s.segmentTxt, kind === value && s.segmentTxtOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
      {empty ? (
        <Text style={s.preview} testID="share-round-empty">Aucun match du club sur cette journée.</Text>
      ) : (
        <View style={s.previewRow}>
          <View style={s.flyerFrame}>
            <RoundFlyer
              ref={flyerRef}
              layout={layout}
              displaySize={FLYER_THUMB}
              logoUri={logo === 'none' ? null : logoUri}
              onLogoLoad={() => setLogo((l) => (l === 'loading' ? 'ready' : l))}
            />
          </View>
          <View style={s.previewText}>
            <Text
              style={s.previewBody}
              numberOfLines={collapsible && !expanded ? PREVIEW_LINES : undefined}
              testID="share-round-message"
            >
              {preview}
            </Text>
            {collapsible ? (
              <TouchableOpacity
                testID="share-round-expand"
                onPress={() => setExpanded((e) => !e)}
                style={s.expand}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
              >
                <Text style={s.expandTxt}>{expanded ? 'Réduire' : 'Voir tout le texte'}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      )}
      <SelectionList>
        <Row
          testID="share-round-whatsapp"
          icon={<Ionicons name="logo-whatsapp" size={22} color={WHATSAPP_GREEN} />}
          label="Envoyer sur WhatsApp"
          disabled={empty}
          onPress={() => {
            void Linking.openURL(whatsAppShareUrl(message)).catch(() => {})
            onClose()
          }}
        />
        <Row
          testID="share-round-copy-text"
          icon={<Ionicons name={notice === 'text' ? 'checkmark' : 'copy-outline'} size={22} color={colors.textSecondary} />}
          label={notice === 'text' ? 'Texte copié' : 'Copier le texte'}
          disabled={empty}
          onPress={() => copy(message, 'text')}
        />
        <Row
          testID="share-round-copy-link"
          icon={<Ionicons name={notice === 'link' ? 'checkmark' : 'link-outline'} size={22} color={colors.textSecondary} />}
          label={notice === 'link' ? 'Lien copié' : 'Copier le lien'}
          onPress={() => copy(url, 'link')}
        />
        <Row
          testID="share-round-flyer-share"
          icon={<Ionicons name="image-outline" size={22} color={colors.textSecondary} />}
          label={logo === 'loading' || sharing ? 'Préparation de l’affiche…' : 'Partager l’affiche'}
          hint={
            notice === 'update'
              ? 'Mettez l’app à jour pour partager l’affiche.'
              : notice === 'failed'
                ? 'Impossible de partager l’affiche.'
                : undefined
          }
          disabled={empty || logo === 'loading' || sharing}
          onPress={shareFlyer}
        />
        <Row
          testID="share-round-native"
          icon={<Ionicons name="share-outline" size={22} color={colors.textSecondary} />}
          label="Autres applications…"
          disabled={empty}
          onPress={shareText}
        />
      </SelectionList>
      <View style={selection.actions}>
        <TouchableOpacity testID="share-round-close" style={selection.cancelBtn} onPress={onClose}>
          <Text style={selection.cancelTxt}>Fermer</Text>
        </TouchableOpacity>
      </View>
    </Sheet>
  )
}

const FLYER_THUMB = 104
/** What fits beside the thumbnail at 12 pt. */
const PREVIEW_LINES = 6

function Row({ icon, label, hint, onPress, disabled, testID }: {
  icon: React.ReactNode
  label: string
  hint?: string
  onPress: () => void
  disabled?: boolean
  testID: string
}) {
  return (
    <TouchableOpacity
      testID={testID}
      style={[s.row, disabled && s.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={hint ? `${label}. ${hint}` : label}
    >
      <View style={s.icon}>{icon}</View>
      <View style={s.body}>
        <Text style={s.label}>{label}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
    </TouchableOpacity>
  )
}

const s = StyleSheet.create({
  segments: {
    flexDirection: 'row', gap: 4, padding: 4, marginTop: 8,
    borderRadius: 10, backgroundColor: '#f1f5f9',
  },
  segment: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  segmentTxt: { fontSize: 14, fontFamily: fonts.medium, color: colors.textSecondary },
  segmentTxtOn: { color: colors.textPrimary },
  previewRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 10, marginBottom: 4 },
  flyerFrame: {
    width: FLYER_THUMB, height: FLYER_THUMB, borderRadius: 8, overflow: 'hidden',
    borderWidth: 1, borderColor: colors.border,
  },
  preview: { fontSize: 13, color: colors.textSecondary, marginTop: 8, marginBottom: 4 },
  previewText: { flex: 1 },
  previewBody: { fontSize: 12, lineHeight: 17, color: colors.textSecondary },
  expand: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  expandTxt: { fontSize: 13, fontFamily: fonts.medium, color: colors.accent },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 6,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  disabled: { opacity: 0.45 },
  icon: { width: 28, alignItems: 'center' },
  body: { flex: 1, gap: 1 },
  label: { fontSize: 15, fontFamily: fonts.medium, color: colors.textPrimary },
  hint: { fontSize: 12, color: colors.textSecondary },
})
