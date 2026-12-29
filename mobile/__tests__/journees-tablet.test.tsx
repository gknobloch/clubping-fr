import { fireEvent, screen, waitFor, within } from '@testing-library/react-native'
import { render, TABLET } from '@/__tests__/support/render'
import {
  PHONE_WIDTH,
  TABLET_SMALL,
  resetWindowSize,
  setWindowSize,
} from '@/__tests__/support/window'
import type {
  Club, Division, Game, Group, MatchDay, Phase, Player, Team, User,
} from '@shared/types'
import JourneesScreen from '@/app/(tabs)/journees'

// ---------------------------------------------------------------------------
// Journées : la matrice au-dessus du seuil tablette (#468)
//
// The phone shows one journée at a time behind a stepper. A slab shows two or
// three at once, per team, which is the question the stepper cannot answer —
// «qui est dispo sur les prochaines journées».
//
// What these pin is the seam: which of the two layouts you get, how many
// journées the width buys, that the pager moves one journée at a time rather
// than one page, and that a cell actually records an answer.
// ---------------------------------------------------------------------------
const mockPush = jest.fn()
const setAvailability = jest.fn().mockResolvedValue(undefined)
const clearAvailability = jest.fn().mockResolvedValue(undefined)
const setGameSelection = jest.fn().mockResolvedValue(undefined)

const mockAuth: { user: User | null } = { user: null }
const mockData = {
  clubs: [] as Club[],
  teams: [] as Team[],
  players: [] as Player[],
  matchDays: [] as MatchDay[],
  games: [] as Game[],
  phases: [] as Phase[],
  divisions: [] as Division[],
  groups: [] as Group[],
  gameAvailabilities: [] as { playerId: string; gameId: string; status: string }[],
  gameSelections: [] as { teamId: string; gameId: string; playerIds: string[]; imported?: boolean }[],
  playerPhasePoints: [] as never[],
  // Per-season facts about a licensee (#482, #488) — none in these fixtures.
  seasons: [] as never[],
  playerSeasonLicences: [] as never[],
  playerSeasonCategories: [] as { seasonId: string; playerId: string; category: string }[],
  // Nothing restricted: a division under no competition restricts nobody (#498).
  competitions: [] as never[],
  // A club's group for a competition (#604) — none unless a test says so.
  competitionGroups: [] as { clubId: string; competitionId: string; groupId: string }[],
  memberGroups: [] as { id: string; clubId: string; displayName: string; memberIds: string[] }[],
  setAvailability,
  clearAvailability,
  setGameSelection,
  refreshing: false,
  refresh: jest.fn(),
}

jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }))
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))
let mockParams: Record<string, string> = {}
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => mockParams,
}))

const club: Club = {
  id: 'c1', affiliationNumber: '06680123', displayName: 'Rixheim PPA',
  isArchived: false, addresses: [], channels: [],
}
const opponentClub: Club = { ...club, id: 'c2', displayName: 'Kembs TT' }

const captain: Player = {
  id: 'p1', firstName: 'Louis', lastName: 'Thomas', licenseNumber: '9900031',
  phone: '0600000000', status: 'active', clubId: 'c1',
}
const mate: Player = { ...captain, id: 'p2', firstName: 'Inès', lastName: 'Martin', licenseNumber: '9900014' }
const keeper: Player = { ...captain, id: 'p9', firstName: 'Jade', lastName: 'Robert', licenseNumber: '9900099' }

const phase: Phase = {
  id: 'ph1', seasonId: 's1', name: 'phase1', displayName: '2026/2027 Phase 1', status: 'active',
}
const team: Team = {
  id: 't1', clubId: 'c1', phaseId: 'ph1', number: 3, divisionId: 'd1', groupId: 'grp1',
  gameLocationId: 'a1', defaultDay: 'Samedi', defaultTime: '16h00', captainId: 'p1',
  isArchived: false, playerIds: ['p1', 'p2'],
}
/** A second club team in the same round, so a player has somewhere to go. */
const teamB: Team = {
  ...team, id: 't2', number: 4, groupId: 'grp2', captainId: 'p9', playerIds: ['p9'],
}
const opponents: Team[] = [4, 5, 6, 7].map((n) => ({
  ...team, id: `opp${n}`, clubId: 'c2', number: n, playerIds: [],
}))
const opponentsB: Team[] = [4, 5, 6, 7].map((n) => ({
  ...team, id: `oppB${n}`, clubId: 'c2', number: n + 10, groupId: 'grp2', playerIds: [],
}))

/** Four journées, so the pager has somewhere to go from either end. */
const NUMBERS = [1, 2, 3, 4]
const matchDaysFor = (): MatchDay[] =>
  NUMBERS.map((n) => ({ id: `md${n}`, groupId: 'grp1', number: n, date: `2099-01-0${n + 2}` }))
const gamesFor = (): Game[] =>
  NUMBERS.map((n) => ({
    id: `g${n}`, matchDayId: `md${n}`, homeTeamId: 't1', awayTeamId: `opp${n + 3}`, time: '16h00',
  }))

/**
 * The club's second team, in its own poule — added only where a player needs
 * somewhere to be moved to. One section per team, so leaving it in the base
 * fixture would double every count the tests above read.
 */
function addSecondClubTeam() {
  mockData.teams = [...mockData.teams, teamB, ...opponentsB]
  mockData.players = [...mockData.players, keeper]
  mockData.groups = [
    ...mockData.groups,
    { id: 'grp2', divisionId: 'd1', number: 2, teamIds: ['t2', ...opponentsB.map((t) => t.id)], isArchived: false },
  ]
  mockData.matchDays = [
    ...mockData.matchDays,
    ...NUMBERS.map((n) => ({ id: `mdB${n}`, groupId: 'grp2', number: n, date: `2099-01-0${n + 2}` })),
  ]
  mockData.games = [
    ...mockData.games,
    ...NUMBERS.map((n) => ({
      id: `gB${n}`, matchDayId: `mdB${n}`, homeTeamId: 't2', awayTeamId: `oppB${n + 3}`, time: '16h00',
    })),
  ]
}

beforeEach(() => {
  mockParams = {}
  mockPush.mockClear()
  setAvailability.mockClear()
  clearAvailability.mockClear()
  setGameSelection.mockClear()
  mockAuth.user = { ...captain, role: 'player', isPlayer: true } as User
  mockData.clubs = [club, opponentClub]
  mockData.teams = [team, ...opponents]
  mockData.players = [captain, mate]
  mockData.phases = [phase]
  mockData.divisions = [
    { id: 'd1', phaseId: 'ph1', displayName: 'GE 3', rank: 3, playersPerGame: 4, isArchived: false },
  ]
  mockData.groups = [
    { id: 'grp1', divisionId: 'd1', number: 1, teamIds: ['t1', ...opponents.map((t) => t.id)], isArchived: false },
  ]
  mockData.matchDays = matchDaysFor()
  mockData.games = gamesFor()
  mockData.gameAvailabilities = []
  mockData.gameSelections = []
})

afterEach(resetWindowSize)

/** The grid measures its column; nothing lays out in a test unless told to. */
function layoutAt(width: number) {
  fireEvent(screen.getByTestId('matrix-column'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } },
  })
}

/** 11" landscape and 11" portrait, as the screen measures them. */
const LANDSCAPE = 1074
const PORTRAIT = 802

describe('sur un téléphone', () => {
  it('garde les cartes et son sélecteur de journée', () => {
    setWindowSize(PHONE_WIDTH)

    render(<JourneesScreen />)

    expect(screen.getByText('Journée 1')).toBeTruthy()
    expect(screen.queryByTestId('matrix-column')).toBeNull()
  })
})

describe('deux équipes du club l’une contre l’autre (#886)', () => {
  /** Journée 1 is Rixheim 4 receiving Rixheim 3, in the same poule. */
  function derby() {
    mockData.teams = [team, { ...teamB, groupId: 'grp1' }, ...opponents]
    mockData.players = [captain, mate, keeper]
    mockData.games = mockData.games.map((g) => (g.id === 'g1' ? { ...g, homeTeamId: 't2', awayTeamId: 't1' } : g))
    mockData.gameSelections = [{ teamId: 't2', gameId: 'g1', playerIds: ['p9'] }]
    setWindowSize(PHONE_WIDTH)
  }

  it('fait une seule carte, avec les deux équipes dans l’ordre du titre', () => {
    derby()
    render(<JourneesScreen />)

    expect(screen.getAllByText('Rixheim PPA 4 – Rixheim PPA 3')).toHaveLength(1)
    expect(screen.getAllByText(/^Équipe \d$/).map((n) => n.props.children)).toEqual(['Équipe 4', 'Équipe 3'])
    // Each side's line-up, and the answers of the viewer's own only.
    expect(screen.getByText('Équipe 4 : Compo 1/4')).toBeTruthy()
    expect(screen.getByText('Équipe 3 : 0 dispo · Compo 0/4')).toBeTruthy()
  })

  it('s’ouvre sur l’équipe de qui regarde', () => {
    derby()
    mockAuth.user = { ...keeper, role: 'player', isPlayer: true } as User
    render(<JourneesScreen />)

    expect(screen.getAllByText('Mon équipe')).toHaveLength(1)
    fireEvent.press(screen.getByText('Rixheim PPA 4 – Rixheim PPA 3'))
    expect(mockPush).toHaveBeenCalledWith(
      expect.objectContaining({ params: { id: 'g1', teamId: 't2', from: 'round' } }),
    )
  })

  it('s’ouvre sur la première équipe pour qui ne joue dans aucune des deux', () => {
    derby()
    mockAuth.user = { ...captain, id: 'p0', role: 'club_admin', isPlayer: false } as User
    render(<JourneesScreen />)

    expect(screen.queryByText('Mon équipe')).toBeNull()
    fireEvent.press(screen.getByText('Rixheim PPA 4 – Rixheim PPA 3'))
    expect(mockPush).toHaveBeenCalledWith(
      expect.objectContaining({ params: { id: 'g1', teamId: 't1', from: 'round' } }),
    )
  })

  it('ne nomme pas l’équipe sur la carte d’un match ordinaire', () => {
    setWindowSize(PHONE_WIDTH)
    render(<JourneesScreen />)

    expect(screen.getByText('0 dispo · Compo 0/4')).toBeTruthy()
  })
})

describe('partager la journée (#783)', () => {
  it('est une icône dans la carte de la journée du téléphone, et s’ouvre sur elle', () => {
    setWindowSize(PHONE_WIDTH)
    render(<JourneesScreen />)

    // On the journée it shares, not a row of its own: no label beside it.
    const button = screen.getByTestId('share-round-button')
    expect(button.props.accessibilityLabel).toBe('Partager la journée 1')
    expect(screen.queryByText('Partager la journée')).toBeNull()
    fireEvent.press(button)

    const sheet = within(screen.getByTestId('share-round-sheet'))
    expect(sheet.getByTestId('share-round-message').props.children).toMatch(/^Rixheim PPA · Journée 1\n• /)
  })

  it('est un bouton au bout de la ligne de la saison sur une tablette', () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })

    // The matrix shows several journées and selects none: the button says
    // what it does, and opens on the active journée.
    expect(screen.getByText('Partager la journée')).toBeTruthy()
    fireEvent.press(screen.getByTestId('share-round-button'))
    expect(screen.getByTestId('share-round-sheet')).toBeTruthy()
  })
})

describe('classement (#806)', () => {
  /** Journée 1 played and scored: Rixheim 3 beat Kembs 4. */
  function scoreFirstJournee() {
    mockData.matchDays = mockData.matchDays.map((md) => (md.id === 'md1' ? { ...md, date: '2020-01-03' } : md))
    mockData.games = mockData.games.map((g) => (g.id === 'g1' ? { ...g, homeScore: 9, awayScore: 5 } : g))
  }

  it('est une icône sur la saison du téléphone, et ouvre le classement de la poule', () => {
    scoreFirstJournee()
    setWindowSize(PHONE_WIDTH)
    render(<JourneesScreen />)

    // On the season it ranks, not on the journée: no label beside it.
    const button = screen.getByTestId('standings-button')
    expect(button.props.accessibilityLabel).toBe('Classement')
    expect(screen.queryByText('Classement')).toBeNull()
    fireEvent.press(button)

    const sheet = within(screen.getByTestId('pool-standings-sheet'))
    expect(sheet.getByText('Saison 2026/2027 Phase 1')).toBeTruthy()
    // Named for the team it is listed for, the team standing out.
    expect(sheet.getByText('Rixheim PPA 3 · GE 3')).toBeTruthy()
    expect(sheet.getByTestId('standing-t1').props.accessibilityLabel).toMatch(/^1er, Rixheim PPA 3, 3 points/)

    fireEvent.press(sheet.getByTestId('pool-standings-close'))
    expect(screen.queryByTestId('pool-standings-sheet')).toBeNull()
  })

  it('liste une poule par équipe du club, dans l’ordre des numéros', () => {
    addSecondClubTeam()
    setWindowSize(PHONE_WIDTH)
    render(<JourneesScreen />)

    fireEvent.press(screen.getByTestId('standings-button'))
    const sheet = within(screen.getByTestId('pool-standings-sheet'))
    expect(sheet.getAllByText(/^Rixheim PPA \d · GE 3$/).map((t) => t.props.children))
      .toEqual(['Rixheim PPA 3 · GE 3', 'Rixheim PPA 4 · GE 3'])
  })

  it('est un bouton libellé sur la ligne de la saison d’une tablette', () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })

    expect(screen.getByText('Classement')).toBeTruthy()
    fireEvent.press(screen.getByTestId('standings-button'))
    expect(screen.getByTestId('pool-standings-sheet')).toBeTruthy()
  })

  it('n’est pas offert hors d’une poule FFTT', () => {
    // The AGR counts its own way (#806): no standings, so no button.
    mockData.competitions = [
      { id: 'agr-champ', displayName: 'Championnat AGR', federationId: 'agr', categories: [], sortOrder: 0, isArchived: false },
    ] as never[]
    mockData.divisions = mockData.divisions.map((d) => ({ ...d, competitionId: 'agr-champ' }))
    try {
      setWindowSize(PHONE_WIDTH)
      render(<JourneesScreen />)
      expect(screen.queryByTestId('standings-button')).toBeNull()
    } finally {
      mockData.competitions = []
    }
  })
})

describe('sur une tablette', () => {
  it('remplace les cartes par la matrice', () => {
    setWindowSize(TABLET_SMALL)

    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    // One row per player of the team, not one card per match.
    expect(screen.getByTestId('matrix-row-p1')).toBeTruthy()
    expect(screen.getByTestId('matrix-row-p2')).toBeTruthy()
    // And the journée stepper is gone — the columns are the journées now.
    expect(screen.queryByText('Journée 1')).toBeNull()
  })

  it('montre trois journées couché et deux debout', () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })

    layoutAt(LANDSCAPE)
    expect(screen.getAllByText(/^J[1-4]$/)).toHaveLength(3)

    layoutAt(PORTRAIT)
    expect(screen.getAllByText(/^J[1-4]$/)).toHaveLength(2)
  })

  it('avance d’une journée à la fois, pas d’une page', () => {
    // The difference that makes the portrait column count painless: J3 is one
    // press away, not one page. Four journées, three shown, so «1–3 / 4».
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    expect(screen.getByText('1–3 / 4')).toBeTruthy()

    fireEvent.press(screen.getByLabelText('Journées suivantes'))

    expect(screen.getByText('2–4 / 4')).toBeTruthy()
  })

  it('ouvre sur la journée active, encadrée', () => {
    // [précédente, courante, suivante] — not the season's first at the left.
    // Every fixture here is in 2099, so the active journée is J1 and there is
    // nothing before it to show.
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    expect(screen.getByText('1–3 / 4')).toBeTruthy()
  })

  it('ouvre sur la journée que l’accueil lui passe (#608)', () => {
    mockParams = { phase: 'ph1', journee: '4' }
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    expect(screen.getByText('2–4 / 4')).toBeTruthy()
  })

  it('enregistre une réponse depuis une cellule', () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    // The captain's own cell for the first journée on screen.
    fireEvent.press(screen.getByTestId('dispo-p1-0'))
    fireEvent.press(screen.getByText('Oui'))

    // No provenance: answering for myself is also what clears an override.
    expect(setAvailability).toHaveBeenCalledWith('p1', 'g1', 'available', undefined)
  })

  it('note qui répond pour un coéquipier', () => {
    // The captain answering for a team-mate — the rule of #462, which the grid
    // must not quietly break.
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    fireEvent.press(screen.getByTestId('dispo-p2-0'))
    fireEvent.press(screen.getByText('Non'))

    expect(setAvailability).toHaveBeenCalledWith('p2', 'g1', 'unavailable', 'captain')
  })

  it('ne laisse pas un administrateur général répondre pour autrui', () => {
    // `canEditAvailability`, not `canManageTeam`: an availability is a personal
    // declaration and a general admin is not in that loop (#462).
    mockAuth.user = { ...mate, role: 'general_admin', isPlayer: true, clubId: 'c1' } as User
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    fireEvent.press(screen.getByTestId('dispo-p1-0'))

    expect(screen.queryByTestId('availability-sheet')).toBeNull()
  })

  it('mène à la journée, pas au seul match', () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    fireEvent.press(screen.getByText('J2'))

    // Ce qu'on tient en cliquant une colonne, c'est la journée : les
    // rencontres du club ce jour-là, dont celle-ci (#585). L'écran s'ouvre
    // dessus et le rail porte les autres.
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/round',
      params: { gameId: 'g2', teamId: 't1' },
    })
  })
})

// ---------------------------------------------------------------------------
// Aligner depuis la grille (#468)
//
// Read-only in the first pass, and that was the wrong call: the desktop lets a
// captain say which team a player turns out for straight from the matrix, and
// that is half of what the screen is for.
// ---------------------------------------------------------------------------
describe('la composition depuis la grille', () => {
  beforeEach(addSecondClubTeam)

  const openCompo = () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)
    fireEvent.press(screen.getByTestId('compo-p1-0'))
  }

  it('offre les équipes du club qui jouent cette journée', () => {
    openCompo()

    expect(screen.getByTestId('compose-team-t1')).toBeTruthy()
    expect(screen.getByTestId('compose-team-t2')).toBeTruthy()
    // An opponent's team is nobody's to be picked for.
    expect(screen.queryByTestId('compose-team-opp4')).toBeNull()
  })

  it('aligne le joueur dans l’équipe choisie', async () => {
    openCompo()
    fireEvent.press(screen.getByTestId('compose-team-t1'))

    await waitFor(() => expect(setGameSelection).toHaveBeenCalledWith('t1', 'g1', ['p1']))
  })

  it('le sort de son ancienne équipe en l’alignant dans une autre', async () => {
    // Two writes, not one: a player fielded twice the same journée is exactly
    // what the brûlage rules exist to prevent. And the team he joins keeps the
    // players already in it.
    mockData.gameSelections = [
      { teamId: 't1', gameId: 'g1', playerIds: ['p1', 'p2'] },
      { teamId: 't2', gameId: 'gB1', playerIds: ['p9'] },
    ]
    openCompo()

    fireEvent.press(screen.getByTestId('compose-team-t2'))

    await waitFor(() => expect(setGameSelection).toHaveBeenCalledTimes(2))
    expect(setGameSelection).toHaveBeenCalledWith('t1', 'g1', ['p2'])
    expect(setGameSelection).toHaveBeenCalledWith('t2', 'gB1', ['p9', 'p1'])
  })

  it('le retire de toute équipe', async () => {
    mockData.gameSelections = [{ teamId: 't1', gameId: 'g1', playerIds: ['p1'] }]
    openCompo()

    fireEvent.press(screen.getByTestId('compose-none'))

    await waitFor(() => expect(setGameSelection).toHaveBeenCalledWith('t1', 'g1', []))
    expect(setGameSelection).toHaveBeenCalledTimes(1)
  })

  it('ne touche que les listes qui changent', async () => {
    // The web batches every game of the day; sending the unchanged ones would
    // be writes for nothing.
    openCompo()
    fireEvent.press(screen.getByTestId('compose-team-t1'))

    await waitFor(() => expect(setGameSelection).toHaveBeenCalledTimes(1))
  })

  it('reste fermé pour un joueur que nomme une feuille importée (#866)', () => {
    mockData.gameSelections = [{ teamId: 't1', gameId: 'g1', playerIds: ['p1'], imported: true }]
    openCompo()

    expect(screen.queryByTestId('compose-none')).toBeNull()
  })

  it('n’offre plus une équipe dont la composition est importée (#866)', () => {
    mockData.gameSelections = [{ teamId: 't1', gameId: 'g1', playerIds: ['p2'], imported: true }]
    openCompo()

    expect(screen.queryByTestId('compose-team-t1')).toBeNull()
    expect(screen.getByTestId('compose-team-t2')).toBeTruthy()
  })

  it('reste fermé à qui ne compose pas', () => {
    // A plain member of the team: `canManageTeam` says no, and the cell is
    // inert rather than opening a sheet that could not save.
    mockAuth.user = { ...mate, role: 'player', isPlayer: true, clubId: 'c1' } as User
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)

    fireEvent.press(screen.getByTestId('compo-p1-0'))

    expect(screen.queryByTestId('composition-sheet')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Autres joueurs du club (#476)
//
// The web's last section, missing from the app's grid: the club's active
// players who are in no roster of the phase. Without it the only way to field
// one of them is to open a match and know the name in advance — the grid is
// where the desktop lets you find it.
// ---------------------------------------------------------------------------
describe('les autres joueurs du club', () => {
  /** In the club, in no team: exactly what the section is for. */
  const spare: Player = {
    ...captain, id: 'p7', firstName: 'Hugo', lastName: 'Bernard', licenseNumber: '9900077',
  }

  const renderTablet = () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)
  }

  beforeEach(() => {
    mockData.players = [...mockData.players, spare]
  })

  it('donne une ligne au joueur d’aucune équipe', () => {
    renderTablet()

    expect(screen.getByText('Autres joueurs du club')).toBeTruthy()
    expect(screen.getByTestId('matrix-row-p7')).toBeTruthy()
  })

  it('ne montre pas les joueurs déjà dans un effectif', () => {
    // p1 and p2 have their rows in the team's own section; a second one here
    // would be the same player twice on one screen.
    renderTablet()

    const section = screen.getByText('Autres joueurs du club')
    expect(section).toBeTruthy()
    expect(screen.getAllByTestId('matrix-row-p1')).toHaveLength(1)
  })

  it('se tait quand tout le club est réparti', () => {
    mockData.players = [captain, mate]

    renderTablet()

    expect(screen.queryByText('Autres joueurs du club')).toBeNull()
  })

  it('n’offre pas de disponibilité, faute de match à eux', () => {
    renderTablet()

    expect(screen.queryByTestId('dispo-p7-0')).toBeNull()
    expect(screen.getByTestId('compo-p7-0')).toBeTruthy()
  })

  it('aligne un de ces joueurs depuis la colonne Compo', async () => {
    renderTablet()

    fireEvent.press(screen.getByTestId('compo-p7-0'))
    fireEvent.press(screen.getByTestId('compose-team-t1'))

    await waitFor(() => expect(setGameSelection).toHaveBeenCalledWith('t1', 'g1', ['p7']))
  })

  it('reste inerte pour qui ne compose aucune équipe du club', () => {
    // A plain member: `canManageTeam` says no for every team playing the round.
    mockAuth.user = { ...mate, role: 'player', isPlayer: true, clubId: 'c1' } as User

    renderTablet()
    fireEvent.press(screen.getByTestId('compo-p7-0'))

    expect(screen.queryByTestId('composition-sheet')).toBeNull()
  })

  it('filtre par nom au-delà de dix joueurs', () => {
    // The club minus the rosters is the longest list on the screen (#454).
    mockData.players = [
      ...mockData.players,
      ...Array.from({ length: 12 }, (_, i) => ({
        ...captain, id: `x${i}`, firstName: 'Alex', lastName: `Durand${i}`, licenseNumber: `99001${i}`,
      })),
    ]

    renderTablet()
    fireEvent.changeText(screen.getByTestId('matrix-search'), 'Bernard')

    expect(screen.getByTestId('matrix-row-p7')).toBeTruthy()
    expect(screen.queryByTestId('matrix-row-x0')).toBeNull()
  })

  it('garde la liste entière en deçà du seuil', () => {
    renderTablet()

    expect(screen.queryByTestId('matrix-search')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// L'éligibilité aux compétitions (#498)
//
// The app fields people too, so it asks the same question the web does. What
// these pin is the bite and its limit: a licensee outside the group the club
// reserved the competition to (#604) is not offered, and a composition already
// made is never undone by it.
// ---------------------------------------------------------------------------
describe('l’éligibilité aux compétitions', () => {
  /** In the club, in no team: the population of «Autres joueurs du club». */
  const spare: Player = {
    ...captain, id: 'p7', firstName: 'Hugo', lastName: 'Bernard', licenseNumber: '9900077',
  }

  /**
   * Both club teams play through `d1`, so one competition covers the phase —
   * reserved here to a group of every club player but one.
   */
  const reserveWithout = (playerId: string) => {
    mockData.competitionGroups = [{ clubId: 'c1', competitionId: 'comp1', groupId: 'g1' }]
    mockData.memberGroups = [{
      id: 'g1', clubId: 'c1', displayName: 'Compétiteurs',
      memberIds: mockData.players.map((p) => p.id).filter((id) => id !== playerId),
    }]
  }

  beforeEach(() => {
    mockData.players = [...mockData.players, spare]
    mockData.divisions = mockData.divisions.map((d) => ({ ...d, competitionId: 'comp1' }))
    mockData.competitions = [{
      id: 'comp1', displayName: 'Championnat par équipes',
      categories: [], sortOrder: 1, isArchived: false,
    }] as never[]
    mockData.competitionGroups = []
    mockData.memberGroups = []
  })

  const renderTablet = () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)
  }

  it('sort des «autres joueurs» celui qu’aucune équipe ne peut aligner', () => {
    reserveWithout('p7')
    renderTablet()

    expect(screen.queryByTestId('matrix-row-p7')).toBeNull()
  })

  it('le garde quand une composition le nomme déjà', () => {
    // The exclusion came after the line-up; this section is the only place
    // either app lets a captain take him back out.
    reserveWithout('p7')
    mockData.gameSelections = [{ teamId: 't1', gameId: 'g1', playerIds: ['p7'] }]
    renderTablet()

    expect(screen.getByTestId('matrix-row-p7')).toBeTruthy()
  })

  it('n’offre que l’équipe dont l’effectif le porte déjà', () => {
    // Both halves of the rule at once. p1 is on t1's roster and on no other:
    // the exclusion takes t2 off his list, and leaves t1 on it, because a
    // squad already picked is never emptied by a competition edited afterwards.
    addSecondClubTeam()
    reserveWithout('p1')
    renderTablet()
    fireEvent.press(screen.getByTestId('compo-p1-0'))

    expect(screen.getByTestId('compose-team-t1')).toBeTruthy()
    expect(screen.queryByTestId('compose-team-t2')).toBeNull()
  })

  it('laisse sur la liste l’équipe où il est déjà aligné', () => {
    // He is in no roster, so only the composition itself keeps t1 offered —
    // otherwise «le retirer» would be the only move left, with no way back.
    addSecondClubTeam()
    reserveWithout('p7')
    mockData.gameSelections = [{ teamId: 't1', gameId: 'g1', playerIds: ['p7'] }]
    renderTablet()
    fireEvent.press(screen.getByTestId('compo-p7-0'))

    expect(screen.getByTestId('compose-team-t1')).toBeTruthy()
    expect(screen.queryByTestId('compose-team-t2')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// La ligne « Résumé » (#580)
//
// The grid's Compo cells each state one player's team, so a line-up holding
// one player too many looks correct on every row it has. This row is the only
// thing on the grid that answers about the journée rather than about a player,
// and what it counts is the line-up — never the rows above it.
// ---------------------------------------------------------------------------
describe('la ligne « Résumé »', () => {
  /** In the club, in no roster: «Autres joueurs du club», and fieldable. */
  const spare = (n: number): Player => ({
    ...captain, id: `s${n}`, firstName: `Renfort${n}`, lastName: 'Muller',
    licenseNumber: `990070${n}`,
  })

  const renderTablet = () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)
  }

  it('compte la composition, et non les lignes de la section', () => {
    // The whole of #580 in one assertion. t1's roster is two players and the
    // line-up for J1 names five: the three others come from «Autres joueurs du
    // club», so no row of this section shows them. Counting rows would print
    // 2/4 under a compo that holds five names.
    mockData.players = [captain, mate, spare(1), spare(2), spare(3)]
    mockData.gameSelections = [
      { teamId: 't1', gameId: 'g1', playerIds: ['p1', 'p2', 's1', 's2', 's3'] },
    ]

    renderTablet()

    expect(screen.getByTestId('summary-compo-0')).toHaveTextContent('5/4')
  })

  it('compte les dispos sur l’effectif', () => {
    mockData.gameAvailabilities = [
      { playerId: 'p1', gameId: 'g1', status: 'available' },
      { playerId: 'p2', gameId: 'g1', status: 'unavailable' },
    ]

    renderTablet()

    expect(screen.getByTestId('summary-dispo-0')).toHaveTextContent('1/4')
  })

  it('n’annonce rien quand l’équipe ne joue pas la journée', () => {
    // «—», not 0/4: an exempt team has no line-up to be short of, and 0/4
    // would read as a compo nobody has made.
    mockData.games = mockData.games.filter((g) => g.id !== 'g1')

    renderTablet()

    expect(screen.getByTestId('summary-dispo-0')).toHaveTextContent('—')
    expect(screen.getByTestId('summary-compo-0')).toHaveTextContent('—')
  })

  it('ne la met pas sous « Autres joueurs du club »', () => {
    // That section has no fixture of its own, so there is nothing it could be
    // short of — one team on screen, one Résumé row.
    mockData.players = [captain, mate, spare(1)]

    renderTablet()

    expect(screen.getByText('Autres joueurs du club')).toBeTruthy()
    expect(screen.getAllByTestId('matrix-summary')).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// Ce qu'un nom ouvre, et ce qu'ouvre un en-tête (#581)
//
// Only the journée headers and the two controls of a cell reacted to a touch.
// The matrix is where a dirigeant spends the most time, and it was the one
// place in the app where a printed name opened nothing.
// ---------------------------------------------------------------------------
describe('ouvrir depuis la grille', () => {
  const spare: Player = {
    ...captain, id: 'p8', firstName: 'Hugo', lastName: 'Bernard', licenseNumber: '9900088',
  }

  const renderTablet = () => {
    setWindowSize(TABLET_SMALL)
    render(<JourneesScreen />, { metrics: TABLET })
    layoutAt(LANDSCAPE)
  }

  it('ouvre l’aperçu du joueur depuis son nom', () => {
    renderTablet()

    fireEvent.press(screen.getByTestId('open-player-p1'))

    // The tapped one, not merely a sheet: the grid has a row per player, and
    // the name is printed in both, so the lookup is scoped to the sheet.
    const sheet = within(screen.getByTestId('player-sheet'))
    expect(sheet.getByText('Louis Thomas')).toBeTruthy()
  })

  it('ouvre aussi celui d’un joueur d’aucune équipe', () => {
    // «Autres joueurs du club»: no roster, so the sheet gets no team — which
    // it takes, and which is the whole reason the prop is nullable.
    mockData.players = [captain, mate, spare]
    renderTablet()

    fireEvent.press(screen.getByTestId('open-player-p8'))

    expect(within(screen.getByTestId('player-sheet')).getByText('Hugo Bernard')).toBeTruthy()
  })

  it('mène à l’équipe dans sa section, liste à côté', () => {
    // #584 poussait la fiche par-dessus la matrice ; #585 la fait atterrir
    // dans l'onglet Équipes, sélectionnée à côté de la liste des équipes.
    renderTablet()

    fireEvent.press(screen.getByTestId('matrix-open-team'))

    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/equipes',
      params: { selected: 't1' },
    })
  })

  it('laisse l’en-tête des « autres joueurs » inerte', () => {
    // That section is the club's leftovers: no team, so no fiche to lead to.
    mockData.players = [captain, mate, spare]
    renderTablet()

    const headers = screen.getAllByTestId('matrix-open-team')

    // One team on screen, so one live header — the other section's is disabled.
    expect(headers.filter((h) => h.props.accessibilityRole === 'button')).toHaveLength(1)
  })
})
