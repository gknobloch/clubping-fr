import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames,
  mockGameAvailabilities, mockGameSelections, mockUsers, mockCompetitions,
} from '@/mock/data'
import type { Game } from '@/types'
import { ETIVAL_1, ROSENAU_1, sheet, stubDafunker, tour } from '@/test/ffttResultsFixture'
import { agrSheet, stubAgr } from '@/test/agrResultsFixture'

// #865 — every rencontre of a poule, by journée, and who played it.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { PoolRounds } = await import('./PoolRounds')

const CLUB = 'club-fftt-06680011'
const clubAdmin = { id: 'admin', role: 'club_admin', isPlayer: false, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }

// Etival 1 beat Rosenau 1 on journée 1: a rencontre of two other clubs.
const scored: Game[] = mockGames.map((g) =>
  g.id === 'g1-1' ? { ...g, homeScore: 4, awayScore: 10 }
    : g.id === 'g1-2' ? { ...g, homeScore: 7, awayScore: 7 }
      : g)
const games: Game[] = [
  ...scored,
  { id: 'g1-x', matchDayId: 'md-g1-1', homeTeamId: 'opp-etival-1', awayTeamId: 'opp-rosenau-1', homeScore: 8, awayScore: 6 },
]

function renderAs(user: Record<string, unknown>, groupId = 'group-1', federation: 'fftt' | 'agr' = 'fftt', held = games) {
  // The same poule, played in the AGR's Haut-Rhin (#831).
  const divisions = federation === 'agr'
    ? mockDivisions.map((d) => d.id === '198609' ? { ...d, competitionId: 'c-agr', organizationId: 'agr-68' } : d)
    : mockDivisions
  const competitions = federation === 'agr'
    ? [...mockCompetitions, { id: 'c-agr', displayName: 'Championnat AGR', categories: [], federationId: 'agr', sortOrder: 9, isArchived: false }]
    : mockCompetitions
  authState.user = user
  return render(
    <MemoryRouter>
      <DataProvider initialData={{
        divisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
        competitions, competitionGroups: [], federations: [],
        groups: mockGroups, teams: mockTeams, players: mockPlayers,
        playerSeasonCategories: mockPlayerSeasonCategories,
        playerSeasonLicences: mockPlayerSeasonLicences, memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
        playerPhasePoints: mockPlayerPhasePoints, matchDays: mockMatchDays,
        games: held, gameAvailabilities: mockGameAvailabilities,
        gameSelections: mockGameSelections, users: mockUsers,
      }}>
        <PoolRounds groupId={groupId} clubId={CLUB} />
      </DataProvider>
    </MemoryRouter>,
  )
}

const section = () => screen.getByRole('region', { name: 'Rencontres de la poule' })
/** The mock poule opens on its coming journée: leaf back to the first. */
const toFirstRound = () => {
  const prev = () => within(section()).getByRole('button', { name: 'Journée précédente' })
  while (!(prev() as HTMLButtonElement).disabled) fireEvent.click(prev())
  expect(within(section()).getByText('Journée 1')).toBeInTheDocument()
}
const OTHERS = /Etival 1.*8.*Rosenau.*6/

describe('PoolRounds (#865)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('writes the F of a forfeit and the P of a penalty, as the match does (#858)', () => {
    renderAs(mate, 'group-1', 'agr', games.map((g) =>
      g.id === 'g1-1' ? { ...g, homeScore: 0, awayScore: 14, forfeit: 'home' as const, penalty: true }
        : g.id === 'g1-x' ? { ...g, homeScore: 14, awayScore: 0, forfeit: 'away' as const } : g))
    toFirstRound()
    expect(within(section()).getByTitle('Pénalité')).toHaveTextContent('P')
    expect(within(section()).getByTitle('Forfait')).toHaveTextContent('F')
    expect(within(section()).getByRole('button', { name: /Etival 1.*P.*Rixheim 1.*14/ })).toBeInTheDocument()
  })

  it('lists the other clubs’ rencontres, and leafs through the journées', () => {
    renderAs(mate)
    toFirstRound()
    expect(within(section()).getByRole('button', { name: OTHERS })).toHaveAttribute('aria-expanded', 'false')
    expect(within(section()).getByRole('button', { name: /Etival 1.*4.*Rixheim 1.*10/ })).toBeInTheDocument()
    // A played one keeps its date: the header only gives the round's range.
    expect(within(section()).getByRole('button', { name: OTHERS })).toHaveTextContent(/27 sept\.|semaine du 22 sept\./)
    expect(within(section()).queryByText(/résultat à venir/i)).toBeNull()
    // Eight teams, two rencontres held; a team-mate cannot import the rest.
    expect(within(section()).getByText('2 rencontres de cette journée ne sont pas dans le calendrier.')).toBeInTheDocument()
    fireEvent.click(within(section()).getByRole('button', { name: 'Journée suivante' }))
    expect(within(section()).getByText('Journée 2')).toBeInTheDocument()
    expect(within(section()).queryByRole('button', { name: OTHERS })).toBeNull()
  })

  it('opens a rencontre of two other clubs on its FFTT sheet, once', async () => {
    const fetchMock = stubDafunker([tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['8', '6'])], sheet(
      { team: 'ROSENAU TT 1', score: 6, players: ['UN Alain'] },
      { team: 'ETIVAL 1', score: 8, players: ['DEUX Bruno'] },
    ))
    renderAs(mate)
    toFirstRound()
    fireEvent.click(within(section()).getByRole('button', { name: OTHERS }))
    const parties = await within(section()).findByRole('list', { name: 'Parties' })
    // The sheet prints the visitor first; the receiving club's player leads here.
    expect(within(parties).getByRole('listitem')).toHaveTextContent(/^DEUX BrunoUN Alain \(gagné\)✓$/)
    const calls = fetchMock.mock.calls.length
    fireEvent.click(within(section()).getByRole('button', { name: OTHERS }))
    expect(within(section()).queryByRole('list', { name: 'Parties' })).toBeNull()
    fireEvent.click(within(section()).getByRole('button', { name: OTHERS }))
    expect(within(section()).getByRole('list', { name: 'Parties' })).toBeInTheDocument()
    expect(fetchMock.mock.calls).toHaveLength(calls)
  })

  it('brings the score of a rencontre that has none, once its sheet is read', async () => {
    stubDafunker([tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['8', '6'])], sheet(
      { team: 'ROSENAU TT 1', score: 6, players: ['UN Alain'] },
      { team: 'ETIVAL 1', score: 8, players: ['DEUX Bruno'] },
    ))
    renderAs(mate, 'group-1', 'fftt', games.map((g) => (g.id === 'g1-x' ? { ...g, homeScore: undefined, awayScore: undefined } : g)))
    toFirstRound()
    expect(within(section()).queryByRole('button', { name: OTHERS })).toBeNull()
    fireEvent.click(within(section()).getByRole('button', { name: /Etival 1.*Rosenau 1/ }))
    expect(await within(section()).findByRole('button', { name: OTHERS })).toHaveAttribute('aria-expanded', 'true')
  })

  it('reads the AGR’s sheet in a poule of the Haut-Rhin', async () => {
    stubAgr([{ round: 1, rencontre: '961-970', home: 'Etival 1', away: 'Rosenau tt 1', score: [8, 6] }], {
      '961-970': agrSheet(
        { team: 'ETIVAL 1', players: [['DEUX BRUNO', '900102']] },
        { team: 'ROSENAU TT 1', players: [['UN ALAIN', '900101']] },
      ),
    })
    renderAs(mate, 'group-1', 'agr')
    toFirstRound()
    fireEvent.click(within(section()).getByRole('button', { name: OTHERS }))
    expect(await within(section()).findByText('DEUX BRUNO')).toBeInTheDocument()
    expect(within(section()).getByText('UN ALAIN')).toBeInTheDocument()
  })

  it('says when the source does not answer, and asks again when reopened', async () => {
    const down = stubDafunker(null)
    renderAs(mate)
    toFirstRound()
    fireEvent.click(within(section()).getByRole('button', { name: OTHERS }))
    expect(await within(section()).findByText(/La FFTT ne répond pas/)).toBeInTheDocument()
    const calls = down.mock.calls.length
    fireEvent.click(within(section()).getByRole('button', { name: OTHERS }))
    fireEvent.click(within(section()).getByRole('button', { name: OTHERS }))
    expect(await within(section()).findByText(/La FFTT ne répond pas/)).toBeInTheDocument()
    expect(down.mock.calls.length).toBeGreaterThan(calls)
  })

  it('tells whoever can import that the results bring the missing ones', () => {
    renderAs(clubAdmin)
    toFirstRound()
    expect(within(section()).getByText(/L’import des résultats ajoute celles qui ont été jouées\./)).toBeInTheDocument()
  })
})
