import { Alert, Linking, Text } from 'react-native'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { ErrorBoundary } from './ErrorBoundary'

const mockReport = jest.fn()
const mockReload = jest.fn(async () => false)
let mockFatal: ((e: unknown) => void) | null = null
jest.mock('@/utils/reportError', () => ({
  reportError: (...args: unknown[]) => mockReport(...args),
  reloadApp: () => mockReload(),
  onFatalError: (l: (e: unknown) => void) => { mockFatal = l; return () => { mockFatal = null } },
  setCurrentScreen: jest.fn(), appVersion: () => '1.13.0', deviceLabel: () => 'iOS 27.1',
}))
jest.mock('expo-router', () => ({ useSegments: () => [] }))
const mockHide = jest.fn(async () => {})
jest.mock('expo-splash-screen', () => ({ hideAsync: () => mockHide() }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))

// #887 — a broken screen says so instead of closing the app.
let broken = true
const Fragile = () => {
  if (broken) throw new Error('no such team')
  return <Text>Les matchs</Text>
}

beforeEach(() => { broken = true; jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => jest.restoreAllMocks())

it('dit que l’écran a planté, le signale, et lève l’écran de lancement', async () => {
  await render(<ErrorBoundary><Fragile /></ErrorBoundary>)
  expect(screen.getByText('Quelque chose s’est mal passé')).toBeTruthy()
  expect(mockReport).toHaveBeenCalledWith(expect.objectContaining({ message: 'no such team' }),
    expect.objectContaining({ source: 'screen' }))
  expect(mockHide).toHaveBeenCalled()
})

it('« Recharger » redessine quand l’app ne peut pas repartir de zéro', async () => {
  await render(<ErrorBoundary><Fragile /></ErrorBoundary>)
  broken = false
  await act(async () => { fireEvent.press(screen.getByTestId('error-reload')) })
  expect(mockReload).toHaveBeenCalled()
  expect(screen.getByText('Les matchs')).toBeTruthy()
})

it('répond aussi à une erreur levée par un geste', async () => {
  broken = false
  await render(<ErrorBoundary><Fragile /></ErrorBoundary>)
  await act(async () => { mockFatal!(new Error('tap')) })
  expect(screen.getByTestId('error-screen')).toBeTruthy()
})

it('« Signaler un problème » ouvre un e-mail, ou donne l’adresse sans app de messagerie', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('none'))
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await render(<ErrorBoundary><Fragile /></ErrorBoundary>)
  await act(async () => { fireEvent.press(screen.getByTestId('error-report')) })
  expect(open).toHaveBeenCalledWith(expect.stringMatching(/^mailto:clubping@leskno\.fr.*1\.13\.0/))
  expect(alert).not.toHaveBeenCalled()
  await act(async () => { fireEvent.press(screen.getByTestId('error-report')) })
  expect(alert).toHaveBeenCalledWith('Signaler un problème', expect.stringContaining('clubping@leskno.fr'))
})
