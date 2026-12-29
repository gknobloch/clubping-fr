import { Linking, Text } from 'react-native'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native'
import { render } from '@/__tests__/support/render'
import { PHONE_WIDTH, TABLET_SMALL, resetWindowSize, setWindowSize } from '@/__tests__/support/window'
import type { Club, Competition, Division, Group, Phase, Player, Team, User } from '@shared/types'
import TeamDetailScreen from '@/app/(tabs)/(detail)/team/[id]'

// ---------------------------------------------------------------------------
// Fiche équipe — the WhatsApp group is an icon in the identity banner, not a
// section of its own, matching the web team cards (#388). Setting the link is
// still app-only, and moved into the team edit modal.
//
// Under __tests__/ rather than beside the screen: expo-router routes every
// file under app/, and a test there is bundled into the app.
// ---------------------------------------------------------------------------
const mockAuth: { user: User | null } = { user: null }
const updateTeam = jest.fn()
const mockData = {
  teams: [] as Team[],
  players: [] as Player[],
  clubs: [] as Club[],
  phases: [] as Phase[],
  divisions: [] as Division[],
  groups: [] as Group[],
  matchDays: [] as { id: string; groupId: string; number: number; date: string }[],
  games: [] as Record<string, unknown>[],
  gameSelections: [] as { gameId: string; teamId: string; playerIds: string[] }[],
  // Per-season facts about a licensee (#482, #488) — none in these fixtures.
  seasons: [] as { id: string; displayName: string; status: string }[],
  playerSeasonLicences: [] as { seasonId: string; playerId: string }[],
  playerSeasonCategories: [] as { seasonId: string; playerId: string; category: string }[],
  // Nothing restricted: a division under no competition restricts nobody (#498).
  competitions: [] as Competition[],
  // A club's group for a competition (#604) — none unless a test says so.
  competitionGroups: [] as { clubId: string; competitionId: string; groupId: string }[],
  memberGroups: [] as { id: string; clubId: string; displayName: string; memberIds: string[] }[],
  gameAvailabilities: [],
  playerPhasePoints: [] as { phaseId: string; playerId: string; points: string }[],
  updateTeam,
  setGameScore: jest.fn(),
  fillGameScore: jest.fn(),
  setGameSelection: jest.fn(),
  createPublishedGames: jest.fn(async (lines: unknown[]) => lines.length),
}

jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }))
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))
const mockPush = jest.fn()
const mockSetParams = jest.fn()
const mockSetOptions = jest.fn()
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 't1' }),
  useNavigation: () => ({ setOptions: mockSetOptions }),
  useRouter: () => ({ push: mockPush, setParams: mockSetParams }),
}))
// A PanResponder's gestureState cannot be synthesised: the hook hands the
// screen's own callback back, as in match-pager.test.tsx.
let mockSwipe: ((direction: -1 | 1) => void) | null = null
jest.mock('@/components/Pager', () => ({
  ...jest.requireActual('@/components/Pager'),
  usePagerSwipe: (fn: (direction: -1 | 1) => void) => {
    mockSwipe = fn
    return {}
  },
}))
// The logo is fetched over the network; the screen under test is the layout
// around it, not the image.
jest.mock('@/components/ClubLogo', () => ({ ClubLogo: () => null }))

const club: Club = {
  id: 'c1',
  affiliationNumber: '06680123',
  displayName: 'Rixheim PPA',
  isArchived: false,
  addresses: [],
  channels: [],
}

const captain: Player = {
  id: 'p1',
  firstName: 'Bo',
  lastName: 'Martin',
  licenseNumber: '681001',
  phone: '0600000000',
  status: 'active',
  clubId: 'c1',
}

const teammate: Player = { ...captain, id: 'p2', firstName: 'Lou', lastName: 'Dubois' }

const team: Team = {
  id: 't1',
  clubId: 'c1',
  phaseId: 'ph1',
  number: 3,
  divisionId: 'd1',
  groupId: 'g1',
  gameLocationId: 'a1',
  defaultDay: 'Vendredi',
  defaultTime: '20:00',
  captainId: 'p1',
  isArchived: false,
  playerIds: ['p1', 'p2'],
  whatsappLink: 'https://chat.whatsapp.com/xyz',
}

const asUser = (p: Player): User => ({ ...p, role: 'player', isPlayer: true })

let openURL: jest.SpiedFunction<typeof Linking.openURL>

beforeEach(() => {
  updateTeam.mockClear()
  mockAuth.user = asUser(teammate)
  mockData.teams = [team]
  mockData.players = [captain, teammate]
  mockData.clubs = [club]
  mockData.seasons = [{ id: 's1', displayName: '2026/2027', status: 'active' }]
  mockData.playerSeasonLicences = []
  mockData.phases = [
    { id: 'ph1', seasonId: 's1', name: 'p1', displayName: '2026/2027 Phase 1', status: 'active' },
  ]
  mockData.divisions = [
    {
      id: 'd1',
      phaseId: 'ph1',
      displayName: 'Départementale 2',
      rank: 2,
      playersPerGame: 4,
      isArchived: false,
    },
  ]
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
})

afterEach(() => {
  openURL.mockRestore()
})

describe('Fiche équipe — groupe WhatsApp', () => {
  it('offers the group as an icon, with no section of its own', () => {
    render(<TeamDetailScreen />)

    expect(screen.getByLabelText('Groupe WhatsApp')).toBeTruthy()
    // The section and its full-width button are what the icon replaced.
    expect(screen.queryByText('WhatsApp')).toBeNull()
    expect(screen.queryByText('Rejoindre le groupe')).toBeNull()
  })

  it('opens the group when the icon is pressed', () => {
    render(<TeamDetailScreen />)

    fireEvent.press(screen.getByLabelText('Groupe WhatsApp'))

    expect(openURL).toHaveBeenCalledWith('https://chat.whatsapp.com/xyz')
  })

  it('shows no icon when the team has no group', () => {
    mockData.teams = [{ ...team, whatsappLink: undefined }]

    render(<TeamDetailScreen />)

    expect(screen.queryByLabelText('Groupe WhatsApp')).toBeNull()
  })

  it('leaves a member without any way to edit the link', () => {
    render(<TeamDetailScreen />)

    expect(screen.queryByText("Modifier l'équipe")).toBeNull()
  })

  it('lets the captain set the link from the team edit modal', () => {
    mockAuth.user = asUser(captain)
    mockData.teams = [{ ...team, whatsappLink: undefined }]

    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByText("Modifier l'équipe"))
    fireEvent.changeText(
      screen.getByPlaceholderText('https://chat.whatsapp.com/...'),
      '  https://chat.whatsapp.com/new  ',
    )
    fireEvent.press(screen.getByText('Enregistrer'))

    expect(updateTeam).toHaveBeenCalledWith('t1', {
      playerIds: ['p1', 'p2'],
      captainId: 'p1',
      whatsappLink: 'https://chat.whatsapp.com/new',
    })
  })

  it('clears the link when the captain empties the field', () => {
    mockAuth.user = asUser(captain)

    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByText("Modifier l'équipe"))
    fireEvent.changeText(screen.getByPlaceholderText('https://chat.whatsapp.com/...'), '')
    fireEvent.press(screen.getByText('Enregistrer'))

    expect(updateTeam).toHaveBeenCalledWith('t1', {
      playerIds: ['p1', 'p2'],
      captainId: 'p1',
      whatsappLink: null,
    })
  })

  it('seeds the field with the link already on the team', () => {
    mockAuth.user = asUser(captain)

    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByText("Modifier l'équipe"))

    expect(screen.getByDisplayValue('https://chat.whatsapp.com/xyz')).toBeTruthy()
  })
})

// #488 — a squad list is exactly where a captain would otherwise not notice
// that one of his players has no validated licence this season.
describe('Fiche équipe — licence non validée (#488)', () => {
  it('marque le joueur que la FFTT n’a pas listé', () => {
    // The club has imported (one licence on file), and Lou is not on it.
    mockData.playerSeasonLicences = [{ seasonId: 's1', playerId: 'p1' }]
    render(<TeamDetailScreen />)
    expect(screen.getByText('Lou Dubois')).toBeTruthy()
    expect(screen.queryAllByText('Sans licence')).toHaveLength(1)
  })

  // No row is not the same as no licence: a club that never imported says
  // nothing about anybody.
  it('ne marque personne tant que le club n’a rien importé', () => {
    mockData.playerSeasonLicences = []
    render(<TeamDetailScreen />)
    expect(screen.queryAllByText('Sans licence')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// L'éligibilité aux compétitions (#498)
//
// The roster is where the restriction belongs, because everything else —
// availability, line-ups, the feuille de match — derives from it.
// ---------------------------------------------------------------------------
describe('Fiche équipe — l’éligibilité aux compétitions (#498)', () => {
  /** In the club, on no roster: the population of the picker. */
  const spare: Player = {
    ...captain, id: 'p7', firstName: 'Hugo', lastName: 'Bernard', licenseNumber: '9900077',
  }

  const openPicker = () => {
    mockAuth.user = asUser(captain)
    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByText("Modifier l'équipe"))
  }

  beforeEach(() => {
    mockData.players = [...mockData.players, spare]
    mockData.divisions = mockData.divisions.map((d) => ({ ...d, competitionId: 'comp1' }))
    mockData.competitions = [{
      id: 'comp1', displayName: 'Championnat par équipes',
      categories: [], sortOrder: 1, isArchived: false,
    }]
    mockData.competitionGroups = []
    mockData.memberGroups = []
  })

  /** The competition reserved, for `clubId`, to a group of every player but one (#604). */
  const reserveWithout = (playerId: string, clubId = 'c1') => {
    mockData.competitionGroups = [{ clubId, competitionId: 'comp1', groupId: 'g1' }]
    mockData.memberGroups = [{
      id: 'g1', clubId, displayName: 'Compétiteurs',
      memberIds: mockData.players.map((p) => p.id).filter((id) => id !== playerId),
    }]
  }

  it('offre le licencié que la compétition admet', () => {
    openPicker()

    expect(screen.getByText('Hugo Bernard')).toBeTruthy()
  })

  it('n’offre pas celui qui est hors du groupe réservé', () => {
    reserveWithout('p7')
    openPicker()

    expect(screen.queryByText('Hugo Bernard')).toBeNull()
    // … and says why, rather than showing the squad alone.
    expect(screen.getByTestId('roster-left-out').props.children).toContain('1 hors du groupe « Compétiteurs »')
  })

  it('laisse sur la liste celui que l’effectif porte déjà', () => {
    // A competition edited after the fact must not empty a squad — and the
    // picker is the only way back off it.
    reserveWithout('p2')
    openPicker()

    // Twice: her row in the squad behind the modal, and her row on the picker —
    // the picker one is the point, since it is how she comes back off.
    expect(screen.getAllByText('Lou Dubois').length).toBeGreaterThan(1)
  })

  it('ne laisse pas le groupe d’un autre club décider le sien', () => {
    // Each team is read against its own club's group.
    reserveWithout('p7', 'c2')
    openPicker()

    expect(screen.getByText('Hugo Bernard')).toBeTruthy()
  })
})

// The federation's word on the poule (#647) — where a club plays away from
// home, the postponement deadline. It was on every match screen, saying the
// same thing on each; it is about the poule, so it is on the team (#718).
describe('Fiche équipe — la note de la poule (#718)', () => {
  const agr = { id: 'c-agr', displayName: 'Championnat du Haut-Rhin', federationId: 'agr' } as Competition

  beforeEach(() => {
    mockData.competitions = [agr]
    mockData.divisions = [{ ...mockData.divisions[0], displayName: 'Excellence', competitionId: 'c-agr' }]
  })

  afterEach(() => {
    mockData.competitions = []
    mockData.groups = []
  })

  it('names the poule and gives its note, one line each', () => {
    mockData.groups = [{
      id: 'g1', divisionId: 'd1', number: 1, teamIds: ['t1'], isArchived: false,
      note: 'RIEDISHEIM 1 JOUE DANS LA SALLE DU MTT\nLIMITE DES REPORTS DE MATCH : 10/01/2027',
    }]

    render(<TeamDetailScreen />)

    const note = screen.getByTestId('team-pool-note')
    expect(within(note).getByText('Poule A')).toBeTruthy()
    expect(within(note).getByText('RIEDISHEIM 1 JOUE DANS LA SALLE DU MTT')).toBeTruthy()
    expect(within(note).getByText('LIMITE DES REPORTS DE MATCH : 10/01/2027')).toBeTruthy()
    expect(note.props.accessibilityLabel).toBe('À savoir sur la poule')
  })

  it('shows nothing for a poule without a note', () => {
    mockData.groups = [{ id: 'g1', divisionId: 'd1', number: 1, teamIds: ['t1'], isArchived: false }]

    render(<TeamDetailScreen />)

    expect(screen.queryByTestId('team-pool-note')).toBeNull()
  })
})

// #806 — the poule's standings, computed from the scores we hold, and the
// FFTT's results fetched from the phone for whoever runs a team of it.
describe('Fiche équipe — le classement de la poule (#806)', () => {
  const realFetch = global.fetch
  const other: Club = { ...club, id: 'c2', affiliationNumber: '06680456', displayName: 'Mulhouse TT' }
  const third: Club = { ...club, id: 'c3', affiliationNumber: '06680789', displayName: 'Kembs TT' }
  const t2: Team = { ...team, id: 't2', clubId: 'c2', number: 6, captainId: '', playerIds: [], whatsappLink: undefined }
  const t3: Team = { ...team, id: 't3', clubId: 'c3', number: 1, captainId: '', playerIds: [], whatsappLink: undefined }

  beforeEach(() => {
    mockData.setGameScore.mockClear()
    mockData.clubs = [club, other, third]
    mockData.teams = [team, t2, t3]
    // An FFTT division, known to dafunker by its id.
    mockData.divisions = [{ id: '198609', phaseId: 'ph1', displayName: 'GE 5', rank: 5, playersPerGame: 4, isArchived: false }]
    mockData.teams = mockData.teams.map((t) => ({ ...t, divisionId: '198609' }))
    mockData.groups = [{ id: 'g1', divisionId: '198609', number: 1, teamIds: ['t1', 't2', 't3'], isArchived: false }]
    mockData.matchDays = [
      { id: 'md1', groupId: 'g1', number: 1, date: '2025-09-20' },
      { id: 'md2', groupId: 'g1', number: 2, date: '2025-10-04' },
    ]
    mockData.games = [
      { id: 'gm1', matchDayId: 'md1', homeTeamId: 't1', awayTeamId: 't2', homeScore: 10, awayScore: 4 },
      // Mulhouse 6 – Kembs 1: two clubs this one does not run, still unscored.
      { id: 'gm2', matchDayId: 'md2', homeTeamId: 't2', awayTeamId: 't3' },
    ]
  })
  afterEach(() => {
    global.fetch = realFetch
    mockData.games = []
    mockData.matchDays = []
    mockData.groups = []
  })

  it('leafs through the poule’s rencontres, and opens one of two other clubs on its sheet (#865)', async () => {
    global.fetch = jest.fn(async (url: string) => {
      const body = url.includes('xml_chp_renc.php')
        ? '<liste><resultat><equa>KEMBS TT 1</equa><equb>MULHOUSE TT 6</equb><resa>8</resa><resb>6</resb></resultat>' +
          '<joueur><xja>UN Alain</xja><xca>M 1200pts</xca><xjb>DEUX Bruno</xjb><xcb>M 1300pts</xcb></joueur>' +
          '<partie><ja>UN Alain</ja><scorea>1</scorea><jb>DEUX Bruno</jb><scoreb>-</scoreb></partie></liste>'
        : url.includes('xml_equipe.php')
          ? '<liste><equipe><libdivision>GE 5 Poule 1</libdivision>' +
            '<liendivision><![CDATA[cx_poule=4242&D1=198609]]></liendivision></equipe></liste>'
          : url.includes('cx_poule=4242')
            ? '<liste><tour><libelle>Poule 1 - tour n°2 du 04/10/2025</libelle><scorea>6</scorea><scoreb>8</scoreb>' +
              '<lien><![CDATA[renc_id=6490002&is_retour=0&phase=1&equip_1=MULHOUSE+TT+6&equip_2=KEMBS+TT+1' +
              '&equip_id1=9002&equip_id2=9003&clubnum_1=06680456&clubnum_2=06680789]]></lien></tour></liste>'
            : '<liste/>'
      return { ok: true, text: async () => body }
    }) as never
    render(<TeamDetailScreen />)
    const card = within(screen.getByTestId('pool-rounds'))
    // Every journée is past: it opens on the last.
    expect(card.getByText('Journée 2')).toBeTruthy()
    expect(within(screen.getByTestId('pool-game-gm2')).getByText(/oct\.|semaine du 29 sept\./)).toBeTruthy()
    expect(card.queryByText(/résultat à venir/i)).toBeNull()
    fireEvent.press(screen.getByTestId('pool-game-gm2'))
    await waitFor(() => expect(screen.getByTestId('pool-sheet-home')).toBeTruthy())
    // It had no result: the sheet brings it. The sheet prints Kembs first; Mulhouse receives.
    expect(mockData.fillGameScore).toHaveBeenCalledWith('gm2', { home: 6, away: 8 }, expect.any(Boolean))
    expect(within(screen.getByTestId('pool-sheet-home')).getByText('DEUX Bruno')).toBeTruthy()
    expect(within(screen.getByTestId('pool-sheet-away')).getByText('UN Alain')).toBeTruthy()
    expect(screen.getByLabelText('DEUX Bruno contre UN Alain, gagné par UN Alain')).toBeTruthy()
    fireEvent.press(card.getByLabelText('Journée précédente'))
    expect(card.getByText('Journée 1')).toBeTruthy()
    expect(screen.getByTestId('pool-game-gm1').props.accessibilityLabel).toMatch(/^Rixheim PPA 3 10, Mulhouse TT 6 4, .*sept\./)
    expect(screen.queryByTestId('pool-sheet-home')).toBeNull()
  })

  it('ranks the poule, and says what it does not count yet', () => {
    render(<TeamDetailScreen />)
    expect(screen.getByLabelText(/^1er, Rixheim PPA 3, 3 points, 1 joué, 1 gagné, 0 nul, 0 défaite$/)).toBeTruthy()
    // A loss is a point: Mulhouse, beaten, ranks above Kembs, yet to play.
    expect(screen.getByLabelText(/^2e, Mulhouse TT 6, 1 point, 1 joué/)).toBeTruthy()
    expect(screen.getByLabelText(/^3e, Kembs TT 1, 0 point, 0 joué/)).toBeTruthy()
    expect(screen.getByTestId('pool-standings-note').props.children)
      .toBe('1 rencontre jouée n’a pas encore de résultat : le classement ne la compte pas.')
  })

  it('adds G / N / D / P / F once the card is wide enough — a phone turned sideways, a tablet', () => {
    render(<TeamDetailScreen />)
    const layout = (width: number) => fireEvent(screen.getByTestId('pool-standings'), 'layout',
      { nativeEvent: { layout: { x: 0, y: 0, width, height: 300 } } })
    // The row's cells, in order: rank, team, Pts, J, [G, N, D, P, F,] parties.
    const cells = () => within(screen.getByTestId('standing-t1')).UNSAFE_getAllByType(Text)
      .map((t) => [t.props.children].flat().join(''))

    // A phone held upright: no room for five more columns.
    layout(343)
    expect(screen.queryByTestId('pool-standings-head-won')).toBeNull()
    expect(cells()).toEqual(['1', 'Rixheim PPA 3', '3', '1', '10–4'])

    layout(600)
    expect(screen.getByTestId('pool-standings-head-won')).toBeTruthy()
    expect(cells()).toEqual(['1', 'Rixheim PPA 3', '3', '1', '1', '0', '0', '0', '0', '10–4'])
  })

  it('counts and writes a penalty apart from a defeat (#858)', () => {
    mockData.games = mockData.games.map((g) => (g.id === 'gm1'
      ? { ...g, homeScore: 14, awayScore: 0, forfeit: 'away' as const, penalty: true } : g))
    render(<TeamDetailScreen />)
    expect(screen.getByLabelText(/Mulhouse TT 6, 0 point, .*0 défaite, 1 pénalité$/)).toBeTruthy()
    fireEvent.press(within(screen.getByTestId('pool-rounds')).getByLabelText('Journée précédente'))
    expect(screen.getByTestId('pool-game-gm1').props.accessibilityLabel).toMatch(/14, Mulhouse TT 6 0, par pénalité,/)
    expect(within(screen.getByTestId('pool-game-gm1')).getByText('P')).toBeTruthy()
    fireEvent(screen.getByTestId('pool-standings'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 600, height: 300 } } })
    expect(screen.getByTestId('pool-standings-head-penalties')).toBeTruthy()
  })

  it('lets the captain fetch the poule’s results, the other clubs’ fixture included', async () => {
    mockAuth.user = asUser(captain)
    global.fetch = jest.fn(async (url: string) => {
      const body = url.includes('xml_equipe.php')
        ? '<liste><equipe><libdivision>GE 5 Poule 1</libdivision>' +
          '<liendivision><![CDATA[cx_poule=4242&D1=198609]]></liendivision></equipe></liste>'
        : url.includes('cx_poule=4242')
          ? '<liste><tour><libelle>Poule 1 - tour n°2 du 04/10/2025</libelle><scorea>6</scorea><scoreb>8</scoreb>' +
            '<lien><![CDATA[renc_id=6490002&is_retour=0&phase=1&equip_1=MULHOUSE+TT+6&equip_2=KEMBS+TT+1' +
            '&equip_id1=9002&equip_id2=9003&clubnum_1=06680456&clubnum_2=06680789]]></lien></tour></liste>'
          : '<liste/>'
      return { ok: true, text: async () => body }
    }) as never
    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByTestId('pool-standings-import'))
    await waitFor(() => expect(screen.getByTestId('pool-standings-import-status').props.children)
      .toBe('1 résultat importé.'))
    expect(mockData.setGameScore).toHaveBeenCalledWith('gm2', { home: 6, away: 8 }, true)
  })

  it('adds the poule’s rencontres the calendar lacks, with their score (#840)', async () => {
    mockAuth.user = asUser(captain)
    mockData.createPublishedGames.mockClear()
    // Kembs 1 – Rixheim 3 on journée 2: the FFTT has it, we do not.
    global.fetch = jest.fn(async (url: string) => {
      const body = url.includes('xml_equipe.php')
        ? '<liste><equipe><libdivision>GE 5 Poule 1</libdivision>' +
          '<liendivision><![CDATA[cx_poule=4242&D1=198609]]></liendivision></equipe></liste>'
        : url.includes('cx_poule=4242')
          ? '<liste><tour><libelle>Poule 1 - tour n°2 du 04/10/2025</libelle><scorea>4</scorea><scoreb>10</scoreb>' +
            '<lien><![CDATA[renc_id=6490003&is_retour=0&phase=1&equip_1=KEMBS+TT+1&equip_2=RIXHEIM+PPA+3' +
            '&equip_id1=9003&equip_id2=9001&clubnum_1=06680789&clubnum_2=06680123]]></lien>' +
            '<dateprevue>04/10/2025</dateprevue><datereelle>04/10/2025</datereelle></tour></liste>'
          : '<liste/>'
      return { ok: true, text: async () => body }
    }) as never
    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByTestId('pool-standings-import'))
    await waitFor(() => expect(screen.getByTestId('pool-standings-import-status').props.children)
      .toBe('1 rencontre absente du calendrier ajoutée.'))
    expect(mockData.setGameScore).not.toHaveBeenCalled()
    expect(mockData.createPublishedGames).toHaveBeenCalledWith([expect.objectContaining({
      matchDayId: 'md2', createsMatchDay: false,
      missing: expect.objectContaining({
        groupId: 'g1', round: 2, homeTeamId: 't3', awayTeamId: 't1', date: '2025-10-04', sourceGameId: '6490003', score: { home: 4, away: 10 },
      }),
    })])
  })

  it('shows a score entered otherwise, and replaces it only when asked (#812)', async () => {
    mockAuth.user = asUser(captain)
    // The FFTT has Rixheim 3 – Mulhouse 6 at 9–5; we hold 10–4.
    global.fetch = jest.fn(async (url: string) => {
      const body = url.includes('xml_equipe.php')
        ? '<liste><equipe><libdivision>GE 5 Poule 1</libdivision>' +
          '<liendivision><![CDATA[cx_poule=4242&D1=198609]]></liendivision></equipe></liste>'
        : url.includes('cx_poule=4242')
          ? '<liste><tour><libelle>Poule 1 - tour n°1 du 20/09/2025</libelle><scorea>9</scorea><scoreb>5</scoreb>' +
            '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1&equip_1=RIXHEIM+PPA+3&equip_2=MULHOUSE+TT+6' +
            '&equip_id1=9001&equip_id2=9002&clubnum_1=06680123&clubnum_2=06680456]]></lien></tour>' +
            '<tour><libelle>Poule 1 - tour n°2 du 04/10/2025</libelle><scorea>6</scorea><scoreb>8</scoreb>' +
            '<lien><![CDATA[renc_id=6490002&is_retour=0&phase=1&equip_1=MULHOUSE+TT+6&equip_2=KEMBS+TT+1' +
            '&equip_id1=9002&equip_id2=9003&clubnum_1=06680456&clubnum_2=06680789]]></lien></tour></liste>'
          : '<liste/>'
      return { ok: true, text: async () => body }
    }) as never
    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByTestId('pool-standings-import'))
    await waitFor(() => expect(screen.getByTestId('pool-standings-differs')).toBeTruthy())

    // The blank fills; ours stays until asked, struck through beside the FFTT's.
    expect(mockData.setGameScore.mock.calls).toEqual([['gm2', { home: 6, away: 8 }, true]])
    expect(screen.getByText('1 résultat saisi autrement que la FFTT')).toBeTruthy()
    expect(screen.getByTestId('pool-standings-differs-gm1').props.accessibilityLabel)
      .toBe('Rixheim PPA 3 – Mulhouse TT 6 : 10 – 4 enregistré, 9 – 5 à la FFTT')

    fireEvent.press(screen.getByTestId('pool-standings-replace'))
    expect(mockData.setGameScore).toHaveBeenLastCalledWith('gm1', { home: 9, away: 5 }, true)
    expect(screen.queryByTestId('pool-standings-differs')).toBeNull()
    expect(screen.getByTestId('pool-standings-import-status').props.children)
      .toBe('1 résultat importé. 1 résultat remplacé par celui de la FFTT.')
  })

  // #844 — who played, from the FFTT's sheet of each of the team's rencontres.
  describe('compositions from the match sheets (#844)', () => {
    const results = '<liste><tour><libelle>Poule 1 - tour n°1 du 20/09/2025</libelle><scorea>10</scorea><scoreb>4</scoreb>' +
      '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1&equip_1=RIXHEIM+PPA+3&equip_2=MULHOUSE+TT+6' +
      '&equip_id1=9001&equip_id2=9002&clubnum_1=06680123&clubnum_2=06680456]]></lien></tour>' +
      '<tour><libelle>Poule 1 - tour n°2 du 04/10/2025</libelle><scorea>6</scorea><scoreb>8</scoreb>' +
      '<lien><![CDATA[renc_id=6490002&is_retour=0&phase=1&equip_1=MULHOUSE+TT+6&equip_2=KEMBS+TT+1' +
      '&equip_id1=9002&equip_id2=9003&clubnum_1=06680456&clubnum_2=06680789]]></lien></tour></liste>'
    // Side A is Mulhouse: the sheet is not in the calendar's order.
    const gameSheet = '<liste><resultat><equa>MULHOUSE TT 6</equa><equb>RIXHEIM PPA 3</equb><resa>4</resa><resb>10</resb></resultat>' +
      '<joueur><xja>A Un</xja><xca>M 900pts</xca><xjb>MARTIN Bo</xjb><xcb>M 900pts</xcb></joueur>' +
      '<joueur><xja>B Deux</xja><xca>M 900pts</xca><xjb>DUBOIS Lou</xjb><xcb>M 900pts</xcb></joueur>' +
      '<joueur><xja>C Trois</xja><xca>M 900pts</xca><xjb>INCONNU Paul</xjb><xcb>M 900pts</xcb></joueur></liste>'
    let fetchMock: jest.Mock

    beforeEach(() => {
      mockAuth.user = asUser(captain)
      mockData.setGameSelection.mockClear()
      fetchMock = jest.fn(async (url: string) => {
        const body = url.includes('xml_equipe.php')
          ? '<liste><equipe><libdivision>GE 5 Poule 1</libdivision>' +
            '<liendivision><![CDATA[cx_poule=4242&D1=198609]]></liendivision></equipe></liste>'
          : url.includes('cx_poule=4242') ? results
            : url.includes('renc_id=6490001') ? gameSheet : '<liste/>'
        return { ok: true, text: async () => body }
      })
      global.fetch = fetchMock as never
    })
    afterEach(() => { mockData.gameSelections = [] })

    it('says a sheet could not be read, not that there is nothing new (#883)', async () => {
      const answering = fetchMock
      global.fetch = jest.fn(async (url: string) =>
        url.includes('xml_chp_renc.php') ? { ok: false, status: 404 } : answering(url)) as never
      render(<TeamDetailScreen />)
      fireEvent.press(screen.getByTestId('pool-standings-import'))
      await waitFor(() => expect(screen.getByTestId('pool-standings-import-status').props.children)
        .toBe('1 résultat importé. 1 feuille de match n’a pas pu être lue. Réessayez dans un instant.'))
    })

    it('fills an empty line-up, and reads only the sheets of the club’s own teams', async () => {
      render(<TeamDetailScreen />)
      fireEvent.press(screen.getByTestId('pool-standings-import'))
      await waitFor(() => expect(screen.getByTestId('pool-standings-import-status').props.children)
        .toBe('1 résultat importé. 1 composition remplie d’après la feuille de match. ' +
          '1 nom des feuilles n’est pas reconnu au club : à compléter sur l’écran du match.'))
      expect(mockData.setGameSelection).toHaveBeenCalledWith('t1', 'gm1', ['p1', 'p2'], false, 'away')
      const sheetsRead = fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('xml_chp_renc.php'))
      expect(sheetsRead).toEqual([expect.stringContaining('renc_id=6490001')])
    })

    it('offers whoever is in no team to the squad, added on the button (#852)', async () => {
      const teams = mockData.teams
      mockData.teams = teams.map((t) => (t.id === 't1' ? { ...t, playerIds: ['p1'] } : t))
      updateTeam.mockClear()
      try {
        render(<TeamDetailScreen />)
        fireEvent.press(screen.getByTestId('pool-standings-import'))
        const row = await waitFor(() => screen.getByTestId('pool-standings-candidate-p2'))
        expect(row.props.accessibilityLabel).toBe("Lou Dubois, 1 match · Ajouter à l'équipe 3")
        // One match does not make a regular: nothing is ticked.
        expect(screen.queryByTestId('pool-standings-add-players')).toBeNull()
        fireEvent.press(row)
        fireEvent.press(screen.getByTestId('pool-standings-add-players'))
        expect(updateTeam).toHaveBeenCalledWith('t1', { playerIds: ['p1', 'p2'] })
        expect(screen.queryByTestId('pool-standings-candidates')).toBeNull()
        expect(screen.getByTestId('pool-standings-import-status').props.children).toContain('1 joueur ajouté à son équipe.')
      } finally { mockData.teams = teams }
    })

    it('shows a line-up naming others, and replaces it only when asked', async () => {
      mockData.gameSelections = [{ gameId: 'gm1', teamId: 't1', playerIds: ['p1'] }]
      render(<TeamDetailScreen />)
      fireEvent.press(screen.getByTestId('pool-standings-import'))
      await waitFor(() => expect(screen.getByTestId('pool-standings-lineup-differs')).toBeTruthy())
      expect(mockData.setGameSelection).not.toHaveBeenCalled()
      expect(screen.getByTestId('pool-standings-lineup-differs-gm1').props.accessibilityLabel)
        .toBe('J1 · Rixheim PPA 3 – Mulhouse TT 6 : composition Bo Martin, feuille Bo Martin, Lou Dubois')

      fireEvent.press(screen.getByTestId('pool-standings-replace-lineups'))
      expect(mockData.setGameSelection).toHaveBeenCalledWith('t1', 'gm1', ['p1', 'p2'], false, 'away')
      expect(screen.queryByTestId('pool-standings-lineup-differs')).toBeNull()
      expect(screen.getByTestId('pool-standings-import-status').props.children)
        .toContain('1 composition remplacée par la feuille de match.')
    })
  })

  it('offers no import to a teammate', () => {
    render(<TeamDetailScreen />)
    expect(screen.getByTestId('pool-standings')).toBeTruthy()
    expect(screen.queryByTestId('pool-standings-import')).toBeNull()
  })

  it('shows no standings for an AGR poule of no organisation: nothing publishes its results', () => {
    mockData.competitions = [{ id: 'agr', displayName: 'Championnat AGR', categories: [], federationId: 'agr', sortOrder: 0, isArchived: false }]
    mockData.divisions = [{ ...mockData.divisions[0], competitionId: 'agr' }]
    render(<TeamDetailScreen />)
    expect(screen.queryByTestId('pool-standings')).toBeNull()
    mockData.competitions = []
  })

  // #831 — the AGR's Haut-Rhin: its points, and its results read from its site.
  describe('in an AGR poule (#831)', () => {
    const menu = '<a onClick="document.form_selection.secteur.value=\'99\';document.form_selection.phase.value=\'999\';' +
      'document.form_selection.championnat.value=\'MESSIEURS\';document.form_selection.division.value=\'EXCELLENCE\';' +
      'document.form_selection.poule.value=\'A\';document.form_selection.submit();">A</a>'
    const page = '<table><tr><td id="cellule_titre_RESULTATS_Details">1ère Phase - <B>Journée 2</B></td></tr>' +
      '<tr id="cellule_donnees_RESULTATS_Details"><td>MULHOUSE  TT 6</td><td>KEMBS TT 1</td><td>6 - 8</td></tr></table>'

    beforeEach(() => {
      mockData.competitions = [{ id: 'agr', displayName: 'Championnat AGR', categories: [], federationId: 'agr', sortOrder: 0, isArchived: false }]
      mockData.divisions = [{ ...mockData.divisions[0], displayName: 'Excellence', competitionId: 'agr', organizationId: 'agr-68' }]
    })
    afterEach(() => { mockData.competitions = [] })

    it('counts by its rules: 10–4 at 14 parties is 4 points and 2', () => {
      render(<TeamDetailScreen />)
      expect(screen.getByLabelText(/^1er, Rixheim PPA 3, 4 points, 1 joué/)).toBeTruthy()
      expect(screen.getByLabelText(/^2e, Mulhouse TT 6, 2 points, 1 joué/)).toBeTruthy()
      expect(screen.getByTestId('pool-standings-note').props.children)
        .toBe('1 rencontre jouée n’a pas encore de résultat : le classement ne la compte pas.')
    })

    it('lets the captain fetch the results from the AGR’s site, from the phone', async () => {
      mockAuth.user = asUser(captain)
      const fetchMock = jest.fn(async (_url: string, init?: { method?: string }) =>
        ({ ok: true, text: async () => init?.method === 'POST' ? page : menu }))
      global.fetch = fetchMock as never
      render(<TeamDetailScreen />)
      expect(screen.getByText('Récupérer les résultats AGR')).toBeTruthy()
      fireEvent.press(screen.getByTestId('pool-standings-import'))
      await waitFor(() => expect(screen.getByTestId('pool-standings-import-status').props.children)
        .toBe('1 résultat importé.'))
      expect(mockData.setGameScore).toHaveBeenCalledWith('gm2', { home: 6, away: 8 }, true)
      expect(fetchMock.mock.calls.every(([url]) => url.startsWith('https://agr-tt.fr/agrtt68/'))).toBe(true)
    })

    // #846 — who played, from the AGR's own sheet: its consultation menu, a
    // selection that answers with a hidden form, that form posted back.
    describe('compositions from the AGR’s sheets (#846)', () => {
      const results = '<table><tr><td id="cellule_titre_RESULTATS_Details">1ère Phase - <B>Journée 1</B></td></tr>' +
        '<tr id="cellule_donnees_RESULTATS_Details"><td>RIXHEIM PPA 3</td><td>MULHOUSE TT 6</td><td>10 - 4</td></tr></table>'
      // This poule's division has no phase number: the menu's « 999 », both phases.
      const sheetMenu = '<a onClick="document.form_selection.secteur.value=\'99\';document.form_selection.phase.value=\'999\';' +
        'document.form_selection.championnat.value=\'MESSIEURS\';document.form_selection.division.value=\'EXCELLENCE\';' +
        'document.form_selection.poule.value=\'A\';document.form_selection.journee.value=\'1\';' +
        'document.form_selection.rencontre.value=\'10-20\';document.form_selection.submit();">Rixheim ppa 3 contre Mulhouse tt 6</a>'
      const selection = '<form method="post" name="a_afficher"><input type="hidden" name="tableau_infos_du_match" value="a%3A1%3A%7B%7D" />' +
        '<input type="hidden" name="match" value="10_20;RIXHEIM PPA 3_MULHOUSE TT 6" />' +
        '<input type="hidden" name="MATCH_A_CONSULTER" value="OUI" /></form>'
      const row = (l: string, a: string, al: string, r: string, b: string, bl: string) =>
        `<tr id="lettres_joueurs"><td>${l}</td><td>${a}</td><td>50</td><td>${al}</td><td></td><td>${r}</td><td>${b}</td><td>50</td><td>${bl}</td></tr>`
      // Mulhouse on the left; the AGR spells Dubois otherwise, and prints his AGR licence.
      const gameSheet = '<td id="titre_equipes">EQUIPE : MULHOUSE TT 6</td><td id="titre_equipes">EQUIPE : RIXHEIM PPA 3</td>' +
        row('A', 'UN ALAIN', '700101', 'U', 'MARTIN BO', '700001') +
        row('B', 'DEUX BRUNO', '700102', 'V', 'DUBOYS LOU', '700002')
      let fetchMock: jest.Mock

      beforeEach(() => {
        mockAuth.user = asUser(captain)
        mockData.setGameSelection.mockClear()
        mockData.players = [captain, { ...teammate, licences: [{ federationId: 'agr', number: '700002' }] }]
        fetchMock = jest.fn(async (url: string, init?: { method?: string; body?: string }) => {
          const body = url.endsWith('Classement.php')
            ? init?.method === 'POST' ? results : menu
            : !init?.body ? sheetMenu : init.body.includes('MATCH_A_CONSULTER') ? gameSheet : selection
          return { ok: true, text: async () => body }
        })
        global.fetch = fetchMock as never
      })
      afterEach(() => { mockData.players = [captain, teammate] })

      it('fills an empty line-up, a player found by his AGR licence', async () => {
        render(<TeamDetailScreen />)
        fireEvent.press(screen.getByTestId('pool-standings-import'))
        await waitFor(() => expect(screen.getByTestId('pool-standings-import-status').props.children)
          .toBe('1 composition remplie d’après la feuille de match.'))
        expect(mockData.setGameSelection).toHaveBeenCalledWith('t1', 'gm1', ['p1', 'p2'], true, 'away')
        expect(fetchMock.mock.calls.every(([url]) => url.startsWith('https://agr-tt.fr/agrtt68/'))).toBe(true)
        expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('consultation.php'))).toHaveLength(3)
      })
    })
  })
})

// #868 — the squad's points, the calendar's two doors, the team next door.
describe('Fiche équipe — points, calendrier, équipe voisine (#868)', () => {
  const second: Team = { ...team, id: 't-second', number: 4, playerIds: [], captainId: '' }
  const first: Team = { ...team, id: 't-first', number: 1, playerIds: [], captainId: '' }

  afterEach(resetWindowSize)
  beforeEach(() => {
    setWindowSize(PHONE_WIDTH)
    mockPush.mockClear()
    mockSetParams.mockClear()
    mockSetOptions.mockClear()
    mockData.playerPhasePoints = []
    mockData.matchDays = [{ id: 'md1', groupId: 'g1', number: 1, date: '2026-09-18' }]
    mockData.games = [{ id: 'gm1', matchDayId: 'md1', homeTeamId: 't1', awayTeamId: 'x' }]
  })
  afterEach(() => {
    mockData.playerPhasePoints = []
    mockData.matchDays = []
    mockData.games = []
  })

  it('prints each player’s points of the team’s phase, and no other phase’s', () => {
    mockData.playerPhasePoints = [
      { phaseId: 'ph1', playerId: 'p1', points: '1491' },
      { phaseId: 'ph0', playerId: 'p2', points: '902' },
    ]
    render(<TeamDetailScreen />)
    expect(within(screen.getByTestId('squad-player-p1')).getByText('1491 pts')).toBeTruthy()
    expect(within(screen.getByTestId('squad-player-p2')).queryByText(/pts|—/)).toBeNull()
  })

  it('prints the classement of an AGR phase', () => {
    mockData.phases = [{ ...mockData.phases[0], federationId: 'agr' }]
    mockData.playerPhasePoints = [{ phaseId: 'ph1', playerId: 'p1', points: '45' }]
    render(<TeamDetailScreen />)
    expect(within(screen.getByTestId('squad-player-p1')).getByText('45')).toBeTruthy()
  })

  it('opens the planning in place, and the matches on their screen', () => {
    render(<TeamDetailScreen />)
    fireEvent.press(screen.getByTestId('team-planning'))
    expect(screen.getByTestId('phase-sheet')).toBeTruthy()
    expect(mockPush).not.toHaveBeenCalled()
    fireEvent.press(screen.getByTestId('team-games'))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/team/phase-games', params: { teamId: 't1' } })
  })

  it('is one door on a tablet, whose match list holds the planning', () => {
    setWindowSize(TABLET_SMALL)
    render(<TeamDetailScreen />)
    expect(screen.queryByTestId('team-planning')).toBeNull()
    expect(screen.getByText('Planning & Matchs')).toBeTruthy()
  })

  it('offers neither without a match', () => {
    mockData.games = []
    render(<TeamDetailScreen />)
    expect(screen.queryByTestId('team-planning')).toBeNull()
    expect(screen.queryByTestId('team-games')).toBeNull()
  })

  it('steps in place to the club’s next and previous team, by number', () => {
    mockData.teams = [second, team, first, { ...first, id: 'x', clubId: 'c2' }, { ...first, id: 't-old', phaseId: 'ph0' }]
    render(<TeamDetailScreen />)
    expect(screen.getByTestId('team-dots').children).toHaveLength(3)
    act(() => mockSwipe?.(1))
    expect(mockSetParams).toHaveBeenLastCalledWith({ id: 't-second' })
    act(() => mockSwipe?.(-1))
    expect(mockSetParams).toHaveBeenLastCalledWith({ id: 't-first' })
    // The stack's swipe-back answers the same gesture.
    expect(mockSetOptions).toHaveBeenCalledWith({ gestureEnabled: false, fullScreenGestureEnabled: false })
  })

  it('goes nowhere when the club fields this team alone', () => {
    render(<TeamDetailScreen />)
    expect(screen.queryByTestId('team-dots')).toBeNull()
    act(() => mockSwipe?.(1))
    expect(mockSetParams).not.toHaveBeenCalled()
    expect(mockSetOptions).toHaveBeenCalledWith({ gestureEnabled: true, fullScreenGestureEnabled: true })
  })
})
