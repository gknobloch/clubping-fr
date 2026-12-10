import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider, useAppData } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames, mockGameAvailabilities, mockGameSelections,
  mockUsers, mockCompetitions,
} from '@/mock/data'
import type { Game } from '@/types'

// #793 — the result in the Journées matrix header, on a computer.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { GameResultCell } = await import('./GameResultCell')

// team-1 plays g1-1 away, in September: played. Its captain is p2-player-2.
const GAME_ID = 'g1-1'
const TEAM_ID = 'team-1'
const CLUB = 'club-fftt-06680011'
const captain = { id: 'p2-player-2', role: 'player', isPlayer: true, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }
const clubAdmin = { id: 'admin', role: 'club_admin', isPlayer: false, clubId: CLUB }

function renderAs(user: Record<string, unknown>, games: Game[] = mockGames, onCell = vi.fn()) {
  authState.user = user
  const game = games.find((g) => g.id === GAME_ID)!
  const matchDay = mockMatchDays.find((m) => m.id === game.matchDayId)!
  render(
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
        {/* The matrix header cell, which opens the slot editor for an admin. */}
        <table><thead><tr>
          <th role="button" onClick={onCell}>
            <Cell matchDay={matchDay} />
          </th>
        </tr></thead></table>
      </DataProvider>
    </MemoryRouter>,
  )
  return onCell
}

// Reads the game from the provider, as the matrix does, so a save shows up.
function Cell({ matchDay }: { matchDay: (typeof mockMatchDays)[number] }) {
  const { games } = useAppData()
  return <GameResultCell game={games.find((g) => g.id === GAME_ID)!} matchDay={matchDay} teamId={TEAM_ID} />
}

const withScore = mockGames.map((g) => (g.id === GAME_ID ? { ...g, homeScore: 4, awayScore: 10 } : g))

describe('GameResultCell (#793)', () => {
  it('lets the captain enter the score from the header, without opening the slot editor', () => {
    const onCell = renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const dialog = screen.getByRole('dialog', { name: 'Résultat · J1' })
    const [home, away] = within(dialog).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '4' } })
    fireEvent.change(away, { target: { value: '10' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    const cell = screen.getByRole('button', { name: 'Modifier le résultat, 4 – 10' })
    expect(within(cell).getByLabelText('Victoire')).toBeInTheDocument()
    expect(onCell).not.toHaveBeenCalled()
  })

  it('opens on the score to change, and Annuler closes', () => {
    renderAs(clubAdmin, withScore)
    fireEvent.click(screen.getByRole('button', { name: 'Modifier le résultat, 4 – 10' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getAllByRole('textbox')[0]).toHaveValue('4')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('clears the score from the dialog', () => {
    renderAs(captain, withScore)
    fireEvent.click(screen.getByRole('button', { name: 'Modifier le résultat, 4 – 10' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Effacer le résultat' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Saisir le résultat' })).toBeInTheDocument()
  })

  it('shows a team-mate the score as text, with no button', () => {
    renderAs(mate, withScore)
    expect(screen.getByLabelText('Résultat 4 – 10')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Saisir le résultat|Modifier le résultat/ })).toBeNull()
  })

  it('shows a team-mate nothing before a score is in', () => {
    renderAs(mate)
    expect(screen.queryByText(/–/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Saisir le résultat|Modifier le résultat/ })).toBeNull()
  })
})
