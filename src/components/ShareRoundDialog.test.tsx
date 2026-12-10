import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { DataProvider } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames, mockGameAvailabilities,
  mockGameSelections, mockUsers, mockCompetitions,
} from '@/mock/data'

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, token: null }),
}))
// happy-dom has no canvas: the flyer is drawn in the browser (and checked in
// roundShare.spec.ts as a layout); here it is a PNG that arrives.
vi.mock('@/components/roundFlyerCanvas', () => ({
  renderRoundFlyer: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}))

const { ShareRoundDialog } = await import('./ShareRoundDialog')

const testData = {
  divisions: mockDivisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
  competitions: mockCompetitions, competitionGroups: [], federations: [],
  groups: mockGroups, teams: mockTeams, players: mockPlayers,
  playerSeasonCategories: mockPlayerSeasonCategories,
  playerSeasonLicences: mockPlayerSeasonLicences, memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
  playerPhasePoints: mockPlayerPhasePoints, matchDays: mockMatchDays,
  games: mockGames, gameAvailabilities: mockGameAvailabilities,
  gameSelections: mockGameSelections, users: mockUsers,
}

const CLUB = 'club-fftt-06680011'
const PHASE = 'phase-26-1'

/** Rendered, with the flyer drawn — it arrives after the first paint. */
async function renderDialog(initialNumber = 1, onClose = () => {}) {
  const view = render(
    <DataProvider initialData={testData}>
      <ShareRoundDialog clubId={CLUB} phaseId={PHASE} numbers={[1, 2, 3]} initialNumber={initialNumber} onClose={onClose} />
    </DataProvider>,
  )
  await screen.findByTestId('share-round-flyer')
  return view
}

describe('ShareRoundDialog (#783)', () => {
  const writeText = vi.fn(async () => {})
  beforeEach(() => {
    writeText.mockClear()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:flyer'), revokeObjectURL: vi.fn() })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('previews the club’s matches of the journée, without the link', async () => {
    await renderDialog()
    const preview = screen.getByTestId('share-round-message').textContent ?? ''
    expect(preview).toMatch(/^PPA Rixheim · Journée 1/)
    expect(preview).toContain('• ')
    expect(preview).toContain('PPA Rixheim 1')
    expect(preview).not.toContain('http')
  })

  it('sends the text with its link to WhatsApp', async () => {
    await renderDialog()
    const href = screen.getByRole('link', { name: /Envoyer sur WhatsApp/ }).getAttribute('href') ?? ''
    expect(href.startsWith('https://wa.me/?text=')).toBe(true)
    const text = decodeURIComponent(href.slice('https://wa.me/?text='.length))
    expect(text).toMatch(/^PPA Rixheim · Journée 1\n• /)
    expect(text.endsWith(`/journees?phase=${PHASE}&journee=1`)).toBe(true)
  })

  it('copies the text, or the link alone', async () => {
    await renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Copier le texte' }))
    await screen.findByRole('button', { name: 'Texte copié' })
    expect(writeText).toHaveBeenLastCalledWith(expect.stringMatching(/^PPA Rixheim · Journée 1\n/))

    fireEvent.click(screen.getByRole('button', { name: 'Copier le lien' }))
    await screen.findByRole('button', { name: 'Lien copié' })
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/journees?phase=${PHASE}&journee=1`)
  })

  it('offers the flyer to save once it is drawn', async () => {
    await renderDialog()
    const save = await screen.findByTestId('share-round-download')
    expect(save).toHaveAttribute('download', 'journee-1.png')
    expect(screen.getByTestId('share-round-flyer')).toHaveAttribute('src', 'blob:flyer')
  })

  it('collapses a long text to a few lines, and unfolds it on demand', async () => {
    // happy-dom lays nothing out: the collapsed paragraph is told it overflows.
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400)
    const client = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100)
    try {
      await renderDialog()
      const preview = screen.getByTestId('share-round-message')
      expect(preview.className).toContain('line-clamp-6')

      fireEvent.click(screen.getByRole('button', { name: 'Voir tout le texte' }))
      expect(preview.className).not.toContain('line-clamp-6')

      fireEvent.click(screen.getByRole('button', { name: 'Réduire' }))
      expect(preview.className).toContain('line-clamp-6')
    } finally {
      scroll.mockRestore()
      client.mockRestore()
    }
  })

  it('offers no toggle when the text already fits', async () => {
    await renderDialog()
    expect(screen.queryByRole('button', { name: 'Voir tout le texte' })).toBeNull()
  })

  it('moves between journées', async () => {
    await renderDialog(1)
    fireEvent.click(screen.getByRole('button', { name: 'Journée suivante' }))
    expect(screen.getByTestId('share-round-message').textContent).toMatch(/^PPA Rixheim · Journée 2/)
    await screen.findByTestId('share-round-flyer')
  })

  it('says so for a journée without a match, and shares nothing but the link', async () => {
    render(
      <DataProvider initialData={testData}>
        <ShareRoundDialog clubId={CLUB} phaseId={PHASE} numbers={[99]} initialNumber={99} onClose={() => {}} />
      </DataProvider>,
    )
    expect(screen.getByTestId('share-round-empty')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Envoyer sur WhatsApp/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Copier le texte' })).toBeDisabled()
    await waitFor(() => expect(screen.queryByTestId('share-round-download')).toBeNull())
  })
})

// #793 — once a score is in, the journée is shared as its results.
describe('ShareRoundDialog — the results (#793)', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:flyer'), revokeObjectURL: vi.fn() })
  })
  afterEach(() => vi.unstubAllGlobals())

  async function renderWith(games: typeof mockGames) {
    render(
      <DataProvider initialData={{ ...testData, games }}>
        <ShareRoundDialog clubId={CLUB} phaseId={PHASE} numbers={[1, 2, 3]} initialNumber={1} onClose={() => {}} />
      </DataProvider>,
    )
    await screen.findByTestId('share-round-flyer')
  }

  it('offers no choice while no score is in', async () => {
    await renderWith(mockGames)
    expect(screen.queryByRole('button', { name: 'Résultats' })).toBeNull()
  })

  it('opens on the results, and goes back to the programme on request', async () => {
    // g1-1 is team-1's journée 1, away.
    await renderWith(mockGames.map((g) => (g.id === 'g1-1' ? { ...g, homeScore: 4, awayScore: 10 } : g)))
    expect(screen.getByRole('button', { name: 'Résultats' })).toHaveAttribute('aria-pressed', 'true')
    const preview = () => screen.getByTestId('share-round-message').textContent ?? ''
    expect(preview()).toMatch(/^PPA Rixheim · Résultats de la journée 1/)
    expect(preview()).toContain('4 – 10 PPA Rixheim 1 (victoire)')
    expect(screen.getByTestId('share-round-download')).toHaveAttribute('download', 'resultats-journee-1.png')

    fireEvent.click(screen.getByRole('button', { name: 'Programme' }))
    expect(preview()).toMatch(/^PPA Rixheim · Journée 1/)
    await waitFor(() => expect(screen.getByTestId('share-round-download')).toHaveAttribute('download', 'journee-1.png'))
  })
})
