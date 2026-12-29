import { Alert, Linking } from 'react-native'
import { CONTACT_EMAIL, problemMailto } from '@shared/lib/contact'
import { appVersion, deviceLabel } from '@/utils/reportError'

/** « Signaler un problème » (#887): the phone's own mail app, the build already written. */
export async function reportProblem(): Promise<void> {
  try {
    await Linking.openURL(problemMailto({ version: appVersion(), device: deviceLabel() }))
  } catch {
    // No mail app: iOS lets a member delete it.
    Alert.alert('Signaler un problème', `Écrivez-nous à ${CONTACT_EMAIL}.`)
  }
}
