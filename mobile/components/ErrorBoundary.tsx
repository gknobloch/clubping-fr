import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native'
import { useSegments } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { colors } from '@/constants/colors'
import { displayFonts, fonts } from '@/constants/typography'
import { onFatalError, reloadApp, reportError, setCurrentScreen } from '@/utils/reportError'
import { reportProblem } from '@/utils/support'

/**
 * A screen that cannot be drawn says so, and we hear of it (#887). Without it a
 * release build closes, on the member's own screen, with no explanation.
 *
 * Around the providers and the navigator: whichever broke, starting afresh is
 * the way out. The same screen answers an error thrown by a tap, which would
 * close the app just the same (`onFatalError`).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  private stopListening?: () => void

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidMount() {
    this.stopListening = onFatalError(() => this.setState({ failed: true }))
  }

  componentWillUnmount() {
    this.stopListening?.()
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    void reportError(error, { source: 'screen', componentStack: info.componentStack })
  }

  private reload = async () => {
    if (!(await reloadApp())) this.setState({ failed: false })
  }

  render() {
    return this.state.failed ? <ErrorScreen onReload={this.reload} /> : this.props.children
  }
}

function ErrorScreen({ onReload }: { onReload: () => void }) {
  const insets = useSafeAreaInsets()
  // The screen that dismisses the splash may be the one that broke.
  useEffect(() => { SplashScreen.hideAsync().catch(() => {}) }, [])
  return (
    <ScrollView
      testID="error-screen"
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}
    >
      <Ionicons name="warning-outline" size={56} color="#fff" />
      <Text style={styles.title} accessibilityRole="header">Quelque chose s’est mal passé</Text>
      <Text style={styles.body}>
        Cet écran n’a pas pu s’afficher. Rechargez l’application. Si cela recommence, dites-le-nous.
      </Text>
      <Pressable testID="error-reload" style={styles.button} onPress={onReload} accessibilityRole="button">
        <Text style={styles.buttonText}>Recharger</Text>
      </Pressable>
      <Pressable testID="error-report" style={styles.link} onPress={() => void reportProblem()} accessibilityRole="button">
        <Text style={styles.linkText}>Signaler un problème</Text>
      </Pressable>
    </ScrollView>
  )
}

/**
 * Which screen an error is reported under. Written while rendering, and mounted
 * before the navigator: an effect would only run once the screen has been drawn,
 * which is exactly what did not happen.
 */
export function ScreenTracker() {
  setCurrentScreen(useSegments())
  return null
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.primary },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  title: { color: '#fff', fontSize: 24, fontFamily: displayFonts.bold, textAlign: 'center' },
  body: {
    color: '#cbd5e1', fontSize: 15, lineHeight: 22, fontFamily: fonts.regular, textAlign: 'center', maxWidth: 420,
  },
  button: {
    marginTop: 8, minHeight: 48, justifyContent: 'center', paddingHorizontal: 28,
    borderRadius: 999, backgroundColor: colors.accent,
  },
  buttonText: { color: '#fff', fontSize: 16, fontFamily: fonts.semiBold },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  linkText: { color: '#fff', fontSize: 15, fontFamily: fonts.semiBold, textDecorationLine: 'underline' },
})
