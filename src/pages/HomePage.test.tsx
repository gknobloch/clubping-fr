import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider } from '@/contexts/DataContext'
import type { PlayerCategory } from '@/lib/playerCategories'
import {
  mockClubs,
  mockDivisions,
  mockGameAvailabilities,
  mockGameSelections,
  mockGames,
  mockGroups,
  mockMatchDays,
  mockPhases,
  mockPlayerPhasePoints,
  mockPlayerSeasonCategories,
  mockPlayerSeasonLicences,
  mockPlayers,
  mockSeasons,
  mockTeams,
  mockUsers,
  mockCompetitions,
} from '@/mock/data'

// AuthContext is mocked rather than driven through the dev-login picker, so
// one mock decides who is looking at the page (mirrors GameQuickView.test.tsx).
const authState = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: authState.user, displayName: 'Test User', roleLabel: 'Joueur', token: null }),
}))

const { HomePage } = await import('./HomePage')

const testData = {
  divisions: mockDivisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
  competitions: mockCompetitions, competitionGroups: [], federations: [],
  groups: mockGroups, teams: mockTeams, players: mockPlayers, matchDays: mockMatchDays,
  games: mockGames, gameAvailabilities: mockGameAvailabilities,
  gameSelections: mockGameSelections, users: mockUsers,
  playerSeasonLicences: mockPlayerSeasonLicences, memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
  playerSeasonCategories: mockPlayerSeasonCategories,
  playerPhasePoints: mockPlayerPhasePoints,
}

// team-1's next match is g1-8, the fixtures' only future game with responses
// recorded: available (p2-player-5, p2-player-3), maybe (p2-player-1),
// unavailable (p2-player-2, the captain, overridden), no response
// (p2-player-4) — 2 available against the division's 4 playersPerGame, so the
// summary line is short and the line-up (g1-8's selection) is already 4/4.
const CAPTAIN_ID = 'p2-player-2'
const ROSTER_MEMBER_ID = 'p2-player-1'
const CLUB_ID = 'club-fftt-06680011'

function renderAs(user: Record<string, unknown> | null) {
  authState.user = user
  return render(
    <MemoryRouter>
      <DataProvider initialData={testData}>
        <HomePage />
      </DataProvider>
    </MemoryRouter>,
  )
}

describe('HomePage — next-match card status and shortcuts (#385)', () => {
  it('says how many are available and how many have not answered, in alert style when short', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    const summary = screen.getByText('2 disponibles · 1 sans réponse')
    expect(summary.className).toContain('text-amber-600')
  })

  it('offers the captain a one-tap line-up shortcut showing the fill state', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    expect(screen.getByRole('button', { name: /Composer l'équipe/ })).toHaveTextContent('4/4')
  })

  it('hides the compose shortcut from a non-captain roster player', () => {
    renderAs({ id: ROSTER_MEMBER_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    // The response summary still appears — only the captain-only shortcut is gated.
    expect(screen.getByText('2 disponibles · 1 sans réponse')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Composer l'équipe/ })).not.toBeInTheDocument()
  })

  it('opens the existing selection sheet from the shortcut', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    fireEvent.click(screen.getByRole('button', { name: /Composer l'équipe/ }))

    expect(screen.getByRole('heading', { name: /Sélection — PPA Rixheim 1/ })).toBeInTheDocument()
  })

  // #456 — the sheet is the phone's answer. On a wide screen it was a
  // full-height list of the club laid over the Journées matrix, which already
  // does the job with the availabilities and the brûlage in view. Both
  // elements are in the DOM at once here: which one is live is a media query,
  // and jsdom applies none — so they are told apart by role, as the two
  // "Détails" links in GameQuickView.test.tsx are.
  it('sends the captain to the deep-linked journée instead, from md up', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    const link = screen.getByRole('link', { name: /Composer l'équipe/ })
    expect(link).toHaveAttribute('href', '/journees?equipe=team-1&match=g1-8')
    // The ring and the fill state travel together: the count is the reason to
    // click either one.
    expect(link).toHaveTextContent('4/4')
  })

  it('keeps the two destinations behind the same gate', () => {
    renderAs({ id: ROSTER_MEMBER_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    expect(screen.queryByRole('link', { name: /Composer l'équipe/ })).not.toBeInTheDocument()
  })

  it('shows "Matchs joués" alongside "Dispo à donner" at every width', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    const playedLabel = screen.getByText('Matchs joués')
    // Label and figure are the two ends of one line now — a footer under the
    // card rather than a column beside it (#461).
    expect(playedLabel.nextElementSibling).toHaveTextContent('2/7')
    expect(screen.getByText('Dispo à donner')).toBeInTheDocument()

    // What matters is that neither tile is hidden at a breakpoint: they are
    // content, not a mobile affordance (#385). How the pair is *arranged* is
    // free to change, so this asserts visibility, not the grid's classes.
    for (const el of [playedLabel, screen.getByText('Dispo à donner')]) {
      expect(el.closest('.hidden')).toBeNull()
      expect(el.className).not.toMatch(/\bhidden\b/)
    }
  })
})

describe('HomePage — the time on the next-match card (#427)', () => {
  function renderWithGames(games: typeof mockGames) {
    authState.user = { id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID }
    return render(
      <MemoryRouter>
        <DataProvider initialData={{ ...testData, games }}>
          <HomePage />
        </DataProvider>
      </MemoryRouter>,
    )
  }

  it("uses the receiving club's default time when the fixture has none", () => {
    // g1-8 is team-1 at home; team-1 plays Saturdays at 16h00. The card read
    // game.time raw and stayed silent here, while the team's match list said
    // 16h00 — two screens, one match, two answers.
    const games = mockGames.map((g) => (g.id === 'g1-8' ? { ...g, time: undefined } : g))
    renderWithGames(games)

    expect(screen.getByText(/· 16h00/)).toBeInTheDocument()
  })

  it('says nothing when the receiving club has no known playing day', () => {
    // Away at an opponent the import created: no default day, so no hour —
    // the viewing team's own would be about a hall it is not playing in.
    const games = mockGames.map((g) =>
      g.id === 'g1-8'
        ? { ...g, time: undefined, homeTeamId: 'opp-etival-1', awayTeamId: 'team-1' }
        : g,
    )
    renderWithGames(games)

    expect(screen.queryByText(/· \d+h\d+/)).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// #461 — the card carries the team from md: up
//
// Both halves of every width-dependent pair are in the DOM at once: which one
// is live is a media query, and jsdom applies none. They are told apart by the
// class that decides, exactly as the two "Composer l'équipe" elements above are
// told apart by role.
// ---------------------------------------------------------------------------
describe('HomePage — where the next match is played (#611)', () => {
  it("names the home team's hall and links its address to the map", () => {
    // g1-8 is team-1 at home, in addr-1.
    renderAs({ id: ROSTER_MEMBER_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    const links = screen.getAllByRole('link', { name: /ouvrir dans le plan/ })
    expect(links[0]).toHaveTextContent('Gymnase principal12 rue du Sport, 68170 Rixheim')
    expect(links[0].getAttribute('href')).toContain('google.com/maps/search/')
  })
})

describe('HomePage — the next-match card carries the team (#461)', () => {
  const roster = () => screen.getByRole('list', { name: /Disponibilité de l'équipe/ })

  it('names every team-mate and their answer, from md up', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    const list = roster()
    expect(list.className).toMatch(/\bhidden\b/)
    expect(list.className).toMatch(/md:block/)
    for (const name of ['Joris Szulc', 'Grégory Canaque', 'Quentin Colle', 'Stéphane Lach', 'Enzo Lotz']) {
      expect(within(list).getByText(name)).toBeInTheDocument()
    }
  })

  it('leaves the count and its "Aperçu" to the phone', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    // With the list on screen the button would open a modal repeating the
    // column beside it, so above the threshold it is not there at all.
    const apercu = screen.getByRole('button', { name: 'Aperçu' })
    expect(apercu.closest('.md\\:hidden')).not.toBeNull()
    expect(screen.getByText('2 disponibles · 1 sans réponse').closest('.md\\:hidden')).not.toBeNull()
  })

  it('lets a captain answer for a team-mate, from the row itself', () => {
    renderAs({ id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID })

    // Grégory answered "peut-être"; his captain moves him to "oui" in one tap.
    const row = within(roster()).getByText('Grégory Canaque').closest('li')!
    fireEvent.click(within(row).getByRole('button', { name: 'OUI' }))

    expect(within(row).getByRole('button', { name: 'OUI' }).className).toContain('bg-green-50')
  })

  it('leaves everyone else reading', () => {
    // A roster member is not their team-mates' captain: they see the answers,
    // and the only row they can act on is their own.
    renderAs({ id: 'p2-player-4', role: 'player', isPlayer: true, clubId: CLUB_ID })

    const list = roster()
    const other = within(list).getByText('Grégory Canaque').closest('li')!
    expect(within(other).queryByRole('button', { name: 'OUI' })).not.toBeInTheDocument()

    const mine = within(list).getByText('Enzo Lotz').closest('li')!
    expect(within(mine).getByRole('button', { name: 'OUI' })).toBeInTheDocument()
  })
})

// #482 — the rule reads the category off the licensee it is handed, and a
// category is a fact about a season, not about the person. The three screens
// that let a captain reach past the roster passed the licensee straight through
// instead, so everyone read as "sans catégorie": a competition that names its
// categories then admitted nobody, and "Autres joueurs" came back empty.
describe('HomePage — les renforts et la catégorie de la saison (#482)', () => {
  /** team-1 plays `comp-seniors`, which lists no category in the mock data. */
  function narrowSeniorsTo(categories: PlayerCategory[]) {
    return mockCompetitions.map((c) =>
      c.id === 'comp-seniors' ? { ...c, categories } : c,
    )
  }

  function openSheetWith(competitions: typeof mockCompetitions) {
    authState.user = { id: CAPTAIN_ID, role: 'player', isPlayer: true, clubId: CLUB_ID }
    render(
      <MemoryRouter>
        <DataProvider initialData={{ ...testData, competitions }}>
          <HomePage />
        </DataProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Composer l'équipe/ }))
  }

  it('offers the seniors of the club when the competition is reserved to them', () => {
    openSheetWith(narrowSeniorsTo(['S']))

    expect(screen.getByText('Autres joueurs')).toBeInTheDocument()
  })

  it('offers none of them when the competition admits another category entirely', () => {
    // The other half of the same reading: the categories are honoured, not
    // ignored. Nobody in the club is a poussin.
    openSheetWith(narrowSeniorsTo(['P']))

    expect(screen.queryByText('Autres joueurs')).not.toBeInTheDocument()
  })
})

// #608 — a journée of « Prochaines journées » opens the Journées page on it.
describe('HomePage — the generic view’s next journées', () => {
  it('links each journée to the Journées page, on that journée', () => {
    renderAs({ id: 'user-2', role: 'club_admin', isPlayer: false, clubId: CLUB_ID })

    const rows = screen.getAllByRole('link', { name: /^Journée \d+/ })
    expect(rows.length, 'mock data needs an upcoming journée').toBeGreaterThan(0)
    const [first] = rows
    const n = first.textContent?.match(/^Journée (\d+)/)?.[1]
    const url = new URL(first.getAttribute('href') ?? '', 'http://x')
    expect(url.pathname).toBe('/journees')
    expect(url.searchParams.get('journee')).toBe(n)
    expect(mockPhases.some((p) => p.id === url.searchParams.get('phase'))).toBe(true)
  })
})

// A player with no team this phase got the generic view headed by the season's
// name (#818): it read as a home that had failed to load their matches.
describe('HomePage — a player with no team (#818)', () => {
  const FREE = { id: 'p-free', role: 'player', isPlayer: true, clubId: CLUB_ID }

  it('says so instead of the season’s name, and points at the club’s journées', () => {
    renderAs(FREE)

    const note = screen.getByTestId('accueil-no-team')
    expect(note).toHaveTextContent("Vous n'êtes dans aucune équipe cette phase")
    expect(note).toHaveTextContent("Vos matchs s'afficheront ici dès que vous ferez partie d'une équipe.")
    expect(within(note).getByRole('link', { name: 'Journées du club' })).toHaveAttribute('href', '/journees')
    expect(screen.queryByText('Saison en cours')).toBeNull()
  })

  it('offers the trainings only when the club publishes some', () => {
    renderAs(FREE)
    expect(within(screen.getByTestId('accueil-no-team')).queryByRole('link', { name: 'Entraînements' })).toBeNull()
  })

  it('leaves a club admin who does not play the season’s name', () => {
    renderAs({ id: 'user-2', role: 'club_admin', isPlayer: false, clubId: CLUB_ID })
    expect(screen.queryByTestId('accueil-no-team')).toBeNull()
    expect(screen.getByText('Saison en cours')).toBeInTheDocument()
  })
})
