import { act, render, screen, waitFor } from '@testing-library/react-native'
import { Text } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { DataProvider, useAppData } from '@/contexts/DataContext'
import { setSession } from '@/utils/api'

// #870 — another club's addresses never reach the app, so only the API can say
// one is taken: an address waits for its answer, and a refusal changes nothing
// on screen. A phone number stays optimistic.
const mockFetch = jest.fn()
const payload = { players: [{ id: 'p1', firstName: 'Sam', phone: '01', email: 'sam@example.fr', clubId: 'c1' }], teams: [] }
const MESSAGE = 'Cette adresse est déjà celle d’une autre personne'

let update: ReturnType<typeof useAppData>['updatePlayer']
function Probe() {
  const { players, updatePlayer } = useAppData()
  update = updatePlayer
  return <Text testID="players">{players.map((p) => `${p.email}|${p.phone}`).join()}</Text>
}
const shown = () => screen.getByTestId('players').props.children

async function open(write: () => Promise<unknown>) {
  mockFetch.mockImplementation((_url: string, init?: RequestInit) =>
    init?.method === 'PATCH' ? write() : Promise.resolve({ ok: true, status: 200, json: async () => payload }))
  global.fetch = mockFetch as unknown as typeof fetch
  setSession('token', 'u1')
  render(<DataProvider><Probe /></DataProvider>)
  await waitFor(() => expect(shown()).toBe('sam@example.fr|01'))
}

afterEach(async () => {
  act(() => setSession(null, null))
  await AsyncStorage.clear()
})

describe('an address waits for the API (#870)', () => {
  it.each([
    ['refused', async () => ({ ok: false, status: 409, json: async () => ({ message: MESSAGE }) }), MESSAGE],
    ['never sent', async () => { throw new TypeError('Network request failed') }, 'Connexion indisponible. Réessayez plus tard.'],
  ])('keeps the old one and says why when %s', async (_case, write, sentence) => {
    await open(write)
    await act(async () => expect(await update('p1', { email: 'pris@example.fr' })).toBe(sentence))
    expect(shown()).toBe('sam@example.fr|01')
  })

  it('shows it once accepted', async () => {
    await open(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }))
    await act(async () => expect(await update('p1', { email: 'neuf@example.fr' })).toBeNull())
    expect(shown()).toBe('neuf@example.fr|01')
  })

  it('does not make a phone number wait', async () => {
    await open(() => new Promise(() => {}))
    await act(async () => expect(await update('p1', { phone: '02' })).toBeNull())
    expect(shown()).toBe('sam@example.fr|02')
  })
})
