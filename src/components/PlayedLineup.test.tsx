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
import { agrSheet, stubAgr } from '@/test/agrResultsFixture'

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

/** `agr`: the poule as one of the AGR's Haut-Rhin (#848), its players' AGR licences in `players`. */
function renderAs(user: Record<string, unknown>, { agr = false, players = mockPlayers, games = mockGames } = {}) {
  authState.user = user
  const divisions = agr
    ? mockDivisions.map((d) => d.id === '198609' ? { ...d, competitionId: 'c-agr', organizationId: 'agr-68' } : d)
    : mockDivisions
  const competitions = agr
    ? [...mockCompetitions, { id: 'c-agr', displayName: 'Championnat AGR', categories: [], federationId: 'agr', sortOrder: 9, isArchived: false }]
    : mockCompetitions
  return render(
    <MemoryRouter>
      <DataProvider initialData={{
        divisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
        competitions, competitionGroups: [], federations: [],
        groups: mockGroups, teams: mockTeams, players,
        playerSeasonCategories: mockPlayerSeasonCategories,
        playerSeasonLicences: mockPlayerSeasonLicences, memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
        playerPhasePoints: mockPlayerPhasePoints, matchDays: mockMatchDays,
        games, gameAvailabilities: mockGameAvailabilities,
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

  it('lists who won against whom, home first', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(mate)
    fireEvent.click(within(section()).getByRole('button', { name: 'Voir la feuille de la FFTT' }))
    const parties = await within(section()).findByRole('list', { name: 'Parties' })
    const rows = within(parties).getAllByRole('listitem')
    expect(rows).toHaveLength(4)
    expect(rows[2]).toHaveTextContent(/^C TroisLOTZ Enzo \(gagné\)✓$/)
  })

  it('brings the score of a match that has none (#865)', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(mate)
    expect(screen.queryByText('4 – 10')).toBeNull()
    fireEvent.click(within(section()).getByRole('button', { name: 'Voir la feuille de la FFTT' }))
    expect(await screen.findByText('4 – 10')).toBeInTheDocument()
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

  it('warns when the sheet contradicts the score typed by hand, and replaces it on request (#866)', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(captain, { games: mockGames.map((g) => (g.id === 'g1-1' ? { ...g, homeScore: 6, awayScore: 8 } : g)) })
    fireEvent.click(within(section()).getByRole('button', { name: 'Voir la feuille de la FFTT' }))
    expect(await within(section()).findByRole('alert'))
      .toHaveTextContent('Attention : le résultat saisi à la main est 6 – 8, la FFTT publie 4 – 10.')
    expect(screen.getByText('6 – 8')).toBeInTheDocument()
    fireEvent.click(within(section()).getByRole('button', { name: 'Prendre le score de la feuille' }))
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    expect(within(section()).queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: /modifier le résultat/ })).toBeNull()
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

describe('PlayedLineup — the AGR’s sheet (#848)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  // g1-1 as the AGR has it: journée 1, Etival 1 receiving Rixheim 1. The sheet
  // prints Rixheim on the left, spells Lotz otherwise — his AGR licence says
  // it is him — and does not name Szulc.
  const J1 = { round: 1, rencontre: '961-968', home: 'Etival 1', away: 'Rixheim ppa 1', score: [4, 10] as [number, number] }
  const SHEETS = {
    '961-968': agrSheet(
      { team: 'RIXHEIM PPA 1', players: [['COLLE QUENTIN', '900002'], ['CANAQUE GREGORY', ''], ['LOTS ENZO', '900004'], ['LACH STEPHANE', '900003']] },
      { team: 'ETIVAL 1', players: [['UN ALAIN', '900101'], ['DEUX BRUNO', '900102']] },
    ),
  }
  const players = mockPlayers.map((p) => p.id === 'p2-player-4' ? { ...p, licences: [{ federationId: 'agr', number: '900004' }] } : p)

  it('reads the sheet through our relay, each side at its place, a player found by his AGR licence', async () => {
    const fetchMock = stubAgr([J1], SHEETS)
    renderAs(captain, { agr: true, players })
    fireEvent.click(within(section()).getByRole('button', { name: "Voir la feuille de l'AGR" }))
    expect(await within(section()).findByText('ETIVAL 1')).toBeInTheDocument()
    const [home, away] = within(section()).getAllByRole('list')
    expect(within(home).getByText('UN ALAIN')).toBeInTheDocument()
    expect(within(away).getByText('LOTS ENZO')).toBeInTheDocument()
    // The AGR's classement, where the FFTT's sheet has points.
    expect(within(away).getAllByText(/Classement 50/)).toHaveLength(4)

    const status = within(section()).getByRole('status')
    expect(status).toHaveTextContent('A joué sans être dans la composition : Enzo Lotz.')
    expect(status).toHaveTextContent('Dans la composition sans avoir joué : Joris Szulc.')
    expect(status).not.toHaveTextContent('Personne au club')
    expect(fetchMock.mock.calls.every(([url]) => String(url) === '/api/agr-sheet')).toBe(true)

    fireEvent.click(within(section()).getByRole('button', { name: 'Mettre la composition à jour' }))
    expect(within(section()).getByRole('status')).toHaveTextContent('Composition mise à jour d’après la feuille.')
  })

  it('says when the AGR has no sheet yet, or does not answer', async () => {
    stubAgr([J1])
    const { unmount } = renderAs(mate, { agr: true, players })
    fireEvent.click(within(section()).getByRole('button', { name: "Voir la feuille de l'AGR" }))
    expect(await within(section()).findByRole('status'))
      .toHaveTextContent("L'AGR n'a pas encore publié la feuille de cette rencontre.")
    unmount()

    stubAgr(null)
    renderAs(mate, { agr: true, players })
    fireEvent.click(within(section()).getByRole('button', { name: "Voir la feuille de l'AGR" }))
    expect(await within(section()).findByRole('status')).toHaveTextContent("L'AGR ne répond pas. Réessayez plus tard.")
  })
})
