import { Alert, Linking } from 'react-native'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native'
import { render } from '@/__tests__/support/render'
import type { Club, Division, Game, Group, MatchDay, Phase, Player, Team, User } from '@shared/types'
import MatchDetailScreen from '@/app/(tabs)/(detail)/match/[id]'

// ---------------------------------------------------------------------------
// Détail d'un match — « Ajouter à mon agenda » (#416), a row of the header's
// « Partager » menu since #747. What is worth asserting here is the hand-off: that the icon is
// offered to everyone, and that the event handed to the OS carries the match
// the screen displays.
// The event's own shape is covered by utils/calendar.test.ts.
//
// Under __tests__/ rather than beside the screen: expo-router routes every
// file under app/, and a test there is bundled into the app.
// ---------------------------------------------------------------------------
const mockCreateEvent = jest.fn().mockResolvedValue({ action: 'saved', id: 'e1' })
jest.mock('expo-calendar/legacy', () => ({
  createEventInCalendarAsync: (...args: unknown[]) => mockCreateEvent(...args),
}))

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
  gameAvailabilities: [],
  gameSelections: [],
  playerPhasePoints: [],
  // Per-season facts about a licensee (#482, #488) — none in these fixtures.
  seasons: [],
  playerSeasonLicences: [],
  playerSeasonCategories: [],
  // Nothing restricted: a division under no competition restricts nobody (#498).
  competitions: [],
  competitionGroups: [],
  setAvailability: jest.fn(),
  clearAvailability: jest.fn(),
  setGameSelection: jest.fn(),
  updateTeam: jest.fn(),
  memberGroups: [],
  setGameScore: jest.fn(),
  fillGameScore: jest.fn(),
  moveGame: jest.fn(),
}

jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => mockAuth }))
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'g1', teamId: 't1' }),
  useNavigation: () => ({ setOptions: jest.fn() }),
  useRouter: () => ({ push: jest.fn() }),
}))

const club: Club = {
  id: 'c1',
  affiliationNumber: '06680123',
  displayName: 'Rixheim PPA',
  isArchived: false,
  addresses: [
    {
      id: 'a1',
      label: 'Salle des sports',
      street: '12 rue du Stade',
      postalCode: '68170',
      city: 'Rixheim',
      isDefault: true,
    },
  ],
  channels: [],
}

const opponentClub: Club = {
  id: 'c2',
  affiliationNumber: '06680456',
  displayName: 'Mulhouse TT',
  isArchived: false,
  addresses: [],
  channels: [],
}

const player: Player = {
  id: 'p1',
  firstName: 'Bo',
  lastName: 'Martin',
  licenseNumber: '681001',
  phone: '0600000000',
  status: 'active',
  clubId: 'c1',
}

const team: Team = {
  id: 't1',
  clubId: 'c1',
  phaseId: 'ph1',
  number: 4,
  divisionId: 'd1',
  groupId: 'grp1',
  gameLocationId: 'a1',
  defaultDay: 'Jeudi',
  defaultTime: '19h30',
  captainId: 'p1',
  isArchived: false,
  playerIds: ['p1'],
}

const opponent: Team = { ...team, id: 't2', clubId: 'c2', number: 6, playerIds: [] }

const matchDay: MatchDay = { id: 'md1', groupId: 'grp1', number: 1, date: '2025-09-17' }
const game: Game = { id: 'g1', matchDayId: 'md1', homeTeamId: 't1', awayTeamId: 't2', time: '19h30' }

beforeEach(() => {
  mockCreateEvent.mockClear().mockResolvedValue({ action: 'saved', id: 'e1' })
  mockAuth.user = { ...player, role: 'player', isPlayer: true }
  mockData.clubs = [club, opponentClub]
  mockData.teams = [team, opponent]
  mockData.players = [player]
  mockData.matchDays = [matchDay]
  mockData.games = [game]
  mockData.groups = [{ id: 'grp1', divisionId: 'd1', number: 1, teamIds: ['t1', 't2'], isArchived: false }]
  mockData.divisions = [
    { id: 'd1', phaseId: 'ph1', displayName: 'GE 5', rank: 5, playersPerGame: 4, isArchived: false },
  ]
})

/** The share icon, then the menu's agenda row. */
function addToCalendar() {
  fireEvent.press(screen.getByLabelText('Partager le match'))
  fireEvent.press(screen.getByTestId('share-game-calendar'))
}

describe("Détail d'un match — ajouter au calendrier", () => {
  // Before the match, only the date faked: `waitFor` needs the real timers.
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date(2025, 8, 10, 12),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
        'queueMicrotask', 'nextTick', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
    })
  })
  afterEach(() => jest.useRealTimers())

  it('is not offered once the match is over', () => {
    jest.setSystemTime(new Date(2025, 8, 18, 12))
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByLabelText('Partager le match'))
    expect(screen.getByTestId('share-game-copy')).toBeTruthy()
    expect(screen.queryByTestId('share-game-calendar')).toBeNull()
  })

  it('offers it to a plain member, who composes nothing', () => {
    mockAuth.user = { ...player, id: 'p9', role: 'player', isPlayer: true }
    render(<MatchDetailScreen />)

    // In the share menu (#747), not as a fourth full-width shortcut row.
    expect(screen.queryByText('Ajouter à mon agenda')).toBeNull()
    fireEvent.press(screen.getByLabelText('Partager le match'))
    // First in the menu: it is the icon's old gesture (#747).
    const rows = screen.getAllByTestId(/^share-game-(calendar|whatsapp|copy|native)$/)
    expect(rows[0].props.testID).toBe('share-game-calendar')
    expect(screen.queryByTestId('match-compose')).toBeNull()
    expect(screen.getByText('Feuille')).toBeTruthy()
  })

  it('hands the OS an event pre-filled with the match', async () => {
    render(<MatchDetailScreen />)

    addToCalendar()

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled())
    expect(mockCreateEvent).toHaveBeenCalledWith({
      title: 'Rixheim PPA 4 – Mulhouse TT 6',
      startDate: new Date(2025, 8, 17, 19, 30),
      endDate: new Date(2025, 8, 17, 23, 0),
      allDay: false,
      location: 'Salle des sports, 12 rue du Stade, 68170 Rixheim',
      notes: 'Journée 1 · GE 5',
    })
  })

  it('titles an away match the way the header does — hosts first', async () => {
    // As an import creates it: no hall, and a club with no address.
    mockData.teams = [team, { ...opponent, gameLocationId: '' }]
    mockData.games = [{ ...game, homeTeamId: 't2', awayTeamId: 't1' }]

    render(<MatchDetailScreen />)
    addToCalendar()

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled())
    expect(mockCreateEvent.mock.calls[0][0]).toMatchObject({
      title: 'Mulhouse TT 6 – Rixheim PPA 4',
    })
  })

  it("takes the receiving club's default time when the fixture has none", async () => {
    // The screen read game.time raw (#427): a home fixture the club never gave
    // an explicit hour showed none, while the web said 19h30 for the same match.
    mockData.games = [{ ...game, time: undefined }]

    render(<MatchDetailScreen />)
    addToCalendar()

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled())
    expect(mockCreateEvent.mock.calls[0][0]).toMatchObject({
      startDate: new Date(2025, 8, 17, 19, 30),
      allDay: false,
    })
  })

  it('offers no calendar at all away at a club whose playing day is unknown', () => {
    // An opponent created by the import: the FFTT's nominal date is a guess, so
    // the screen marks it and withholds the icon (#429). Nobody's agenda gets a
    // date the Journées matrix itself refuses to vouch for.
    mockData.teams = [team, { ...opponent, defaultDay: '', defaultTime: '' }]
    mockData.games = [{ ...game, time: undefined, homeTeamId: 't2', awayTeamId: 't1' }]

    render(<MatchDetailScreen />)

    fireEvent.press(screen.getByLabelText('Partager le match'))
    expect(screen.queryByTestId('share-game-calendar')).toBeNull()
    expect(screen.getByText(/Date à confirmer/)).toBeTruthy()
  })

  it('books the whole day when the club plays a known day at no fixed hour', async () => {
    // The date is real — the club has a playing day — but nobody set an hour,
    // and an invented one in someone's agenda is worse than none.
    mockData.teams = [{ ...team, defaultTime: '' }, opponent]
    mockData.games = [{ ...game, time: undefined }]

    render(<MatchDetailScreen />)
    addToCalendar()

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled())
    expect(mockCreateEvent.mock.calls[0][0]).toMatchObject({ allDay: true })
  })

  it('says so rather than failing silently when the calendar cannot be opened', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    mockCreateEvent.mockRejectedValue(new Error('no calendar'))

    render(<MatchDetailScreen />)
    addToCalendar()

    await waitFor(() => expect(alert).toHaveBeenCalled())
    expect(alert.mock.calls[0][1]).toContain('calendrier')
    alert.mockRestore()
  })
})

describe("Détail d'un match — le lieu (#611)", () => {
  it('names the hall and prints its address under the date', () => {
    render(<MatchDetailScreen />)

    const venue = screen.getByTestId('match-venue')
    expect(venue.props.accessibilityLabel).toBe(
      'Salle des sports, 12 rue du Stade, 68170 Rixheim — ouvrir dans le plan',
    )
    // Two lines: the hall, then the address — neither folded into the other.
    expect(screen.getByText('Salle des sports')).toBeTruthy()
    expect(screen.getByText('12 rue du Stade, 68170 Rixheim')).toBeTruthy()
  })

  it('opens the address in the maps app', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)

    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('match-venue'))

    // jest-expo runs as iOS: Plans, searched on the street address.
    expect(open).toHaveBeenCalledWith(`maps://?q=${encodeURIComponent('12 rue du Stade, 68170 Rixheim')}`)
    open.mockRestore()
  })

  it('opens Google Maps on an iPhone where Apple Maps was deleted (#795)', async () => {
    // Nothing answers maps:// once Apple Maps is gone: openURL rejects, and
    // the tap used to end there.
    const open = jest.spyOn(Linking, 'openURL').mockImplementation(async (url: string) => {
      if (url.startsWith('maps://')) throw new Error(`Unable to open URL: ${url}`)
      return true
    })

    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('match-venue'))

    const q = encodeURIComponent('12 rue du Stade, 68170 Rixheim')
    await waitFor(() => expect(open).toHaveBeenLastCalledWith(`comgooglemaps://?q=${q}`))
    open.mockRestore()
  })

  it("names the host's town, from its club's name, away at a club with no address on file", () => {
    // As an import creates it: no hall, and a club with no address.
    mockData.teams = [team, { ...opponent, gameLocationId: '' }]
    mockData.games = [{ ...game, homeTeamId: 't2', awayTeamId: 't1' }]
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)

    render(<MatchDetailScreen />)

    expect(screen.getByTestId('match-venue').props.accessibilityLabel).toBe('Mulhouse — ouvrir dans le plan')
    fireEvent.press(screen.getByTestId('match-venue'))
    expect(open).toHaveBeenCalledWith(`maps://?q=${encodeURIComponent('Mulhouse, France')}`)
    open.mockRestore()
  })
})

describe("Détail d'un match — partager (#747)", () => {
  const message = 'Journée 1 · Rixheim PPA 4 – Mulhouse TT 6\nMercredi 17 septembre à 19h30\nhttps://clubping.fr/match/g1?equipe=t1'

  it('copies a link naming the match and the sender’s team', async () => {
    const Clipboard = jest.requireMock('expo-clipboard') as { setStringAsync: jest.Mock }
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByLabelText('Partager le match'))
    // The sheet shows the message, not the link: the link goes out with it.
    expect(screen.getByTestId('share-game-message').props.children).toBe(message.split('\nhttps')[0])
    fireEvent.press(screen.getByTestId('share-game-copy'))
    await waitFor(() => expect(screen.getByText('Lien copié')).toBeTruthy())
    expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('https://clubping.fr/match/g1?equipe=t1')
  })

  it('sends the message to WhatsApp', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByLabelText('Partager le match'))
    fireEvent.press(screen.getByTestId('share-game-whatsapp'))
    expect(open).toHaveBeenCalledWith(`https://wa.me/?text=${encodeURIComponent(message)}`)
    open.mockRestore()
  })

  it('offers no row for the team’s group, even when it has one — WhatsApp’s « send to » reaches it', () => {
    // An invite link only opens the group: the member had to paste. Removed.
    mockData.teams = [{ ...team, whatsappLink: 'https://chat.whatsapp.com/abc' }, opponent]
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByLabelText('Partager le match'))
    expect(screen.queryByText("Dans le groupe de l'équipe")).toBeNull()
    expect(screen.getByTestId('share-game-whatsapp')).toBeTruthy()
  })

  it('offers sharing even when the date is a guess — the link is not an agenda', () => {
    mockData.teams = [team, { ...opponent, defaultDay: '', defaultTime: '' }]
    mockData.games = [{ ...game, time: undefined, homeTeamId: 't2', awayTeamId: 't1' }]
    render(<MatchDetailScreen />)
    expect(screen.getByLabelText('Partager le match')).toBeTruthy()
  })
})

// #793, #801 — the result, under the match's title.
describe("Détail d'un match — le résultat", () => {
  beforeEach(() => mockData.setGameScore.mockClear())

  it('lets the captain enter it once the match is played, from the header', () => {
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByText('Saisir le résultat'))
    fireEvent.changeText(screen.getByTestId('score-home'), '10')
    fireEvent(screen.getByTestId('score-home'), 'endEditing')
    // Four players a side: 14 games, so the other half is deduced.
    expect(screen.getByTestId('score-away').props.value).toBe('4')
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.setGameScore).toHaveBeenCalledWith('g1', { home: 10, away: 4 }, false)
  })

  it('deduces from the side typed last, and saves the pair that adds up', () => {
    mockData.games = [{ ...game, homeScore: 3, awayScore: 11 }]
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('game-score'))
    // Straight from the field to « Enregistrer », without leaving it.
    fireEvent.changeText(screen.getByTestId('score-away'), '9')
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.setGameScore).toHaveBeenCalledWith('g1', { home: 5, away: 9 }, false)
  })

  it('deduces only from the field typed in, and selects a field on entering it', () => {
    mockData.games = [{ ...game, homeScore: 3, awayScore: 11 }]
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('game-score'))
    fireEvent.changeText(screen.getByTestId('score-away'), '15')
    // Passing through the home field without typing leaves the 15 alone.
    fireEvent(screen.getByTestId('score-home'), 'focus')
    expect(screen.getByTestId('score-home').props.selection).toEqual({ start: 0, end: 1 })
    fireEvent(screen.getByTestId('score-home'), 'endEditing')
    expect(screen.getByTestId('score-away').props.value).toBe('15')
    expect(screen.getByTestId('score-home').props.value).toBe('3')
  })

  it('asks about a forfeit once one side has nothing, and saves it (#858)', () => {
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByText('Saisir le résultat'))
    fireEvent.changeText(screen.getByTestId('score-home'), '10')
    fireEvent(screen.getByTestId('score-home'), 'endEditing')
    expect(screen.queryByTestId('score-forfeit')).toBeNull()
    fireEvent.changeText(screen.getByTestId('score-home'), '14')
    fireEvent(screen.getByTestId('score-home'), 'endEditing')
    fireEvent.press(screen.getByTestId('score-forfeit'))
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.setGameScore).toHaveBeenCalledWith('g1', { home: 14, away: 0, forfeit: 'away' }, false)
  })

  it('refuses a score the total cannot hold, and says why', () => {
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByText('Saisir le résultat'))
    fireEvent.changeText(screen.getByTestId('score-home'), '15')
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.setGameScore).not.toHaveBeenCalled()
    expect(screen.getByTestId('score-total-error')).toBeTruthy()
  })

  it('clears a result', () => {
    mockData.games = [{ ...game, homeScore: 7, awayScore: 7 }]
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('game-score'))
    fireEvent.press(screen.getByTestId('score-clear'))
    expect(mockData.setGameScore).toHaveBeenCalledWith('g1', null)
  })

  it('shows the score and its icon to a member who cannot change it', () => {
    mockAuth.user = { ...player, id: 'p9', role: 'player', isPlayer: true }
    mockData.games = [{ ...game, homeScore: 6, awayScore: 8 }]
    render(<MatchDetailScreen />)
    expect(screen.getByText('6 – 8')).toBeTruthy()
    expect(screen.getByTestId('outcome-D')).toBeTruthy()
    fireEvent.press(screen.getByTestId('game-score'))
    expect(screen.queryByTestId('score-home')).toBeNull()
  })

  it('does not let the captain change an imported one, and says why (#866)', () => {
    mockData.games = [{ ...game, homeScore: 6, awayScore: 8, scoreImported: true }]
    render(<MatchDetailScreen />)
    expect(screen.getByTestId('score-locked')).toBeTruthy()
    fireEvent.press(screen.getByTestId('game-score'))
    expect(screen.queryByTestId('score-home')).toBeNull()
  })

  it('tells that member the result is to come, once the match is played', () => {
    mockAuth.user = { ...player, id: 'p9', role: 'player', isPlayer: true }
    render(<MatchDetailScreen />)
    expect(screen.getByText('Résultat à venir')).toBeTruthy()
    expect(screen.queryByText('Saisir le résultat')).toBeNull()
  })

  it('says nothing before the day of the match', () => {
    mockData.matchDays = [{ ...matchDay, date: '2999-09-17' }]
    render(<MatchDetailScreen />)
    expect(screen.queryByTestId('enter-score')).toBeNull()
    expect(screen.queryByTestId('game-result-pending')).toBeNull()
  })
})

// #804 — the score the FFTT publishes, fetched from the phone into the same
// sheet: it fills the fields, and saving is still the captain's.
describe("Détail d'un match — récupérer le résultat de la FFTT", () => {
  const realFetch = global.fetch
  const tour = (score: [string, string]) =>
    '<tour><libelle>Poule 1 - tour n°1 du 20/09/2025</libelle>' +
    `<scorea>${score[0]}</scorea><scoreb>${score[1]}</scoreb>` +
    '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1' +
    '&equip_1=RIXHEIM+PPA+4&equip_2=MULHOUSE+TT+6&equip_id1=9001&equip_id2=9002' +
    '&clubnum_1=06680123&clubnum_2=06680456]]></lien></tour>'
  const dafunker = (tours: string | null) => {
    global.fetch = jest.fn(async (url: string) => {
      if (tours === null) throw new TypeError('Network request failed')
      const body = url.includes('xml_equipe.php')
        ? '<liste><equipe><libdivision>GE 5 Poule 1</libdivision>' +
          '<liendivision><![CDATA[cx_poule=4242&D1=198609]]></liendivision></equipe></liste>'
        : url.includes('cx_poule=4242') ? `<liste>${tours}</liste>` : '<liste/>'
      return { ok: true, text: async () => body }
    }) as never
  }

  beforeEach(() => {
    mockData.setGameScore.mockClear()
    // An FFTT division, known to dafunker by its id.
    mockData.divisions = [
      { id: '198609', phaseId: 'ph1', displayName: 'GE 5', rank: 5, playersPerGame: 4, isArchived: false },
    ]
    mockData.groups = [{ id: 'grp1', divisionId: '198609', number: 1, teamIds: ['t1', 't2'], isArchived: false }]
  })
  afterEach(() => { global.fetch = realFetch })

  it('fills the fields with the published score, saved only on « Enregistrer »', async () => {
    dafunker(tour(['10', '4']))
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByText('Saisir le résultat'))
    fireEvent.press(screen.getByTestId('score-fftt'))
    await waitFor(() => expect(screen.getByTestId('score-fftt-status').props.children)
      .toContain('Score publié par la FFTT : 10 – 4'))
    expect(screen.getByTestId('score-home').props.value).toBe('10')
    expect(screen.getByTestId('score-away').props.value).toBe('4')
    expect(mockData.setGameScore).not.toHaveBeenCalled()
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.setGameScore).toHaveBeenCalledWith('g1', { home: 10, away: 4 }, true)
  })

  it('warns when it contradicts the score typed by hand (#866)', async () => {
    mockData.games = [{ ...game, homeScore: 8, awayScore: 6 }]
    dafunker(tour(['10', '4']))
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('game-score'))
    fireEvent.press(screen.getByTestId('score-fftt'))
    await waitFor(() => expect(screen.getByTestId('score-differs')).toBeTruthy())
    expect(screen.getByText('Attention : le résultat saisi à la main est 8 – 6, la FFTT publie 10 – 4.')).toBeTruthy()
    expect(mockData.setGameScore).not.toHaveBeenCalled()
  })

  it('says when the FFTT has not published it yet', async () => {
    dafunker(tour(['', '']))
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByText('Saisir le résultat'))
    fireEvent.press(screen.getByTestId('score-fftt'))
    await waitFor(() => expect(screen.getByTestId('score-fftt-status').props.children)
      .toBe("La FFTT n'a pas encore publié ce résultat."))
  })

  it('says when there is no network', async () => {
    dafunker(null)
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByText('Saisir le résultat'))
    fireEvent.press(screen.getByTestId('score-fftt'))
    await waitFor(() => expect(screen.getByTestId('score-fftt-status').props.children)
      .toContain('La FFTT ne répond pas'))
  })

  it('is not offered outside an FFTT poule', () => {
    mockData.divisions = [{ id: 'd1', phaseId: 'ph1', displayName: 'GE 5', rank: 5, playersPerGame: 4, isArchived: false }]
    mockData.groups = [{ id: 'grp1', divisionId: 'd1', number: 1, teamIds: ['t1', 't2'], isArchived: false }]
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByText('Saisir le résultat'))
    expect(screen.queryByTestId('score-fftt')).toBeNull()
  })
})

// #869 — « Récupérer depuis la FFTT » in the header: the score, and the
// line-up from the rencontre's sheet (#807).
describe("Détail d'un match — récupérer le résultat et la composition", () => {
  const realFetch = global.fetch
  const tour =
    '<tour><libelle>Poule 1 - tour n°1 du 20/09/2025</libelle>' +
    '<scorea>9</scorea><scoreb>5</scoreb>' +
    '<lien><![CDATA[renc_id=6490001&is_retour=0&phase=1' +
    '&equip_1=RIXHEIM+PPA+4&equip_2=MULHOUSE+TT+6&equip_id1=9001&equip_id2=9002' +
    '&clubnum_1=06680123&clubnum_2=06680456]]></lien></tour>'
  // Side A is the visitor here: the sheet does not print the home side first.
  const sheet =
    '<liste><resultat><equa>MULHOUSE TT 6</equa><equb>RIXHEIM PPA 4</equb><resa>5</resa><resb>9</resb></resultat>' +
    '<joueur><xja>DUPONT Luc</xja><xca>M 1200pts</xca><xjb>COLLE Ana</xjb><xcb>F 1350pts</xcb></joueur>' +
    '<joueur><xja>DURAND Max</xja><xca>M 1100pts</xca><xjb>LOTZ Enzo</xjb><xcb>M 1607pts</xcb></joueur>' +
    '<joueur><xja>PETIT Leo</xja><xca>M 1000pts</xca><xjb>INCONNU Paul</xjb><xcb>M 900pts</xcb></joueur>' +
    '<partie><ja>DUPONT Luc</ja><scorea>-</scorea><jb>COLLE Ana</jb><scoreb>1</scoreb><detail/></partie>' +
    '</liste>'
  const dafunker = (online = true, published = true) => {
    global.fetch = jest.fn(async (url: string) => {
      if (!online) throw new TypeError('Network request failed')
      const body = url.includes('xml_chp_renc.php')
        ? (published ? sheet : '<liste/>')
        : url.includes('xml_equipe.php')
          ? '<liste><equipe><libdivision>GE 5 Poule 1</libdivision>' +
            '<liendivision><![CDATA[cx_poule=4242&D1=198609]]></liendivision></equipe></liste>'
          : url.includes('cx_poule=4242') ? `<liste>${tour}</liste>` : '<liste/>'
      return { ok: true, text: async () => body }
    }) as never
  }
  const ana: Player = { ...player, id: 'p2', firstName: 'Ana', lastName: 'Colle', licenseNumber: '681002' }
  const enzo: Player = { ...player, id: 'p3', firstName: 'Enzo', lastName: 'Lotz', licenseNumber: '681003' }

  beforeEach(() => {
    mockData.setGameSelection.mockClear()
    mockData.divisions = [
      { id: '198609', phaseId: 'ph1', displayName: 'GE 5', rank: 5, playersPerGame: 4, isArchived: false },
    ]
    mockData.groups = [{ id: 'grp1', divisionId: '198609', number: 1, teamIds: ['t1', 't2'], isArchived: false }]
    mockData.players = [player, ana, enzo]
    mockData.teams = [{ ...team, playerIds: ['p1', 'p2'] }, opponent]
    mockData.gameSelections = [{ gameId: 'g1', teamId: 't1', playerIds: ['p1', 'p2'] }] as never
  })
  afterEach(() => {
    global.fetch = realFetch
    mockData.gameSelections = []
  })

  // One press: the sheet opens already reading.
  const importScore = async () => {
    fireEvent.press(screen.getByTestId('header-fetch'))
    await waitFor(() => expect(screen.getByTestId('score-fftt-status')).toBeTruthy())
  }

  it('fills an empty line-up with the score, on « Enregistrer »', async () => {
    mockData.gameSelections = []
    dafunker()
    render(<MatchDetailScreen />)
    await importScore()
    expect(screen.getByText("Composition remplie d'après la feuille.")).toBeTruthy()
    // Side A of the sheet is the visitor: ours are listed, the unknown one too.
    const rows = within(screen.getByTestId('score-players-t1'))
    for (const name of ['Ana Colle', 'Enzo Lotz', 'INCONNU Paul']) expect(rows.getByText(name)).toBeTruthy()
    expect(rows.getByText('Équipe 4')).toBeTruthy()
    expect(rows.getByText('Non reconnu au club')).toBeTruthy()
    expect(mockData.setGameSelection).not.toHaveBeenCalled()
    fireEvent.press(screen.getByTestId('score-save'))
    // Paul Inconnu is nobody's: filled, not locked.
    expect(mockData.setGameSelection).toHaveBeenCalledWith('t1', 'g1', ['p2', 'p3'], false, 'away')
  })

  it('warns of a different line-up, and replaces it with the score when ticked', async () => {
    dafunker()
    render(<MatchDetailScreen />)
    await importScore()
    expect(screen.getByText(/la composition saisie à la main diffère de la feuille de match/)).toBeTruthy()
    const box = () => screen.getByTestId('score-lineup-replace-t1')
    // A name on the sheet is unknown: not proposed ticked.
    expect(box().props.accessibilityState.checked).toBe(false)
    fireEvent.press(box())
    expect(box().props.accessibilityState.checked).toBe(true)
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.setGameSelection).toHaveBeenCalledWith('t1', 'g1', ['p2', 'p3'], false, 'away')
  })

  it('offers each player in no team to the squad, whatever the competition’s group says', async () => {
    mockData.updateTeam.mockClear()
    dafunker()
    render(<MatchDetailScreen />)
    await importScore()
    // Ana is in the squad already; Enzo is in none.
    expect(screen.queryByTestId('score-squad-p2')).toBeNull()
    const box = () => screen.getByTestId('score-squad-p3')
    expect(screen.getByLabelText("Enzo Lotz, Ajouter à l'équipe 4")).toBeTruthy()
    expect(box().props.accessibilityState.checked).toBe(false)
    fireEvent.press(box())
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.updateTeam).toHaveBeenCalledWith('t1', { playerIds: ['p1', 'p2', 'p3'] })
  })

  it('leaves the squads alone unless asked, and says a renfort’s own team', async () => {
    mockData.updateTeam.mockClear()
    mockData.teams = [...mockData.teams, { ...team, id: 't9', number: 9, playerIds: ['p3'] }]
    dafunker()
    render(<MatchDetailScreen />)
    await importScore()
    expect(screen.queryByTestId('score-squad-p3')).toBeNull()
    expect(screen.getByText('Renfort · Équipe 9')).toBeTruthy()
    fireEvent.press(screen.getByTestId('score-save'))
    expect(mockData.updateTeam).not.toHaveBeenCalled()
  })

  it('stays for the line-up under an imported score, read-only, and leaves once both are', async () => {
    const games = mockData.games
    mockData.setGameScore.mockClear()
    mockData.games = [{ ...game, homeScore: 9, awayScore: 5, scoreImported: true }]
    dafunker()
    const { unmount } = render(<MatchDetailScreen />)
    await importScore()
    expect(screen.getByTestId('score-home').props.editable).toBe(false)
    expect(screen.queryByTestId('score-clear')).toBeNull()
    unmount()
    mockData.gameSelections = [{ gameId: 'g1', teamId: 't1', playerIds: ['p1', 'p2'], imported: true }] as never
    render(<MatchDetailScreen />)
    expect(screen.queryByTestId('header-fetch')).toBeNull()
    mockData.games = games
  })

  it('lets the captain correct the line-up of a played match, until its sheet is imported (#866)', () => {
    const { unmount } = render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('match-compose'))
    expect(screen.getByTestId('selection-cancel')).toBeTruthy()
    unmount()
    mockData.gameSelections = [{ gameId: 'g1', teamId: 't1', playerIds: ['p1', 'p2'], imported: true }] as never
    render(<MatchDetailScreen />)
    // Locked, not gone (#868): the button says why to who listens to it.
    const locked = screen.getByTestId('match-compose')
    expect(locked.props.accessibilityState).toEqual({ disabled: true })
    expect(locked.props.accessibilityLabel).toMatch(/^Composition importée/)
    fireEvent.press(locked)
    expect(screen.queryByTestId('selection-cancel')).toBeNull()
  })

  it('is not offered to a teammate', () => {
    mockAuth.user = { ...ana, role: 'player', isPlayer: true }
    render(<MatchDetailScreen />)
    expect(screen.queryByTestId('header-fetch')).toBeNull()
  })

  it('is not offered outside an FFTT poule', () => {
    mockData.divisions = [{ id: 'd1', phaseId: 'ph1', displayName: 'GE 5', rank: 5, playersPerGame: 4, isArchived: false }]
    mockData.groups = [{ id: 'grp1', divisionId: 'd1', number: 1, teamIds: ['t1', 't2'], isArchived: false }]
    render(<MatchDetailScreen />)
    expect(screen.queryByTestId('header-fetch')).toBeNull()
  })
})

// On a tablet the screen is wide enough for two columns (#820): the match and
// who answered on the left, who played and the ways on to the right.
describe("Détail d'un match — deux colonnes sur une tablette", () => {
  const layoutAt = (width: number) =>
    fireEvent(screen.getByTestId('match-scroll'), 'layout', { nativeEvent: { layout: { width, height: 900, x: 0, y: 0 } } })

  it('keeps one column on a phone', () => {
    render(<MatchDetailScreen />)
    layoutAt(390)
    expect(screen.queryByTestId('match-columns')).toBeNull()
    expect(screen.getByTestId('match-sheet-open')).toBeTruthy()
  })

  it('splits once two columns fit', () => {
    render(<MatchDetailScreen />)
    layoutAt(1032)
    const left = screen.getByTestId('match-column-left')
    const right = screen.getByTestId('match-column-right')
    expect(within(left).getByText('Disponibilités')).toBeTruthy()
    // With the availabilities it stands above (#868).
    expect(within(left).getByTestId('match-sheet-open')).toBeTruthy()
    expect(within(right).getByTestId('match-phase-games')).toBeTruthy()
  })
})

// #861 — the match's date and time, changed from the app.
describe("Détail d'un match — modifier le match", () => {
  const admin: User = { ...player, id: 'adm', role: 'club_admin', isPlayer: false }

  beforeEach(() => {
    mockAuth.user = admin
    mockData.phases = [{ id: 'ph1', seasonId: '26', name: 'Phase 1', displayName: 'Phase 1', status: 'active' }]
    mockData.moveGame.mockReset().mockResolvedValue(null)
  })

  const open = () => {
    render(<MatchDetailScreen />)
    fireEvent.press(screen.getByTestId('match-edit-slot'))
  }

  it('moves a home match, stored the way every time is', async () => {
    open()
    expect(screen.getByTestId('game-slot-save').props.accessibilityState).toMatchObject({ disabled: true })
    fireEvent.press(screen.getByTestId('game-slot-date'))
    fireEvent.press(screen.getByTestId('game-slot-date-calendar-2025-09-19'))
    fireEvent.press(screen.getByTestId('game-slot-time-plus'))
    // The sheet closes once the save has answered: inside act, or the update
    // lands whenever the scheduler gets to it.
    await act(async () => { fireEvent.press(screen.getByTestId('game-slot-save')) })

    expect(mockData.moveGame).toHaveBeenCalledWith('g1', { date: '2025-09-19', time: '20h30' })
    expect(screen.queryAllByTestId('game-slot-save')).toHaveLength(0)
  })

  it('stays open and says why when the server refuses', async () => {
    mockData.moveGame.mockResolvedValue('Connexion indisponible. Réessayez plus tard.')
    open()
    fireEvent.press(screen.getByTestId('game-slot-time-plus'))
    await act(async () => { fireEvent.press(screen.getByTestId('game-slot-save')) })

    expect(screen.getByTestId('game-slot-error')).toBeTruthy()
    expect(screen.getByTestId('game-slot-save')).toBeTruthy()
  })

  it('offers the right year for a match stored outside its season (#859)', () => {
    mockData.games = [{ ...game, date: '2025-05-22' }]
    open()
    expect(screen.getByTestId('game-slot-misdated')).toBeTruthy()
    fireEvent.press(screen.getByTestId('game-slot-save'))
    expect(mockData.moveGame).toHaveBeenCalledWith('g1', { date: '2026-05-22', time: '19h30' })
  })

  it('never leaves the season', () => {
    mockData.games = [{ ...game, date: '2026-06-20' }]
    open()
    fireEvent.press(screen.getByTestId('game-slot-date'))
    fireEvent.press(screen.getByTestId('game-slot-date-calendar-next'))
    expect(screen.getByText('Juin 2026')).toBeTruthy()
  })

  it('asks for the hour where the date alone would stay unconfirmed', () => {
    mockAuth.user = { ...admin, role: 'general_admin' }
    mockData.teams = [team, { ...opponent, defaultDay: '', defaultTime: '' }]
    mockData.games = [{ ...game, time: undefined, homeTeamId: 't2', awayTeamId: 't1' }]
    open()
    fireEvent.press(screen.getByTestId('game-slot-date'))
    fireEvent.press(screen.getByTestId('game-slot-date-calendar-2025-09-19'))
    fireEvent.press(screen.getByTestId('game-slot-save'))
    expect(mockData.moveGame).not.toHaveBeenCalled()

    fireEvent.press(screen.getByTestId('game-slot-time-set'))
    fireEvent.press(screen.getByTestId('game-slot-save'))
    expect(mockData.moveGame).toHaveBeenCalledWith('g1', { date: '2025-09-19', time: '20h00' })
  })

  it('swaps who receives, on the day announced', async () => {
    open()
    fireEvent.press(screen.getByTestId('game-slot-home-swap'))
    // Received elsewhere now: the slot is theirs to set.
    expect(screen.queryByTestId('game-slot-date')).toBeNull()
    await act(async () => { fireEvent.press(screen.getByTestId('game-slot-save')) })
    expect(mockData.moveGame).toHaveBeenCalledWith('g1', {
      date: '2025-09-17', time: '19h30', homeTeamId: 't2', awayTeamId: 't1',
    })
  })

  it('offers a club admin only the swap on an away match, then its slot', async () => {
    mockData.games = [{ ...game, homeTeamId: 't2', awayTeamId: 't1' }]
    open()
    expect(screen.queryByTestId('game-slot-date')).toBeNull()
    expect(screen.getByTestId('game-slot-save').props.accessibilityState).toMatchObject({ disabled: true })
    fireEvent.press(screen.getByTestId('game-slot-home-swap'))
    fireEvent.press(screen.getByTestId('game-slot-time-plus'))
    await act(async () => { fireEvent.press(screen.getByTestId('game-slot-save')) })
    expect(mockData.moveGame).toHaveBeenCalledWith('g1', {
      date: '2025-09-17', time: '20h30', homeTeamId: 't1', awayTeamId: 't2',
    })
  })

  it('offers nothing to the captain', () => {
    mockAuth.user = { ...player, role: 'player', isPlayer: true }
    render(<MatchDetailScreen />)
    expect(screen.queryByTestId('match-edit-slot')).toBeNull()
  })
})
