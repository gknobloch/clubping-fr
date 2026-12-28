import { afterEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames, mockGameAvailabilities, mockGameSelections,
  mockUsers, mockCompetitions,
} from '@/mock/data'
import type { Game, GameSelection } from '@/types'
import { agrSheet, stubAgr } from '@/test/agrResultsFixture'
import { ETIVAL_1, RIXHEIM_1, sheet, stubDafunker, tour } from '@/test/ffttResultsFixture'

// #793 — entering a match's result from the match window.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { GameQuickView } = await import('./GameQuickView')

// team-1 plays g1-1 away, in September: played. Its captain is p2-player-2.
const GAME_ID = 'g1-1'
const TEAM_ID = 'team-1'
const CLUB = 'club-fftt-06680011'
const captain = { id: 'p2-player-2', role: 'player', isPlayer: true, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }
const clubAdmin = { id: 'admin', role: 'club_admin', isPlayer: false, clubId: CLUB }

type InitialData = NonNullable<Parameters<typeof DataProvider>[0]['initialData']>

function renderAs(user: Record<string, unknown>, games: Game[] = mockGames, gameSelections: GameSelection[] = mockGameSelections, over: Partial<InitialData> = {}) {
  authState.user = user
  return render(
    <MemoryRouter>
      <DataProvider initialData={{
        divisions: mockDivisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
        competitions: mockCompetitions, competitionGroups: [], federations: [],
        groups: mockGroups, teams: mockTeams, players: mockPlayers,
        playerSeasonCategories: mockPlayerSeasonCategories,
        playerSeasonLicences: mockPlayerSeasonLicences, memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
        playerPhasePoints: mockPlayerPhasePoints, matchDays: mockMatchDays,
        games, gameAvailabilities: mockGameAvailabilities,
        gameSelections, users: mockUsers, ...over,
      }}>
        <GameQuickView gameId={GAME_ID} teamId={TEAM_ID} onClose={() => {}} />
      </DataProvider>
    </MemoryRouter>,
  )
}

const withScore = mockGames.map((g) => (g.id === GAME_ID ? { ...g, homeScore: 4, awayScore: 10 } : g))
const dialog = () => screen.getByRole('dialog', { name: 'Résultat du match' })

// #801 — the score under the title, a dialog to enter it, and the total of a
// four-a-side division (14) holding the two halves together.
describe('GameResult (#793, #801)', () => {
  it('lets the captain enter the score, deducing the other half, then shows it', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home, away] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '4' } })
    fireEvent.blur(home)
    expect(away).toHaveValue('10')
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))

    expect(screen.queryByRole('dialog', { name: 'Résultat du match' })).toBeNull()
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    // An away win, from team-1's side.
    expect(screen.getAllByRole('img', { name: 'Victoire' }).length).toBeGreaterThan(0)
  })

  it('asks about a forfeit only when one side has nothing, then says it (#858)', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home, away] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '4' } })
    fireEvent.blur(home)
    expect(within(dialog()).queryByRole('checkbox')).toBeNull()
    fireEvent.change(away, { target: { value: '14' } })
    fireEvent.blur(away)
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: /^Forfait de / }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('F – 14')).toBeInTheDocument()
    expect(screen.getByText('Forfait')).toBeInTheDocument()
    // Reopened, it is still one; typed over, it no longer is.
    fireEvent.click(screen.getByRole('button', { name: /0 – 14, par forfait — modifier le résultat/ }))
    expect(within(dialog()).getByRole('checkbox')).toBeChecked()
    fireEvent.change(within(dialog()).getAllByRole('textbox')[1], { target: { value: '13' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('1 – 13')).toBeInTheDocument()
  })

  it('calls a penalty by its name, and keeps it as published (#858)', () => {
    renderAs(captain, mockGames.map((g) =>
      g.id === GAME_ID ? { ...g, homeScore: 0, awayScore: 14, forfeit: 'home' as const, penalty: true } : g))
    expect(screen.getByText('P – 14')).toBeInTheDocument()
    expect(screen.getByText('Pénalité')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /0 – 14, par pénalité — modifier le résultat/ }))
    expect(within(dialog()).getByRole('checkbox', { name: /^Pénalité de / })).toBeChecked()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('P – 14')).toBeInTheDocument()
  })

  it('saves straight from a field by deducing from the side typed last', () => {
    renderAs(clubAdmin, withScore)
    fireEvent.click(screen.getByRole('button', { name: /modifier le résultat/ }))
    const fields = within(dialog()).getAllByRole('textbox')
    expect(fields[0]).toHaveValue('4')
    fireEvent.change(fields[1], { target: { value: '7' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('7 – 7')).toBeInTheDocument()
    expect(screen.getAllByRole('img', { name: 'Match nul' }).length).toBeGreaterThan(0)
  })

  it('refuses a score the total cannot hold', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '15' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('14 parties')
  })

  it('lets a club admin clear it', () => {
    renderAs(clubAdmin, withScore)
    fireEvent.click(screen.getByRole('button', { name: /modifier le résultat/ }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Effacer le résultat' }))
    expect(screen.queryByText('4 – 10')).toBeNull()
    expect(screen.getByRole('button', { name: 'Saisir le résultat' })).toBeInTheDocument()
  })

  it('keeps letters out of a field', () => {
    renderAs(captain)
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    const [home] = within(dialog()).getAllByRole('textbox')
    fireEvent.change(home, { target: { value: '7a' } })
    expect(home).toHaveValue('7')
  })

  it('shows a team-mate the score, and no way to change it', () => {
    renderAs(mate, withScore)
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /modifier le résultat/ })).toBeNull()
  })

  it('lets nobody change an imported one, and tells the captain why (#866)', () => {
    renderAs(captain, withScore.map((g) => (g.id === GAME_ID ? { ...g, scoreImported: true } : g)))
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /modifier le résultat/ })).toBeNull()
    expect(screen.getByText(/Résultat officiel importé/)).toBeInTheDocument()
  })

  it('tells a team-mate the result is to come, once the match is played', () => {
    renderAs(mate)
    expect(screen.getByText('Résultat à venir')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Saisir le résultat' })).toBeNull()
  })
})

// #804 — the score the FFTT publishes, fetched into the same dialog: it fills
// the fields, and saving is still the member's.
describe('GameScoreDialog — « Récupérer depuis la FFTT » (#804)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Récupérer depuis la FFTT' }))
  }

  it('fills both fields with the published score, and saves only when asked', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['4', '10'])])
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent('Score publié par la FFTT : 4 – 10')
    const [home, away] = within(dialog()).getAllByRole('textbox')
    expect(home).toHaveValue('4')
    expect(away).toHaveValue('10')
    expect(screen.queryByText('4 – 10', { selector: 'span' })).toBeNull()

    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    // Saved as published: locked (#866).
    expect(screen.queryByRole('button', { name: /modifier le résultat/ })).toBeNull()
  })

  it('warns when it contradicts the score typed by hand (#866)', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['5', '9'])])
    renderAs(captain, withScore)
    fireEvent.click(screen.getByRole('button', { name: /modifier le résultat/ }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Récupérer depuis la FFTT' }))
    expect(await within(dialog()).findByRole('alert'))
      .toHaveTextContent('Attention : le résultat saisi à la main est 4 – 10, la FFTT publie 5 – 9.')
  })

  it('says when the FFTT has not published it yet', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1)])
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent("La FFTT n'a pas encore publié ce résultat.")
    expect(within(dialog()).getAllByRole('textbox')[0]).toHaveValue('')
  })

  it('takes a published score short of the division’s total as it is', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['7', '6'])])
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent('7 – 6')
    const fields = within(dialog()).getAllByRole('textbox')
    // Passing through a field does not make it add up.
    fireEvent.blur(fields[0])
    expect(fields.map((f) => (f as HTMLInputElement).value)).toEqual(['7', '6'])
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
    expect(screen.queryByRole('dialog', { name: 'Résultat du match' })).toBeNull()
  })

  it('says when the FFTT does not answer', async () => {
    stubDafunker(null)
    renderAs(captain)
    open()
    expect(await within(dialog()).findByRole('status')).toHaveTextContent('La FFTT ne répond pas')
  })
})

// The match sheet comes with the score: the same « Enregistrer » fills an
// empty line-up and puts a wrong one right. g1-1's line-up, for team-1:
// Szulc, Canaque, Colle, Lach.
describe('GameScoreDialog — the line-up with the score', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const PLAYED = tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['4', '10'])
  const sheetOf = (players: string[]) => sheet(
    { team: 'RIXHEIM PPA 1', score: 10, players },
    { team: 'ETIVAL 1', score: 4, players: ['A Un', 'B Deux', 'C Trois', 'D Quatre'] },
  )
  const WHOLE = sheetOf(['CANAQUE Gregory', 'COLLE Quentin', 'LOTZ Enzo', 'LACH Stephane'])
  const PARTIAL = sheetOf(['CANAQUE Gregory', 'COLLE Quentin', 'LOTZ Enzo', 'INCONNU Paul'])
  const noLineup = mockGameSelections.filter((s) => s.gameId !== GAME_ID)

  const fetchScore = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Saisir le résultat' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Récupérer depuis la FFTT' }))
    await within(dialog()).findByRole('status')
  }
  const save = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))
  const selected = () => screen.queryAllByLabelText('Sélectionné')
  const row = (name: RegExp) => screen.getAllByText(name)[0].closest('li')!

  it('fills an empty line-up, on « Enregistrer » only', async () => {
    stubDafunker([PLAYED], WHOLE)
    renderAs(captain, mockGames, noLineup)
    await fetchScore()
    expect(within(dialog()).getByText("Composition remplie d'après la feuille.")).toBeInTheDocument()
    expect(within(dialog()).getByRole('list', { name: 'Joueurs de la feuille' })).toHaveTextContent('Enzo Lotz')
    expect(within(dialog()).queryByRole('alert')).toBeNull()
    expect(selected()).toHaveLength(0)
    save()
    expect(selected()).toHaveLength(4)
  })

  it('warns of a wrong one, and puts it right', async () => {
    stubDafunker([PLAYED], WHOLE)
    renderAs(captain)
    await fetchScore()
    const alert = within(dialog()).getByRole('alert')
    expect(alert).toHaveTextContent('Attention : la composition saisie à la main diffère de la feuille de match.')
    expect(alert).toHaveTextContent('A joué sans y être : Enzo Lotz.')
    expect(alert).toHaveTextContent('Y figure sans avoir joué : Joris Szulc.')
    expect(within(alert).getByRole('checkbox')).toBeChecked()
    save()
    expect(selected()).toHaveLength(4)
    expect(within(row(/Lotz/)).getByLabelText('Sélectionné')).toBeInTheDocument()
    expect(within(row(/Szulc/)).queryByLabelText('Sélectionné')).toBeNull()
  })

  it('keeps it when the box is unticked', async () => {
    stubDafunker([PLAYED], WHOLE)
    renderAs(captain)
    await fetchScore()
    fireEvent.click(within(dialog()).getByRole('checkbox'))
    save()
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    expect(within(row(/Szulc/)).getByLabelText('Sélectionné')).toBeInTheDocument()
  })

  it('does not tick the box for a sheet with a name nobody answers to', async () => {
    stubDafunker([PLAYED], PARTIAL)
    renderAs(captain)
    await fetchScore()
    expect(within(dialog()).getByText('INCONNU Paul').closest('li')).toHaveTextContent('Non reconnu au club')
    expect(within(dialog()).getByRole('checkbox')).not.toBeChecked()
  })
})

// #869 — the published result one press from the match's header, and with it
// whoever played without being in a team.
describe('GameResult — « Récupérer depuis… » in the header', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const PLAYED = tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['4', '10'])
  // Rixheim visits, and drew the A side.
  const SHEET = sheet(
    { team: 'RIXHEIM PPA 1', score: 10, players: ['CANAQUE Gregory', 'COLLE Quentin', 'LOTZ Enzo', 'LACH Stephane'] },
    { team: 'ETIVAL 1', score: 4, players: ['A Un', 'B Deux', 'C Trois', 'D Quatre'] },
  )
  const header = (name = 'Récupérer depuis la FFTT') => screen.queryByRole('button', { name })
  const save = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }))

  it('opens the dialog already reading, then leaves once both are imported', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(captain)
    fireEvent.click(header()!)
    expect(await within(dialog()).findByText(/Score publié par la FFTT : 4 – 10/)).toBeInTheDocument()
    save()
    expect(screen.getByText('4 – 10')).toBeInTheDocument()
    expect(header()).toBeNull()
    expect(screen.queryByRole('button', { name: /modifier le résultat/ })).toBeNull()
  })

  it('stays for the line-up under an imported score, which nobody types over', async () => {
    stubDafunker([PLAYED], SHEET)
    renderAs(captain, withScore.map((g) => (g.id === GAME_ID ? { ...g, scoreImported: true } : g)))
    expect(screen.queryByRole('button', { name: /modifier le résultat/ })).toBeNull()
    fireEvent.click(header()!)
    await within(dialog()).findByText(/Score publié/)
    for (const field of within(dialog()).getAllByRole('textbox')) expect(field).toHaveAttribute('readonly')
    expect(within(dialog()).queryByRole('button', { name: 'Effacer le résultat' })).toBeNull()
    save()
    expect(header()).toBeNull()
  })

  it('is not offered to a team-mate', () => {
    renderAs(mate)
    expect(header()).toBeNull()
  })

  it('gives each player a row — squad, or in no team and offered to it, unticked', async () => {
    stubDafunker([PLAYED], SHEET)
    const lotz = mockPlayers.find((p) => p.lastName === 'Lotz' && p.firstName === 'Enzo')!
    const teams = mockTeams.map((t) => ({ ...t, playerIds: t.playerIds.filter((id) => id !== lotz.id) }))
    renderAs(captain, mockGames, mockGameSelections, { teams })
    fireEvent.click(header()!)
    const box = await within(dialog()).findByRole('checkbox', { name: "Enzo Lotz : Ajouter à l'équipe 1" })
    expect(box).not.toBeChecked()
    expect(within(dialog()).getAllByRole('checkbox', { name: /Ajouter à l'équipe/ })).toHaveLength(1)
    expect(within(dialog()).getAllByText('Équipe 1').length).toBeGreaterThan(0)
    fireEvent.click(box)
    save()
    // In the squad, he has a line of availabilities of his own.
    expect(screen.getAllByText(/Lotz/).length).toBeGreaterThan(0)
  })

  it('reads the AGR’s sheet through our relay, a player found by his AGR licence (#848)', async () => {
    const fetchMock = stubAgr([{ round: 1, rencontre: '961-968', home: 'Etival 1', away: 'Rixheim ppa 1', score: [4, 10] }], {
      '961-968': agrSheet(
        { team: 'RIXHEIM PPA 1', players: [['COLLE QUENTIN', '900002'], ['CANAQUE GREGORY', ''], ['LOTS ENZO', '900004'], ['LACH STEPHANE', '900003']] },
        { team: 'ETIVAL 1', players: [['UN ALAIN', '900101'], ['DEUX BRUNO', '900102']] },
      ),
    })
    renderAs(captain, mockGames, mockGameSelections, {
      divisions: mockDivisions.map((d) => (d.id === '198609' ? { ...d, competitionId: 'c-agr', organizationId: 'agr-68' } : d)),
      competitions: [...mockCompetitions, { id: 'c-agr', displayName: 'Championnat AGR', categories: [], federationId: 'agr', sortOrder: 9, isArchived: false }],
      players: mockPlayers.map((p) => (p.id === 'p2-player-4' ? { ...p, licences: [{ federationId: 'agr', number: '900004' }] } : p)),
    })
    fireEvent.click(header("Récupérer depuis l'AGR")!)
    const alert = await within(dialog()).findByRole('alert')
    expect(alert).toHaveTextContent('A joué sans y être : Enzo Lotz.')
    expect(alert).toHaveTextContent('Y figure sans avoir joué : Joris Szulc.')
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('/api/agr-'))).toBe(true)
  })
})
