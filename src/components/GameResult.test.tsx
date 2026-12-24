import { afterEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames, mockGameAvailabilities, mockGameSelections,
  mockUsers, mockCompetitions,
} from '@/mock/data'
import type { Game } from '@/types'
import { ETIVAL_1, RIXHEIM_1, stubDafunker, tour } from '@/test/ffttResultsFixture'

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

const withScore = mockGames.map((g) => (g.id === GAME_ID ? { ...g, homeScore: 4, awayScore: 10 } : g))
const dialog = () => screen.getByRole('dialog', { name: 'Résultat du match' })

// #801 — the score under the title, a dialog to enter it, and the total of a
// four-a-side division (14) holding the two halves together.
describe('GameResult (#793, #801)', () => {
  it('lets the captain enter the score, deducing the other half, then shows it', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home, away] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '4' } })
    fireEvent.blur(home)
    expect(away).toHaveValue('10')
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))

    expect(screen.queryByRole('dialog', { name: 'Résultat du match' })).toBeNull()
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    // An away win, from team-1's side.
    expect(screen.getAllByRole('img', { name: 'Victoire' }).length).toBeGreaterThan(0)
  })

  it('asks about a forfeit only when one side has nothing, then says it (#858)', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home, away] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '4' } })
    fireEvent.blur(home)
    expect(within(dialog()).queryByRole('checkbox')).toBeNull()
    fireEvent.change(away, { target: { value: '14' } })
    fireEvent.blur(away)
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: /^Forfait de / }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('F – 14')).toBeInTheDocument()
    expect(screen.getByText('Forfait')).toBeInTheDocument()
    // Reopened, it is still one; typed over, it no longer is.
    fireEvent.click(screen.getByRole('button', { name: /0 – 14, par forfait — modifier le résultat/ }))
    expect(within(dialog()).getByRole('checkbox')).toBeChecked()
    fireEvent.change(within(dialog()).getAllByRole('textbox')[1], { target: { value: '13' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('1 – 13')).toBeInTheDocument()
  })

  it('saves straight from a field by deducing from the side typed last', () => {
    renderAs(clubAdmin, withScore)
    fireEvent.click(screen.getByRole('button', { name: /modifier le résultat/ }))
    const fields = within(dialog()).getAllByRole('textbox')
    expect(fields[0]).toHaveValue('4')
    fireEvent.change(fields[1], { target: { value: '7' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('7 – 7')).toBeInTheDocument()
    expect(screen.getAllByRole('img', { name: 'Match nul' }).length).toBeGreaterThan(0)
  })

  it('refuses a score the total cannot hold', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '15' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('14 parties')
  })

  it('lets a club admin clear it', () => {
    renderAs(clubAdmin, withScore)
    fireEvent.click(screen.getByRole('button', { name: /modifier le résultat/ }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Effacer le résultat' }))
    expect(screen.queryByText('4 – 10')).toBeNull()
    expect(screen.getByRole('button', { name: 'Saisir le résultat' })).toBeInTheDocument()
  })

  it('keeps letters out of a field', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '7a' } })
    expect(home).toHaveValue('7')
  })

  it('shows a team-mate the score, and no way to change it', () => {
    renderAs(mate, withScore)
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /modifier le résultat/ })).toBeNull()
  })

  it('tells a team-mate the result is to come, once the match is played', () => {
    renderAs(mate)
    expect(screen.getByText('Résultat à venir')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Saisir le résultat' })).toBeNull()
  })
})

// #804 — the score the FFTT publishes, fetched into the same dialog: it fills
// the fields, and saving is still the member's.
describe('GameScoreDialog — « Récupérer depuis la FFTT » (#804)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Récupérer depuis la FFTT' }))
  }

  it('fills both fields with the published score, and saves only when asked', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['4', '10'])])
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent('Score publié par la FFTT : 4 – 10')
    const [home, away] = within(dialog()).getAllByRole('textbox')
    expect(home).toHaveValue('4')
    expect(away).toHaveValue('10')
    expect(screen.queryByText('4 – 10', { selector: 'span' })).toBeNull()

    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
  })

  it('says when the FFTT has not published it yet', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1)])
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent("La FFTT n'a pas encore publié ce résultat.")
    expect(within(dialog()).getAllByRole('textbox')[0]).toHaveValue('')
  })

  it('does not type in a score the division cannot hold', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['0', '0'])])
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent('à saisir à la main')
    expect(within(dialog()).getAllByRole('textbox')[0]).toHaveValue('')
  })

  it('says when the FFTT does not answer', async () => {
    stubDafunker(null)
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent('La FFTT ne répond pas')
  })
})
