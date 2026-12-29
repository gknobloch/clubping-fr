import {
  ScrollView, View, Text, StyleSheet,
  TouchableOpacity, Alert, ActivityIndicator, Switch, Platform,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { colors } from '@/constants/colors'
import { getTeamName, getRoleLabel } from '@/utils/roles'
import { Screen, contentWidth } from '@/components/Screen'
import { Avatar } from '@/components/Avatar'
import { pickAvatarFromLibrary, takeAvatarPhoto, type ProcessedAvatar } from '@/utils/avatar'
import { currentRankings } from '@shared/lib/ranking'
import { addressOwner } from '@shared/lib/addressOwner'
import { setNotificationPreferences, setNotificationsEnabled } from '@/utils/push'
import {
  LEAD_DAY_CHOICES, NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS, hasChoosableLead,
  leadDaysLabel, resolveNotificationPreferences,
  type CategoryPreference, type NotificationCategory, type NotificationPreferences,
} from '@shared/lib/notificationPreferences'
import { EmailRow, PhoneRow } from '@/components/ContactRows'
import { ContactEditor, type ContactField } from '@/components/ContactEditor'
import { fonts } from '@/constants/typography'
import { ProfileSwitcherSheet } from '@/components/ProfileSwitcherSheet'
import { DelegationsSection } from '@/components/DelegationsSection'
import { hasOtherProfiles, managedSession, profileName } from '@shared/lib/profiles'
import { openReviewPage, recordReviewEvent } from '@/utils/storeReview'
import { reportProblem } from '@/utils/support'
import { licenceLabel, licencesOf } from '@shared/lib/licences'
import { activePhaseIdsOf, clubFederationIds } from '@shared/lib/federations'

/**
 * Ce qu'un membre change sur lui-même — `OWN_PROFILE_FIELDS` côté API (#558),
 * et rien qui décide d'où il joue. La fiche joueur ouvre le même formulaire
 * avec les deux premiers seulement (#600).
 */
const OWN_FIELDS: readonly ContactField[] = ['email', 'phone', 'birthDate', 'birthPlace']

export default function MonCompteScreen() {
  const { user, logout, profiles } = useAuth()
  // A parent and a child on one address (#640): only with another profile to
  // become — one profile is not a choice.
  const canSwitch = hasOtherProfiles(profiles, user?.id)
  const [switching, setSwitching] = useState(false)
  const {
    players, users = [], teams, clubs, federations, phases, playerPhasePoints, trainings, updatePlayer, setAvatar, removeAvatar,
  } = useAppData()
  const [editing, setEditing] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  // Seeded from the session's own user, which is the only payload that carries
  // it (#495) — GET /api/data describes the club, not what its members want
  // pushed to them. Absent reads as on, matching the column's default.
  const [notify, setNotify] = useState(user?.notificationsEnabled !== false)
  const [savingNotify, setSavingNotify] = useState(false)
  // Per category (#608), from the same session payload and for the same
  // reason. Resolved here so a member who never touched them reads the
  // current defaults: matches and guided sessions on, regular slots off.
  const [prefs, setPrefs] = useState<NotificationPreferences>(
    () => resolveNotificationPreferences(user?.notificationPreferences),
  )
  // The training rows only for a club that publishes trainings: two switches
  // about something the club does not do would be two questions nobody can
  // answer.
  const hasTrainings = !!user?.clubId && trainings.some((t) => t.clubId === user.clubId)
  const categories = NOTIFICATION_CATEGORIES.filter((c) => c === 'match' || hasTrainings)

  const player = user?.isPlayer ? players.find((p) => p.id === user.id) : null
  const club = player ? clubs.find((c) => c.id === player.clubId) : null

  // Each federation of the club has its active phase (#645) and its own
  // ranking — points at the FFTT, a classement at the AGR (#646).
  const myFederations = club ? clubFederationIds(club) : ['fftt']
  const activePhaseIds = activePhaseIdsOf(phases, myFederations)
  const playerTeams = player
    ? teams.filter((t) => activePhaseIds.includes(t.phaseId) && t.playerIds?.includes(player.id))
    : []
  const rankings = currentRankings({
    playerId: player?.id, federationIds: myFederations, phases, rows: playerPhasePoints,
  })
  const rankingRowLabel = (r: { federationId: string; label: string }) =>
    rankings.length > 1 ? `${r.label} ${federations.find((f) => f.id === r.federationId)?.shortName ?? r.federationId}` : r.label

  // Optimistic, and put back on failure: a switch that stays where it was put
  // while the server never heard is the one thing this must not do.
  async function toggleNotifications(next: boolean) {
    setNotify(next)
    setSavingNotify(true)
    try {
      await setNotificationsEnabled(next)
    } catch {
      setNotify(!next)
      Alert.alert('Erreur', "Impossible d'enregistrer ce réglage.")
    } finally {
      setSavingNotify(false)
    }
  }

  // Optimistic like the master switch, and put back the same way.
  async function changeCategory(category: NotificationCategory, change: Partial<CategoryPreference>) {
    const before = prefs[category]
    setPrefs((p) => ({ ...p, [category]: { ...p[category], ...change } }))
    try {
      await setNotificationPreferences({ [category]: change })
    } catch {
      setPrefs((p) => ({ ...p, [category]: before }))
      Alert.alert('Erreur', "Impossible d'enregistrer ce réglage.")
    }
  }

  async function applyAvatar(pick: () => Promise<ProcessedAvatar | null>) {
    if (!player) return
    let img: ProcessedAvatar | null
    try {
      img = await pick()
    } catch {
      Alert.alert('Erreur', "Impossible d'accéder à la photo.")
      return
    }
    if (!img) return
    try {
      setUploadingAvatar(true)
      await setAvatar(player.id, img.base64, img.contentType)
    } catch {
      Alert.alert('Erreur', "Impossible d'enregistrer la photo de profil.")
    } finally {
      setUploadingAvatar(false)
    }
  }

  async function deleteAvatar() {
    if (!player) return
    try {
      setUploadingAvatar(true)
      await removeAvatar(player.id)
    } catch {
      Alert.alert('Erreur', 'Impossible de supprimer la photo de profil.')
    } finally {
      setUploadingAvatar(false)
    }
  }

  function chooseAvatar() {
    if (!player) return
    Alert.alert('Photo de profil', undefined, [
      { text: 'Prendre une photo', onPress: () => applyAvatar(takeAvatarPhoto) },
      { text: 'Choisir dans la bibliothèque', onPress: () => applyAvatar(pickAvatarFromLibrary) },
      ...(player.avatarUpdatedAt
        ? [{ text: 'Supprimer la photo', style: 'destructive' as const, onPress: deleteAvatar }]
        : []),
      { text: 'Annuler', style: 'cancel' as const },
    ])
  }

  function confirmLogout() {
    Alert.alert(
      'Déconnexion',
      'Voulez-vous vraiment vous déconnecter ?',
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Déconnexion', style: 'destructive', onPress: logout },
      ],
    )
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={[styles.scroll, contentWidth()]}>
        {/* Avatar */}
        <View style={styles.header}>
          {player ? (
            <TouchableOpacity activeOpacity={0.8} onPress={chooseAvatar} disabled={uploadingAvatar}>
              <Avatar
                playerId={player.id}
                avatarUpdatedAt={player.avatarUpdatedAt}
                firstName={player.firstName}
                lastName={player.lastName}
                size={88}
              />
              <View style={styles.cameraBadge}>
                {uploadingAvatar ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Ionicons name="camera" size={16} color="#fff" />
                )}
              </View>
            </TouchableOpacity>
          ) : (
            <View style={styles.avatar}>
              <Text style={styles.initials}>{(user?.email?.[0] ?? '?').toUpperCase()}</Text>
            </View>
          )}
          <Text style={styles.name}>
            {player ? `${player.firstName} ${player.lastName}` : user?.email ?? '—'}
          </Text>
          <View style={styles.roleBadge}>
            <Text style={styles.roleText}>{getRoleLabel(user?.role ?? 'player')}</Text>
          </View>
        </View>

        {/* Coordonnées — editable by the player */}
        {player && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Coordonnées</Text>
              <TouchableOpacity onPress={() => setEditing(true)}>
                <Text style={styles.editLink}>Modifier</Text>
              </TouchableOpacity>
            </View>
            {player.email ? <EmailRow email={player.email} /> : null}
            {player.phone ? <PhoneRow phone={player.phone} /> : null}
            {player.birthDate ? <InfoRow label="Date de naissance" value={player.birthDate} /> : null}
            {player.birthPlace ? <InfoRow label="Lieu de naissance" value={player.birthPlace} /> : null}
          </View>
        )}

        {/* Admin: just show email */}
        {!player && user?.email && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Coordonnées</Text>
            <InfoRow label="Email" value={user.email} />
          </View>
        )}

        {/* Profil — club/sports data, read-only */}
        {player && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Profil</Text>
            {club && <InfoRow label="Club" value={club.displayName} />}
            {licencesOf(player).map((l) => (
              <InfoRow key={l.federationId} label={licenceLabel(l.federationId, federations)} value={l.number} />
            ))}
            {rankings.map((r) => <InfoRow key={r.federationId} label={rankingRowLabel(r)} value={r.value} />)}
            {playerTeams.map((t) => (
              <View key={t.id} style={styles.teamRow}>
                <View style={[styles.colorDot, { backgroundColor: t.color ?? colors.accent }]} />
                <Text style={styles.teamName}>{getTeamName(t, clubs)}</Text>
                {t.captainId === player.id && <Text style={styles.cap}>Cap.</Text>}
              </View>
            ))}
          </View>
        )}

        {/* Profils — the other members this address signs in as (#640) */}
        {canSwitch && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Mes profils</Text>
            <Text style={styles.switchHint}>
              Votre compte donne accès à plusieurs profils :{' '}
              {profiles.filter((p) => p.id !== user?.id).map(profileName).join(', ')}.
            </Text>
            <TouchableOpacity
              testID="switch-profile"
              style={styles.switchBtn}
              onPress={() => setSwitching(true)}
              accessibilityRole="button"
            >
              <Ionicons name="swap-horizontal" size={18} color={colors.accent} />
              <Text style={styles.switchBtnText}>Changer de profil</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Délégations — who opens this person's profiles, and whose they open (#655) */}
        {user?.personId && <DelegationsSection personId={user.personId} />}

        {/* Notifications — the member's own switch, not a club setting */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Notifications</Text>
          <View style={styles.switchRow}>
            <View style={styles.switchLabels}>
              <Text style={styles.switchTitle}>Recevoir des notifications</Text>
              <Text style={styles.switchHint}>
                {canSwitch
                  // Each profile has its own switches, and a device rings for
                  // every profile of its address (#640).
                  ? 'Pour ce profil, sur tous les appareils connectés à votre adresse.'
                  : 'Sur tous les appareils où vous êtes connecté.'}
              </Text>
            </View>
            <Switch
              testID="notify-master"
              value={notify}
              disabled={savingNotify}
              onValueChange={toggleNotifications}
              trackColor={{ true: colors.accent, false: colors.border }}
            />
          </View>
          {/* The categories only while the master switch is on: under it
              they would be settings that change nothing. */}
          {notify && categories.map((category) => {
            const pref = prefs[category]
            const label = NOTIFICATION_CATEGORY_LABELS[category]
            return (
              <View key={category} style={styles.category} testID={`notify-${category}`}>
                <View style={styles.switchRow}>
                  <View style={styles.switchLabels}>
                    <Text style={styles.switchTitle}>{label.title}</Text>
                    <Text style={styles.switchHint}>{label.hint}</Text>
                  </View>
                  <Switch
                    testID={`notify-${category}-switch`}
                    value={pref.enabled}
                    onValueChange={(enabled) => changeCategory(category, { enabled })}
                    trackColor={{ true: colors.accent, false: colors.border }}
                  />
                </View>
                {pref.enabled && hasChoosableLead(category) && (
                  <View style={styles.leads} accessibilityRole="radiogroup" accessibilityLabel="Quand prévenir">
                    {LEAD_DAY_CHOICES.map((days) => {
                      const on = pref.leadDays === days
                      return (
                        <TouchableOpacity
                          key={days}
                          testID={`notify-${category}-lead-${days}`}
                          onPress={() => !on && changeCategory(category, { leadDays: days })}
                          style={[styles.lead, on && styles.leadOn]}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: on }}
                          accessibilityLabel={leadDaysLabel(days)}
                        >
                          <Text style={[styles.leadText, on && styles.leadTextOn]}>
                            {days === 1 ? 'La veille' : `${days} j`}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </View>
                )}
              </View>
            )
          })}
        </View>

        {/* Noter l'app (#781) — the standing link both stores allow, beside
            the prompt that comes rarely. Not under a managed profile: the
            person holding the phone is acting for someone else. Going to the
            review page counts as reviewed, and the prompt stops. */}
        {!managedSession(profiles, user?.id) && (
          <TouchableOpacity
            testID="compte-rate-app"
            style={styles.section}
            accessibilityRole="button"
            onPress={() => {
              void recordReviewEvent('reviewed')
              void openReviewPage()
            }}
          >
            <View style={styles.switchRow}>
              <Ionicons name="star-outline" size={20} color={colors.accent} />
              <View style={styles.switchLabels}>
                <Text style={styles.switchTitle}>Noter Club Ping</Text>
                <Text style={styles.switchHint}>
                  {Platform.OS === 'ios' ? 'Sur l’App Store' : 'Sur Google Play'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
            </View>
          </TouchableOpacity>
        )}

        {/* Signaler un problème (#887) */}
        <TouchableOpacity
          testID="compte-report-problem"
          style={styles.section}
          accessibilityRole="button"
          onPress={() => void reportProblem()}
        >
          <View style={styles.switchRow}>
            <Ionicons name="mail-outline" size={20} color={colors.accent} />
            <View style={styles.switchLabels}>
              <Text style={styles.switchTitle}>Signaler un problème</Text>
              <Text style={styles.switchHint}>Par e-mail</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
          </View>
        </TouchableOpacity>

        {/* Logout */}
        <TouchableOpacity style={styles.logoutBtn} onPress={confirmLogout}>
          <Text style={styles.logoutText}>Déconnexion</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Le même formulaire que la fiche joueur, deux champs de plus (#600) :
          ici c'est le membre qui écrit sur lui-même, là un administrateur de
          club qui corrige un licencié. */}
      {switching && <ProfileSwitcherSheet onClose={() => setSwitching(false)} />}

      {editing && player && (
        <ContactEditor
          title="Modifier mon profil"
          fields={OWN_FIELDS}
          subject={player}
          addressOwner={(email) => addressOwner(email, users, { personId: player.personId, id: player.id })}
          onSave={(patch) => updatePlayer(player.id, patch)}
          onClose={() => setEditing(false)}
        />
      )}
    </Screen>
  )
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  )
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  scroll: { gap: 12, paddingBottom: 40 },
  header: { alignItems: 'center', paddingVertical: 32, gap: 10 },
  avatar: {
    width: 72, height: 72, borderRadius: 36,
    backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  initials: { color: '#fff', fontFamily: fonts.bold, fontSize: 26 },
  cameraBadge: {
    position: 'absolute', right: -2, bottom: -2,
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: colors.bg,
  },
  name: { fontSize: 22, fontFamily: fonts.bold, color: colors.textPrimary },
  roleBadge: {
    backgroundColor: colors.accentSoft, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12,
  },
  roleText: { fontSize: 12, fontFamily: fonts.semiBold, color: colors.accent },
  section: {
    backgroundColor: colors.card, marginHorizontal: 16, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 16, gap: 8,
  },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.5,
  },
  editLink: { fontSize: 13, fontFamily: fonts.semiBold, color: colors.accent },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  infoLabel: { fontSize: 14, color: colors.textSecondary },
  infoValue: { fontSize: 14, color: colors.textPrimary, fontFamily: fonts.medium, flexShrink: 1, textAlign: 'right' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switchLabels: { flex: 1, gap: 2 },
  switchTitle: { fontSize: 15, color: colors.textPrimary, fontFamily: fonts.medium },
  switchHint: { fontSize: 12, color: colors.textSecondary, lineHeight: 16 },
  category: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, marginTop: 4, gap: 8 },
  leads: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  lead: {
    minHeight: 44, minWidth: 44, paddingHorizontal: 12, borderRadius: 22,
    borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
  },
  leadOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  leadText: { fontSize: 13, fontFamily: fonts.medium, color: colors.textPrimary },
  leadTextOn: { color: '#fff' },
  teamRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6,
    borderTopWidth: 1, borderTopColor: colors.border,
  },
  colorDot: { width: 10, height: 10, borderRadius: 5 },
  teamName: { flex: 1, fontSize: 15, color: colors.textPrimary },
  cap: { fontSize: 11, fontFamily: fonts.semiBold, color: colors.accent },
  switchBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.accentSoftBorder,
    backgroundColor: colors.accentSoft, marginTop: 4,
  },
  switchBtnText: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.accent },
  logoutBtn: {
    marginHorizontal: 16, marginTop: 8, borderRadius: 12,
    borderWidth: 1, borderColor: colors.accentSoftBorder, backgroundColor: colors.accentSoft,
    paddingVertical: 14, alignItems: 'center',
  },
  logoutText: { fontSize: 15, fontFamily: fonts.semiBold, color: '#dc2626' },
})
