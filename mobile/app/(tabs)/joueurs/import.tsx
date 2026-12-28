import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { Screen, contentWidth } from '@/components/Screen'
import { PagerPosition, usePagerSwipe } from '@/components/Pager'
import { colors } from '@/constants/colors'
import { fonts, displayFonts } from '@/constants/typography'
import { canManageClub } from '@/utils/roles'
import { sortByName } from '@shared/lib/sortByName'
import {
  buildImportRows,
  defaultImportSelection,
  fetchClubLicencesFromBrowser,
  fetchFfttPlayerFromBrowser,
  fieldKey,
  importCandidates,
  listedMemberIds,
  personCandidates,
  playerImportDone,
  playerImportSummary,
  playerImportWrites,
  playersMissingFromFftt,
  presumedLinks,
  sameClubNumber,
  transferText,
  writableFields,
  type FfttLicence,
  type PlayerImportRow,
  type PlayerSyncField,
} from '@shared/lib/ffttPlayers'
import type { Player } from '@shared/types'
import { activePhaseOf, clubAffiliations } from '@shared/lib/federations'
import { fetchAgrDirectoryDirect, fetchAgrPlayers } from '@shared/lib/agrDirectory'
import { agrSiteOfAffiliation } from '@shared/lib/agrSites'
import { isAgrPlayerList, parseAgrPlayerListLines } from '@shared/lib/agrPlayerList'
import { readPdfLines } from '@/utils/api'
import { pickPdf as pickPdfFile } from '@/utils/documentPicker'
import type { ImportFederation } from '@shared/lib/ffttPlayers'
import { coversFederation } from '@shared/lib/adminScope'

// ---------------------------------------------------------------------------
// Importer les licenciés FFTT, au doigt (#555)
//
// The web has had this since #384, and #381 then hid it below `md:` — the
// review there is a table of every licence against every field, and 375px does
// not hold one. That was the right call for the table and the wrong one for
// the feature: a club officer updating a roster is standing in a gymnasium,
// not sitting at a desk.
//
// So the review is turned on its side. One licensee per card, swiped through
// like the match screen's neighbours (#552) — the same `Pager`, because this
// app has one carousel and this is it. What was a row of the table is now the
// card's own list of fields, each one still tickable on its own, which is the
// part of #384 worth keeping at any width: FFTT exports names unaccented and
// sometimes stale, and "take all of it" is not an answer a club can give.
//
// Nothing about *what* an import writes lives here: `playerImportWrites` is
// the one derivation, shared with the web, so the two screens cannot review
// the same listing and write different things.
// ---------------------------------------------------------------------------

type Status =
  /** A federation without an API (#681): waiting for its PDF, or its site did not give the list (#857). */
  | { kind: 'pick'; message?: string }
  | { kind: 'loading' }
  /** FFTT unreachable — offline, or their proxy down. */
  | { kind: 'error' }
  /** Reached, and it lists nobody for this club. */
  | { kind: 'empty' }
  | { kind: 'review' }
  | { kind: 'importing' }
  | { kind: 'done'; text: string }

/**
 * Where the deck on screen came from (#557).
 *
 * Not cosmetic: a club-wide listing says who holds a licence this season and a
 * single look-up says nothing at all about the other fifty-nine, so the two
 * differ in what they are allowed to write as much as in what they show.
 */
type Scope = 'club' | 'licence'

/** The one-licence field's own outcome, kept apart from the review's (#557). */
type Search =
  | { kind: 'idle' }
  | { kind: 'loading' }
  /** FFTT unreachable. */
  | { kind: 'error' }
  /** An unknown licence answers with an empty list, not an error. */
  | { kind: 'not_found' }
  /** It exists, and belongs to somebody else's club. */
  | { kind: 'foreign_club'; clubName: string; clubNumber: string }

export default function ImportPlayersScreen() {
  const { user } = useAuth()
  const {
    clubs, phases, seasons = [], players, users, playerPhasePoints, playerSeasonCategories,
    setClubSeasonLicences, applyPlayerImport, federations = [],
  } = useAppData()
  const router = useRouter()
  // `?federation=agr`: that federation's own list — read off the AGR's site
  // (#857), or from its PDF when that does not answer (#681) — instead of the FFTT's
  // listing. The review is the same; what differs is matched on the AGR
  // licence, filed under the AGR phase, and never renames a person (#648).
  const { federation: federationParam } = useLocalSearchParams<{ federation?: string }>()
  const fromPdf = !!federationParam && federationParam !== 'fftt'
  const federationShortName = federations.find((f) => f.id === federationParam)?.shortName
  const importFederation = useMemo<ImportFederation | undefined>(
    () => (fromPdf ? { id: federationParam!, shortName: federationShortName ?? federationParam! } : undefined),
    [fromPdf, federationParam, federationShortName],
  )

  const club = clubs.find((c) => c.id === user?.clubId)
  const affiliation = club && fromPdf
    ? clubAffiliations(club).find((a) => a.federationId === federationParam)
    : undefined
  const onSite = fromPdf && agrSiteOfAffiliation(affiliation) !== null
  const mayImport = !!user && !!club && canManageClub(user, club.id)
    && coversFederation(user, fromPdf ? federationParam! : 'fftt')
    && (fromPdf ? !!affiliation : !!club.affiliationNumber)

  // The phase the points land on, stated rather than chosen. The web offers a
  // picker; on a phone it would be one more decision in front of the thing the
  // member came to do, and the answer is the season being played every time
  // but the handful of days around a phase change. It is named on screen, and
  // whoever needs the other one has the web.
  const phase = useMemo(() => {
    if (fromPdf) return activePhaseOf(phases, federationParam)
    const ordered = [...phases].sort((a, b) => a.displayName.localeCompare(b.displayName))
    return activePhaseOf(phases) ?? ordered[ordered.length - 1]
  }, [phases, seasons, fromPdf, federationParam])

  const [status, setStatus] = useState<Status>(fromPdf && !onSite ? { kind: 'pick' } : { kind: 'loading' })
  /** The licensees with something to write — the deck being reviewed. */
  const [deck, setDeck] = useState<PlayerImportRow[]>([])
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /** Licensees FFTT lists that we already hold, field for field. */
  const [upToDate, setUpToDate] = useState(0)
  /** The club-wide listing the review came from, for who is licensed (#488). */
  const listing = useRef<FfttLicence[]>([])
  const [missing, setMissing] = useState<Player[]>([])
  const [scope, setScope] = useState<Scope>('club')
  const [licenceInput, setLicenceInput] = useState('')
  const [search, setSearch] = useState<Search>({ kind: 'idle' })
  /** The AGR knows the club under another number than ours (#857). */
  const [otherNumber, setOtherNumber] = useState('')
  /** Name matches the member has confirmed: licence number → member id (#566). */
  const [confirmed, setConfirmed] = useState<Map<string, string>>(new Map())

  const clubPlayers = useMemo(
    () => players.filter((p) => p.clubId === club?.id && p.status === 'active'),
    [players, club?.id],
  )

  /**
   * How to rebuild the deck from the data the fetch saw, given the name
   * matches confirmed since (#566).
   *
   * A ref holding a closure rather than a `useMemo` over `players`, and for the
   * reason `showRows` already states: a refetch landing mid-review must not
   * rebuild the deck under the member's finger. Accepting a suggestion has to
   * rebuild it, so the rule is captured once, when the licences arrive, and
   * replayed from exactly that snapshot.
   */
  const rebuild = useRef<(links: ReadonlyMap<string, string>) => PlayerImportRow[]>(() => [])

  /** Deck positions: which cards the deck holds, given those links. */
  const seat = (rows: PlayerImportRow[]) => {
    // Only the licensees with something to write go in the deck. On the web the
    // unchanged ones are rows of a table one glance takes in; here each is a
    // card to swipe past, and a club whose roster is already right would be
    // eighty swipes of "rien à écrire". The count says they were seen.
    const reviewable = rows.filter((r) => writableFields(r.fields).length > 0)
    setDeck(reviewable)
    setUpToDate(rows.length - reviewable.length)
    return reviewable
  }

  /**
   * Turn a set of licences into the deck being reviewed.
   *
   * Both sources land here — the club's whole listing and a single look-up —
   * so a licence is reviewed the same way however it was reached.
   */
  const showRows = useCallback((licences: FfttLicence[], nextScope: Scope) => {
    // Every member of the club, archived included, as candidates for a name
    // match (#566). This argument was `[]` on both clients, which is why a
    // licensee already held under a wrong number was recreated beside himself.
    const candidates = importCandidates(users, club?.id ?? '', importFederation)
    // People of other clubs this federation does not know (#731, #852).
    const persons = personCandidates(users, clubs, club?.id ?? '', importFederation)
    const make = (links: ReadonlyMap<string, string>) => buildImportRows(
      licences, players, playerPhasePoints, phase?.id ?? '', candidates,
      importFederation ? [] : playerSeasonCategories, importFederation ? undefined : phase?.seasonId, links,
      importFederation, persons, { clubId: club?.id ?? '', clubs, users },
    )
    rebuild.current = make
    const links = presumedLinks(make(new Map()))
    setConfirmed(links)
    setSelected(defaultImportSelection(seat(make(links))))
    setIndex(0)
    setScope(nextScope)
    setStatus({ kind: 'review' })
    // Read at call time rather than depended on: a refetch landing mid-review
    // must not rebuild the deck under the member's finger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase?.id, phase?.seasonId, club?.id, importFederation?.id])

  /**
   * Accept or withdraw a suggested match (#566).
   *
   * The card is rebuilt against that member, so its ticks are re-taken from the
   * new diff: the licence line — the wrong number giving way to FFTT's — only
   * becomes writable at this moment, and carrying the old ticks over would
   * leave unticked the one field just asked for. The deck never changes length
   * here (a confirmed row always has that licence line to write), so the card
   * under the finger stays the card under the finger.
   */
  const confirmLinks = (answers: ReadonlyArray<readonly [licence: string, memberId: string | null]>) => {
    const next = new Map(confirmed)
    for (const [licence, memberId] of answers) {
      if (memberId) next.set(licence, memberId)
      else next.delete(licence)
    }
    setConfirmed(next)
    const rebuilt = seat(rebuild.current(next))
    const answered = new Set(answers.map(([licence]) => licence))
    setSelected((prev) => {
      const keep = new Set([...prev].filter((k) => !answered.has(k.slice(0, k.indexOf(':')))))
      for (const r of rebuilt) {
        if (answered.has(r.licence.licence)) for (const f of writableFields(r.fields)) keep.add(fieldKey(r.licence.licence, f.key))
      }
      return keep
    })
  }
  const confirmLink = (licence: string, memberId: string | null) => confirmLinks([[licence, memberId]])

  // The club's namesakes, all at once (#771, the web's since #765): an AGR
  // list after the club's FFTT import names most of the licensees that import
  // just created — as many identical questions, one card each. One press
  // answers those the review could ask, each a single member of that name in
  // this club; a licensee of another club (`on: 'person'`) stays a question,
  // and every card keeps its « Annuler le rattachement ».
  const pendingNamesakes = deck.filter((r) => r.link?.on === 'name')
  const confirmAllNamesakes = () =>
    confirmLinks(pendingNamesakes.map((r) => [r.licence.licence, r.link!.id] as const))

  /**
   * The federation's PDF (#681): picked, read by the API — Hermes runs no
   * pdf.js —, then parsed here by the web's own parser. A list of another club
   * is refused: it would move its licensees into this one.
   */
  const pickPdf = useCallback(async () => {
    const picked = await pickPdfFile()
    if (picked === null) return
    if (picked === 'unavailable') {
      return setStatus({
        kind: 'pick',
        message: 'Cette version de l’app ne sait pas ouvrir un fichier : mettez-la à jour depuis le store, ou importez la liste depuis le site.',
      })
    }
    setStatus({ kind: 'loading' })
    const read = await readPdfLines(picked)
    if (!read.ok) return setStatus({ kind: 'pick', message: read.message })
    if (!isAgrPlayerList(read.lines)) {
      return setStatus({
        kind: 'pick',
        message: read.lines.length
          ? `Ce fichier n’est pas une liste de joueurs de l’${importFederation?.shortName ?? 'AGR'}.`
          : 'Ce PDF n’a pas de texte lisible : il faut la liste exportée, pas une photo.',
      })
    }
    const list = parseAgrPlayerListLines(read.lines)
    if ('error' in list) return setStatus({ kind: 'pick', message: list.error })
    if (affiliation?.affiliationNumber && list.affiliationNumber && list.affiliationNumber !== affiliation.affiliationNumber) {
      return setStatus({
        kind: 'pick',
        message: `Cette liste est celle de ${list.clubName} (n° ${list.affiliationNumber}), pas de ${club?.displayName}.`,
      })
    }
    if (list.licences.length === 0) return setStatus({ kind: 'empty' })
    setMissing([])
    showRows(list.licences, 'club')
  }, [affiliation?.affiliationNumber, club?.displayName, importFederation?.shortName, showRows])

  /** The list off the AGR's site, read by the phone itself: no CORS binds an app (#857). */
  const loadSite = useCallback(async () => {
    if (!club) return
    setStatus({ kind: 'loading' })
    setOtherNumber('')
    const result = await fetchAgrPlayers(club, (ref, site) => fetchAgrDirectoryDirect(ref, site))
    if (!result.ok) {
      return setStatus({ kind: 'pick', message: `${result.message} Réessayez, ou choisissez le PDF de la liste.` })
    }
    if (result.list.licences.length === 0) return setStatus({ kind: 'empty' })
    setOtherNumber(result.otherNumber ?? '')
    setMissing([])
    showRows(result.list.licences, 'club')
    // Read once, against the data of that moment — see `showRows`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [club?.id, showRows])

  const load = useCallback(async () => {
    if (onSite) return phase ? loadSite() : setStatus({ kind: 'pick' })
    if (fromPdf || !club?.affiliationNumber) return
    setStatus({ kind: 'loading' })
    setSearch({ kind: 'idle' })
    const licences = await fetchClubLicencesFromBrowser(club.affiliationNumber)
    if (licences === null) return setStatus({ kind: 'error' })
    // The endpoint is scoped by club number, but that is FFTT's word for it and
    // not ours — drop anything that came back for another club.
    const ours = licences.filter((l) => sameClubNumber(l.clubNumber, club.affiliationNumber))
    if (ours.length === 0) return setStatus({ kind: 'empty' })

    showRows(ours, 'club')
    setMissing(playersMissingFromFftt(ours, clubPlayers))

    // Who holds a validated licence this season is a fact about this listing,
    // not about which fields the member then ticks — so it is recorded now, and
    // for the whole club at once, since only a club-wide fetch can say who is
    // absent from it (#488). Best-effort: it is a by-product of the fetch, and
    // failing to record it must not stand between the member and the review.
    if (phase?.seasonId) {
      listing.current = ours
      setClubSeasonLicences(club.id, phase.seasonId, listedMemberIds(ours, clubPlayers)).catch(() => {})
    }
    // `players` and the rest are read at call time — see `showRows`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [club?.id, club?.affiliationNumber, phase?.id, phase?.seasonId, showRows, fromPdf, onSite, loadSite])

  /**
   * One licence, by number (#557) — the half of #384 the app did not carry.
   *
   * It is the look-up a phone is best at: somebody has just joined and is
   * reading their number out, and pulling sixty licences to find one of them is
   * the long way round.
   *
   * Nothing is recorded about the season's licences here, deliberately. That
   * set is a *replacement* for the club (#488): looking one licence up says
   * nothing about the other fifty-nine, and writing it would erase them.
   */
  const searchLicence = useCallback(async () => {
    const wanted = licenceInput.trim()
    if (!wanted) return
    Keyboard.dismiss()
    setSearch({ kind: 'loading' })
    const result = await fetchFfttPlayerFromBrowser(wanted)
    if (result === null) return setSearch({ kind: 'error' })
    if (result === 'not_found') return setSearch({ kind: 'not_found' })
    // A club admin administers one club: importing somebody else's licensee
    // would move them between clubs without anyone saying so.
    if (!sameClubNumber(result.clubNumber, club?.affiliationNumber)) {
      return setSearch({
        kind: 'foreign_club', clubName: result.clubName, clubNumber: result.clubNumber,
      })
    }
    setSearch({ kind: 'idle' })
    setMissing([])
    showRows([result], 'licence')
  }, [licenceInput, club?.affiliationNumber, showRows])

  useEffect(() => {
    if (mayImport) load()
  }, [mayImport, load])

  const writes = useMemo(
    () => playerImportWrites(deck, selected, {
      clubId: club?.id ?? '',
      phaseId: phase?.id ?? '',
      seasonId: fromPdf ? undefined : phase?.seasonId,
      newId: () => `player-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ...(importFederation ? { federationId: importFederation.id } : {}),
    }),
    [deck, selected, club?.id, phase?.id, phase?.seasonId, fromPdf, importFederation],
  )

  const nothingPicked = writes.created + writes.joined + writes.updated === 0

  const move = (direction: -1 | 1) =>
    setIndex((i) => Math.min(deck.length - 1, Math.max(0, i + direction)))
  const swipe = usePagerSwipe(move)

  const toggleField = (licence: string, key: PlayerSyncField['key']) => {
    setSelected((prev) => {
      const next = new Set(prev)
      const k = fieldKey(licence, key)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }

  /** Ignore this licensee entirely, or take them back — every field at once. */
  const setRow = (row: PlayerImportRow, taken: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const f of writableFields(row.fields)) {
        const k = fieldKey(row.licence.licence, f.key)
        if (taken) next.add(k)
        else next.delete(k)
      }
      return next
    })
  }

  /**
   * What the import will write, said once, in the way the platform says a
   * thing that is about to happen.
   *
   * The counts used to sit above the button, which is where a summary stops
   * being read: it is the line you scroll past on the way to the thing you
   * came to press. In the dialog it is the last thing between the decision and
   * the writing, and it costs one tap to back out of.
   */
  const confirmImport = () => {
    const summary = playerImportSummary(deck, selected, importFederation?.shortName)
      .map((l) => (l.detail ? `${l.text}\n${l.detail}` : l.text)).join('\n\n')
    Alert.alert('Importer ?', summary, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Importer', onPress: () => { void runImport() } },
    ])
  }

  const runImport = async () => {
    setStatus({ kind: 'importing' })
    try {
      await applyPlayerImport(writes)
      // Again, now that whoever this import creates exists (#852). Only a
      // club-wide listing may say it (#488), and it stays a by-product.
      if (scope === 'club' && !fromPdf && club && phase?.seasonId && listing.current.length > 0) {
        await setClubSeasonLicences(
          club.id, phase.seasonId, listedMemberIds(listing.current, clubPlayers, writes),
        ).catch(() => {})
      }
      setStatus({ kind: 'done', text: playerImportDone(writes) })
    } catch {
      // Say so and stay on the review: the ticks are still there, and the
      // member can try again. Claiming an import that never left the phone is
      // the one outcome worth this much care (#495).
      setStatus({ kind: 'review' })
      Alert.alert(
        'Import interrompu',
        "Une partie de l'import n'a pas été enregistrée. Vérifiez votre connexion et réessayez.",
      )
    }
  }

  if (!mayImport) {
    return (
      <Screen>
        <View style={s.centre}>
          <Text style={s.notice}>
            {club && fromPdf && !affiliation
              ? `Ce club n'est pas affilié à l'${importFederation?.shortName}.`
              : club && !fromPdf && !club.affiliationNumber
                ? "Ce club n'a pas de numéro d'affiliation FFTT."
                : "Seuls les administrateurs du club peuvent importer les licenciés."}
          </Text>
        </View>
      </Screen>
    )
  }

  if (status.kind === 'loading' || status.kind === 'importing') {
    return (
      <Screen>
        <View style={s.centre}>
          <ActivityIndicator color={colors.accent} />
          <Text style={s.notice}>
            {status.kind === 'loading'
              ? `Lecture de la liste ${importFederation?.shortName ?? 'FFTT'}…`
              : 'Enregistrement…'}
          </Text>
        </View>
      </Screen>
    )
  }

  if (status.kind === 'pick') {
    return (
      <Screen>
        <View style={s.centre}>
          <Text style={s.notice}>
            {club?.displayName}{affiliation?.affiliationNumber ? ` · n° ${affiliation.affiliationNumber}` : ''}
            {phase ? `\nClassement sur ${phase.displayName}` : ''}
          </Text>
          {!phase ? (
            <Text style={s.searchWarn}>
              Aucune phase active pour cette fédération : l’administrateur général la crée d’abord.
            </Text>
          ) : (
            <>
              {onSite && (
                <TouchableOpacity testID="import-read-site" style={s.primary} onPress={() => void loadSite()}>
                  <Text style={s.primaryTxt}>Réessayer le site de l’AGR</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity testID="import-pick-pdf" style={s.primary} onPress={() => void pickPdf()}>
                <Text style={s.primaryTxt}>Choisir le PDF de la liste {importFederation?.shortName}</Text>
              </TouchableOpacity>
            </>
          )}
          {status.message ? (
            <Text testID="import-pick-message" style={s.searchWarn} accessibilityRole="alert">{status.message}</Text>
          ) : null}
        </View>
      </Screen>
    )
  }

  if (status.kind === 'error' || status.kind === 'empty') {
    return (
      <Screen>
        <View style={s.centre}>
          <Text style={s.notice}>
            {status.kind === 'error'
              ? 'Impossible de contacter la FFTT. Réessayez plus tard.'
              : fromPdf
                ? 'Cette liste ne contient aucun licencié.'
                : `La FFTT ne liste aucun licencié pour le club n° ${club?.affiliationNumber}.`}
          </Text>
          <TouchableOpacity
            testID="import-retry"
            style={s.primary}
            onPress={fromPdf ? () => setStatus({ kind: 'pick' }) : load}
          >
            <Text style={s.primaryTxt}>Réessayer</Text>
          </TouchableOpacity>
        </View>
      </Screen>
    )
  }

  if (status.kind === 'done') {
    return (
      <Screen>
        <ScrollView contentContainerStyle={[s.scroll, contentWidth()]}>
          <View testID="import-done" style={s.doneCard}>
            <Ionicons name="checkmark-circle" size={32} color={colors.success} />
            <Text style={s.doneTitle}>Import terminé</Text>
            <Text style={s.doneBody}>
              {status.text}
            </Text>
          </View>
          {missing.length > 0 && <MissingNote missing={missing} />}
          <TouchableOpacity style={s.primary} onPress={() => router.back()}>
            <Text style={s.primaryTxt}>Retour aux joueurs</Text>
          </TouchableOpacity>
        </ScrollView>
      </Screen>
    )
  }

  // --- The review ----------------------------------------------------------
  const row = deck[index]

  return (
    <Screen>
      <ScrollView contentContainerStyle={[s.scroll, contentWidth()]} {...swipe}>
        <Text style={s.lede}>
          {club?.displayName} · n° {fromPdf ? affiliation?.affiliationNumber : club?.affiliationNumber}
        </Text>

        {otherNumber ? (
          <Text testID="import-other-number" style={s.searchNote}>
            L’AGR connaît ce club sous le n° {otherNumber}, et non {affiliation?.affiliationNumber} : corrigez-le sur la fiche du club.
          </Text>
        ) : null}

        {/* One licence by number is an FFTT look-up (#557): a PDF list has no
            such thing to ask. */}
        {!fromPdf && (
        <View style={s.searchRow}>
          <TextInput
            testID="import-licence-input"
            style={s.searchInput}
            value={licenceInput}
            onChangeText={(t) => { setLicenceInput(t); setSearch({ kind: 'idle' }) }}
            placeholder="N° licence"
            placeholderTextColor={colors.textSecondary}
            keyboardType="number-pad"
            returnKeyType="search"
            onSubmitEditing={searchLicence}
            autoCorrect={false}
            clearButtonMode="while-editing"
            accessibilityLabel="N° licence"
          />
          <TouchableOpacity
            testID="import-licence-search"
            style={[s.searchButton, !licenceInput.trim() && s.searchButtonOff]}
            disabled={!licenceInput.trim() || search.kind === 'loading'}
            onPress={searchLicence}
            accessibilityRole="button"
            accessibilityLabel="Rechercher cette licence"
          >
            {search.kind === 'loading' ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Ionicons name="search" size={18} color="#fff" />
            )}
          </TouchableOpacity>
        </View>
        )}

        {/* The field answers under itself and never replaces the review: a
            mistyped number must not cost the deck already on screen. */}
        {search.kind === 'not_found' && (
          <Text testID="import-search-message" style={s.searchNote}>
            Aucun licencié pour ce numéro.
          </Text>
        )}
        {search.kind === 'error' && (
          <Text testID="import-search-message" style={s.searchNote}>
            Impossible de contacter la FFTT. Réessayez plus tard.
          </Text>
        )}
        {search.kind === 'foreign_club' && (
          <Text testID="import-search-message" style={s.searchWarn}>
            Cette licence appartient à {search.clubName || `au club n° ${search.clubNumber}`} —
            elle ne peut pas être importée dans {club?.displayName}.
          </Text>
        )}

        {scope === 'licence' && (
          <TouchableOpacity
            testID="import-back-to-club"
            style={s.backToClub}
            onPress={load}
            accessibilityRole="button"
          >
            <Ionicons name="arrow-back" size={16} color={colors.accent} />
            <Text style={s.backToClubTxt}>Revoir tous les licenciés du club</Text>
          </TouchableOpacity>
        )}

        {row ? (
          <>
            {/* How big the job is, before the first card rather than after the
                last. It counts the deck and not the ticks, so it is the same
                number the position below counts against — what the import will
                actually write is the confirmation's to say, once. */}
            <Text testID="import-deck-count" style={s.deckCount}>
              {deck.length === 1
                ? '1 licencié à revoir'
                : `${deck.length} licenciés à revoir`}
            </Text>
            {pendingNamesakes.length > 1 && (
              <View testID="import-namesakes" style={s.linkBox}>
                <Text style={s.linkNote}>
                  {pendingNamesakes.length} licenciés de cette liste portent le nom d’un membre du club.
                </Text>
                <TouchableOpacity
                  testID="import-link-all"
                  style={s.linkBtn}
                  onPress={confirmAllNamesakes}
                  accessibilityRole="button"
                >
                  <Text style={s.linkBtnTxt}>Tout rattacher</Text>
                </TouchableOpacity>
              </View>
            )}
            <LicenceCard
              row={row}
              selected={selected}
              linked={confirmed.has(row.licence.licence)}
              onToggleField={toggleField}
              onSetRow={setRow}
              onConfirmLink={confirmLink}
              federationName={importFederation?.shortName}
            />
            {/* Dots while they fit, «12 / 53» past that — see `PagerPosition`.
                A club's licence list is routinely longer than a row of dots
                can indicate, and that is the deck this screen usually holds. */}
            <PagerPosition testID="import-position" index={index} total={deck.length} />
            {deck.length > 1 && (
              <Text style={s.hint}>
                Balayez pour passer au licencié suivant.
              </Text>
            )}
          </>
        ) : (
          <View style={s.card}>
            <Text testID="import-empty-deck" style={s.emptyDeck}>
              {scope === 'licence'
                ? 'Rien à écrire : ce licencié est déjà à jour.'
                : `Rien à écrire : tout ce que ${importFederation ? `la liste ${importFederation.shortName}` : 'la FFTT'} liste est déjà à jour.`}
            </Text>
          </View>
        )}

        {scope === 'club' && upToDate > 0 && (
          <Text style={s.sideNote}>
            {upToDate === 1
              ? '1 licencié est déjà à jour.'
              : `${upToDate} licenciés sont déjà à jour.`}
          </Text>
        )}

        {/* «Absents de la liste FFTT» is a sentence about a club's listing,
            and one licence is not one. */}
        {scope === 'club' && missing.length > 0 && <MissingNote missing={missing} />}

        {deck.length > 0 && (
          <View style={s.footer}>
            {/* Not the counts — those are the confirmation's. This is the one
                thing the dialog cannot say, because it is a setting of the
                import rather than a consequence of it. */}
            <Text style={s.summaryMeta}>
              {importFederation ? 'Classement enregistré' : 'Points enregistrés'} sur {phase?.displayName}.
            </Text>
            <TouchableOpacity
              testID="import-apply"
              style={[s.primary, nothingPicked && s.primaryOff]}
              disabled={nothingPicked}
              onPress={confirmImport}
            >
              <Text style={s.primaryTxt}>
                {nothingPicked ? 'Rien de sélectionné' : 'Importer'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </Screen>
  )
}

/**
 * How to call this licensee: the name we already hold, falling back to FFTT's
 * for someone we do not know yet.
 *
 * Printing FFTT's name over a player we hold would read as "this is their name
 * now", when the diff below is the only thing that says what changes — and
 * FFTT exports names unaccented, so its spelling is usually the worse of the
 * two. Same rule as the web's `PlayerImportPreview`.
 */
function rowName(row: PlayerImportRow): string {
  if (row.join) return row.join.name
  const held = (key: PlayerSyncField['key']) => row.fields.find((f) => f.key === key)?.current
  return `${held('firstName') ?? row.licence.firstName} ${held('lastName') ?? row.licence.lastName}`
}

const FROM_ANOTHER_CLUB = { label: 'Autre club', bg: '#e0f2fe', fg: '#075985' }

const STATUS_BADGE: Record<'new' | 'changed', { label: string; bg: string; fg: string }> = {
  new: { label: 'Nouveau', bg: '#dcfce7', fg: '#166534' },
  changed: { label: 'Modifié', bg: '#fef3c7', fg: colors.warningText },
}

function LicenceCard({
  row, selected, linked, onToggleField, onSetRow, onConfirmLink, federationName,
}: {
  row: PlayerImportRow
  selected: Set<string>
  /** Whether this row's name match has been confirmed (#566). */
  linked: boolean
  onToggleField: (licence: string, key: PlayerSyncField['key']) => void
  onSetRow: (row: PlayerImportRow, taken: boolean) => void
  onConfirmLink: (licence: string, memberId: string | null) => void
  /** Another federation's list (#681) — « AGR »; absent for the FFTT's. */
  federationName?: string
}) {
  const fields = writableFields(row.fields)
  const taken = fields.filter((f) => selected.has(fieldKey(row.licence.licence, f.key)))
  const ignored = taken.length === 0
  const badge = row.join ? FROM_ANOTHER_CLUB : STATUS_BADGE[row.status === 'new' ? 'new' : 'changed']

  return (
    <View testID={`import-card-${row.licence.licence}`} style={[s.card, ignored && s.cardIgnored]}>
      <View style={s.cardHead}>
        <View style={s.cardHeadBody}>
          <Text style={s.name} numberOfLines={1}>{rowName(row)}</Text>
          <Text style={s.licence}>{row.licence.licence}</Text>
        </View>
        <View style={[s.badge, { backgroundColor: badge.bg }]}>
          <Text style={[s.badgeTxt, { color: badge.fg }]}>{badge.label}</Text>
        </View>
      </View>

      {row.link?.on === 'person' && (
        // Somebody of another club (#731): yes adds a profile here to the
        // person who already plays there, instead of a second person.
        <View style={s.linkBox}>
          <Text style={s.linkNote}>
            {row.link.name} joue déjà à {row.link.clubNames?.join(', ')}. Est-ce la même personne ?
          </Text>
          <TouchableOpacity
            testID={`import-link-${row.licence.licence}`}
            style={s.linkBtn}
            onPress={() => onConfirmLink(row.licence.licence, row.link!.id)}
          >
            <Text style={s.linkBtnTxt}>Oui, lui ajouter un profil ici</Text>
          </TouchableOpacity>
        </View>
      )}
      {row.link && row.link.on !== 'person' && (
        // A namesake the club already holds — with no licence of their own (an
        // approved club admin, most likely, #474) or under a number that is
        // simply wrong (#566). A name is not proof: two people in one club can
        // share one, so this asks and never acts on its own.
        <View style={s.linkBox}>
          <Text style={s.linkNote}>
            {row.link.name}
            {row.link.archived ? ' (archivé)' : ''} figure déjà dans le club
            {row.link.heldLicence
              ? ` sous la licence ${row.link.heldLicence}.`
              // Another federation's list (#771): the member may well hold an
              // FFTT licence — it is this federation's they have none of.
              : federationName ? ` sans licence ${federationName}.` : ' sans numéro de licence.'}
            {' '}Est-ce la même personne ?
          </Text>
          <TouchableOpacity
            testID={`import-link-${row.licence.licence}`}
            style={s.linkBtn}
            onPress={() => onConfirmLink(row.licence.licence, row.link!.id)}
          >
            <Text style={s.linkBtnTxt}>Oui, mettre à jour ce membre</Text>
          </TouchableOpacity>
        </View>
      )}
      {row.join?.transfer && (
        <View testID={`import-transfer-${row.licence.licence}`} style={s.linkBox}>
          <Text style={s.linkNote}>{transferText(row.join, federationName ?? 'FFTT')}</Text>
        </View>
      )}
      {linked && (
        <View style={s.linkBox}>
          <Text style={s.linkNote}>
            {row.join
              ? `Joue aussi à ${row.join.clubNames.join(', ')} : un profil ici, pour la même personne.`
              : 'Rattaché à un membre du club.'}
          </Text>
          <TouchableOpacity
            testID={`import-unlink-${row.licence.licence}`}
            style={s.linkBtn}
            onPress={() => onConfirmLink(row.licence.licence, null)}
          >
            <Text style={s.linkBtnTxt}>{row.join ? 'Ce n’est pas la même personne' : 'Annuler le rattachement'}</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={s.fields}>
        {fields.map((f) => {
          const on = selected.has(fieldKey(row.licence.licence, f.key))
          return (
            <TouchableOpacity
              key={f.key}
              testID={`import-field-${row.licence.licence}-${f.key}`}
              style={s.field}
              onPress={() => onToggleField(row.licence.licence, f.key)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={f.label}
            >
              <View style={[s.check, on && s.checkActive]}>
                {on && <Text style={s.checkMark}>✓</Text>}
              </View>
              <View style={s.fieldBody}>
                <Text style={s.fieldLabel}>{f.label}</Text>
                <Text style={s.fieldValue}>
                  {f.current !== null && (
                    <>
                      <Text style={s.fieldBefore}>{f.current}</Text>
                      <Text style={s.fieldArrow}> → </Text>
                    </>
                  )}
                  <Text style={s.fieldAfter}>{f.incoming}</Text>
                </Text>
              </View>
            </TouchableOpacity>
          )
        })}
      </View>

      <TouchableOpacity
        testID={`import-ignore-${row.licence.licence}`}
        style={s.ignore}
        onPress={() => onSetRow(row, ignored)}
      >
        <Ionicons
          name={ignored ? 'refresh-outline' : 'close-circle-outline'}
          size={18}
          color={colors.textSecondary}
        />
        <Text style={s.ignoreTxt}>
          {ignored ? 'Reprendre ce licencié' : 'Ignorer ce licencié'}
        </Text>
      </TouchableOpacity>
    </View>
  )
}

/**
 * Who we hold that FFTT's list does not mention — a departure, or a licence not
 * renewed. Reported and never deleted: the club decides what happens to
 * someone's history, not an import.
 *
 * Folded away, because the count is the whole message and the names are the
 * answer to a question only some of them will ask. A club of sixty routinely
 * has fifty-three of these — a season's roster that predates its first import
 * — and open, that is twenty lines of names between the review and the button
 * that acts on it.
 */
function MissingNote({ missing }: { missing: Player[] }) {
  const [open, setOpen] = useState(false)
  return (
    <View testID="import-missing" style={s.note}>
      <TouchableOpacity
        testID="import-missing-toggle"
        style={s.noteHead}
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <View style={s.noteHeadBody}>
          <Text style={s.noteTitle}>Absents de la liste FFTT ({missing.length})</Text>
          <Text style={s.noteBody}>
            Licence non renouvelée ou départ. Rien n’est supprimé : à vous d’archiver si besoin.
          </Text>
        </View>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={colors.textSecondary}
        />
      </TouchableOpacity>
      {open && (
        <Text testID="import-missing-names" style={s.noteNames}>
          {sortByName(missing).map((p) => `${p.firstName} ${p.lastName}`).join(', ')}
        </Text>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  scroll: { padding: 12, gap: 12, paddingBottom: 32 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  notice: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', fontFamily: fonts.regular },
  lede: { fontSize: 13, color: colors.textSecondary, fontFamily: fonts.regular },
  deckCount: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.textPrimary },

  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchInput: {
    flex: 1,
    minHeight: 44,
    backgroundColor: colors.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    fontSize: 15,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    // Pinned, always. iOS invents letter-spacing in the PLACEHOLDER when a
    // TextInput style declares none — «N ° l i c e n c e» — and it shows on a
    // device only, never in a render test (#118, found again on a store
    // screenshot in #520). `text-input-letter-spacing.test.ts` reads this.
    letterSpacing: 0,
  },
  searchButton: {
    width: 44, height: 44, borderRadius: 10, backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  searchButtonOff: { backgroundColor: colors.border },
  searchNote: { fontSize: 13, color: colors.textSecondary, fontFamily: fonts.regular },
  searchWarn: { fontSize: 13, color: colors.warningText, fontFamily: fonts.regular },
  backToClub: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  backToClubTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.accent },

  card: {
    backgroundColor: colors.card, borderRadius: 14, borderWidth: 1,
    borderColor: colors.border, padding: 16, gap: 10,
  },
  cardIgnored: { opacity: 0.55 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardHeadBody: { flex: 1, gap: 2 },
  name: { fontSize: 17, fontFamily: displayFonts.semiBold, color: colors.textPrimary },
  licence: { fontSize: 12, color: colors.textSecondary, fontFamily: fonts.regular, letterSpacing: 0.5 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  badgeTxt: { fontSize: 11, fontFamily: fonts.semiBold },
  linkBox: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  linkNote: { fontSize: 13, color: colors.warningText, fontFamily: fonts.regular },
  // 44pt of target, the shared rule for anything tappable below `md:`.
  linkBtn: { minHeight: 44, justifyContent: 'center' },
  linkBtnTxt: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.warningText },

  fields: { gap: 4 },
  // 44pt of target below `md:` — the shared rule for anything tappable.
  field: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  check: {
    width: 22, height: 22, borderRadius: 11, borderWidth: 2,
    borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
  },
  checkActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkMark: { color: '#fff', fontSize: 12, fontFamily: fonts.bold },
  fieldBody: { flex: 1 },
  fieldLabel: {
    fontSize: 11, color: colors.textSecondary, fontFamily: fonts.medium,
    textTransform: 'uppercase', letterSpacing: 0.6,
  },
  fieldValue: { fontSize: 15, fontFamily: fonts.regular },
  fieldBefore: { color: colors.textSecondary, textDecorationLine: 'line-through' },
  fieldArrow: { color: colors.textSecondary },
  fieldAfter: { color: colors.textPrimary, fontFamily: fonts.semiBold },

  ignore: {
    flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44,
    borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4,
  },
  ignoreTxt: { fontSize: 14, color: colors.textSecondary, fontFamily: fonts.medium },

  hint: { fontSize: 12, color: colors.textSecondary, textAlign: 'center', fontFamily: fonts.regular },
  sideNote: { fontSize: 13, color: colors.textSecondary, fontFamily: fonts.regular },
  emptyDeck: { fontSize: 15, color: colors.textSecondary, fontFamily: fonts.regular },

  note: {
    backgroundColor: colors.card, borderRadius: 12, borderWidth: 1,
    borderColor: colors.border, padding: 12, gap: 6,
  },
  noteHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  noteHeadBody: { flex: 1, gap: 2 },
  noteTitle: { fontSize: 14, fontFamily: fonts.semiBold, color: colors.textPrimary },
  noteBody: { fontSize: 12, color: colors.textSecondary, fontFamily: fonts.regular },
  noteNames: { fontSize: 13, color: colors.textPrimary, fontFamily: fonts.regular },

  footer: { gap: 6, marginTop: 4 },
  summaryMeta: { fontSize: 12, color: colors.textSecondary, fontFamily: fonts.regular },
  primary: {
    backgroundColor: colors.accent, borderRadius: 12, minHeight: 48,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, marginTop: 4,
  },
  primaryOff: { backgroundColor: colors.border },
  primaryTxt: { color: '#fff', fontSize: 16, fontFamily: fonts.semiBold },

  doneCard: {
    backgroundColor: colors.card, borderRadius: 14, borderWidth: 1,
    borderColor: colors.border, padding: 20, alignItems: 'center', gap: 8,
  },
  doneTitle: { fontSize: 18, fontFamily: displayFonts.semiBold, color: colors.textPrimary },
  doneBody: { fontSize: 15, color: colors.textSecondary, fontFamily: fonts.regular, textAlign: 'center' },
})
