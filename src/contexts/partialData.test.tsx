import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { DataProvider, useAppData } from '@/contexts/DataContext'
import { useMatchLookup } from '@/contexts/partialData'
import { FullData } from '@/components/FullData'
import { api, useFailedSaves } from '@/lib/apiWrite'

// #889 — a launch asks for the reader's part of the data. A dialog that
// searches every club asks for the rest, and holds it through its reloads; a
// match shared by another club is fetched on its own.

vi.mock('@/contexts/AuthContext', () => {
  const user = { id: 'u1', role: 'club_admin', clubId: 'c1' }
  const logout = () => {}
  return { useAuth: () => ({ token: 't', user, loading: false, logout }) }
})

const empty = {
  seasons: [], phases: [], divisions: [], clubs: [], groups: [], teams: [], players: [], playerPhasePoints: [],
  matchDays: [], games: [], gameAvailabilities: [], gameSelections: [], users: [],
}
const club = (id: string) => ({ id, displayName: id, affiliationNumber: '', addresses: [], channels: [] })
const game = (id: string) => ({ id, matchDayId: 'm', homeTeamId: 'a', awayTeamId: 'b' })

/** The API, saying which addresses were asked; `fail` makes the next ones not land. */
function server() {
  const asked: string[] = []
  const state = { fail: false }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    if (state.fail) throw new TypeError('Failed to fetch')
    const params = new URL(url, 'http://x').searchParams
    const body = params.get('scope') === 'club'
      ? { ...empty, isPartial: true, clubs: [club('c1')], games: params.get('match') === 'far' ? [game('far')] : [] }
      : { ...empty, clubs: [club('c1'), club('c2')] }
    return { ok: true, status: 200, json: async () => body }
  }))
  return { asked, state }
}

afterEach(() => vi.unstubAllGlobals())

function Import({ onClose }: { onClose: () => void }) {
  const { clubs, retryLoad } = useAppData()
  const [ticked, setTicked] = useState(false)
  return (
    <div role="dialog" aria-label="Import">
      <p>{clubs.length} clubs</p>
      <label><input type="checkbox" checked={ticked} onChange={() => setTicked(true)} />Ligne</label>
      <button onClick={retryLoad}>Recharger</button>
      <button onClick={onClose}>Fermer</button>
    </div>
  )
}
function Page() {
  const [open, setOpen] = useState(false)
  const { retryLoad } = useAppData()
  const close = () => setOpen(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Importer</button>
      <button onClick={retryLoad}>Plus tard</button>
      {open && <FullData onClose={close}><Import onClose={close} /></FullData>}
    </>
  )
}

describe('every club’s data, for the dialog that needs it', () => {
  it('launches on the reader’s part, loads the rest to import, and goes back', async () => {
    const { asked } = server()
    render(<DataProvider><Page /></DataProvider>)
    fireEvent.click(await screen.findByText('Importer'))
    expect(asked).toEqual(['/api/data?scope=club', '/api/data'])
    expect(screen.getByRole('status')).toHaveTextContent('Chargement des données des autres clubs…')

    expect(await screen.findByText('2 clubs')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Ligne'))
    // What an import does once written: read again. The review stays as it was.
    fireEvent.click(screen.getByText('Recharger'))
    await waitFor(() => expect(asked).toHaveLength(3))
    expect(asked[2]).toBe('/api/data')
    expect(screen.getByLabelText('Ligne')).toBeChecked()

    fireEvent.click(screen.getByText('Fermer'))
    expect(asked).toHaveLength(3)
    fireEvent.click(screen.getByText('Plus tard'))
    await waitFor(() => expect(asked).toHaveLength(4))
    expect(asked[3]).toBe('/api/data?scope=club')
  })

  it('says so when the rest does not arrive, and asks again', async () => {
    const { state } = server()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<DataProvider><Page /></DataProvider>)
    await screen.findByText('Importer')
    state.fail = true
    fireEvent.click(screen.getByText('Importer'))
    expect(await screen.findByText('Les données des autres clubs n’ont pas pu être chargées.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Import')).toBeNull()
    state.fail = false
    fireEvent.click(screen.getByText('Réessayer'))
    expect(await screen.findByText('2 clubs')).toBeInTheDocument()
  })
})

describe('a match from outside the reader’s part', () => {
  function Match({ id }: { id: string }) {
    const { games } = useAppData()
    const found = games.some((g) => g.id === id)
    const looking = useMatchLookup(id, found)
    return <p>{found ? 'le match' : looking ? 'chargement' : 'introuvable'}</p>
  }

  it('is fetched on its own', async () => {
    const { asked } = server()
    render(<DataProvider><Match id="far" /></DataProvider>)
    expect(await screen.findByText('le match')).toBeInTheDocument()
    expect(asked).toEqual(['/api/data?scope=club', '/api/data?scope=club&match=far'])
  })

  it('is asked for once, then said not to exist', async () => {
    const { asked } = server()
    render(<DataProvider><Match id="nope" /></DataProvider>)
    expect(await screen.findByText('introuvable')).toBeInTheDocument()
    expect(asked).toHaveLength(2)
  })
})

describe('« Recharger » on a change that was not saved (#884)', () => {
  function Notice() {
    const { reloadData, retryLoad } = useAppData()
    // Another reload, for a dialog or a team just filed, takes its place at once.
    return <button onClick={() => { reloadData(true); setTimeout(retryLoad) }}>{useFailedSaves().length} échec</button>
  }

  it('still clears the notice when another reload overtakes it', async () => {
    const { asked, state } = server()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<DataProvider><Notice /></DataProvider>)
    await waitFor(() => expect(asked).toHaveLength(1))
    state.fail = true
    await act(async () => { await api('/games/g/score', { method: 'POST', body: '{}' }) })
    state.fail = false
    // Held back until the second one has left.
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (...args) => { await new Promise((r) => setTimeout(r, 20)); return answer(...args) })
    fireEvent.click(screen.getByText('1 échec'))
    expect(await screen.findByText('0 échec')).toBeInTheDocument()
    expect(asked.filter((u) => u.startsWith('/api/data'))).toHaveLength(3)
  })
})
