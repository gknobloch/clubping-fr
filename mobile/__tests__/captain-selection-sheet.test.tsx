import { Alert } from 'react-native'
import { fireEvent, render, screen } from '@testing-library/react-native'
import type {
  AvailabilityStatus, Club, Competition, CompetitionGroup, MemberGroup, Division, MatchDay, Player,
  PlayerSeasonCategory, Team,
} from '@shared/types'
import { CaptainSelectionSheet } from '@/components/CaptainSelectionSheet'

// L'aperçu que la feuille ouvre depuis un nom (#585) lit le store. La feuille
// elle-même reste sans dépendance : tout ce qu'elle affiche lui est passé.
const mockData = {
  players: [] as Player[],
  teams: [] as Team[],
  clubs: [] as Club[],
  phases: [] as never[],
  matchDays: [] as MatchDay[],
  games: [] as never[],
  gameSelections: [] as never[],
  playerPhasePoints: [] as never[],
  seasons: [] as never[],
  playerSeasonLicences: [] as never[],
}
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))

// ---------------------------------------------------------------------------
// Feuille de sélection — #454. Two things this app got wrong: it offered
// archived players (someone who has left the club) for a line-up, where the
// web has always filtered them out; and past a dozen licenciés "Autres
// joueurs" was a scroll with no way to search.
// ---------------------------------------------------------------------------

const club: Club = {
  id: 'c1',
  affiliationNumber: '06680123',
  displayName: 'Rixheim PPA',
  isArchived: false,
  addresses: [],
  channels: [],
}

const team: Team = {
  id: 't1', clubId: 'c1', phaseId: 'ph1', number: 5,
  divisionId: 'd1', groupId: 'g1', gameLocationId: 'a1',
  defaultDay: 'Jeudi', defaultTime: '19:30', captainId: 'p1',
  isArchived: false, playerIds: ['p1', 'p2'],
}

const matchDay: MatchDay = { id: 'md1', groupId: 'g1', number: 1, date: '2026-09-12' }

function player(id: string, firstName: string, lastName: string, status: 'active' | 'archived' = 'active'): Player {
  return {
    id, firstName, lastName, licenseNumber: `L-${id}`, email: `${id}@example.com`,
    phone: '', status, clubId: 'c1',
  }
}

const roster = [player('p1', 'Gilles', 'Knobloch'), player('p2', 'David', 'Schmitt')]

/** Ten club players outside the roster — enough to cross the filter threshold. */
const others = [
  player('o1', 'Nicolas', 'Broglin'),
  player('o2', 'Frédéric', 'Zilbermann'),
  player('o3', 'Pascal', 'Afflard'),
  player('o4', 'Ryan', 'Alves'),
  player('o5', 'Jacky', 'Antony'),
  player('o6', 'Quentin', 'Broglin'),
  player('o7', 'Samuel', 'Carnemolla'),
  player('o8', 'Patrick', 'Cartagena'),
  player('o9', 'Eric', 'Cavasino'),
  player('o10', 'Abdelaziz', 'Arif'),
]

/** What the team's competition admits (#498); empty means nothing restricted. */
type Eligibility = {
  divisions?: Division[]
  competitions?: Competition[]
  competitionGroups?: CompetitionGroup[]
  memberGroups?: MemberGroup[]
  playerSeasonCategories?: PlayerSeasonCategory[]
  seasonId?: string
}

beforeEach(() => {
  mockData.players = [...roster, ...others]
  mockData.teams = [team]
  mockData.clubs = [club]
  mockData.matchDays = [matchDay]
})

function renderSheet({
  teamPlayers = roster,
  clubPlayers = others,
  initialSelection = [] as string[],
  onSave = jest.fn(),
  eligibility = {} as Eligibility,
  availability = {} as Record<string, AvailabilityStatus>,
  mayConfirmPresence = undefined as ((pid: string) => boolean) | undefined,
  onConfirmPresence = jest.fn(),
} = {}) {
  render(
    <CaptainSelectionSheet
      team={team}
      teamPlayers={teamPlayers}
      clubs={[club]}
      playersPerGame={4}
      getAvailability={(pid) => availability[pid]}
      mayConfirmPresence={mayConfirmPresence}
      onConfirmPresence={onConfirmPresence}
      initialSelection={initialSelection}
      selectionData={{
        matchDayId: matchDay.id,
        allClubPlayers: [...teamPlayers, ...clubPlayers],
        clubTeams: [team],
        matchDays: [matchDay],
        games: [],
        gameSelections: [],
        ...eligibility,
      }}
      onSave={onSave}
      onClose={jest.fn()}
    />,
  )
  return { onSave, onConfirmPresence }
}

describe('Feuille de sélection — joueurs archivés (#454)', () => {
  it("ne propose pas un joueur archivé du club", () => {
    renderSheet({ clubPlayers: [...others, player('ox', 'Yannick', 'Schill', 'archived')] })

    expect(screen.getByText('Nicolas Broglin')).toBeTruthy()
    expect(screen.queryByText('Yannick Schill')).toBeNull()
  })

  it("ne propose pas un joueur archivé resté sur la feuille d'équipe", () => {
    renderSheet({ teamPlayers: [...roster, player('p3', 'Sébastien', 'Rentz', 'archived')] })

    expect(screen.getByText('Gilles Knobloch')).toBeTruthy()
    expect(screen.queryByText('Sébastien Rentz')).toBeNull()
  })

  it("garde un archivé déjà retenu, pour pouvoir le retirer", () => {
    renderSheet({
      clubPlayers: [...others, player('ox', 'Yannick', 'Schill', 'archived')],
      initialSelection: ['ox'],
    })

    expect(screen.getByText('Yannick Schill')).toBeTruthy()
  })
})

describe('Feuille de sélection — filtrer par nom (#454)', () => {
  it("n'offre pas de recherche sur une liste courte", () => {
    renderSheet({ clubPlayers: others.slice(0, 2) })

    expect(screen.queryByPlaceholderText('Rechercher un joueur')).toBeNull()
  })

  it('offre la recherche au-delà de dix noms', () => {
    renderSheet()

    expect(screen.getByPlaceholderText('Rechercher un joueur')).toBeTruthy()
  })

  it('filtre les deux sections, accents et casse indifférents', () => {
    renderSheet()

    fireEvent.changeText(screen.getByPlaceholderText('Rechercher un joueur'), 'frederic')

    expect(screen.getByText('Frédéric Zilbermann')).toBeTruthy()
    expect(screen.queryByText('Nicolas Broglin')).toBeNull()
    expect(screen.queryByText('Gilles Knobloch')).toBeNull()
  })

  it('laisse retenir le joueur trouvé', () => {
    const { onSave } = renderSheet()

    fireEvent.changeText(screen.getByPlaceholderText('Rechercher un joueur'), 'zilbermann')
    // La case, et elle seule, retient (#585) : le nom ouvre l'aperçu.
    fireEvent.press(screen.getByTestId('selection-toggle-o2'))
    fireEvent.press(screen.getByText('Enregistrer'))

    expect(onSave).toHaveBeenCalledWith(['o2'])
  })

  it('le dit quand rien ne correspond', () => {
    renderSheet()

    fireEvent.changeText(screen.getByPlaceholderText('Rechercher un joueur'), 'zzz')

    expect(screen.getByText(/Aucun joueur ne correspond/)).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// L'éligibilité aux compétitions (#498)
//
// The sheet is one of the four ways a club fields somebody, and it now asks the
// same question as the other three.
// ---------------------------------------------------------------------------
describe('Feuille de sélection — l’éligibilité aux compétitions (#498)', () => {
  const division: Division = {
    id: 'd1', phaseId: 'ph1', displayName: 'GE 5', rank: 5,
    playersPerGame: 4, isArchived: false, competitionId: 'comp1',
  }
  const competition: Competition = {
    id: 'comp1', displayName: 'Championnat par équipes',
    categories: [], sortOrder: 1, isArchived: false,
  }
  const base = { divisions: [division], competitions: [competition] }

  /** The competition reserved to a group of every club player but one (#604). */
  const reservedWithout = (playerId: string) => ({
    competitionGroups: [{ clubId: 'c1', competitionId: 'comp1', groupId: 'g1' }],
    memberGroups: [{
      id: 'g1', clubId: 'c1', displayName: 'Compétiteurs',
      memberIds: [...roster, ...others].map((p) => p.id).filter((id) => id !== playerId),
    }],
  })

  it('n’offre pas un licencié hors du groupe auquel le club a réservé la compétition', () => {
    renderSheet({ eligibility: { ...base, ...reservedWithout('o3') } })

    expect(screen.queryByText('Pascal Afflard')).toBeNull()
    expect(screen.getByText('Ryan Alves')).toBeTruthy()
  })

  it('le garde quand la composition ouverte le nomme déjà', () => {
    // The exclusion came after the line-up, and this sheet is where a captain
    // would take him back out: hiding the row would strand him on it.
    renderSheet({
      initialSelection: ['o3'],
      eligibility: { ...base, ...reservedWithout('o3') },
    })

    expect(screen.getByText('Pascal Afflard')).toBeTruthy()
  })

  it('lit la catégorie sur la saison, pas sur le licencié', () => {
    // A competition that names its categories admits the licensees who hold
    // one. Read off the player instead of the season, everyone would be «sans
    // catégorie» and the section would come back empty.
    renderSheet({
      eligibility: {
        ...base,
        competitions: [{ ...competition, categories: ['S'] }],
        playerSeasonCategories: [{ seasonId: 's1', playerId: 'o4', category: 'S' }],
        seasonId: 's1',
      },
    })

    expect(screen.getByText('Ryan Alves')).toBeTruthy()
    // Nobody else has a category on file for the season.
    expect(screen.queryByText('Pascal Afflard')).toBeNull()
  })

  it('ne restreint personne quand la division n’a pas de compétition', () => {
    renderSheet({ eligibility: { divisions: [{ ...division, competitionId: undefined }] } })

    expect(screen.getByText('Pascal Afflard')).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// Deux cibles sur une ligne (#585)
//
// The row was one big toggle, so there was nowhere left to ask «qui est-ce ?» —
// which is the question a captain has *while* composing, not after. The box
// picks; the name opens the aperçu, as a name does everywhere else in the app.
// ---------------------------------------------------------------------------
describe('la case et le nom', () => {
  it('retient depuis la case', () => {
    const { onSave } = renderSheet()

    fireEvent.press(screen.getByTestId('selection-toggle-p1'))
    fireEvent.press(screen.getByText('Enregistrer'))

    expect(onSave).toHaveBeenCalledWith(['p1'])
    expect(screen.queryByTestId('player-sheet')).toBeNull()
  })

  it('ouvre l’aperçu depuis le nom, sans rien retenir', () => {
    const { onSave } = renderSheet()

    fireEvent.press(screen.getByTestId('selection-open-p1'))

    expect(screen.getByTestId('player-sheet')).toBeTruthy()
    // Et surtout : la composition n'a pas bougé sous le doigt.
    fireEvent.press(screen.getByText('Enregistrer'))
    expect(onSave).toHaveBeenCalledWith([])
  })

  it('n’y propose pas « Profil »', () => {
    // Partir d'ici abandonnerait la composition en cours : l'aperçu répond à
    // « qui est-ce ? » et se referme là où il s'est ouvert.
    renderSheet()

    fireEvent.press(screen.getByTestId('selection-open-p1'))

    expect(screen.queryByTestId('player-sheet-profile')).toBeNull()
    expect(screen.getByText('Fermer')).toBeTruthy()
  })

  it('décoche aussi depuis la case', () => {
    const { onSave } = renderSheet({ initialSelection: ['p1'] })

    fireEvent.press(screen.getByTestId('selection-toggle-p1'))
    fireEvent.press(screen.getByText('Enregistrer'))

    expect(onSave).toHaveBeenCalledWith([])
  })
})

// ---------------------------------------------------------------------------
// #816 — un joueur qui a répondu « Non » reste sélectionnable (il a pu dire oui
// par un autre canal), mais le capitaine le voit, et peut le confirmer.
// ---------------------------------------------------------------------------
describe('Feuille de sélection — un joueur qui a répondu « Non » (#816)', () => {
  const availability: Record<string, AvailabilityStatus> = { p2: 'unavailable' }
  type AlertButtons = Parameters<typeof Alert.alert>[2]

  /** Answers the question with the button carrying `label`. */
  function answerWith(label: string) {
    return jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons?: AlertButtons) => {
      buttons?.find((b) => b.text === label)?.onPress?.()
    })
  }

  afterEach(() => jest.restoreAllMocks())

  it('demande si la présence a été confirmée, et retient le joueur dans les deux cas', () => {
    const alert = answerWith('Laisser « Non »')
    const { onSave, onConfirmPresence } = renderSheet({ availability, mayConfirmPresence: () => true })

    fireEvent.press(screen.getByTestId('selection-toggle-p2'))

    expect(alert).toHaveBeenCalledWith(
      'David Schmitt a répondu « Non »', expect.any(String), expect.any(Array), expect.any(Object),
    )
    expect(screen.getByTestId('selection-declined')).toBeTruthy()
    fireEvent.press(screen.getByText('Enregistrer'))
    expect(onSave).toHaveBeenCalledWith(['p2'])
    expect(onConfirmPresence).not.toHaveBeenCalled()
  })

  it('passe la réponse à « Oui » à l’enregistrement une fois la présence confirmée', () => {
    answerWith('Présence confirmée')
    const { onSave, onConfirmPresence } = renderSheet({ availability, mayConfirmPresence: () => true })

    fireEvent.press(screen.getByTestId('selection-toggle-p2'))

    expect(screen.queryByTestId('selection-declined')).toBeNull()
    fireEvent.press(screen.getByText('Enregistrer'))
    expect(onConfirmPresence).toHaveBeenCalledWith(['p2'])
    expect(onSave).toHaveBeenCalledWith(['p2'])
  })

  it('offre la confirmation plus tard, depuis l’avertissement', () => {
    const { onConfirmPresence } = renderSheet({
      availability, mayConfirmPresence: () => true, initialSelection: ['p2'],
    })

    fireEvent.press(screen.getByTestId('selection-confirm-p2'))

    expect(screen.queryByTestId('selection-declined')).toBeNull()
    fireEvent.press(screen.getByText('Enregistrer'))
    expect(onConfirmPresence).toHaveBeenCalledWith(['p2'])
  })

  it('avertit sans rien demander à qui ne peut pas répondre pour le joueur', () => {
    const alert = jest.spyOn(Alert, 'alert')
    const { onSave } = renderSheet({ availability, mayConfirmPresence: () => false })

    fireEvent.press(screen.getByTestId('selection-toggle-p2'))

    expect(alert).not.toHaveBeenCalled()
    expect(screen.getByTestId('selection-declined')).toBeTruthy()
    expect(screen.queryByTestId('selection-confirm-p2')).toBeNull()
    fireEvent.press(screen.getByText('Enregistrer'))
    expect(onSave).toHaveBeenCalledWith(['p2'])
  })

  it('ne demande rien pour un « Peut-être »', () => {
    const alert = jest.spyOn(Alert, 'alert')
    renderSheet({ availability: { p2: 'maybe' }, mayConfirmPresence: () => true })

    fireEvent.press(screen.getByTestId('selection-toggle-p2'))

    expect(alert).not.toHaveBeenCalled()
    expect(screen.queryByTestId('selection-declined')).toBeNull()
  })
})
