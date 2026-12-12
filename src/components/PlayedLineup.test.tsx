import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames,
  mockGameAvailabilities, mockGameSelections, mockUsers, mockCompetitions,
} from '@/mock/data'
import { ETIVAL_1, RIXHEIM_1, sheet, stubDafunker, tour } from '@/test/ffttResultsFixture'

// #807 — who played, from the FFTT's sheet, in the match window: against the
// line-up, which the captain may then take from it.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { GameQuickView } = await import('./GameQuickView')

const CLUB = 'club-fftt-06680011'
const captain = { id: 'p2-player-2', role: 'player', isPlayer: true, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }

// g1-1, Etival 1 receiving PPA Rixheim 1 (team-1). Its line-up: Szulc,
// Canaque, Colle, Lach. The sheet prints Rixheim as side A, as the real one
// did — and says Lotz played, not Szulc nor Lach, beside someone nobody knows.
const PLAYED = tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['4', '10'])
const SHEET = sheet(
  { team: 'RIXHEIM PPA  1', score: 10, players: ['CANAQUE Gregory', 'COLLE Quentin', 'LOTZ Enzo', 'INCONNU Paul'] },
  { team: 'ETIVAL 1', score: 4, players: ['A Un', 'B Deux', 'C Trois', 'D Quatre'] },
)

function renderAs(user: Record<string, unknown>) {
  authState.user = user
  return render(
    <MemoryRouter>
      <DataProvider initialData={{
        divisions: mockDivisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
        competitions: mockCompetitions, competitionGroups: [], federations: [],
        groups: mockGroups, teams: mockTeams, players: mockPlayers,
        playerSeasonCategories: mockPlayerSeasonCategories,
        playerSeasonLicences: mockPlayerSeasonLicences, memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
        playerPhasePoints: mockPlayerPhasePoints, matchDays: mockMatchDays,
        games: mockGames, gameAvailabilities: mockGameAvailabilities,
        gameSelections: mockGameSelections, users: mockUsers,
      }}>
        <GameQuickView gameId="g1-1" teamId="team-1" onClose={() => {}} />
      </DataProvider>
    </MemoryRouter>,
  )
}

const section = () => screen.getByRole('region', { name: 'Qui a joué' })

describe('PlayedLineup (#807)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('shows each side at its place, home first, whatever side the sheet printed it on', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(mate)
    fireEvent.click(within(section()).getByRole('button', { name: 'Voir la feuille de la FFTT' }))
    expect(await within(section()).findByText('ETIVAL 1')).toBeInTheDocument()
    const [home, away] = within(section()).getAllByRole('list')
    expect(within(home).getByText('A Un')).toBeInTheDocument()
    expect(within(away).getByText('LOTZ Enzo')).toBeInTheDocument()
  })

  it('says how the sheet differs from the line-up, and lets the captain take it', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(captain)
    fireEvent.click(within(section()).getByRole('button', { name: 'Voir la feuille de la FFTT' }))
    const status = await within(section()).findByRole('status')
    expect(status).toHaveTextContent('A joué sans être dans la composition : Enzo Lotz.')
    expect(status).toHaveTextContent('Dans la composition sans avoir joué : Joris Szulc, Stéphane Lach.')
    expect(status).toHaveTextContent('Personne au club sous ce nom : INCONNU Paul — à ajouter à la main.')

    fireEvent.click(within(section()).getByRole('button', { name: 'Mettre la composition à jour' }))
    expect(within(section()).getByRole('status')).toHaveTextContent('Composition mise à jour d’après la feuille.')
    // The line-up above follows: Lotz checked, Szulc and Lach no longer.
    expect(screen.getAllByLabelText('Sélectionné')).toHaveLength(3)
  })

  it('offers no update to a team-mate', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(mate)
    fireEvent.click(within(section()).getByRole('button', { name: 'Voir la feuille de la FFTT' }))
    await within(section()).findByRole('status')
    expect(within(section()).queryByRole('button', { name: 'Mettre la composition à jour' })).toBeNull()
  })

  it('says when the sheet is not published yet', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1)])
    renderAs(mate)
    fireEvent.click(within(section()).getByRole('button', { name: 'Voir la feuille de la FFTT' }))
    expect(await within(section()).findByRole('status'))
      .toHaveTextContent("La FFTT n'a pas encore publié la feuille de cette rencontre.")
  })
})
