import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useAppData } from '@/contexts/DataContext'
import { Sheet } from '@/components/Sheet'
import { selection } from '@/components/Selection'
import { colors } from '@/constants/colors'
import { overlayFree, useOverlayFree } from '@/utils/overlays'
import { saveFailureReasons, saveFailureTitle } from '@shared/lib/saveFailures'

/**
 * « Non enregistré » (#884): a change that did not reach the server. The screen
 * is already back to what is saved, so this says why an answer has just flipped
 * back. The app's own sheet, and not a message that fades: that is how somebody
 * goes on believing they said yes.
 *
 * It opens by itself, so it waits for any other sheet to be gone — see
 * `utils/overlays`.
 */
export function SaveFailureNotice() {
  const { saveFailures, retrySaves, dismissSaveFailures } = useAppData()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const free = useOverlayFree()

  // Open through a retry, whose failures leave the list while they are sent.
  const wanted = saveFailures.length > 0 || busy
  useEffect(() => {
    if (!wanted) setOpen(false)
    else if (free && overlayFree()) setOpen(true)
  }, [wanted, free])

  if (!open || !wanted) return null

  // Not said of a refusal: what is back on screen may be somebody else's newer
  // change, or an imported result, and the reason already says so.
  const undone = !saveFailures.every((f) => f.retry) ? ''
    : saveFailures.length === 1 ? ' L’ancienne valeur est de retour.' : ' Les anciennes valeurs sont de retour.'

  async function retry() {
    if (busy) return
    setBusy(true)
    try {
      await retrySaves()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet onClose={busy ? () => {} : dismissSaveFailures} testID="save-failure">
      <Text style={selection.title}>{busy ? 'Enregistrement…' : saveFailureTitle(saveFailures)}</Text>
      {!busy && <Text style={s.body}>{saveFailureReasons(saveFailures) + undone}</Text>}
      <View style={selection.actions}>
        <TouchableOpacity testID="save-failure-dismiss" style={selection.cancelBtn} onPress={dismissSaveFailures} disabled={busy}>
          <Text style={selection.cancelTxt}>Fermer</Text>
        </TouchableOpacity>
        {(busy || saveFailures.some((f) => f.retry)) && (
          <TouchableOpacity
            testID="save-failure-retry"
            style={selection.saveBtn}
            onPress={retry}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Réessayer"
            accessibilityState={{ busy, disabled: busy }}
          >
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={selection.saveTxt}>Réessayer</Text>}
          </TouchableOpacity>
        )}
      </View>
    </Sheet>
  )
}

const s = StyleSheet.create({
  body: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, marginBottom: 16 },
})
