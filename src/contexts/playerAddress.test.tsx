import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { DataProvider, useAppData } from '@/contexts/DataContext'

// One object for every render: a new one each time refetches for ever.
const auth = vi.hoisted(() => ({ token: 't', user: { id: 'admin' }, logout: () => {} }))
vi.mock('@/contexts/AuthContext', () => ({ DEV_LOGIN: false, useAuth: () => auth }))

// #870 — another club's addresses are not in the payload, so only the API can
// say one is taken: an address waits for its answer, and a refusal changes
// nothing on screen. Everything else stays optimistic.
const member = {
  id: 'p1', firstName: 'Sam', lastName: 'Petit', licenseNumber: '1', phone: '01', email: 'sam@example.fr',
  status: 'active', clubId: 'club-1',
}
const payload = {
  divisions: [], competitions: [], competitionGroups: [], federations: [], clubs: [], seasons: [], phases: [],
  groups: [], teams: [], playerSeasonCategories: [], playerSeasonLicences: [], memberGroups: [], trainings: [],
  trainingSessions: [], trainingAvailabilities: [], playerPhasePoints: [], players: [member], matchDays: [],
  games: [], gameAvailabilities: [], gameSelections: [], users: [],
}
const MESSAGE = 'Cette adresse est déjà celle d’une autre personne'

function Consumer() {
  const { players, updatePlayer, createPlayer } = useAppData()
  const [said, setSaid] = useState('')
  const newcomer = { ...member, id: undefined, firstName: 'Lou', email: 'taken@example.fr', status: 'active' as const }
  return (
    <div>
      <button type="button" onClick={async () => setSaid(String(await updatePlayer('p1', { email: 'taken@example.fr' })))}>email</button>
      <button type="button" onClick={async () => setSaid(String(await updatePlayer('p1', { phone: '02' })))}>phone</button>
      <button type="button" onClick={async () => setSaid(JSON.stringify(await createPlayer(newcomer)))}>create</button>
      <span data-testid="said">{said}</span>
      <span data-testid="players">{players.map((p) => `${p.firstName}:${p.email}:${p.phone}`).join(',')}</span>
    </div>
  )
}

let writes: () => Promise<Partial<Response>>
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method && init.method !== 'GET' ? writes() : { ok: true, status: 200, json: async () => payload }))
})
afterEach(() => vi.unstubAllGlobals())

async function open() {
  render(<DataProvider><Consumer /></DataProvider>)
  await waitFor(() => expect(screen.getByTestId('players')).toHaveTextContent('Sam:sam@example.fr:01'))
  return userEvent.setup()
}
const refused = async () => ({ ok: false, status: 409, json: async () => ({ message: MESSAGE }) })

describe('an address waits for the API (#870)', () => {
  it('keeps the old one and says why when refused', async () => {
    writes = refused
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'email' }))
    await waitFor(() => expect(screen.getByTestId('said')).toHaveTextContent(MESSAGE))
    expect(screen.getByTestId('players')).toHaveTextContent('Sam:sam@example.fr:01')
  })

  it('does not list a licensee the API refused to create', async () => {
    writes = refused
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'create' }))
    await waitFor(() => expect(screen.getByTestId('said')).toHaveTextContent(MESSAGE))
    expect(screen.getByTestId('players')).not.toHaveTextContent('Lou')
  })

  it('says a save that never left, rather than showing it as done', async () => {
    writes = () => Promise.reject(new TypeError('offline'))
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'email' }))
    await waitFor(() => expect(screen.getByTestId('said')).toHaveTextContent('Connexion indisponible'))
    expect(screen.getByTestId('players')).toHaveTextContent('sam@example.fr')
  })

  it('leaves a patch without an address optimistic', async () => {
    writes = () => new Promise(() => {})
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'phone' }))
    await waitFor(() => expect(screen.getByTestId('players')).toHaveTextContent('Sam:sam@example.fr:02'))
    expect(screen.getByTestId('said')).toHaveTextContent('null')
  })
})
