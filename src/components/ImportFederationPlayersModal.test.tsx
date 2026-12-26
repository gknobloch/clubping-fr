import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { DataProvider } from '@/contexts/DataContext'
import { mockFederations } from '@/mock/data'
import type { Club, Phase, Player, Season } from '@/types'
import { AGR_PLAYER_LIST } from '@/lib/__fixtures__/agrPlayerList'
import { agrPage } from '@/lib/__fixtures__/agrDirectory'

// #648 — a club's AGR player list, read off its PDF and passed through the
// import review the FFTT built.

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }))
const extract = vi.hoisted(() => ({ lines: [] as string[] }))
vi.mock('@/lib/pdfScheduleText', () => ({ extractPdfScheduleLines: async () => extract.lines }))

const { ImportFederationPlayersModal } = await import('./ImportFederationPlayersModal')

const landser: Club = {
  id: 'landser', affiliationNumber: '', displayName: 'Landser ASL', isArchived: false, addresses: [], channels: [],
  affiliations: [{ federationId: 'agr', affiliationNumber: '680036' }],
}
const seasons: Season[] = [{ id: '27', displayName: '2026/2027', status: 'active' }]
const phases: Phase[] = [{ id: 'phase-agr-27-1', seasonId: '27', name: 'Phase 1', displayName: '2026/2027 Phase 1', status: 'active', federationId: 'agr' }]
const lucas: Player = {
  id: 'lucas', firstName: 'Lucas', lastName: 'Martin', licenseNumber: '', phone: '', status: 'active', clubId: 'landser',
  licences: [{ federationId: 'agr', number: '1251100' }],
}

/** The API's relay of the AGR's site: silent unless a test makes it answer. */
const relay = vi.fn<(ref: { page: string }) => string | null>()
beforeEach(() => {
  relay.mockReset().mockReturnValue(null)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const html = url === '/api/agr-directory' ? relay(JSON.parse(init!.body as string)) : null
    return html === null ? new Response(null, { status: 502 }) : Response.json({ html })
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

function mount(members: Player[] = [lucas], club = landser) {
  render(
    <DataProvider initialData={{
      divisions: [], clubs: [club], seasons, phases, competitions: [], competitionGroups: [],
      federations: mockFederations, groups: [], teams: [], players: members, playerSeasonCategories: [],
      playerSeasonLicences: [], memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
      playerPhasePoints: [], matchDays: [], games: [], gameAvailabilities: [], gameSelections: [],
      users: members.map((m) => ({ ...m, role: 'player' as const, isPlayer: true })),
    }}>
      <ImportFederationPlayersModal clubId="landser" federationId="agr" onClose={() => {}} />
    </DataProvider>,
  )
}

function open(lines: string[], members: Player[] = [lucas]) {
  extract.lines = lines
  mount(members)
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['%PDF'], 'liste.pdf', { type: 'application/pdf' })] } })
}

describe('ImportFederationPlayersModal', () => {
  it('reads the list, files the classement on the AGR phase, and imports the selection', async () => {
    open(AGR_PLAYER_LIST)
    expect(screen.getByText(/classement sur 2026\/2027 Phase 1/)).toBeInTheDocument()
    expect(await screen.findByText('6 licences')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer la sélection' }))
    // Five new licensees; Lucas, found on his AGR licence, gains his classement.
    expect(await screen.findByRole('status')).toHaveTextContent('5 joueurs créés · 1 mis à jour.')
  })

  it('links every namesake of the club at once — FFTT licensees the AGR list names (#765)', async () => {
    const fftt = (id: string, firstName: string, lastName: string, licenseNumber: string): Player => ({
      id, firstName, lastName, licenseNumber, phone: '', status: 'active', clubId: 'landser',
    })
    open(AGR_PLAYER_LIST, [lucas, fftt('nicolas', 'Nicolas', 'Bernard', '6812345'), fftt('gregory', 'Gregory', 'Dupont', '6812346')])
    expect(await screen.findByText('2 licenciés de cette liste portent le nom d’un membre du club.')).toBeInTheDocument()
    // Their FFTT licence is not the question: it is the AGR's they lack.
    expect(screen.getAllByText(/sans licence AGR/)).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Tout rattacher' }))
    expect(screen.queryByRole('button', { name: 'Tout rattacher' })).not.toBeInTheDocument()
    expect(screen.getAllByText('Rattaché à un membre du club.')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Importer la sélection' }))
    expect(await screen.findByRole('status')).toHaveTextContent('3 joueurs créés · 3 mis à jour.')
  })

  it('refuses another club’s list', async () => {
    open(AGR_PLAYER_LIST.map((l) => (l === '( 680036 )' ? '( 680021 )' : l)))
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette liste est celle de LANDSER ASL (n° 680021)')
  })

  it('reads the club’s list off the AGR’s site as it opens (#857)', async () => {
    relay.mockImplementation(agrPage)
    mount()
    expect(await screen.findByText('3 licences')).toBeInTheDocument()
    expect(relay.mock.calls.map(([ref]) => ref)).toEqual([{ page: 'clubs', site: '68' }, { page: 'players', club: '680036', site: '68' }])
    fireEvent.click(screen.getByRole('button', { name: 'Importer la sélection' }))
    expect(await screen.findByText('2 joueurs créés · 1 mis à jour.')).toBeInTheDocument()
  })

  it('says the number the AGR knows the club by, when ours is another', async () => {
    relay.mockImplementation(agrPage)
    mount([lucas], { ...landser, affiliations: [{ federationId: 'agr', affiliationNumber: '680999', organizationId: 'agr-68' }] })
    expect(await screen.findByText(/L’AGR connaît ce club sous le n° 680036, et non 680999/)).toBeInTheDocument()
    expect(screen.getByText('3 licences')).toBeInTheDocument()
  })

  it('leaves the PDF, and another try, when the site does not answer', async () => {
    mount()
    expect(await screen.findByText(/Le site de l’AGR ne répond pas. Réessayez, ou choisissez le PDF/)).toBeInTheDocument()
    relay.mockImplementation(agrPage)
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('3 licences')).toBeInTheDocument()
  })

  it('asks the Bas-Rhin’s own site about a club of its (#858)', async () => {
    mount([lucas], { ...landser, affiliations: [{ federationId: 'agr', affiliationNumber: '670036', organizationId: 'agr-67' }] })
    expect(await screen.findByText(/Le site de l’AGR ne répond pas/)).toBeInTheDocument()
    expect(relay.mock.calls.map(([ref]) => ref)).toEqual([{ page: 'clubs', site: '67' }])
  })
})
