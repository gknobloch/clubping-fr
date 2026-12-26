import { describe, it, expect, vi } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DataProvider } from '@/contexts/DataContext'
import type { CompetitionGroup, MemberGroup, Phase, PlayerPhasePoints } from '@/types'
import type { PlayerCategory } from '@/lib/playerCategories'
import { getPhaseMatchDays, activeMatchDayNumber, formatMatchDayRange, gameDate } from '@/lib/matchdays'
import {
  mockClubs,
  mockDivisions,
  mockGameAvailabilities,
  mockGameSelections,
  mockGames,
  mockGroups,
  mockMatchDays,
  mockPhases,
  mockPlayerPhasePoints, mockPlayerSeasonCategories,
  mockPlayers,
  mockSeasons,
  mockTeams,
  mockUsers,
  mockCompetitions,
} from '@/mock/data'

const CLUB_ID = 'club-fftt-06680011'

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-2', email: 'club.admin@example.com', role: 'club_admin', clubId: CLUB_ID },
    token: null,
  }),
}))

const { MatchDaysPage } = await import('./MatchDaysPage')

/** The phase the page opens on. */
const PHASE_ID = mockPhases.find((p) => p.status === 'active')?.id ?? mockPhases[0].id

/** The teams the page's journée switcher speaks for (#450). */
const clubTeamIds = () =>
  new Set(mockTeams.filter((t) => t.clubId === CLUB_ID && t.phaseId === PHASE_ID).map((t) => t.id))

const clubMatchDayGroups = () =>
  getPhaseMatchDays(PHASE_ID, mockMatchDays, mockGroups, mockDivisions, {
    games: mockGames,
    teamIds: clubTeamIds(),
  })

/**
 * A club player in none of the phase's rosters — the population of the
 * "Autres joueurs du club" table.
 */
const OTHER_PLAYER = (() => {
  const inRoster = new Set(
    mockTeams
      .filter((t) => t.phaseId === PHASE_ID && t.clubId === CLUB_ID)
      .flatMap((t) => t.playerIds ?? []),
  )
  const p = mockPlayers.find(
    (pl) => pl.clubId === CLUB_ID && pl.status === 'active' && !inRoster.has(pl.id),
  )
  if (!p) throw new Error('mock data no longer has a club player outside every roster')
  return p
})()

function baseData() {
  return {
    // Typed, or an empty literal reads as never[] and nothing can be put in it.
    competitionGroups: [] as CompetitionGroup[],
    memberGroups: [] as MemberGroup[],
    divisions: mockDivisions, clubs: mockClubs, seasons: mockSeasons, phases: mockPhases,
    competitions: mockCompetitions, federations: [],
    groups: mockGroups, teams: mockTeams, players: mockPlayers, matchDays: mockMatchDays,
    games: mockGames, gameAvailabilities: mockGameAvailabilities,
    gameSelections: mockGameSelections, users: mockUsers,
    playerSeasonLicences: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
    playerSeasonCategories: mockPlayerSeasonCategories,
    playerPhasePoints: mockPlayerPhasePoints,
  }
}

function renderPage(playerPhasePoints: PlayerPhasePoints[]) {
  render(
    <MemoryRouter initialEntries={['/journees']}>
      <DataProvider initialData={{ ...baseData(), playerPhasePoints }}>
        <MatchDaysPage />
      </DataProvider>
    </MemoryRouter>,
  )
  const section = document.getElementById('other-players')
  if (!section) throw new Error('the "Autres joueurs du club" section did not render')
  return section
}

const fullName = `${OTHER_PLAYER.firstName} ${OTHER_PLAYER.lastName}`

/** Text of the player's name cell — the name, plus the points when shown. */
function nameCellText(section: HTMLElement) {
  const name = within(section).getByText((_, node) =>
    node?.tagName === 'SPAN' && (node.textContent ?? '').startsWith(fullName),
  )
  return name.textContent
}

// #431 — points hang off (phase, player) since #384, so a player in no roster
// has them too. This table used to show the name alone.
describe('MatchDaysPage — "Autres joueurs du club" (#431)', () => {
  it('shows the phase points next to the name, as the team tables do', () => {
    // The mock club records no points for its unrostered players; a real FFTT
    // import does, so the row is added here rather than to the shared set.
    const section = renderPage([
      ...mockPlayerPhasePoints,
      { phaseId: PHASE_ID, playerId: OTHER_PLAYER.id, points: '1042' },
    ])

    // The points sit in a nested <span> with a CSS margin, so the row's text
    // carries no space before the parenthesis.
    expect(nameCellText(section)).toBe(`${fullName}(1042)`)
  })

  it('reads the points on the phase, not on any team', () => {
    // Same player, points recorded on another phase only: nothing to show.
    const section = renderPage([
      ...mockPlayerPhasePoints,
      { phaseId: `${PHASE_ID}-suivante`, playerId: OTHER_PLAYER.id, points: '1042' },
    ])

    expect(nameCellText(section)).toBe(fullName)
  })
})

// #432 — the switcher paged through `phases` in API order, so "phase
// précédente" was not reliably the previous phase.
describe('MatchDaysPage — sélecteur de phase (#432)', () => {
  const phase = (id: string, displayName: string, status: Phase['status']): Phase => ({
    ...mockPhases[0],
    id,
    name: displayName.slice(10),
    displayName,
    status,
  })

  const OLDEST = phase('phase-26-1', '2025/2026 Phase 1', 'active')
  const MIDDLE = phase('phase-26-2', '2025/2026 Phase 2', 'archived')
  const NEWEST = phase('phase-27-1', '2026/2027 Phase 1', 'archived')

  /** Deliberately not chronological — this is what the API can hand back. */
  const SHUFFLED = [OLDEST, NEWEST, MIDDLE]

  function renderWithPhases(phases: Phase[], url = '/journees') {
    render(
      <MemoryRouter initialEntries={[url]}>
        <DataProvider initialData={{ ...baseData(), phases }}>
          <MatchDaysPage />
        </DataProvider>
      </MemoryRouter>,
    )
  }

  /** The switcher is drawn twice — stacked below `md:`, a pill above — and
      happy-dom applies no media queries, so both are in the tree. */
  const switcherLabels = () =>
    screen.getAllByText(/^Saison /).map((el) => el.textContent)

  it('opens on the active phase', () => {
    renderWithPhases(SHUFFLED)
    expect(new Set(switcherLabels())).toEqual(new Set(['Saison 2025/2026 Phase 1']))
  })

  it('opens on the most recent phase when none is active', () => {
    renderWithPhases(SHUFFLED.map((p) => ({ ...p, status: 'archived' as const })))
    expect(new Set(switcherLabels())).toEqual(new Set(['Saison 2026/2027 Phase 1']))
  })

  it('pages to the chronological neighbour, not to the next one in the array', () => {
    renderWithPhases(SHUFFLED)

    // Next in the array is 2026/2027 Phase 1; next in time is 2025/2026 Phase 2.
    fireEvent.click(screen.getAllByLabelText('Phase suivante')[0])
    expect(new Set(switcherLabels())).toEqual(new Set(['Saison 2025/2026 Phase 2']))

    fireEvent.click(screen.getAllByLabelText('Phase suivante')[0])
    expect(new Set(switcherLabels())).toEqual(new Set(['Saison 2026/2027 Phase 1']))

    fireEvent.click(screen.getAllByLabelText('Phase précédente')[0])
    expect(new Set(switcherLabels())).toEqual(new Set(['Saison 2025/2026 Phase 2']))
  })

  it('stops at both ends of the ordered list', () => {
    renderWithPhases(SHUFFLED)
    // Oldest phase: nothing before it.
    for (const b of screen.getAllByLabelText('Phase précédente')) expect(b).toBeDisabled()

    fireEvent.click(screen.getAllByLabelText('Phase suivante')[0])
    fireEvent.click(screen.getAllByLabelText('Phase suivante')[0])
    for (const b of screen.getAllByLabelText('Phase suivante')) expect(b).toBeDisabled()
  })

  // #608 — a journée of the accueil's « Prochaines journées » opens the page on it.
  it('opens on the phase and the journée a link names', () => {
    renderWithPhases(SHUFFLED, '/journees?phase=phase-27-1')
    expect(new Set(switcherLabels())).toEqual(new Set(['Saison 2026/2027 Phase 1']))
  })

  it('opens on the journée a link names, not the current one', () => {
    const groups = clubMatchDayGroups()
    const active = activeMatchDayNumber(groups)
    const other = groups.find((g) => g.number !== active)
    expect(other, 'mock data needs a second journée').toBeDefined()

    renderWithPhases(mockPhases, `/journees?phase=${PHASE_ID}&journee=${other!.number}`)

    expect(screen.getByText(`Journée ${other!.number}`)).toBeInTheDocument()
    expect(screen.queryByText(`Journée ${active}`)).not.toBeInTheDocument()
  })

  it('names the journée and the week it covers, instead of a bare "J8"', () => {
    renderWithPhases(mockPhases)

    const groups = clubMatchDayGroups()
    const current = groups.find((g) => g.number === activeMatchDayNumber(groups))
    expect(current, 'mock data needs at least one journée').toBeDefined()

    expect(screen.getByText(`Journée ${current!.number}`)).toBeInTheDocument()
    expect(
      screen.getByText(formatMatchDayRange(current!.startDate, current!.endDate)),
    ).toBeInTheDocument()
  })

  // #450 — the subtitle used to span every poule of the phase, so it could
  // name a week in which the club plays nothing at all.
  it('covers the dates of the club’s own matches, and no others', () => {
    renderWithPhases(mockPhases)

    const groups = clubMatchDayGroups()
    const current = groups.find((g) => g.number === activeMatchDayNumber(groups))!
    const roundIds = new Set(current.matchDays.map((m) => m.id))
    const clubDates = mockGames
      .filter((g) => roundIds.has(g.matchDayId))
      .filter((g) => clubTeamIds().has(g.homeTeamId) || clubTeamIds().has(g.awayTeamId))
      .map((g) => gameDate(g, mockMatchDays.find((m) => m.id === g.matchDayId)!))
      .sort()
    expect(clubDates.length, 'mock data needs a club match this journée').toBeGreaterThan(0)

    expect(
      screen.getByText(formatMatchDayRange(clubDates[0], clubDates[clubDates.length - 1])),
    ).toBeInTheDocument()
  })
})

// #454 — that table is the club minus the phase's rosters. In a club where
// most licenciés play in no team it is the longest list on the page, and until
// now the only way through it was the scrollbar.
describe('MatchDaysPage — filtrer « Autres joueurs du club » (#454)', () => {
  /** One team in the phase, so nearly the whole club lands in the table. */
  function renderWithOneTeam() {
    const teams = mockTeams.filter((t) => t.id === 'team-1' || t.phaseId !== PHASE_ID)
    render(
      <MemoryRouter initialEntries={['/journees']}>
        <DataProvider initialData={{ ...baseData(), teams }}>
          <MatchDaysPage />
        </DataProvider>
      </MemoryRouter>,
    )
    const section = document.getElementById('other-players')
    if (!section) throw new Error('the "Autres joueurs du club" section did not render')
    return section
  }

  it('n’offre pas de recherche quand la liste est courte', () => {
    const section = renderPage(mockPlayerPhasePoints)
    expect(within(section).queryByLabelText('Rechercher un joueur')).not.toBeInTheDocument()
  })

  it('filtre le tableau par nom au-delà de dix joueurs', () => {
    const section = renderWithOneTeam()
    const search = within(section).getByLabelText('Rechercher un joueur')

    const kept = mockPlayers.find((p) => p.lastName === 'Buchi')!
    const dropped = mockPlayers.find((p) => p.lastName === 'Philippe')!
    fireEvent.change(search, { target: { value: 'buchi' } })

    expect(
      within(section).getByText(new RegExp(`${kept.firstName} ${kept.lastName}`)),
    ).toBeInTheDocument()
    expect(
      within(section).queryByText(new RegExp(`${dropped.firstName} ${dropped.lastName}`)),
    ).not.toBeInTheDocument()
  })

  it('le dit quand rien ne correspond', () => {
    const section = renderWithOneTeam()
    fireEvent.change(within(section).getByLabelText('Rechercher un joueur'), {
      target: { value: 'zzz' },
    })

    expect(within(section).getByText(/Aucun joueur ne correspond/)).toBeInTheDocument()
  })
})

// #482 — the matrix is the third way a club fields somebody, and it was the one
// screen that never asked the competition. Since #604 the club's say is a group:
// a licensee outside the group the competition is reserved to must not be
// offered here, nor listed under "Autres joueurs du club".
describe('MatchDaysPage — l\'éligibilité aux compétitions dans la matrice (#482)', () => {
  /** Every club team of the phase plays `comp-seniors` in the mock data. */
  const COMPETITION_ID = 'comp-seniors'

  function renderWith(overrides: Partial<ReturnType<typeof baseData>>) {
    render(
      <MemoryRouter initialEntries={['/journees']}>
        <DataProvider initialData={{ ...baseData(), ...overrides }}>
          <MatchDaysPage />
        </DataProvider>
      </MemoryRouter>,
    )
    return document.getElementById('other-players')
  }

  /** The competition reserved to a group every club player is in but one. */
  const reservedWithout = (playerId: string) => ({
    competitionGroups: [{ clubId: CLUB_ID, competitionId: COMPETITION_ID, groupId: 'g-reserved' }],
    memberGroups: [{
      id: 'g-reserved', clubId: CLUB_ID, displayName: 'Réservé',
      memberIds: mockPlayers.filter((p) => p.clubId === CLUB_ID && p.id !== playerId).map((p) => p.id),
    }],
  })

  it('drops from « Autres joueurs du club » someone no team may field', () => {
    const section = renderWith({
      ...reservedWithout(OTHER_PLAYER.id),
    })

    // The section itself survives — the club has other unrostered players.
    expect(section).not.toBeNull()
    expect(within(section!).queryByText(new RegExp(fullName))).not.toBeInTheDocument()
  })

  it('leaves them listed when a line-up already names them', () => {
    // An exclusion decided after the fact never erases a composition already
    // made, and this table is the only place either app lets you undo one.
    const game = mockGames.find(
      (g) => mockTeams.some(
        (t) => t.id === g.homeTeamId && t.clubId === CLUB_ID && t.phaseId === PHASE_ID,
      ),
    )!
    const teamId = game.homeTeamId

    const section = renderWith({
      ...reservedWithout(OTHER_PLAYER.id),
      gameSelections: [
        ...mockGameSelections,
        { gameId: game.id, teamId, playerIds: [OTHER_PLAYER.id] },
      ],
    })

    expect(within(section!).getByText(new RegExp(fullName))).toBeInTheDocument()
  })

  it('reads the category off the season, so a competition that names one still admits its own', () => {
    // Guards the bug the shared rule cannot see: a licensee handed over without
    // their season category reads as "sans catégorie", and a competition that
    // lists categories would then admit nobody at all.
    const category = mockPlayerSeasonCategories.find((c) => c.playerId === OTHER_PLAYER.id)
    expect(category).toBeDefined()

    const section = renderWith({
      competitions: mockCompetitions.map((c) =>
        c.id === COMPETITION_ID
          ? { ...c, categories: [category!.category as PlayerCategory] }
          : c,
      ),
    })

    expect(within(section!).getByText(new RegExp(fullName))).toBeInTheDocument()
  })
})

// #793 — on a computer the matrix is where a journée is read; a match header
// opens the match window (result, availabilities, line-up), with « Modifier le
// match » in it for whoever may move the slot.
describe('MatchDaysPage — the match window from a header (#793)', () => {
  // PPA Rixheim 1 receives in g1-8 (J8), and plays g1-6 (J6) away at Moussey 1.
  function renderWith(games = mockGames) {
    render(
      <MemoryRouter initialEntries={['/journees']}>
        <DataProvider initialData={{ ...baseData(), games }}>
          <MatchDaysPage />
        </DataProvider>
      </MemoryRouter>,
    )
  }
  const header = (n: number, opponent: string) =>
    screen.getByRole('button', { name: `Voir le match de la journée ${n} contre ${opponent}` })

  it('shows the score and its outcome in the header', () => {
    renderWith(mockGames.map((g) => (g.id === 'g1-8' ? { ...g, homeScore: 9, awayScore: 5 } : g)))
    expect(within(header(8, 'Etival 1')).getByText('9 – 5')).toBeInTheDocument()
    expect(within(header(8, 'Etival 1')).getByLabelText('Victoire')).toBeInTheDocument()
  })

  it('opens the window on a home match, and « Modifier le match » opens the slot editor', () => {
    renderWith()
    fireEvent.click(header(8, 'Etival 1'))
    const dialog = screen.getByRole('dialog', { name: 'Détails du match' })
    // « Détails » would lead back to this very matrix.
    expect(within(dialog).queryByRole('link', { name: 'Détails' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Modifier le match' }))
    expect(screen.queryByRole('dialog', { name: 'Détails du match' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Modifier le match' })).toBeInTheDocument()
  })

  it('opens it on an away match too, whose slot opens once it is swapped', () => {
    renderWith()
    fireEvent.click(header(6, 'Moussey 1'))
    const dialog = screen.getByRole('dialog', { name: 'Détails du match' })
    expect(within(dialog).getByRole('heading', { name: /Moussey 1/ })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Modifier le match' }))
    for (const field of ['Date', 'Heure', 'Adversaire']) expect(screen.getByLabelText(field)).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Domicile' }))
    expect(screen.getByLabelText('Date')).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    fireEvent.click(header(6, 'Moussey 1'))
    expect(within(screen.getByRole('dialog', { name: 'Détails du match' })).getByRole('heading', { name: /– Moussey 1/ })).toBeInTheDocument()
  })
})

// #866 — a line-up imported from its match sheet is no longer changed by hand,
// from the matrix either.
describe('MatchDaysPage — an imported line-up (#866)', () => {
  const buttonsPerRow = (imported: boolean) => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/journees']}>
        <DataProvider initialData={{
          ...baseData(),
          gameSelections: mockGameSelections.map((s) =>
            s.gameId === 'g1-8' && s.teamId === 'team-1' ? { ...s, imported } : s),
        }}>
          <MatchDaysPage />
        </DataProvider>
      </MemoryRouter>,
    )
    const counts = screen.getAllByRole('row').map((row) => within(row).queryAllByRole('button').length)
    unmount()
    return counts
  }

  it('takes the team picker away from the four players it names, and from nobody else', () => {
    const typed = buttonsPerRow(false)
    const locked = buttonsPerRow(true)
    const lost = typed.map((n, i) => n - locked[i]).filter((n) => n !== 0)
    expect(lost).toEqual([1, 1, 1, 1])
  })
})
