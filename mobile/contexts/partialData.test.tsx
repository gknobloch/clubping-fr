import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import { setSession } from '@/utils/api'
import { DataProvider, useAppData } from './DataContext'
import { useFullData, useMatchLookup } from './partialData'

// #889 — the app launches on its member's part of the data; the licensee
// import asks for every club's, and a match another club shared is fetched on
// its own.

const empty = {
  clubs: [], seasons: [], phases: [], divisions: [], groups: [], teams: [], players: [], matchDays: [], games: [],
  gameAvailabilities: [], gameSelections: [], users: [],
}
const asked: string[] = []
let failing = false

beforeEach(async () => {
  await AsyncStorage.clear()
  asked.length = 0
  failing = false
  setSession('session-token', 'u1')
  global.fetch = jest.fn(async (input: string) => {
    const query = String(input).split('/data')[1]
    asked.push(query)
    if (failing) throw new TypeError('Network request failed')
    const part = query.startsWith('?scope=club')
    return {
      ok: true, status: 200,
      json: async () => ({
        ...empty, ...(part ? { isPartial: true } : {}),
        clubs: part ? [{ id: 'c1' }] : [{ id: 'c1' }, { id: 'c2' }],
        games: query.includes('match=far') ? [{ id: 'far' }] : [],
      }),
    }
  }) as unknown as typeof fetch
})
afterEach(() => setSession(null, null))

describe('useFullData', () => {
  it('loads every club for as long as it is needed', async () => {
    const { result, rerender } = renderHook(
      ({ needed }: { needed: boolean }) => ({ all: useFullData(needed), data: useAppData() }),
      { wrapper: DataProvider, initialProps: { needed: false } },
    )
    await waitFor(() => expect(result.current.data.clubs).toHaveLength(1))
    expect(asked).toEqual(['?scope=club'])

    rerender({ needed: true })
    await waitFor(() => expect(result.current.all.ready).toBe(true))
    expect(result.current.data.clubs).toHaveLength(2)
    await act(async () => { result.current.data.refresh() })
    expect(asked).toEqual(['?scope=club', '', ''])

    rerender({ needed: false })
    await act(async () => { result.current.data.refresh() })
    expect(asked[3]).toBe('?scope=club')
  })

  it('says so when it does not arrive, and asks again', async () => {
    const { result, rerender } = renderHook(
      ({ needed }: { needed: boolean }) => ({ all: useFullData(needed), data: useAppData() }),
      { wrapper: DataProvider, initialProps: { needed: false } },
    )
    await waitFor(() => expect(result.current.data.clubs).toHaveLength(1))
    failing = true
    rerender({ needed: true })
    await waitFor(() => expect(result.current.all.failed).toBe(true))
    expect(result.current.all.ready).toBe(false)
    failing = false
    await act(async () => { result.current.all.retry() })
    await waitFor(() => expect(result.current.all.ready).toBe(true))
  })
})

describe('useMatchLookup', () => {
  const lookUp = (id: string) => renderHook(() => {
    const { games } = useAppData()
    const found = games.some((g) => g.id === id)
    return { found, looking: useMatchLookup(id, found) }
  }, { wrapper: DataProvider })

  it('fetches a match from outside the member’s poules', async () => {
    const { result } = lookUp('far')
    await waitFor(() => expect(result.current.found).toBe(true))
    expect(asked).toEqual(['?scope=club', '?scope=club&match=far'])
  })

  it('asks once for one that does not exist', async () => {
    const { result } = lookUp('nope')
    await waitFor(() => expect(asked).toHaveLength(2))
    await waitFor(() => expect(result.current.looking).toBe(false))
    expect(result.current.found).toBe(false)
    expect(asked).toHaveLength(2)
  })
})
