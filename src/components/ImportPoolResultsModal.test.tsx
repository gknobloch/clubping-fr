import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider, useAppData } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames,
  mockGameAvailabilities, mockGameSelections, mockUsers, mockCompetitions,
} from '@/mock/data'
import type { Game } from '@/types'
import { ETIVAL_1, RCS_2, RIXHEIM_1, ROSENAU_1, stubDafunker, tour } from '@/test/ffttResultsFixture'

// #804 — « Résultats FFTT » on Journées: every published result, reviewed
// before anything is written, beside the scores typed by hand.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { ImportPoolResultsModal } = await import('./ImportPoolResultsModal')

const CLUB = 'club-fftt-06680011'
const clubAdmin = { id: 'admin', role: 'club_admin', isPlayer: false, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }

// g1-1: no score yet. g1-2: typed 8-6, the FFTT says 9-5. g1-3: already 7-7.
const fixtureGames: Game[] = mockGames.map((g) =>
  g.id === 'g1-2' ? { ...g, homeScore: 8, awayScore: 6 }
    : g.id === 'g1-3' ? { ...g, homeScore: 7, awayScore: 7 }
      : g)

const TOURS = [
  tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['4', '10']),
  tour(2, '6490002', ROSENAU_1, RIXHEIM_1, ['9', '5']),
  tour(3, '6490003', RCS_2, RIXHEIM_1, ['7', '7']),
]

function Scores() {
  const { games } = useAppData()
  return (
    <ul aria-label="scores">
      {games.filter((g) => g.matchDayId.startsWith('md-g1-')).map((g) => (
        <li key={g.id}>{`${g.id}:${g.homeScore ?? '-'}-${g.awayScore ?? '-'}`}</li>
      ))}
    </ul>
  )
}

function renderAs(user: Record<string, unknown>, games: Game[] = fixtureGames) {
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
        <ImportPoolResultsModal source="fftt" groupIds={['group-1']} context="Saison 2025/2026" onClose={() => {}} />
        <Scores />
      </DataProvider>
    </MemoryRouter>,
  )
}

const scores = () => screen.getByRole('list', { name: 'scores' }).textContent

describe('ImportPoolResultsModal (#804)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('fills a blank, and leaves a score typed differently unless asked', async () => {
    stubDafunker(TOURS)
    renderAs(clubAdmin)
    expect(await screen.findByText('1 résultat à ajouter')).toBeInTheDocument()
    expect(screen.getByText('1 résultat saisi autrement que la FFTT')).toBeInTheDocument()
    expect(screen.getByText('1 résultat déjà à jour.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat' }))
    expect(screen.getByRole('status')).toHaveTextContent('1 résultat importé.')
    expect(scores()).toContain('g1-1:4-10')
    expect(scores()).toContain('g1-2:8-6')
  })

  it('replaces a differing score when asked', async () => {
    stubDafunker(TOURS)
    renderAs(clubAdmin)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Les remplacer par le score de la FFTT' }))
    fireEvent.click(screen.getByRole('button', { name: 'Importer 2 résultats' }))
    expect(scores()).toContain('g1-2:9-5')
  })

  it('never writes a score the total cannot hold', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['0', '0'])])
    renderAs(clubAdmin)
    expect(await screen.findByText('À saisir à la main')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Importer/ })).toBeNull()
  })

  it('imports the poule’s other fixtures too, which its standings need (#806)', async () => {
    // Etival 1 – Rosenau 1: two clubs the admin does not run.
    const others: Game = { id: 'g1-x', matchDayId: 'md-g1-1', homeTeamId: 'opp-etival-1', awayTeamId: 'opp-rosenau-1' }
    stubDafunker([...TOURS, tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['6', '8'])])
    renderAs(clubAdmin, [...fixtureGames, others])
    expect(await screen.findByText('2 résultats à ajouter')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer 2 résultats' }))
    expect(scores()).toContain('g1-x:6-8')
  })

  // #840 — a calendar imported for one team holds none of the poule's
  // other rencontres: the import adds them, with their score.
  it('adds a played rencontre the calendar lacks, with its score (#840)', async () => {
    stubDafunker([...TOURS, tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['6', '8'])])
    renderAs(clubAdmin)
    expect(await screen.findByText('1 rencontre absente du calendrier')).toBeInTheDocument()
    expect(screen.getByText('J1 · Etival 1 - Rosenau 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer 2 résultats' }))
    expect(await screen.findByText('1 résultat importé. 1 rencontre ajoutée au calendrier.')).toBeInTheDocument()
    expect(scores()).toContain('game-g1-1-opp-etival-1-opp-rosenau-1:6-8')
  })

  it('adds one whose score does not make the total without it, to be typed by hand (#840)', async () => {
    stubDafunker([tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['5', '0'])])
    renderAs(clubAdmin)
    expect(await screen.findByText('5 – 0 · sans résultat, à saisir à la main')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat' }))
    expect(await screen.findByText('1 rencontre ajoutée au calendrier.')).toBeInTheDocument()
    expect(scores()).toContain('game-g1-1-opp-etival-1-opp-rosenau-1:---')
  })

  it('adds nothing for a member who runs no team of the poule (#840)', async () => {
    stubDafunker([tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['6', '8'])])
    renderAs(mate)
    expect(await screen.findByText('Aucun nouveau résultat publié par la FFTT pour ces poules.')).toBeInTheDocument()
  })

  it('offers nothing on games the viewer may not score', async () => {
    stubDafunker(TOURS)
    renderAs(mate)
    expect(await screen.findByText('Aucun nouveau résultat publié par la FFTT pour ces poules.')).toBeInTheDocument()
  })

  it('says when the FFTT does not answer', async () => {
    stubDafunker(null)
    renderAs(clubAdmin)
    expect(await screen.findByRole('alert')).toHaveTextContent('La FFTT ne répond pas')
  })
})
