import { Linking } from 'react-native'
import { fireEvent, screen } from '@testing-library/react-native'
import { render } from '@/__tests__/support/render'
import type {
  Club, ClubFirstSteps, Division, Game, GameAvailability, GameSelection, Group, MatchDay, Phase, Player,
  PlayerSeasonLicence, Season, Team, User,
} from '@shared/types'
import { AccueilTodoCard } from '@/components/AccueilTodoCard'

// ---------------------------------------------------------------------------
// « À faire » on the accueil (#817): a club admin who does not play opened the
// app onto a season name and a list of journées — nothing to act on, though
// équipe 7 had no line-up and a dozen licensees had never signed in. The rule
// is shared with the web (`accueilTodos`); this holds what the app does with
// it: one row per to-do, each pushing the screen that fixes it.
// ---------------------------------------------------------------------------
const TODAY = '2026-12-13'

const mockAuth: { user: User | null } = { user: null }
const mockData = {
  users: [] as never[],
  clubs: [] as Club[],
  clubFirstSteps: [] as ClubFirstSteps[],
  seasons: [] as Season[],
  teams: [] as Team[],
  phases: [] as Phase[],
  games: [] as Game[],
  matchDays: [] as MatchDay[],
  groups: [] as Group[],
  divisions: [] as Division[],
  gameSelections: [] as GameSelection[],
  gameAvailabilities: [] as GameAvailability[],
  players: [] as Player[],
  playerSeasonLicences: [] as PlayerSeasonLicence[],
}
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }))
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))
const mockPush = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))

const team = (id: string, number: number, captainId: string): Team => ({
  id, clubId: 'c1', phaseId: 'ph1', number, divisionId: 'd1', groupId: 'grp',
  gameLocationId: 'a1', defaultDay: 'Samedi', defaultTime: '17h00', captainId,
  isArchived: false, playerIds: [],
})
const player = (id: string, extra: Partial<Player> = {}): Player => ({
  id, firstName: 'A', lastName: id, licenseNumber: '', phone: '', status: 'active', clubId: 'c1', ...extra,
})

beforeEach(() => {
  mockPush.mockClear()
  mockAuth.user = { id: 'cap', role: 'player', isPlayer: true, clubId: 'c1' } as User
  mockData.clubs = [{
    id: 'c1', affiliationNumber: '06680123', displayName: 'Rixheim PPA',
    isArchived: false, addresses: [], channels: [],
  }]
  mockData.seasons = [{ id: 's1', displayName: '2026/2027', status: 'active' }]
  mockData.phases = [{ id: 'ph1', seasonId: 's1', name: 'phase1', displayName: 'Phase 1', status: 'active' }]
  mockData.teams = [team('t1', 1, 'cap'), team('t7', 7, 'other')]
  mockData.divisions = [{ id: 'd1', phaseId: 'ph1', displayName: 'GE 5', rank: 5, playersPerGame: 3, isArchived: false }]
  mockData.groups = [{ id: 'grp', divisionId: 'd1', number: 1, teamIds: ['t1', 't7'], isArchived: false }]
  mockData.matchDays = [
    { id: 'md-next', groupId: 'grp', number: 3, date: '2026-12-16' },
    { id: 'md-past', groupId: 'grp', number: 2, date: '2026-12-06' },
  ]
  mockData.games = [
    { id: 'g-next', matchDayId: 'md-next', homeTeamId: 't1', awayTeamId: 'opp' },
    { id: 'g-t7', matchDayId: 'md-next', homeTeamId: 't7', awayTeamId: 'opp' },
    { id: 'g-past', matchDayId: 'md-past', homeTeamId: 't1', awayTeamId: 'opp', homeScore: 7, awayScore: 3 },
  ]
  mockData.gameSelections = [{ gameId: 'g-next', teamId: 't1', playerIds: ['a'] }]
  mockData.gameAvailabilities = []
  mockData.players = []
  mockData.playerSeasonLicences = []
})

it('gives a captain their own team’s short line-up, and opens its match', () => {
  render(<AccueilTodoCard today={TODAY} />)

  expect(screen.getByText('À faire')).toBeTruthy()
  // Équipe 7 is not this captain's: only their own team is listed.
  expect(screen.getByText('Rixheim PPA 1')).toBeTruthy()
  expect(screen.queryByText('Rixheim PPA 7')).toBeNull()
  expect(screen.getByText('Compo 1/3 — match dans 3 jours')).toBeTruthy()

  fireEvent.press(screen.getByText('Rixheim PPA 1'))
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/match/[id]', params: { id: 'g-next', teamId: 't1' } })
})

it('gives a club admin every team of the club, and the club’s own rows', () => {
  mockAuth.user = { id: 'adm', role: 'club_admin', isPlayer: false, clubId: 'c1' } as User
  mockData.games = mockData.games.map((g) => (g.id === 'g-past' ? { ...g, homeScore: undefined, awayScore: undefined } : g))
  mockData.players = [
    player('p1', { lastSeenAt: '2026-12-01T10:00:00Z' }),
    player('p2'),
    player('p3'),
  ]
  mockData.playerSeasonLicences = [{ seasonId: 's1', playerId: 'p1' }, { seasonId: 's1', playerId: 'p2' }]

  render(<AccueilTodoCard today={TODAY} />)

  expect(screen.getByText('Composition à faire — match dans 3 jours')).toBeTruthy()
  expect(screen.getByText('Un match joué sans score')).toBeTruthy()
  expect(screen.getByText('Une licence non validée par la FFTT cette saison')).toBeTruthy()
  expect(screen.getByText("2 licenciés n'ont jamais ouvert l'application")).toBeTruthy()

  // Pushed on the detail stack, so the chevron comes back here (#602).
  fireEvent.press(screen.getByTestId('home-todo-licence'))
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/membres', params: { suivi: 'licence' } })
  fireEvent.press(screen.getByTestId('home-todo-signIn'))
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/membres', params: { suivi: 'connexion' } })
  fireEvent.press(screen.getByTestId('home-todo-score-t1'))
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/match/[id]', params: { id: 'g-past', teamId: 't1' } })
})

it('renders nothing when there is nothing to do', () => {
  mockData.gameSelections = [{ gameId: 'g-next', teamId: 't1', playerIds: ['a', 'b', 'c'] }]

  render(<AccueilTodoCard today={TODAY} />)

  expect(screen.queryByTestId('home-todo')).toBeNull()
})

it('says a « Non » in a full line-up', () => {
  mockData.gameSelections = [{ gameId: 'g-next', teamId: 't1', playerIds: ['a', 'b', 'c'] }]
  mockData.gameAvailabilities = [{ gameId: 'g-next', playerId: 'b', status: 'unavailable' } as GameAvailability]

  render(<AccueilTodoCard today={TODAY} />)

  expect(screen.getByText('Compo 3/3 · 1 « Non » — match dans 3 jours')).toBeTruthy()
})

// A club that came in by an invitation (#852): its list is on the site.
it("ouvre les premiers pas du club sur le site", () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  mockAuth.user = { id: 'adm', role: 'club_admin', isPlayer: false, clubId: 'c1' } as User
  mockData.clubFirstSteps = [{ clubId: 'c1', checked: true, shared: false, done: false }]
  render(<AccueilTodoCard today={TODAY} />)
  expect(screen.getByText('Premiers pas du club')).toBeTruthy()
  fireEvent.press(screen.getByTestId('home-todo-firstSteps'))
  expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/premiers-pas$/))
  expect(mockPush).not.toHaveBeenCalled()
  mockData.clubFirstSteps = []
})
