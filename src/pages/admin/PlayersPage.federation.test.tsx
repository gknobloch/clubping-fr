import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Club, Player } from '@/types'
import { FederationProvider } from '@/contexts/FederationContext'
import { PlayersPage } from './PlayersPage'

// #852 — the Joueurs list follows the federation in use: its licensees, its import.

vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ token: null, logout: vi.fn(), user: { id: 'a', role: 'club_admin', isPlayer: false, clubId: 'c1' } }),
}))

const club = (id: string, over: Partial<Club>): Club =>
  ({ id, affiliationNumber: '06680011', displayName: 'Valmont TT', isArchived: false, addresses: [], channels: [], ...over })
const player = (id: string, lastName: string, licenseNumber: string, agr?: string): Player => ({
  id, firstName: 'Léa', lastName, licenseNumber, phone: '', status: 'active', clubId: 'c1',
  ...(agr ? { licences: [{ federationId: 'agr', number: agr }] } : {}),
})
const data = vi.hoisted(() => ({ clubs: [] as unknown[] }))

vi.mock('@/contexts/DataContext', () => ({
  useAppData: () => ({
    players: [player('p1', 'Alpha', '6890001'), player('p2', 'Beta', '', '901'), player('p3', 'Gamma', '6890003', '903'), player('p4', 'Zeta', '')],
    clubs: data.clubs,
    federations: [{ id: 'fftt', shortName: 'FFTT', isImported: true }, { id: 'agr', shortName: 'AGR', isImported: false }],
    updatePlayer: vi.fn(), addPlayer: vi.fn(),
    seasons: [{ id: '27', displayName: '2026/2027', status: 'active' }],
    playerSeasonCategories: [], playerSeasonLicences: [], memberGroups: [], phases: [],
    setPlayerSeasonCategories: vi.fn(), clearPlayerSeasonCategory: vi.fn(),
  }),
}))

const show = (url = '/joueurs') =>
  render(<MemoryRouter initialEntries={[url]}><FederationProvider><PlayersPage /></FederationProvider></MemoryRouter>)
const listed = () =>
  within(screen.getByRole('table')).getAllByRole('row').slice(1)
    .map((r) => within(r).getAllByRole('cell')[0].textContent?.split(' ').pop())
const imports = () => screen.queryAllByRole('button', { name: /^Importer/ }).map((b) => b.textContent)

beforeEach(() => {
  sessionStorage.clear()
  data.clubs = [club('c1', { affiliations: [{ federationId: 'agr', affiliationNumber: '680901' }] })]
})

describe('PlayersPage — one federation at a time (#852)', () => {
  it('lists everybody until one is chosen, then its licensees and its import alone', () => {
    show()
    expect(listed()).toEqual(['Alpha', 'Beta', 'Gamma', 'Zeta'])
    expect(imports()).toEqual(['Importer depuis la FFTT', 'Importer la liste AGR'])

    // Nobody without a licence is lost on the way.
    fireEvent.click(screen.getByRole('radio', { name: 'AGR' }))
    expect(listed()).toEqual(['Beta', 'Gamma', 'Zeta'])
    expect(imports()).toEqual(['Importer la liste AGR'])
    expect(screen.getByTestId('players-count')).toHaveTextContent('3 joueurs')

    fireEvent.click(screen.getByRole('radio', { name: 'FFTT' }))
    expect(listed()).toEqual(['Alpha', 'Gamma', 'Zeta'])
    expect(imports()).toEqual(['Importer depuis la FFTT'])

    fireEvent.click(screen.getByRole('radio', { name: 'Tous' }))
    expect(listed()).toHaveLength(4)
  })

  it('opens on the federation in use, except from a link that counted the whole club', () => {
    sessionStorage.setItem('pp-club-federation', 'agr')
    const { unmount } = show()
    expect(screen.getByRole('radio', { name: 'AGR' })).toBeChecked()
    unmount()
    show('/joueurs?suivi=connexion')
    expect(screen.getByRole('radio', { name: 'Tous' })).toBeChecked()
    expect(listed()).toHaveLength(4)
  })

  it('asks nothing of a club of one federation, whatever was in use', () => {
    sessionStorage.setItem('pp-club-federation', 'agr')
    data.clubs = [club('c1', {})]
    show()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(listed()).toHaveLength(4)
    expect(imports()).toEqual(['Importer depuis la FFTT'])
  })
})
