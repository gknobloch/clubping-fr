import { Linking, Share } from 'react-native'
import { fireEvent, screen, waitFor } from '@testing-library/react-native'
import * as Clipboard from 'expo-clipboard'
import { render } from '@/__tests__/support/render'
import type { Club, Division, Game, Group, MatchDay, Team } from '@shared/types'
import { ShareRoundSheet } from '@/components/ShareRoundSheet'

// ---------------------------------------------------------------------------
// « Partager la journée » (#783): the text, the link, the flyer.
//
// The flyer's snapshot is react-native-svg's native `toDataURL`, which jest
// cannot run, and the file share is a native module: both are stood in for,
// and what is pinned is what the sheet does with them.
// ---------------------------------------------------------------------------

const mockSharePng = jest.fn()
jest.mock('@/utils/imageShare', () => ({ sharePng: (...args: unknown[]) => mockSharePng(...args) }))
jest.mock('@/components/RoundFlyer', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react')
  return {
    RoundFlyer: forwardRef(function RoundFlyer(_props: unknown, ref: unknown) {
      useImperativeHandle(ref, () => ({ toPng: async () => 'BASE64' }))
      return null
    }),
  }
})

const team = (id: string, clubId: string, number: number, extra: Partial<Team> = {}): Team => ({
  id, clubId, number, phaseId: 'p1', divisionId: '', groupId: 'g1', gameLocationId: '',
  defaultDay: 'Samedi', defaultTime: '16h', captainId: '', playerIds: [], isArchived: false, ...extra,
})

const mockData = {
  clubs: [
    { id: 'c1', displayName: 'PPA Rixheim' },
    { id: 'c2', displayName: 'Kembs TT' },
  ] as Club[],
  teams: [team('t1', 'c1', 1), team('k2', 'c2', 2)],
  divisions: [{ id: 'd1', phaseId: 'p1', displayName: 'GE 5' }] as Division[],
  groups: [{ id: 'g1', divisionId: 'd1', number: 1, teamIds: [], isArchived: false }] as Group[],
  matchDays: [
    { id: 'md1', groupId: 'g1', number: 1, date: '2026-11-21' },
    { id: 'md2', groupId: 'g1', number: 2, date: '2026-12-05' },
  ] as MatchDay[],
  games: [
    { id: 'a', matchDayId: 'md1', homeTeamId: 't1', awayTeamId: 'k2', time: '19:30' },
    { id: 'b', matchDayId: 'md2', homeTeamId: 'k2', awayTeamId: 't1', time: '20h' },
  ] as Game[],
}
jest.mock('@/contexts/DataContext', () => ({ useAppData: () => mockData }))

const onClose = jest.fn()
function open(initialNumber = 1) {
  render(<ShareRoundSheet clubId="c1" phaseId="p1" numbers={[1, 2]} initialNumber={initialNumber} onClose={onClose} />)
}

beforeEach(() => {
  onClose.mockClear()
  mockSharePng.mockReset()
})

it('montre les matchs du club sur la journée, sans le lien', () => {
  open()
  expect(screen.getByTestId('share-round-message').props.children).toBe(
    'PPA Rixheim · Journée 1\n• GE 5 : PPA Rixheim 1 – Kembs TT 2 — Samedi 21 novembre à 19h30 (domicile)',
  )
})

it('passe d’une journée à l’autre', () => {
  open()
  fireEvent.press(screen.getByTestId('icon-chevron-forward'))
  expect(screen.getByTestId('share-round-message').props.children).toMatch(/Journée 2\n• GE 5 : Kembs TT 2 – PPA Rixheim 1/)
})

it('envoie le texte et son lien à WhatsApp', () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  open()
  fireEvent.press(screen.getByTestId('share-round-whatsapp'))
  const text = decodeURIComponent(String(openURL.mock.calls[0][0]).replace('https://wa.me/?text=', ''))
  expect(text).toMatch(/^PPA Rixheim · Journée 1\n• /)
  expect(text.endsWith('https://clubping.fr/journees?phase=p1&journee=1')).toBe(true)
  expect(onClose).toHaveBeenCalled()
})

it('copie le texte, ou le lien seul', async () => {
  open()
  fireEvent.press(screen.getByTestId('share-round-copy-text'))
  await screen.findByText('Texte copié')
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(expect.stringMatching(/^PPA Rixheim · Journée 1\n/))

  fireEvent.press(screen.getByTestId('share-round-copy-link'))
  await screen.findByText('Lien copié')
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('https://clubping.fr/journees?phase=p1&journee=1')
})

it('partage l’affiche en image, puis se ferme', async () => {
  mockSharePng.mockResolvedValue('shared')
  open()
  fireEvent.press(screen.getByTestId('share-round-flyer-share'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(mockSharePng).toHaveBeenCalledWith('BASE64', 'journee-1.png', 'Journée 1')
})

it('dit de mettre l’app à jour sur un binaire sans le module de partage', async () => {
  mockSharePng.mockResolvedValue('unavailable')
  open()
  fireEvent.press(screen.getByTestId('share-round-flyer-share'))
  await screen.findByText('Mettez l’app à jour pour partager l’affiche.')
  expect(onClose).not.toHaveBeenCalled()
})

it('partage le texte vers les autres applications', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction })
  open()
  fireEvent.press(screen.getByTestId('share-round-native'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(share.mock.calls[0][0]).toEqual({ message: expect.stringMatching(/^PPA Rixheim · Journée 1\n/) })
})

it('replie un long texte, et le déplie à la demande', () => {
  const extra = [
    { ...mockData.teams[0], id: 't2', number: 2 },
    { ...mockData.teams[0], id: 't3', number: 3 },
  ]
  const games = [
    { id: 'c', matchDayId: 'md1', homeTeamId: 't2', awayTeamId: 'k2' },
    { id: 'd', matchDayId: 'md1', homeTeamId: 'k2', awayTeamId: 't3' },
  ] as Game[]
  mockData.teams.push(...extra)
  mockData.games.push(...games)
  try {
    open()
    expect(screen.getByTestId('share-round-message').props.numberOfLines).toBe(6)
    fireEvent.press(screen.getByTestId('share-round-expand'))
    expect(screen.getByTestId('share-round-message').props.numberOfLines).toBeUndefined()
    expect(screen.getByText('Réduire')).toBeTruthy()
  } finally {
    mockData.teams.splice(-extra.length)
    mockData.games.splice(-games.length)
  }
})

it('ne propose rien à déplier quand le texte tient', () => {
  open()
  expect(screen.queryByTestId('share-round-expand')).toBeNull()
})

// #793 — once a score is in, the journée is shared as its results.
describe('les résultats', () => {
  const games = mockData.games
  afterEach(() => { mockData.games = games })

  it('n’offre pas le choix tant qu’aucun score n’est saisi', () => {
    open()
    expect(screen.queryByTestId('share-round-kind-resultats')).toBeNull()
  })

  it('s’ouvre sur les résultats, et revient au programme sur demande', async () => {
    mockData.games = [{ ...games[0], homeScore: 8, awayScore: 6 }, games[1]]
    mockSharePng.mockResolvedValue('shared')
    open()
    expect(screen.getByTestId('share-round-message').props.children).toBe(
      'PPA Rixheim · Résultats de la journée 1\n• GE 5 : PPA Rixheim 1 8 – 6 Kembs TT 2 (victoire)',
    )
    fireEvent.press(screen.getByTestId('share-round-flyer-share'))
    await waitFor(() => expect(mockSharePng).toHaveBeenCalledWith('BASE64', 'resultats-journee-1.png', 'Résultats journée 1'))

    fireEvent.press(screen.getByTestId('share-round-kind-programme'))
    expect(screen.getByTestId('share-round-message').props.children).toMatch(/^PPA Rixheim · Journée 1\n/)
  })
})
