import { fireEvent, screen, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { render } from '@/__tests__/support/render'
import type { PlayerImportWrites } from '@shared/lib/ffttPlayers'
import type { Club, Federation, Phase, Player, Season, User } from '@shared/types'
import { AGR_PLAYER_LIST } from '@shared/lib/__fixtures__/agrPlayerList'
import { agrPage } from '@shared/lib/__fixtures__/agrDirectory'
import ImportPlayersScreen from '@/app/(tabs)/joueurs/import'

// ---------------------------------------------------------------------------
// La liste des joueurs AGR, dans l'app (#681)
//
// Le web lit le PDF dans le navigateur (#648) ; l'app ne le peut pas — Hermes
// ne fait pas tourner pdf.js —, donc le fichier choisi part à l'API, qui
// rend ses lignes. Ici : que l'écran les passe au même analyseur et à la même
// revue, avec la fédération — licence AGR, classement sur la phase AGR —, et
// qu'il refuse la liste d'un autre club.
// ---------------------------------------------------------------------------
const applyPlayerImport = jest.fn<Promise<void>, [PlayerImportWrites]>(async () => {})
const landser: Club = {
  id: 'landser', affiliationNumber: '', displayName: 'Landser ASL', isArchived: false, addresses: [], channels: [],
  affiliations: [{ federationId: 'agr', affiliationNumber: '680036' }],
}
const admin = { id: 'lou', firstName: 'Lou', lastName: 'Admin', role: 'club_admin', clubId: 'landser', isPlayer: false } as User
const lucas = {
  id: 'lucas', firstName: 'Lucas', lastName: 'Martin', licenseNumber: '', phone: '', status: 'active', clubId: 'landser',
  licences: [{ federationId: 'agr', number: '1251100' }],
} as Player
const mockData = {
  clubs: [landser],
  phases: [{ id: 'phase-agr-27-1', seasonId: '27', name: 'Phase 1', displayName: '2026/2027 Phase 1', status: 'active', federationId: 'agr' }] as Phase[],
  seasons: [{ id: '27', displayName: '2026/2027', status: 'active' }] as Season[],
  federations: [{ id: 'agr', shortName: 'AGR', displayName: 'AGR', isImported: false }] as Federation[],
  players: [lucas],
  users: [{ ...lucas, role: 'player', isPlayer: true }] as User[],
  playerPhasePoints: [] as never[],
  playerSeasonCategories: [] as never[],
  applyPlayerImport,
  setClubSeasonLicences: jest.fn(async () => {}),
}
jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: admin }) }))
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }), useLocalSearchParams: () => ({ federation: 'agr' }) }))
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///liste.pdf', name: 'liste.pdf', mimeType: 'application/pdf' }] })),
}))
const mockRead = jest.fn()
jest.mock('@/utils/api', () => ({ readPdfLines: (...a: unknown[]) => mockRead(...a) }))

// The AGR's site (#857), read by the phone: silent unless a test makes it answer.
const mockSite = jest.fn<Promise<string | null>, [{ page: string }, string]>()
jest.mock('@shared/lib/agrDirectory', () => ({
  ...jest.requireActual('@shared/lib/agrDirectory'),
  fetchAgrDirectoryDirect: (ref: { page: string }, site: string) => mockSite(ref, site),
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockSite.mockResolvedValue(null)
  jest.spyOn(Alert, 'alert').mockImplementation(() => {})
})

describe('The AGR’s site (#857)', () => {
  it('opens on the club’s list, without a file', async () => {
    mockSite.mockImplementation(async (ref) => agrPage(ref))
    render(<ImportPlayersScreen />)
    expect(await screen.findByText(/licenciés à revoir/)).toBeTruthy()
    expect(mockSite.mock.calls.map(([ref]) => ref)).toEqual([{ page: 'clubs' }, { page: 'players', club: '680036' }])
    expect(screen.queryByTestId('import-pick-pdf')).toBeNull()
  })

  it('leaves the PDF and another try when it does not answer', async () => {
    render(<ImportPlayersScreen />)
    expect(await screen.findByTestId('import-pick-message')).toHaveTextContent(/Le site de l’AGR ne répond pas/)
    expect(screen.getByTestId('import-pick-pdf')).toBeTruthy()
    mockSite.mockImplementation(async (ref) => agrPage(ref))
    fireEvent.press(screen.getByTestId('import-read-site'))
    expect(await screen.findByText(/licenciés à revoir/)).toBeTruthy()
  })
})

describe('Import of an AGR list (#681)', () => {
  it('reads the picked PDF through the API and reviews it with the federation', async () => {
    mockRead.mockResolvedValue({ ok: true, lines: AGR_PLAYER_LIST })
    render(<ImportPlayersScreen />)
    expect(await screen.findByText(/Classement sur 2026\/2027 Phase 1/)).toBeTruthy()
    fireEvent.press(await screen.findByTestId('import-pick-pdf'))
    await waitFor(() => expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ uri: 'file:///liste.pdf' })))
    // No FFTT look-up by licence on a PDF list.
    expect(await screen.findByText(/Landser ASL · n° 680036/)).toBeTruthy()
    expect(screen.queryByTestId('import-licence-input')).toBeNull()
    expect(screen.getByText(/Classement enregistré sur 2026\/2027 Phase 1/)).toBeTruthy()

    fireEvent.press(screen.getByTestId('import-apply'))
    const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2] as Array<{ text: string; onPress?: () => void }>
    buttons.find((b) => b.text === 'Importer')!.onPress!()
    await waitFor(() => expect(applyPlayerImport).toHaveBeenCalled())
    const writes = applyPlayerImport.mock.calls[0][0]
    // Five new licensees, each with their AGR licence; Lucas, found on his, gains a classement.
    expect(writes.creates).toHaveLength(5)
    expect(writes.creates.every((c) => c.licences?.[0]?.federationId === 'agr' && !c.licenseNumber)).toBe(true)
    expect(writes.points.every((p) => p.phaseId === 'phase-agr-27-1')).toBe(true)
    expect(writes.points.some((p) => p.playerId === 'lucas')).toBe(true)
  })

  it('refuses another club’s list, and says so under the button', async () => {
    mockRead.mockResolvedValue({ ok: true, lines: AGR_PLAYER_LIST.map((l) => (l === '( 680036 )' ? '( 680021 )' : l)) })
    render(<ImportPlayersScreen />)
    fireEvent.press(await screen.findByTestId('import-pick-pdf'))
    await waitFor(() => expect(screen.getByTestId('import-pick-message')).toHaveTextContent(/Cette liste est celle de LANDSER ASL \(n° 680021\)/))
  })

  it('shows what the API could not read', async () => {
    mockRead.mockResolvedValue({ ok: false, message: 'Impossible de lire ce fichier.' })
    render(<ImportPlayersScreen />)
    fireEvent.press(await screen.findByTestId('import-pick-pdf'))
    await waitFor(() => expect(screen.getByTestId('import-pick-message')).toHaveTextContent('Impossible de lire ce fichier.'))
  })
})

// #731, #852 — Nicolas Bernard already plays the FFTT at Rixheim: the AGR list
// adds a Landser profile to that person instead of a second one, unless told
// they are two.
describe('A licensee of another club (#731)', () => {
  const rixheim = { id: 'rixheim', affiliationNumber: '06680011', displayName: 'Rixheim PPA', isArchived: false, addresses: [], channels: [] } as Club
  const nicolas = {
    id: 'nicolas-rix', personId: 'person-nicolas', firstName: 'Nicolas', lastName: 'Bernard', licenseNumber: '6810001',
    phone: '', status: 'active', clubId: 'rixheim', email: 'nicolas@example.fr', role: 'player', isPlayer: true,
  } as User
  const saved = { clubs: mockData.clubs, users: mockData.users }
  beforeEach(() => {
    mockData.clubs = [landser, rixheim]
    mockData.users = [...saved.users, nicolas]
  })
  afterEach(() => Object.assign(mockData, saved))

  it('writes a profile on the person, unless told they are two', async () => {
    mockRead.mockResolvedValue({ ok: true, lines: AGR_PLAYER_LIST })
    render(<ImportPlayersScreen />)
    fireEvent.press(await screen.findByTestId('import-pick-pdf'))
    expect(await screen.findByText(/Joue aussi à Rixheim PPA : un profil ici, pour la même personne/)).toBeTruthy()
    fireEvent.press(screen.getByText('Ce n’est pas la même personne'))
    expect(screen.getByText(/Nicolas Bernard joue déjà à Rixheim PPA/)).toBeTruthy()
    fireEvent.press(screen.getByTestId('import-link-351100'))

    fireEvent.press(screen.getByTestId('import-apply'))
    const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2] as Array<{ text: string; onPress?: () => void }>
    buttons.find((b) => b.text === 'Importer')!.onPress!()
    await waitFor(() => expect(applyPlayerImport).toHaveBeenCalled())
    const writes = applyPlayerImport.mock.calls[0][0]
    expect(writes.profiles).toEqual([expect.objectContaining({
      sourceId: 'nicolas-rix', clubId: 'landser', licences: [{ federationId: 'agr', number: '351100' }],
    })])
    expect(writes.creates).toHaveLength(4)
    expect(writes.points.some((p) => p.playerId === writes.profiles[0].id)).toBe(true)
  })
})

// #771 — the web's « Tout rattacher » (#765): after the club's FFTT import, the
// AGR list names members the club already holds, under no AGR licence. One
// press answers every such question; each card can still be undone.
describe('The club’s namesakes, all at once (#771)', () => {
  const member = (id: string, firstName: string, lastName: string, licenseNumber: string) => ({
    id, personId: `person-${id}`, firstName, lastName, licenseNumber, phone: '', status: 'active',
    clubId: 'landser', role: 'player', isPlayer: true,
  } as User)
  // Nicolas holds an FFTT licence, Joris none: neither has an AGR one.
  const nicolas = member('nicolas', 'Nicolas', 'Bernard', '6810001')
  const joris = member('joris', 'Joris', 'Simon', '')
  const saved = { users: mockData.users }
  beforeEach(() => { mockData.users = [...saved.users, nicolas, joris] })
  afterEach(() => Object.assign(mockData, saved))

  it('says « sans licence AGR », not « sans numéro de licence »', async () => {
    mockRead.mockResolvedValue({ ok: true, lines: AGR_PLAYER_LIST })
    render(<ImportPlayersScreen />)
    fireEvent.press(await screen.findByTestId('import-pick-pdf'))
    expect(await screen.findByText(/Nicolas Bernard figure déjà dans le club sans licence AGR\./)).toBeTruthy()
  })

  it('links every namesake in one press, and each can still be undone', async () => {
    mockRead.mockResolvedValue({ ok: true, lines: AGR_PLAYER_LIST })
    render(<ImportPlayersScreen />)
    fireEvent.press(await screen.findByTestId('import-pick-pdf'))
    expect(await screen.findByTestId('import-namesakes')).toHaveTextContent(/2 licenciés de cette liste portent le nom d’un membre du club/)

    fireEvent.press(screen.getByTestId('import-link-all'))
    // Nothing left to ask: the banner goes, and the card under the finger is
    // still Nicolas's, now linked.
    expect(screen.queryByTestId('import-namesakes')).toBeNull()
    expect(screen.getByTestId('import-card-351100')).toBeTruthy()
    expect(screen.getByText('Rattaché à un membre du club.')).toBeTruthy()
    expect(screen.getByTestId('import-field-351100-licenseNumber')).toBeChecked()

    fireEvent.press(screen.getByTestId('import-unlink-351100'))
    expect(screen.getByTestId('import-link-351100')).toBeTruthy()

    fireEvent.press(screen.getByTestId('import-apply'))
    const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2] as Array<{ text: string; onPress?: () => void }>
    buttons.find((b) => b.text === 'Importer')!.onPress!()
    await waitFor(() => expect(applyPlayerImport).toHaveBeenCalled())
    const writes = applyPlayerImport.mock.calls[0][0]
    // Joris stays linked and gains his AGR licence; Nicolas, unlinked, is created.
    expect(writes.updates).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'joris', patch: expect.objectContaining({ licences: [{ federationId: 'agr', number: '353200' }] }) }),
    ]))
    expect(writes.updates.some((u) => u.id === 'nicolas')).toBe(false)
    expect(writes.creates.map((c) => c.lastName)).toContain('Bernard')
    expect(writes.creates).toHaveLength(4)
  })

  it('offers nothing for a single namesake', async () => {
    mockData.users = [...saved.users, joris]
    mockRead.mockResolvedValue({ ok: true, lines: AGR_PLAYER_LIST })
    render(<ImportPlayersScreen />)
    fireEvent.press(await screen.findByTestId('import-pick-pdf'))
    expect(await screen.findByTestId('import-deck-count')).toBeTruthy()
    expect(screen.queryByTestId('import-namesakes')).toBeNull()
  })
})
