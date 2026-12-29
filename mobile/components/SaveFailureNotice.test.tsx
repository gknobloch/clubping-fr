import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { SaveFailureNotice } from './SaveFailureNotice'
import { Sheet } from './Sheet'

const mockData = {
  saveFailures: [] as { key: string; what: string; reason: string; retry: object | null }[],
  retrySaves: jest.fn(async () => {}),
  dismissSaveFailures: jest.fn(),
}
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))

const failure = (what: string, retry: object | null = {}) => ({ key: what, what, reason: 'Connexion indisponible.', retry })

beforeEach(() => jest.useFakeTimers())
// A sheet counts as leaving for a moment after the library's own cleanup.
afterEach(() => {
  act(() => { jest.runAllTimers() })
  jest.useRealTimers()
})

it('is nothing while everything is saved', () => {
  mockData.saveFailures = []
  render(<SaveFailureNotice />)
  expect(screen.queryByTestId('save-failure')).toBeNull()
})

it('names what was not saved, says the old value is back, and offers to try again', async () => {
  mockData.saveFailures = [failure('disponibilité')]
  render(<SaveFailureNotice />)
  expect(screen.getByText('Non enregistré : disponibilité')).toBeTruthy()
  expect(screen.getByText('Connexion indisponible. L’ancienne valeur est de retour.')).toBeTruthy()
  await act(async () => { fireEvent.press(screen.getByTestId('save-failure-retry')) })
  expect(mockData.retrySaves).toHaveBeenCalledTimes(1)
  fireEvent.press(screen.getByTestId('save-failure-dismiss'))
  expect(mockData.dismissSaveFailures).toHaveBeenCalledTimes(1)
})

it('does not offer to insist on a refusal', () => {
  mockData.saveFailures = [failure('score', null)]
  render(<SaveFailureNotice />)
  expect(screen.queryByTestId('save-failure-retry')).toBeNull()
  expect(screen.queryByText(/ancienne valeur/)).toBeNull()
})

// iOS drops a sheet asked for while another is up or leaving, and the tap that
// raises this one is often the « Enregistrer » that closes the line-up's.
it('waits for the sheet that raised it to be gone', () => {
  mockData.saveFailures = [failure('composition')]
  const view = render(<><Sheet key="lineup" testID="lineup" onClose={() => {}}>{null}</Sheet><SaveFailureNotice key="notice" /></>)
  expect(screen.queryByTestId('save-failure')).toBeNull()
  view.rerender(<><SaveFailureNotice key="notice" /></>)
  expect(screen.queryByTestId('save-failure')).toBeNull()
  act(() => { jest.runAllTimers() })
  expect(screen.getByTestId('save-failure')).toBeTruthy()
})

it('stays up while it tries again, and goes once saved', async () => {
  let done = () => {}
  mockData.retrySaves.mockImplementationOnce(() => new Promise<void>((resolve) => { done = resolve }))
  mockData.saveFailures = [failure('score')]
  render(<SaveFailureNotice />)
  mockData.saveFailures = []
  fireEvent.press(screen.getByTestId('save-failure-retry'))
  expect(screen.getByText('Enregistrement…')).toBeTruthy()
  await act(async () => { done() })
  expect(screen.queryByTestId('save-failure')).toBeNull()
})
