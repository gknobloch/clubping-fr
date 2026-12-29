import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider, useAppData } from '@/contexts/DataContext'
import {
  mockDivisions, mockClubs, mockSeasons, mockPhases, mockGroups, mockTeams,
  mockPlayers, mockPlayerPhasePoints, mockPlayerSeasonCategories, mockPlayerSeasonLicences, mockMatchDays, mockGames,
  mockGameAvailabilities, mockGameSelections, mockUsers, mockCompetitions,
} from '@/mock/data'
import type { Game } from '@/types'
import { ETIVAL_1, RCS_2, RIXHEIM_1, ROSENAU_1, sheet, stubDafunker, tour } from '@/test/ffttResultsFixture'
import { agrSheet, stubAgr } from '@/test/agrResultsFixture'

// #804 — « Résultats FFTT » on Journées: every published result, reviewed
// before anything is written, beside the scores typed by hand.
const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))
vi.mock('@/contexts/AuthContext', () => ({
  DEV_LOGIN: true,
  useAuth: () => ({ user: authState.user }),
}))

const { ImportPoolResultsModal } = await import('./ImportPoolResultsModal')

const CLUB = 'club-fftt-06680011'
const clubAdmin = { id: 'admin', role: 'club_admin', isPlayer: false, clubId: CLUB }
const mate = { id: 'p2-player-3', role: 'player', isPlayer: true, clubId: CLUB }

// g1-1: no score yet. g1-2: typed 8-6, the FFTT says 9-5. g1-3: already 7-7.
const fixtureGames: Game[] = mockGames.map((g) =>
  g.id === 'g1-2' ? { ...g, homeScore: 8, awayScore: 6 }
    : g.id === 'g1-3' ? { ...g, homeScore: 7, awayScore: 7 }
      : g)

const TOURS = [
  tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['4', '10']),
  tour(2, '6490002', ROSENAU_1, RIXHEIM_1, ['9', '5']),
  tour(3, '6490003', RCS_2, RIXHEIM_1, ['7', '7']),
]

function Scores() {
  const { games, gameSelections, teams } = useAppData()
  return (
    <>
      <ul aria-label="scores">
        {games.filter((g) => g.matchDayId.startsWith('md-g1-')).map((g) => (
          <li key={g.id}>{`${g.id}:${g.homeScore ?? '-'}-${g.awayScore ?? '-'}${g.scoreImported ? '*' : ''}`}</li>
        ))}
      </ul>
      <ul aria-label="lineups">
        {gameSelections.filter((s) => s.teamId === 'team-1').map((s) => (
          <li key={s.gameId}>{`${s.gameId}:${s.playerIds.join(',')}${s.imported ? '*' : ''}`}</li>
        ))}
      </ul>
      <p data-testid="squad">{teams.find((t) => t.id === 'team-1')?.playerIds.join(',')}</p>
    </>
  )
}

function renderAs(user: Record<string, unknown>, games: Game[] = fixtureGames, { agr = false, players = mockPlayers, teams = mockTeams, groupIds = ['group-1'] } = {}) {
  authState.user = user
  // The same poule, played in the AGR's Haut-Rhin (#831).
  const divisions = agr
    ? mockDivisions.map((d) => d.id === '198609' ? { ...d, competitionId: 'c-agr', organizationId: 'agr-68' } : d)
    : mockDivisions
  const competitions = agr
    ? [...mockCompetitions, { id: 'c-agr', displayName: 'Championnat AGR', categories: [], federationId: 'agr', sortOrder: 9, isArchived: false }]
    : mockCompetitions
  return render(
    <MemoryRouter>
      <DataProvider initialData={{
        divisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
        competitions, competitionGroups: [], federations: [],
        groups: mockGroups, teams, players,
        playerSeasonCategories: mockPlayerSeasonCategories,
        playerSeasonLicences: mockPlayerSeasonLicences, memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
        playerPhasePoints: mockPlayerPhasePoints, matchDays: mockMatchDays,
        games, gameAvailabilities: mockGameAvailabilities,
        gameSelections: mockGameSelections, users: mockUsers,
      }}>
        <ImportPoolResultsModal source={agr ? 'agr' : 'fftt'} groupIds={groupIds} context="Saison 2025/2026" onClose={() => {}} />
        <Scores />
      </DataProvider>
    </MemoryRouter>,
  )
}

const scores = () => screen.getByRole('list', { name: 'scores' }).textContent
const lineupOf = (gameId: string) => Array.from(screen.getByRole('list', { name: 'lineups' }).children)
  .map((li) => li.textContent ?? '').find((t) => t.startsWith(`${gameId}:`))?.slice(gameId.length + 1)

describe('ImportPoolResultsModal (#804)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('fills a blank, and leaves a score typed differently unless asked', async () => {
    stubDafunker(TOURS)
    renderAs(clubAdmin)
    expect(await screen.findByText('1 résultat à ajouter')).toBeInTheDocument()
    expect(screen.getByText('1 résultat saisi autrement que la FFTT')).toBeInTheDocument()
    expect(screen.getByText('1 résultat déjà à jour.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat' }))
    expect(screen.getByRole('status')).toHaveTextContent('1 résultat importé.')
    expect(scores()).toContain('g1-1:4-10')
    expect(scores()).toContain('g1-2:8-6')
  })

  it('replaces a differing score when asked', async () => {
    stubDafunker(TOURS)
    renderAs(clubAdmin)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Les remplacer par le score de la FFTT' }))
    fireEvent.click(screen.getByRole('button', { name: 'Importer 2 résultats' }))
    expect(scores()).toContain('g1-2:9-5')
  })

  // « * »: imported, hence locked.
  it('locks what it writes and what it confirms, not a score left as typed (#866)', async () => {
    stubDafunker(TOURS)
    renderAs(clubAdmin)
    fireEvent.click(await screen.findByRole('button', { name: 'Importer 1 résultat' }))
    expect(scores()).toContain('g1-1:4-10*')
    expect(scores()).toContain('g1-3:7-7*')
    expect(scores()).not.toContain('g1-2:8-6*')
  })

  it('offers to confirm when everything already agrees (#866)', async () => {
    stubDafunker([TOURS[2]])
    renderAs(clubAdmin)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmer les données déjà conformes' }))
    expect(scores()).toContain('g1-3:7-7*')
  })

  it('imports a score short of the division’s total as published', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['7', '6'])])
    renderAs(clubAdmin)
    fireEvent.click(await screen.findByRole('button', { name: 'Importer 1 résultat' }))
    expect(scores()).toContain('g1-1:7-6*')
  })

  it('brings up to date, unasked, a result it had imported', async () => {
    stubDafunker([tour(1, '6490001', ETIVAL_1, RIXHEIM_1, ['14', ''])])
    renderAs(clubAdmin, fixtureGames.map((g) => g.id === 'g1-1' ? { ...g, homeScore: 13, awayScore: 1, scoreImported: true } : g))
    expect(await screen.findByText('1 résultat importé à mettre à jour')).toBeInTheDocument()
    expect(screen.getByText('14 – F')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat' }))
    expect(scores()).toContain('g1-1:14-0*')
  })

  it('imports the poule’s other fixtures too, which its standings need (#806)', async () => {
    // Etival 1 – Rosenau 1: two clubs the admin does not run.
    const others: Game = { id: 'g1-x', matchDayId: 'md-g1-1', homeTeamId: 'opp-etival-1', awayTeamId: 'opp-rosenau-1' }
    stubDafunker([...TOURS, tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['6', '8'])])
    renderAs(clubAdmin, [...fixtureGames, others])
    expect(await screen.findByText('2 résultats à ajouter')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer 2 résultats' }))
    expect(scores()).toContain('g1-x:6-8')
  })

  // #840 — a calendar imported for one team holds none of the poule's
  // other rencontres: the import adds them, with their score.
  it('adds a played rencontre the calendar lacks, with its score (#840)', async () => {
    stubDafunker([...TOURS, tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['6', '8'])])
    renderAs(clubAdmin)
    expect(await screen.findByText('1 rencontre absente du calendrier')).toBeInTheDocument()
    expect(screen.getByText('J1 · Etival 1 - Rosenau 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer 2 résultats' }))
    expect(await screen.findByText('1 résultat importé. 1 rencontre ajoutée au calendrier.')).toBeInTheDocument()
    expect(scores()).toContain('game-g1-1-opp-etival-1-opp-rosenau-1:6-8')
  })

  it('adds one whose score does not make the total, as published (#840)', async () => {
    stubDafunker([tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['7', '5'])])
    renderAs(clubAdmin)
    expect(await screen.findByText('7 – 5')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat' }))
    expect(await screen.findByText('1 rencontre ajoutée au calendrier.')).toBeInTheDocument()
    expect(scores()).toContain('game-g1-1-opp-etival-1-opp-rosenau-1:7-5')
  })

  it('adds nothing for a member who runs no team of the poule (#840)', async () => {
    stubDafunker([tour(1, '6490009', ETIVAL_1, ROSENAU_1, ['6', '8'])])
    renderAs(mate)
    expect(await screen.findByText('Aucun nouveau résultat publié par la FFTT pour ces poules.')).toBeInTheDocument()
  })

  it('offers nothing on games the viewer may not score', async () => {
    stubDafunker(TOURS)
    renderAs(mate)
    expect(await screen.findByText('Aucun nouveau résultat publié par la FFTT pour ces poules.')).toBeInTheDocument()
  })

  it('says when the FFTT does not answer, and asks it again', async () => {
    stubDafunker(null)
    renderAs(clubAdmin)
    expect(await screen.findByRole('alert')).toHaveTextContent('La FFTT ne répond pas')
    stubDafunker(TOURS)
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('1 résultat à ajouter')).toBeInTheDocument()
  })

  // It read « Aucun nouveau résultat » as soon as anything had answered.
  it('names the poule it could not read, and never calls it a poule without results (#883)', async () => {
    const dafunker = stubDafunker([])
    let down = true
    const fetchMock = vi.fn(async (url: string) =>
      down && url.includes('D1=198609') ? { ok: false, status: 404 } as Response : dafunker(url))
    vi.stubGlobal('fetch', fetchMock)
    renderAs(clubAdmin, fixtureGames, { groupIds: ['group-1', 'group-2'] })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Résultats non lus : PPA Rixheim 1.')
    expect(screen.queryByText(/Aucun nouveau résultat/)).not.toBeInTheDocument()

    down = false
    const answering = stubDafunker(TOURS)
    fireEvent.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('1 résultat à ajouter')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(answering.mock.calls.every(([url]) => !url.includes('xml_result_equ') || url.includes('D1=198609'))).toBe(true)
  })
})

// #844 — who played, from each rencontre's sheet: the line-ups of the
// viewer's teams, filled where empty, replaced only when asked.
describe('ImportPoolResultsModal — compositions from the sheets (#844)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const rixheim = (players: string[]) => ({ team: 'RIXHEIM PPA 1', score: 10, players })
  const SHEETS = {
    // g1-1 holds Szulc, Canaque, Colle, Lach: the sheet says Lotz, and a stranger.
    6490001: sheet(rixheim(['CANAQUE Gregory', 'COLLE Quentin', 'LOTZ Enzo', 'INCONNU Paul']),
      { team: 'ETIVAL 1', score: 4, players: ['A Un', 'B Deux', 'C Trois', 'D Quatre'] }),
    // g1-2 holds Szulc, Canaque, Colle, Cunin: so does the sheet.
    6490002: sheet({ team: 'ROSENAU TT 1', score: 5, players: ['A Un'] },
      rixheim(['SZULC Joris', 'CANAQUE Gregory', 'COLLE Quentin', 'CUNIN Cedric'])),
    // g1-3 has no line-up.
    6490003: sheet({ team: 'RC STRASBOURG 2', score: 7, players: ['A Un'] },
      rixheim(['SZULC Joris', 'LACH Stephane', 'LOTZ Enzo', 'CANAQUE Gregory'])),
  }

  it('says how many sheets it could not read, and reads only those again (#883)', async () => {
    const dafunker = stubDafunker(TOURS, SHEETS)
    let down = true
    const fetchMock = vi.fn(async (url: string) =>
      down && url.includes('renc_id=6490003') ? { ok: false, status: 404 } as Response : dafunker(url))
    vi.stubGlobal('fetch', fetchMock)
    renderAs(clubAdmin)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('La FFTT n’a pas répondu à tout. 1 feuille de match n’a pas pu être lue.')
    expect(screen.getByRole('button', { name: 'Importer 1 résultat' })).toBeInTheDocument()

    down = false
    fetchMock.mockClear()
    fireEvent.click(within(alert).getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('button', { name: 'Importer 1 résultat et 1 composition' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining('renc_id=6490003')])
  })

  it('fills an empty line-up, and leaves a different one unless asked', async () => {
    stubDafunker(TOURS, SHEETS)
    renderAs(clubAdmin)
    const fill = await screen.findByRole('region', { name: 'Compositions à remplir' })
    expect(fill).toHaveTextContent('J3 · RC Strasbourg 2 - PPA Rixheim 1')
    expect(fill).toHaveTextContent('Joris Szulc, Stéphane Lach, Enzo Lotz, Grégory Canaque')
    const differs = screen.getByRole('region', { name: 'Compositions différentes' })
    expect(differs).toHaveTextContent('INCONNU Paul — personne au club sous ce nom, à ajouter à la main')
    expect(screen.getByText('1 composition déjà conforme à la feuille.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat et 1 composition' }))
    expect(screen.getByRole('status')).toHaveTextContent('1 résultat importé. 1 composition remplie d’après la feuille de match.')
    expect(lineupOf('g1-3')).toBe('p2-player-5,p2-player-3,p2-player-4,p2-player-1*')
    expect(lineupOf('g1-1')).toBe('p2-player-5,p2-player-1,p2-player-2,p2-player-3')
  })

  // #852 — Canaque plays all three, Colle and Szulc two, Lach, Lotz and Cunin fewer.
  it('offers whoever is in no team to the squad, the regulars ticked', async () => {
    stubDafunker(TOURS, SHEETS)
    const squad = ['p2-player-5', 'p2-player-3', 'p2-player-4']
    renderAs(clubAdmin, fixtureGames, { teams: mockTeams.map((t) => t.id === 'team-1' ? { ...t, playerIds: squad } : t) })
    const section = await screen.findByRole('region', { name: 'Joueurs sans équipe' })
    const box = (name: RegExp) => within(section).getByRole('checkbox', { name })
    expect(within(section).getAllByRole('checkbox')).toHaveLength(2)
    expect(box(/^Grégory Canaque : 3 matchs · Ajouter à l'équipe 1$/)).toBeChecked()
    expect(box(/^Quentin Colle : 2 matchs/)).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat et 1 composition' }))
    expect(screen.getByRole('status')).toHaveTextContent('1 joueur ajouté à son équipe.')
    expect(screen.getByTestId('squad')).toHaveTextContent([...squad, 'p2-player-1'].join(','))
  })

  it('adds nobody unticked, and offers nobody already in a team', async () => {
    stubDafunker(TOURS, SHEETS)
    renderAs(clubAdmin, fixtureGames, { teams: mockTeams.map((t) => t.id === 'team-1' ? { ...t, playerIds: ['p2-player-5', 'p2-player-2', 'p2-player-3', 'p2-player-4'] } : t) })
    fireEvent.click(await screen.findByRole('checkbox', { name: /Grégory Canaque/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat et 1 composition' }))
    expect(screen.getByTestId('squad')).not.toHaveTextContent('p2-player-1')
  })

  it('replaces a different line-up when asked', async () => {
    stubDafunker(TOURS, SHEETS)
    renderAs(clubAdmin)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Les remplacer par la feuille de match' }))
    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 résultat et 2 compositions' }))
    expect(lineupOf('g1-1')).toBe('p2-player-1,p2-player-2,p2-player-4')
  })

  it('reads no sheet for a member who runs no team', async () => {
    const fetchMock = stubDafunker(TOURS, SHEETS)
    renderAs(mate)
    expect(await screen.findByText('Aucun nouveau résultat publié par la FFTT pour ces poules.')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('xml_chp_renc.php'))).toBe(false)
  })
})

describe('ImportPoolResultsModal — compositions from the AGR’s sheets (#846)', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  // Journée 3: RC Strasbourg 2 – Rixheim 1, 7-7 — the score we hold; g1-3 has no line-up.
  const J3 = { round: 3, rencontre: '961-968', home: 'Rc strasbourg 2', away: 'Rixheim ppa 1', score: [7, 7] as [number, number] }
  const SHEETS = {
    '961-968': agrSheet(
      { team: 'RC STRASBOURG 2', players: [['UN ALAIN', '900001']] },
      // The AGR spells Lotz otherwise: his AGR licence says it is him.
      { team: 'RIXHEIM PPA 1', players: [['SZULC JORIS', '900005'], ['LACH STEPHANE', '900003'], ['LOTS ENZO', '900004'], ['CANAQUE GREGORY', '']] },
    ),
  }
  const players = mockPlayers.map((p) => p.id === 'p2-player-4' ? { ...p, licences: [{ federationId: 'agr', number: '900004' }] } : p)

  it('fills an empty line-up from the AGR’s sheet, a player found by AGR licence or by name', async () => {
    const fetchMock = stubAgr([J3], SHEETS)
    renderAs(clubAdmin, fixtureGames, { agr: true, players })
    const fill = await screen.findByRole('region', { name: 'Compositions à remplir' })
    expect(fill).toHaveTextContent('J3 · RC Strasbourg 2 - PPA Rixheim 1')
    expect(fill).toHaveTextContent('Joris Szulc, Stéphane Lach, Enzo Lotz, Grégory Canaque')
    expect(fetchMock).toHaveBeenCalledWith('/api/agr-sheet', expect.objectContaining({ method: 'POST' }))

    fireEvent.click(screen.getByRole('button', { name: 'Importer 1 composition' }))
    expect(screen.getByRole('status')).toHaveTextContent('1 composition remplie d’après la feuille de match.')
    expect(lineupOf('g1-3')).toBe('p2-player-5,p2-player-3,p2-player-4,p2-player-1*')
  })

  it('reads no sheet for a member who runs no team', async () => {
    const fetchMock = stubAgr([J3], SHEETS)
    renderAs(mate, fixtureGames, { agr: true, players })
    expect(await screen.findByText("Aucun nouveau résultat publié par l'AGR pour ces poules.")).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/agr-sheet'))).toBe(false)
  })
})
