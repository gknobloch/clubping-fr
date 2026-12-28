import { fireEvent, screen } from '@testing-library/react-native'
import { render } from '@/__tests__/support/render'
import { resetParams, setParams, useParams } from '@/__tests__/support/routeParams'
import { PHONE_WIDTH, resetWindowSize, setWindowSize } from '@/__tests__/support/window'
import type { Club, Division, Federation, Group, Phase, Player, Season, Team, User } from '@shared/types'
import EquipesScreen from '@/app/(tabs)/equipes'
import TeamDetailScreen from '@/app/(tabs)/(detail)/team/[id]'
import JoueursScreen from '@/app/(tabs)/joueurs'
import MesMatchsScreen from '@/app/(tabs)/(detail)/mes-matchs'
import { FederationProvider } from '@/contexts/FederationContext'

// ---------------------------------------------------------------------------
// La fédération d'abord, puis la phase (#645)
//
// Kembs joue à la FFTT et à l'AGR : deux saisons, deux phases actives, et un
// Kembs 1 dans chacune. Sans le choix de la fédération, l'écran ouvrait sur la
// première phase active venue. Épinglé : qui voit « FFTT | AGR », ce qu'il
// change, et qu'un club d'une seule fédération n'en voit rien.
// ---------------------------------------------------------------------------
const mockAuth: { user: User | null } = { user: null }
const mockData = {
  teams: [] as Team[],
  players: [] as Player[],
  clubs: [] as Club[],
  phases: [] as Phase[],
  seasons: [] as Season[],
  federations: [] as Federation[],
  divisions: [] as Division[],
  groups: [] as Group[],
  matchDays: [],
  games: [],
  gameSelections: [],
  playerSeasonLicences: [],
  playerSeasonCategories: [],
  competitions: [],
  competitionGroups: [],
  memberGroups: [],
  updateTeam: jest.fn(),
  refreshing: false,
  refresh: jest.fn(),
}

jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }))
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))
const mockSetParams = setParams
const mockUseParams = useParams
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), setParams: mockSetParams }),
  useLocalSearchParams: () => mockUseParams(),
  useNavigation: () => ({ setOptions: jest.fn() }),
}))
jest.mock('@/components/ClubLogo', () => ({ ClubLogo: () => null }))

const club = (id: string, displayName: string, over: Partial<Club>): Club =>
  ({ id, affiliationNumber: '', displayName, isArchived: false, addresses: [], channels: [], ...over })
const kembs = club('kembs', 'Kembs TT', {
  affiliationNumber: '06680140', affiliations: [{ federationId: 'agr', affiliationNumber: '680021' }],
})
const landser = club('landser', 'Landser ASL', { affiliations: [{ federationId: 'agr', affiliationNumber: '680036' }] })

const phase = (id: string, seasonId: string): Phase =>
  ({ id, seasonId, name: 'Phase 1', displayName: '2026/2027 Phase 1', status: 'active' })
const team = (id: string, clubId: string, phaseId: string): Team => ({
  id, clubId, phaseId, number: 1, divisionId: '', groupId: '', gameLocationId: '',
  defaultDay: 'Vendredi', defaultTime: '20:00', captainId: '', isArchived: false, playerIds: [],
})

const as = (clubId: string) => {
  mockAuth.user = { id: 'u', role: 'club_admin', isPlayer: false, clubId } as User
}

beforeEach(() => {
  resetParams()
  setWindowSize(PHONE_WIDTH)
  mockData.federations = [
    { id: 'fftt', displayName: 'Fédération française de tennis de table', shortName: 'FFTT', isImported: true, sortOrder: 0 },
    { id: 'agr', displayName: 'AGR Tennis de Table', shortName: 'AGR', isImported: false, sortOrder: 1 },
  ]
  // One season; each federation's phase in it (#645).
  mockData.seasons = [{ id: '27', displayName: '2026/2027', status: 'active' }]
  mockData.phases = [phase('phase-27-1', '27'), { ...phase('phase-agr-27-1', '27'), federationId: 'agr' }]
  mockData.clubs = [kembs, landser]
  mockData.teams = [
    team('kembs-fftt', 'kembs', 'phase-27-1'),
    team('kembs-agr', 'kembs', 'phase-agr-27-1'),
    team('landser-agr', 'landser', 'phase-agr-27-1'),
  ]
})

afterEach(resetWindowSize)

describe('Équipes, club dans deux fédérations', () => {
  it('opens on the FFTT, and shows the AGR Kembs 1 once AGR is picked', () => {
    as('kembs')
    render(<EquipesScreen />)
    expect(screen.getByTestId('federation-switch')).toBeTruthy()
    expect(screen.getByTestId('team-row-kembs-fftt')).toBeTruthy()
    expect(screen.queryByTestId('team-row-kembs-agr')).toBeNull()

    fireEvent.press(screen.getByTestId('federation-agr'))
    expect(screen.getByTestId('team-row-kembs-agr')).toBeTruthy()
    expect(screen.queryByTestId('team-row-kembs-fftt')).toBeNull()
  })
})

// #852 — one federation for the whole app, not one per screen.
describe('la fédération en vigueur suit le membre', () => {
  const show = (screenShown: 'list' | 'team' | 'none') => (
    <FederationProvider>
      {screenShown === 'list' ? <EquipesScreen /> : screenShown === 'team' ? <TeamDetailScreen /> : null}
    </FederationProvider>
  )

  it('stays on the AGR when the list is left and opened again, and on the FFTT once picked', () => {
    as('kembs')
    const { rerender } = render(show('list'))
    fireEvent.press(screen.getByTestId('federation-agr'))
    rerender(show('none'))
    rerender(show('list'))
    expect(screen.getByTestId('team-row-kembs-agr')).toBeTruthy()
    fireEvent.press(screen.getByTestId('federation-fftt'))
    rerender(show('none'))
    rerender(show('list'))
    expect(screen.getByTestId('team-row-kembs-fftt')).toBeTruthy()
  })

  // And the phase: a team opened in phase 1 leaves the list on phase 1.
  it('keeps the phase chosen, and takes the one of a team opened from elsewhere', () => {
    as('kembs')
    mockData.phases.push({ ...phase('phase-27-2', '27'), name: 'Phase 2', displayName: '2026/2027 Phase 2', status: 'upcoming' })
    mockData.teams.push(team('kembs-fftt-2', 'kembs', 'phase-27-2'))
    const { rerender } = render(show('list'))
    fireEvent.press(screen.getByLabelText('Phase suivante'))
    // To the AGR and back, then another screen: still phase 2.
    fireEvent.press(screen.getByTestId('federation-agr'))
    fireEvent.press(screen.getByTestId('federation-fftt'))
    rerender(show('none'))
    rerender(show('list'))
    expect(screen.getByTestId('team-row-kembs-fftt-2')).toBeTruthy()
    setParams({ id: 'kembs-fftt' })
    rerender(show('team'))
    resetParams()
    rerender(show('list'))
    expect(screen.getByTestId('team-row-kembs-fftt')).toBeTruthy()
  })

  it('takes the federation of a team opened from elsewhere', () => {
    as('kembs')
    setParams({ id: 'kembs-agr' })
    const { rerender } = render(show('team'))
    resetParams()
    rerender(show('list'))
    expect(screen.getByTestId('team-row-kembs-agr')).toBeTruthy()
  })
})

// #852 — the players' list, a player's matches, and whose a team is.
describe('Joueurs, matchs et fiche équipe, club dans deux fédérations', () => {
  const player = (id: string, licenseNumber: string, agr?: string) => ({
    id, firstName: 'Léa', lastName: id, licenseNumber, phone: '', status: 'active', clubId: 'kembs',
    ...(agr ? { licences: [{ federationId: 'agr', number: agr }] } : {}),
  }) as Player
  const show = (el: React.ReactElement) => render(<FederationProvider>{el}</FederationProvider>)
  const rows = () => ['a', 'b', 'c'].filter((id) => screen.queryByTestId(`player-row-${id}`))

  beforeEach(() => { mockData.players = [player('a', '6890001'), player('b', '', '901'), player('c', '')] })
  afterEach(() => { mockData.players = [] })

  it('lists one federation’s licensees, with its import alone', () => {
    as('kembs')
    show(<JoueursScreen />)
    expect(rows()).toEqual(['a', 'b', 'c'])
    expect(screen.getByTestId('import-players')).toBeTruthy()
    fireEvent.press(screen.getByTestId('federation-agr'))
    // Whoever has no licence at all stays on every list.
    expect(rows()).toEqual(['b', 'c'])
    expect(screen.queryByTestId('import-players')).toBeNull()
    expect(screen.getByTestId('import-players-agr')).toBeTruthy()
    fireEvent.press(screen.getByTestId('federation-all'))
    expect(rows()).toEqual(['a', 'b', 'c'])
  })

  it('lists everybody when a follow-up opened it, and asks nothing of a club of one', () => {
    as('kembs')
    setParams({ suivi: 'connexion' })
    show(<JoueursScreen />)
    expect(screen.getByTestId('federation-all').props.accessibilityState.selected).toBe(true)
    screen.unmount()
    as('landser')
    show(<JoueursScreen />)
    expect(screen.queryByTestId('federation-switch')).toBeNull()
  })

  it('pages through one federation’s phases in a player’s matches', () => {
    as('kembs')
    mockData.teams = mockData.teams.map((t) => (t.clubId === 'kembs' ? { ...t, playerIds: ['a'] } : t))
    mockData.phases = [...mockData.phases, { ...phase('phase-agr-27-2', '27'), displayName: '2026/2027 Phase 2', status: 'upcoming', federationId: 'agr' }]
    mockData.teams.push({ ...team('kembs-agr-2', 'kembs', 'phase-agr-27-2'), playerIds: ['a'] })
    setParams({ playerId: 'a' })
    show(<MesMatchsScreen />)
    // One phase at the FFTT, two at the AGR: nothing pages from one to the other.
    fireEvent.press(screen.getByLabelText('Phase suivante'))
    expect(screen.getByText('Saison 2026/2027 Phase 1')).toBeTruthy()
    fireEvent.press(screen.getByTestId('federation-agr'))
    expect(screen.getByText('Saison 2026/2027 Phase 1')).toBeTruthy()
    fireEvent.press(screen.getByLabelText('Phase suivante'))
    expect(screen.getByText('Saison 2026/2027 Phase 2')).toBeTruthy()
  })

  it('says whose a team is', () => {
    as('kembs')
    setParams({ id: 'kembs-agr' })
    show(<TeamDetailScreen />)
    expect(screen.getByTestId('federation-tag')).toHaveTextContent('AGR')
  })
})

describe('Équipes, club d’une seule fédération', () => {
  it('shows no switch, and opens on its own federation’s phase', () => {
    as('landser')
    render(<EquipesScreen />)
    expect(screen.queryByTestId('federation-switch')).toBeNull()
    expect(screen.getByTestId('team-row-landser-agr')).toBeTruthy()
  })
})
