import { useState } from 'react'
import {
  Modal, View, Text, StyleSheet, TextInput, ScrollView,
  TouchableOpacity, KeyboardAvoidingView, Platform,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/typography'
import { useOverlay } from '@/utils/overlays'
import { contentWidth } from '@/components/Screen'
import { MODAL_ORIENTATIONS } from '@/components/Sheet'
import type { Player } from '@shared/types'
import { addressTakenMessage } from '@shared/lib/addressOwner'

// ---------------------------------------------------------------------------
// Modifier les coordonnées d'un licencié (#600)
//
// Le même formulaire pour les deux écrans qui l'ouvrent : « Mon compte », où un
// membre corrige les siennes, et la fiche joueur, où un administrateur de club
// corrige celles de quelqu'un de son club. Ce qui diffère est qui a le droit
// d'ouvrir — question posée chez l'appelant — et `fields`, la liste des champs
// à montrer.
//
// Partagé plutôt que recopié pour la raison de #503, qui est arrivée à ces deux
// écrans-là avec ces deux lignes-là : `EmailRow` et `PhoneRow` avaient dérivé
// en deux copies identiques, URL wa.me comprise. Le formulaire qui les écrit ne
// repart pas dans la même direction.
// ---------------------------------------------------------------------------

/**
 * Les quatre champs qu'un membre édite lui-même — `OWN_PROFILE_FIELDS` côté
 * API (#558). Un appelant en montre tout ou partie, jamais autre chose : le
 * nom, la licence, le club et le statut viennent de la FFTT ou décident de
 * l'éligibilité (#482), et leur chemin est l'import.
 */
export type ContactField = 'email' | 'phone' | 'birthDate' | 'birthPlace'

/** Ce que le formulaire rend : ce qui a changé, et rien d'autre. */
export type ContactPatch = Partial<Pick<Player, ContactField>>

/** Ce sur quoi le formulaire s'ouvre. Un `Player` en est un. */
export type ContactSubject = Partial<Pick<Player, ContactField>>

/** Les coordonnées telles qu'un formulaire les tient : des chaînes, jamais rien. */
type Draft = Record<ContactField, string>

/** Ce qui distingue un champ d'un autre, et c'est tout ce qui les distingue. */
const FIELDS: Record<ContactField, {
  label: string
  keyboardType?: 'default' | 'email-address' | 'phone-pad'
  autoCapitalize?: 'none' | 'words' | 'sentences'
  placeholder?: string
}> = {
  email: { label: 'Email', keyboardType: 'email-address', autoCapitalize: 'none' },
  phone: { label: 'Téléphone', keyboardType: 'phone-pad' },
  birthDate: { label: 'Date de naissance', placeholder: 'JJ/MM/AAAA' },
  birthPlace: { label: 'Lieu de naissance', placeholder: 'Ville, Pays', autoCapitalize: 'words' },
}

function draftOf(subject: ContactSubject): Draft {
  return {
    email: subject.email ?? '',
    phone: subject.phone ?? '',
    birthDate: subject.birthDate ?? '',
    birthPlace: subject.birthPlace ?? '',
  }
}

/**
 * Ce qui a bougé depuis l'ouverture, borné aux champs montrés.
 *
 * Vidé, un e-mail ou un téléphone part comme la chaîne vide — l'API en fait un
 * NULL — là où une date ou un lieu de naissance part comme `undefined`. C'est
 * ce que « Mon compte » faisait déjà, et la différence tient à la colonne, pas
 * à l'écran.
 */
function patchOf(next: Draft, was: Draft, fields: readonly ContactField[]): ContactPatch {
  const patch: ContactPatch = {}
  const changed = (f: ContactField) => fields.includes(f) && next[f] !== was[f]
  if (changed('email')) patch.email = next.email
  if (changed('phone')) patch.phone = next.phone
  if (changed('birthDate')) patch.birthDate = next.birthDate || undefined
  if (changed('birthPlace')) patch.birthPlace = next.birthPlace || undefined
  return patch
}

/**
 * Monté à l'ouverture, démonté à la fermeture : c'est ce qui sème le brouillon
 * sur le licencié courant. Le garder monté et masqué le figerait sur celui
 * qu'on regardait la première fois — et sur une tablette, la fiche change de
 * licencié sans que l'écran change.
 */
export function ContactEditor({
  title,
  fields,
  subject,
  addressOwner,
  onSave,
  onClose,
}: {
  title: string
  fields: readonly ContactField[]
  subject: ContactSubject
  /**
   * Who else already signs in with an address (#655, 4 bis) — one address,
   * one person. Asked only of an address that changed: a pair from before the
   * rule keeps theirs until the general admin settles it.
   */
  addressOwner?: (email: string) => { firstName?: string; lastName?: string } | undefined
  /**
   * Appelé seulement s'il y a quelque chose à écrire. Rend la phrase d'un
   * refus, ou rien : une adresse prise dans un autre club n'est connue que de
   * l'API (#870), et le formulaire reste ouvert pour le dire.
   */
  onSave: (patch: ContactPatch) => Promise<string | null> | void
  onClose: () => void
}) {
  useOverlay()
  const [was] = useState<Draft>(() => draftOf(subject))
  const [draft, setDraft] = useState<Draft>(was)
  const emailChanged = draft.email.trim().toLowerCase() !== was.email.trim().toLowerCase()
  const owner = emailChanged && draft.email.trim() ? addressOwner?.(draft.email) : undefined

  const [refusal, setRefusal] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const blocked = !!owner || saving
  const problem = owner ? addressTakenMessage(owner) : refusal

  async function submit() {
    if (blocked) return
    const patch = patchOf(draft, was, fields)
    if (Object.keys(patch).length > 0) {
      const answer = onSave(patch)
      // Seule une adresse attend l'API : le reste se ferme aussitôt.
      if (answer && 'email' in patch) {
        setSaving(true)
        const refused = await answer
        setSaving(false)
        if (refused) {
          setRefusal(refused)
          return
        }
      }
    }
    onClose()
  }

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      supportedOrientations={MODAL_ORIENTATIONS}
    >
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* The sides too: on a phone on its side a page sheet is the whole
            screen, and its header would start under the notch (#625). */}
        <SafeAreaView style={styles.container} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.header}>
            <TouchableOpacity onPress={onClose} hitSlop={8} testID="contact-edit-cancel">
              <Text style={styles.cancel}>Annuler</Text>
            </TouchableOpacity>
            <Text style={styles.title}>{title}</Text>
            <TouchableOpacity
              onPress={submit}
              disabled={blocked}
              hitSlop={8}
              testID="contact-edit-save"
              accessibilityState={{ disabled: blocked }}
            >
              <Text style={[styles.save, blocked && styles.saveDisabled]}>Enregistrer</Text>
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={[styles.scroll, contentWidth()]}>
            {fields.map((name) => {
              const field = FIELDS[name]
              return (
                <View key={name} style={styles.field}>
                  <Text style={styles.fieldLabel}>{field.label}</Text>
                  <TextInput
                    style={styles.fieldInput}
                    testID={`contact-edit-${name}`}
                    value={draft[name]}
                    onChangeText={(v) => {
                      if (name === 'email') setRefusal(null)
                      setDraft((d) => ({ ...d, [name]: v }))
                    }}
                    keyboardType={field.keyboardType ?? 'default'}
                    autoCapitalize={field.autoCapitalize ?? 'sentences'}
                    autoCorrect={false}
                    placeholder={field.placeholder}
                    placeholderTextColor={colors.textSecondary}
                  />
                  {name === 'email' && problem ? (
                    <Text style={styles.error} accessibilityRole="alert" testID="contact-edit-email-taken">
                      {problem}
                    </Text>
                  ) : null}
                </View>
              )
            })}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  title: { fontSize: 16, fontFamily: fonts.semiBold, color: colors.textPrimary },
  cancel: { fontSize: 15, color: colors.textSecondary },
  save: { fontSize: 15, fontFamily: fonts.semiBold, color: colors.accent },
  saveDisabled: { opacity: 0.4 },
  error: { fontSize: 13, color: colors.danger, marginTop: 6 },
  scroll: { padding: 16, gap: 16 },
  field: {
    backgroundColor: colors.card, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, padding: 14, gap: 6,
  },
  fieldLabel: {
    fontSize: 12, fontFamily: fonts.semiBold, color: colors.textSecondary,
    textTransform: 'uppercase', letterSpacing: 0.4,
  },
  // letterSpacing pinned to 0 so iOS placeholders track normally (#118).
  fieldInput: { fontSize: 16, color: colors.textPrimary, letterSpacing: 0 },
})
