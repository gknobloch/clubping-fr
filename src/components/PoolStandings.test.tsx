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
import { stubDafunker } from '@/test/ffttResultsFixture'

// #806 — a poule's standings, computed from the scores we hold.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { PoolStandings } = await import('./PoolStandings')

const CLUB = 'club-fftt-06680011'
const clubAdmin = { id: 'admin', role: 'club_admin', isPlayer: false, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }

// GE 1 poule 1: Rixheim 1 beat Etival 1 and drew at Rosenau 1; Etival 1 beat
// Rosenau 1 in a fixture of two other clubs. Journées 3 and 4 are played and
// unscored.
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
        <PoolStandings groupId={groupId} highlightTeamId="team-1" clubId={CLUB} />
      </DataProvider>
    </MemoryRouter>,
  )
}

const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)

describe('PoolStandings (#806)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('ranks the poule by points, the team on screen marked', () => {
    renderAs(mate)
    const [first, second, third] = rows()
    expect(first).toHaveTextContent(/^1.*PPA Rixheim 1.*5.*2/)
    expect(first).toHaveAttribute('aria-current', 'true')
    expect(first).toHaveTextContent('17 – 11')
    expect(second).toHaveTextContent(/^2.*Etival 1.*4.*2/)
    expect(third).toHaveTextContent(/^3.*Rosenau/)
    // Every team of the poule is listed, the unplayed sharing the last rank.
    expect(rows()).toHaveLength(8)
  })

  it('says how many played fixtures it does not count', () => {
    renderAs(mate)
    expect(screen.getByText(/rencontres jouées n’ont pas encore de résultat : le classement ne les compte pas\./))
      .toBeInTheDocument()
  })

  it('offers the poule’s import to whoever runs a team of it, and only to them', () => {
    stubDafunker([])
    renderAs(clubAdmin)
    fireEvent.click(screen.getByRole('button', { name: 'Résultats FFTT' }))
    expect(screen.getByRole('dialog', { name: 'Résultats FFTT' })).toBeInTheDocument()
  })

  it('offers no import to a teammate', () => {
    renderAs(mate)
    expect(screen.queryByRole('button', { name: 'Résultats FFTT' })).toBeNull()
  })
})

// #831 — the AGR Haut-Rhin's rules, and its results through our API.
describe('PoolStandings in an AGR poule of the Haut-Rhin (#831)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('has a column for forfeits and penalties, only where there is one (#858)', () => {
    const { unmount } = renderAs(mate, 'group-1', 'agr')
    expect(screen.queryByRole('columnheader', { name: 'F/P' })).toBeNull()
    unmount()
    renderAs(mate, 'group-1', 'agr', games.map((g) =>
      g.id === 'g1-x' ? { ...g, homeScore: 14, awayScore: 0, forfeit: 'away' as const, penalty: true } : g))
    const column = screen.getAllByRole('columnheader').findIndex((h) => h.textContent === 'F/P')
    const rosenau = rows().find((r) => /Rosenau/.test(r.textContent!))!
    // One of its defeats, for no point: the three it has are a draw's.
    expect([2, column - 1, column].map((i) => within(rosenau).getAllByRole('cell')[i].textContent)).toEqual(['3', '1', '1'])
  })

  it('counts the AGR’s points: 10–4 at 14 parties is 4, a draw 3', () => {
    renderAs(mate, 'group-1', 'agr')
    const [first, second, third] = rows()
    expect(first).toHaveTextContent(/^1.*PPA Rixheim 1.*7.*2/)
    expect(second).toHaveTextContent(/^2.*Etival 1.*6.*2/)
    expect(third).toHaveTextContent(/^3.*Rosenau.*5/)
  })

  it('offers « Résultats AGR », read through the API, and says when the site does not answer', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'unreachable' }), { status: 502 }))
    vi.stubGlobal('fetch', fetchMock)
    renderAs(clubAdmin, 'group-1', 'agr')
    fireEvent.click(screen.getByRole('button', { name: 'Résultats AGR' }))
    const dialog = screen.getByRole('dialog', { name: 'Résultats AGR' })
    expect(await within(dialog).findByText(/L'AGR ne répond pas/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/agr-results', expect.objectContaining({ method: 'POST' }))
  })
})

// #852 — phase 2 as phase 1 reversed: its standings go on from phase 1's, and
// its import reads phase 1's results too.
describe('PoolStandings of a return leg (#852)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('starts from where phase 1 ended, whose own stay as they are', () => {
    const poule = mockGroups.find((g) => g.id === 'group-1')!
    const division = mockDivisions.find((d) => d.id === poule.divisionId)!
    const inPhase1 = mockTeams.filter((t) => poule.teamIds.includes(t.id))
    const back = inPhase1.map((t) => ({ ...t, id: `${t.id}-r`, phaseId: 'agr-2', divisionId: 'd-r', groupId: 'group-r' }))
    authState.user = clubAdmin
    render(
      <MemoryRouter>
        <DataProvider initialData={{
          divisions: [
            ...mockDivisions.map((d) => (d.id === division.id ? { ...d, phaseId: 'agr-1', competitionId: 'c-agr', organizationId: 'agr-68' } : d)),
            { ...division, id: 'd-r', phaseId: 'agr-2', competitionId: 'c-agr', organizationId: 'agr-68' },
          ],
          clubs: mockClubs, seasons: mockSeasons,
          phases: [1, 2].map((n) => ({ ...mockPhases[0], id: `agr-${n}`, name: `Phase ${n}`, federationId: 'agr' })),
          competitions: [{ id: 'c-agr', displayName: 'Championnat AGR', categories: [], federationId: 'agr', sortOrder: 9, isArchived: false }],
          competitionGroups: [], federations: [],
          groups: [...mockGroups, { ...poule, id: 'group-r', divisionId: 'd-r', teamIds: back.map((t) => t.id) }],
          teams: [...mockTeams, ...back], players: mockPlayers,
          playerSeasonCategories: [], playerSeasonLicences: [], memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
          playerPhasePoints: [], matchDays: [...mockMatchDays, { id: 'md-r', groupId: 'group-r', number: 8, date: '2026-01-10' }],
          games: [...games, { id: 'g-r', matchDayId: 'md-r', homeTeamId: 'team-1-r', awayTeamId: 'opp-etival-1-r', homeScore: 12, awayScore: 2 }],
          gameAvailabilities: [], gameSelections: [], users: mockUsers,
        }}>
          <PoolStandings groupId="group-r" highlightTeamId="team-1-r" clubId={CLUB} />
        </DataProvider>
      </MemoryRouter>,
    )
    // Seven points and two matches at the end of phase 1, five more since.
    expect(rows()[0]).toHaveTextContent(/^1.*PPA Rixheim 1.*12.*3/)
    expect(rows()).toHaveLength(8)
    expect(screen.getByText(/^Phase retour : le classement continue celui de la phase 1\./)).toBeInTheDocument()
  })
})
