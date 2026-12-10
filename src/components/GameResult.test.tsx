import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames, mockGameAvailabilities, mockGameSelections,
  mockUsers, mockCompetitions,
} from '@/mock/data'
import type { Game } from '@/types'

// #793 — entering a match's result from the match window.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { GameQuickView } = await import('./GameQuickView')

// team-1 plays g1-1 away, in September: played. Its captain is p2-player-2.
const GAME_ID = 'g1-1'
const TEAM_ID = 'team-1'
const CLUB = 'club-fftt-06680011'
const captain = { id: 'p2-player-2', role: 'player', isPlayer: true, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }
const clubAdmin = { id: 'admin', role: 'club_admin', isPlayer: false, clubId: CLUB }

function renderAs(user: Record<string, unknown>, games: Game[] = mockGames) {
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
        games, gameAvailabilities: mockGameAvailabilities,
        gameSelections: mockGameSelections, users: mockUsers,
      }}>
        <GameQuickView gameId={GAME_ID} teamId={TEAM_ID} onClose={() => {}} />
      </DataProvider>
    </MemoryRouter>,
  )
}

const result = () => screen.queryByRole('region', { name: 'Résultat' })
const withScore = mockGames.map((g) => (g.id === GAME_ID ? { ...g, homeScore: 4, awayScore: 10 } : g))

describe('GameResult (#793)', () => {
  it('lets the captain enter the score, then shows it with V for an away win', () => {
    renderAs(captain)
    const section = result()!
    const [home, away] = within(section).getAllByRole('textbox')
    const save = within(section).getByRole('button', { name: 'Enregistrer' })
    expect(save).toBeDisabled()

    fireEvent.change(home, { target: { value: '4' } })
    fireEvent.change(away, { target: { value: '10' } })
    fireEvent.click(save)

    expect(within(section).getByText('4 – 10')).toBeInTheDocument()
    expect(within(section).getByLabelText('Victoire')).toHaveTextContent('V')
    expect(within(section).queryByRole('textbox')).toBeNull()
  })

  it('lets a club admin change it back to a draw, or clear it', () => {
    renderAs(clubAdmin, withScore)
    const section = result()!
    fireEvent.click(within(section).getByRole('button', { name: 'Modifier' }))
    const [home, away] = within(section).getAllByRole('textbox')
    expect(home).toHaveValue('4')
    fireEvent.change(away, { target: { value: '4' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Enregistrer' }))
    expect(within(section).getByLabelText('Match nul')).toBeInTheDocument()

    fireEvent.click(within(section).getByRole('button', { name: 'Modifier' }))
    fireEvent.click(within(section).getByRole('button', { name: 'Effacer le résultat' }))
    // Cleared: the captain's empty form is back, the score is gone.
    expect(within(section).getAllByRole('textbox')[0]).toHaveValue('')
    expect(within(section).queryByText('4 – 4')).toBeNull()
  })

  it('keeps letters out of a field', () => {
    renderAs(captain)
    const [home] = within(result()!).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '7a' } })
    expect(home).toHaveValue('7')
  })

  it('shows a team-mate the score, and no way to change it', () => {
    renderAs(mate, withScore)
    const section = result()!
    expect(within(section).getByText('4 – 10')).toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: 'Modifier' })).toBeNull()
  })

  it('shows a team-mate nothing before a score is in', () => {
    renderAs(mate)
    expect(result()).toBeNull()
  })
})
