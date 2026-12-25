import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DataProvider } from '@/contexts/DataContext'
import { mockFederations } from '@/mock/data'
import type { Club, Competition, DataState, Division, Phase, Player, Season } from '@/types'
import { PROM_HONNEUR_A_PHASE_1, PROM_HONNEUR_A_PHASE_2 } from '@/lib/__fixtures__/agrSchedules'
import { agr67Page } from '@/lib/__fixtures__/agrBasRhin'
import { agrPage } from '@/lib/__fixtures__/agrDirectory'

// #647 — the review of an AGR calendar: phase, competition, and which club
// each name is, before anything is written.

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }))
const extract = vi.hoisted(() => ({ lines: [] as string[] }))
vi.mock('@/lib/pdfScheduleText', () => ({ extractPdfScheduleLines: async () => extract.lines }))

/** What the dialog sent to be written: the provider has no server here. */
const importSchedule = vi.hoisted(() => vi.fn())
vi.mock('@/contexts/DataContext', async (original) => {
  const actual = await original<typeof import('@/contexts/DataContext')>()
  return { ...actual, useAppData: () => ({ ...actual.useAppData(), importFederationSchedule: importSchedule }) }
})

const { ImportFederationCalendarModal } = await import('./ImportFederationCalendarModal')

const club = (id: string, displayName: string, over: Partial<Club> = {}): Club =>
  ({ id, affiliationNumber: '', displayName, isArchived: false, addresses: [], channels: [], ...over })
const clubs = [
  // Created by an import before #704, still in capitals: offered as it will read.
  club('lutterbach', 'LUTTERBACH SG', { affiliations: [{ federationId: 'agr', affiliationNumber: '', name: 'LUTTERBACH SG' }] }),
  club('landser', 'Landser ASL', { affiliations: [{ federationId: 'agr', affiliationNumber: '680036', organizationId: 'agr-68' }] }),
  club('kembs', 'Kembs TT', { affiliationNumber: '06680140', affiliations: [{ federationId: 'agr', affiliationNumber: '680021', name: 'KEMBS ASL TT' }] }),
  club('rixheim', 'Rixheim PPA', { affiliationNumber: '06680011' }),
]
const seasons: Season[] = [{ id: '27', displayName: '2026/2027', status: 'active' }]
const phases: Phase[] = [
  { id: 'phase-agr-27-1', seasonId: '27', name: 'Phase 1', displayName: '2026/2027 Phase 1', status: 'active', federationId: 'agr' },
  { id: 'phase-agr-27-2', seasonId: '27', name: 'Phase 2', displayName: '2026/2027 Phase 2', status: 'upcoming', federationId: 'agr' },
]
const competitions: Competition[] = [
  { id: 'c-agr', displayName: 'Championnat Messieurs', categories: [], federationId: 'agr', sortOrder: 0, isArchived: false },
  { id: 'c-bas', displayName: 'Championnat du Bas-Rhin', categories: [], federationId: 'agr', sortOrder: 1, isArchived: false },
  { id: 'c-haut', displayName: 'Championnat du Haut-Rhin', categories: [], federationId: 'agr', sortOrder: 2, isArchived: false },
]
const organizations = [
  { id: 'agr-68', type: 'Committee', identifier: '68', name: 'Haut-Rhin', federationId: 'agr' },
  { id: 'agr-67', type: 'Committee', identifier: '67', name: 'Bas-Rhin', federationId: 'agr' },
]

type Placed = Pick<DataState, 'groups' | 'teams' | 'matchDays' | 'games' | 'gameAvailabilities'> & Partial<Pick<DataState, 'players' | 'competitions'>>

const NOTHING: Placed = { groups: [], teams: [], matchDays: [], games: [], gameAvailabilities: [] }

/** The API's relay of the AGR's site: silent unless a test makes it answer. */
const relay = vi.fn<(ref: { page: string; championnat?: string; site?: string }) => string | null>()
beforeEach(() => {
  relay.mockReset().mockReturnValue(null)
  importSchedule.mockReset().mockResolvedValue({
    ok: true, summary: { created: { division: true, group: true, clubs: 1, teams: 4, matchDays: 2, games: 4 }, updatedGames: 0 },
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const html = url === '/api/agr-directory' ? relay(JSON.parse(init!.body as string)) : null
    return html === null ? new Response(null, { status: 502 }) : Response.json({ html })
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

function open(
  viewerClubId?: string, divisions: Division[] = [], lines = PROM_HONNEUR_A_PHASE_1, phaseList = phases,
  placed: Placed = NOTHING,
) {
  extract.lines = lines
  mount(viewerClubId, divisions, phaseList, placed)
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['%PDF'], 'Eq2-P1.pdf', { type: 'application/pdf' })] } })
}

function mount(viewerClubId?: string, divisions: Division[] = [], phaseList = phases, placed: Placed = NOTHING) {
  render(
    <DataProvider
      initialData={{
        divisions, clubs, seasons, phases: phaseList, competitions, organizations, competitionGroups: [],
        federations: mockFederations, players: [], playerSeasonCategories: [],
        playerSeasonLicences: [], memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
        playerPhasePoints: [], gameSelections: [], users: [], ...placed,
      }}
    >
      <ImportFederationCalendarModal federationId="agr" viewerClubId={viewerClubId} onClose={() => {}} />
    </DataProvider>,
  )
}

const clubSelect = (name: string) =>
  within(screen.getByText(name).closest('li')!).getByRole('combobox') as HTMLSelectElement

describe('ImportFederationCalendarModal', () => {
  it('reads the calendar and proposes the phase, the competition and the clubs it knows', async () => {
    open('landser')
    expect(await screen.findByText('Prom. HONNEUR · Poule A · Phase 1')).toBeInTheDocument()
    expect(screen.getByText(/7 journées \(J1 à J7\), 28 rencontres, 7 clubs/)).toBeInTheDocument()
    expect((screen.getByLabelText('Phase') as HTMLSelectElement).value).toBe('phase-agr-27-1')
    // Landser is AGR Haut-Rhin (#692): its organisation, and that organisation's championship.
    expect((screen.getByLabelText('Organisation') as HTMLSelectElement).value).toBe('agr-68')
    expect((screen.getByLabelText('Compétition') as HTMLSelectElement).value).toBe('c-haut')
    fireEvent.change(screen.getByLabelText('Organisation'), { target: { value: 'agr-67' } })
    expect((screen.getByLabelText('Compétition') as HTMLSelectElement).value).toBe('c-bas')
    fireEvent.change(screen.getByLabelText('Organisation'), { target: { value: 'agr-68' } })
    // Landser by its display name, Kembs by its AGR name, the rest to create.
    expect(clubSelect('LANDSER ASL').value).toBe('landser')
    expect(clubSelect('KEMBS ASL TT').value).toBe('kembs')
    expect(clubSelect('SPECHBACH MJC').value).toBe('')
    // Named as the import will write them (#708): created spelled for people.
    expect(clubSelect('SPECHBACH MJC').selectedOptions[0].textContent).toBe('Créer « Spechbach MJC »')
    expect(screen.getByText('KIRCHBERG/NIEDERBRUCK 4 JOUE A NIEDERBRUCK')).toBeInTheDocument()
    expect(within(clubSelect('SPECHBACH MJC')).getByRole('option', { name: 'Lutterbach SG' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importer' })).toBeEnabled()
  })

  it('asks what phase 2 is, and starts from what the division already says (#649)', async () => {
    open('landser', [{
      id: 'd1', phaseId: 'phase-agr-27-1', displayName: 'Prom. Honneur', rank: 1, playersPerGame: 4,
      isArchived: false, secondPhase: 'return_leg',
    }])
    const select = await screen.findByLabelText('Phase 2') as HTMLSelectElement
    expect(select.value).toBe('return_leg')
    expect(screen.getByText(/le calendrier de la phase 2 les datera/)).toBeInTheDocument()
  })

  it('asks who captains the club’s own team, and no other (#852)', async () => {
    const player = (id: string, clubId: string): Player => ({
      id, firstName: id, lastName: 'Dubois', licenseNumber: '', phone: '', status: 'active', clubId,
    })
    open('landser', [], PROM_HONNEUR_A_PHASE_1, phases, {
      groups: [], teams: [], matchDays: [], games: [], gameAvailabilities: [],
      players: [player('Lou', 'landser'), player('Kim', 'kembs')],
    })
    const [select, ...others] = await screen.findAllByLabelText(/^Capitaine — /)
    expect(others).toEqual([])
    expect(select).toHaveAccessibleName(/Landser ASL/)
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['À désigner plus tard', 'Lou Dubois'])
  })

  it('will not let a club admin import a poule their club is not in', async () => {
    open('rixheim')
    expect(await screen.findByText(/Votre club doit figurer dans ce calendrier/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled()
  })

  it('says so when the file is not an AGR calendar', async () => {
    extract.lines = []
    render(
      <DataProvider initialData={{
        divisions: [], clubs, seasons, phases, competitions, competitionGroups: [],
        federations: mockFederations, groups: [], teams: [], players: [], playerSeasonCategories: [],
        playerSeasonLicences: [], memberGroups: [], trainings: [], trainingSessions: [], trainingAvailabilities: [],
        playerPhasePoints: [], matchDays: [], games: [], gameAvailabilities: [], gameSelections: [], users: [],
      }}>
        <ImportFederationCalendarModal federationId="agr" onClose={() => {}} />
      </DataProvider>,
    )
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'scan.pdf', { type: 'application/pdf' })] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('pas de texte lisible')
  })

  it('proposes the phase’s division the calendar means — « Prom. HONNEUR » is « Promotion Honneur » (#647)', async () => {
    open('landser', [
      { id: 'd-exc', phaseId: 'phase-agr-27-1', displayName: 'Excellence', rank: 1, playersPerGame: 4, isArchived: false, competitionId: 'c-haut' },
      { id: 'd-ph', phaseId: 'phase-agr-27-1', displayName: 'Promotion Honneur', rank: 4, playersPerGame: 4, isArchived: false, competitionId: 'c-haut' },
    ])
    const division = await screen.findByLabelText('Division') as HTMLSelectElement
    expect(division.value).toBe('d-ph')
    // Changeable, and « create » stays offered.
    expect(within(division).getAllByRole('option').map((o) => o.textContent))
      .toEqual(['Créer « Prom. HONNEUR »', 'Excellence', 'Promotion Honneur'])
  })

  it('names the teams it takes out of another poule, and what leaves with them (#763)', async () => {
    const team = (id: string, clubId: string, number: number) => ({
      id, clubId, phaseId: 'phase-agr-27-1', number, divisionId: 'd-pe', groupId: 'g-wrong', gameLocationId: '', defaultDay: '',
      defaultTime: '', captainId: '', playerIds: [], isArchived: false,
    })
    open('landser', [
      { id: 'd-pe', phaseId: 'phase-agr-27-1', displayName: 'Promotion Excellence', rank: 2, playersPerGame: 4, isArchived: false, competitionId: 'c-haut' },
      { id: 'd-ph', phaseId: 'phase-agr-27-1', displayName: 'Promotion Honneur', rank: 4, playersPerGame: 4, isArchived: false, competitionId: 'c-haut' },
    ], PROM_HONNEUR_A_PHASE_1, phases, {
      groups: [{ id: 'g-wrong', divisionId: 'd-pe', number: 2, teamIds: ['t-landser-2', 't-kembs-4'], isArchived: false }],
      teams: [team('t-landser-2', 'landser', 2), team('t-kembs-4', 'kembs', 4)],
      matchDays: [{ id: 'md-1', groupId: 'g-wrong', number: 1, date: '2026-09-25' }],
      games: [{ id: 'g-1', matchDayId: 'md-1', homeTeamId: 't-landser-2', awayTeamId: 't-kembs-4' }],
      gameAvailabilities: [{ gameId: 'g-1', playerId: 'p-1', status: 'available' }],
    })
    const alert = await screen.findByText(/Ces équipes sont déjà dans une autre poule de la phase/)
    expect(alert).toHaveTextContent('Landser ASL 2 — Promotion Excellence · Poule B')
    expect(alert).toHaveTextContent('Kembs TT 4 — Promotion Excellence · Poule B')
    expect(alert).toHaveTextContent('Leurs 1 rencontre(s) dans l’ancienne poule sont supprimées, avec les disponibilités et compositions déjà saisies.')
  })

  it('chooses no phase for a phase-2 calendar when the AGR has no phase 2, and says so', async () => {
    open(undefined, [], PROM_HONNEUR_A_PHASE_2, phases.slice(0, 1))
    expect(await screen.findByText(/La phase 2 2026\/2027 de l’AGR n’existe pas encore/)).toBeInTheDocument()
    expect(screen.getByLabelText('Phase')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled()
    // Chosen by hand anyway, the mismatch is said.
    fireEvent.change(screen.getByLabelText('Phase'), { target: { value: 'phase-agr-27-1' } })
    expect(screen.getByText('Ce calendrier est celui de la phase 2, pas de 2026/2027 Phase 1.')).toBeInTheDocument()
  })
})

// #857 — the same review, opened on a calendar of the AGR's own site.
describe('from the AGR’s site', () => {
  const member = (id: string, firstName: string, lastName: string, licence?: string): Player => ({
    id, firstName, lastName, licenseNumber: '', phone: '', status: 'active', clubId: 'landser',
    ...(licence ? { licences: [{ federationId: 'agr', number: licence }] } : {}),
  })
  const players = [member('greg', 'Gregory', 'Dupont', '351101'), member('lucas', 'Lucas', 'Martin', '1251100'), member('lou', 'Lou', 'Dubois')]
  const withPlayers: Placed = { ...NOTHING, players }
  const pickPhase1 = async () => fireEvent.click(await screen.findByRole('button', { name: 'Landser ASL 2 — phase 1' }))
  beforeEach(() => { relay.mockImplementation(agrPage) })

  it('offers the club’s own teams first, then every poule, and says which are imported', async () => {
    mount('landser', [{ id: 'd', phaseId: 'phase-agr-27-1', displayName: 'Excellence', rank: 1, playersPerGame: 4, isArchived: false, competitionId: 'c-haut' }], phases, {
      ...NOTHING, groups: [{ id: 'g', divisionId: 'd', number: 1, teamIds: [], isArchived: false }],
      matchDays: [{ id: 'md', groupId: 'g', number: 1, date: '2026-09-25' }],
      games: [{ id: 'x', matchDayId: 'md', homeTeamId: 'a', awayTeamId: 'b', date: '2026-09-25' }],
    })
    expect(await screen.findByRole('button', { name: 'Landser ASL 1 — phase 1, déjà importée' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Landser ASL 2 — phase 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Landser ASL 2 — phase 2' })).toBeInTheDocument()
    expect(within(screen.getByLabelText('Une autre poule')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Choisir une poule…', 'Excellence · Poule A — importée', 'Promotion Honneur · Poule A', 'Cadets · Poule A', 'Promotion Honneur · Poule A',
    ])
  })

  it('proposes the published captain and players, and sends each club’s number', async () => {
    mount('landser', [], phases, withPlayers)
    await pickPhase1()
    expect(await screen.findByText('Promotion Honneur · Poule A · Phase 1')).toBeInTheDocument()
    expect(screen.getByLabelText('Organisation')).toHaveValue('agr-68')
    expect(screen.getByLabelText('Capitaine — Landser ASL 2')).toHaveValue('greg')
    expect(screen.getByLabelText('Reprendre les titulaires publiés par l’AGR')).toBeChecked()
    // Somebody the club does not hold is named, not dropped.
    expect(screen.getByText(/Landser ASL 2 : Lucas Martin\..*Pas encore dans le club : BERNARD Jean pierre/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Importer un autre calendrier' }))
    expect(importSchedule.mock.calls[0][0]).toMatchObject({
      competitionId: 'c-haut', organizationId: 'agr-68', division: 'Promotion Honneur', poolNumber: 1, playersPerGame: 4,
      captains: [{ club: 'LANDSER ASL', number: 2, playerId: 'greg' }],
      rosters: [{ club: 'LANDSER ASL', number: 2, playerIds: ['lucas'] }],
      clubs: expect.arrayContaining([
        { name: 'LANDSER ASL', clubId: 'landser', number: '680036' }, { name: 'KEMBS ASL TT', clubId: 'kembs', number: '680032' },
        { name: 'SPECHBACH MJC', clubId: null, number: '680063' },
      ]),
    })
    expect(await screen.findByText('Vos équipes')).toBeInTheDocument()
  })

  it('imposes nothing: another captain, none, or no roster', async () => {
    mount('landser', [], phases, withPlayers)
    await pickPhase1()
    fireEvent.change(await screen.findByLabelText('Capitaine — Landser ASL 2'), { target: { value: '' } })
    expect(screen.getByLabelText('Capitaine — Landser ASL 2')).toHaveValue('')
    fireEvent.click(screen.getByLabelText('Reprendre les titulaires publiés par l’AGR'))
    fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
    await screen.findByRole('button', { name: 'Fermer' })
    expect(importSchedule.mock.calls[0][0]).toMatchObject({ captains: [] })
    expect(importSchedule.mock.calls[0][0]).not.toHaveProperty('rosters')
  })

  it('leaves alone a player already in another team, and a roster already made', async () => {
    const team = (id: string, number: number, playerIds: string[]) => ({
      id, clubId: 'landser', phaseId: 'phase-agr-27-1', number, divisionId: '', groupId: '', gameLocationId: '', defaultDay: '',
      defaultTime: '', captainId: '', playerIds, isArchived: false,
    })
    mount('landser', [], phases, { ...withPlayers, teams: [team('t1', 1, ['lucas', 'greg'])] })
    await pickPhase1()
    expect(await screen.findByText(/Déjà dans une autre équipe, ou hors de cette compétition : Lucas Martin/)).toBeInTheDocument()
    // Nobody left to take, so nothing to tick — and a captain the list does not offer is not chosen in silence.
    expect(screen.queryByLabelText('Reprendre les titulaires publiés par l’AGR')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Capitaine — Landser ASL 2')).toHaveValue('')
  })

  it('never files the youth among the seniors, whose numbers they share (#855)', async () => {
    mount(undefined, [], phases)
    fireEvent.change(await screen.findByLabelText('Poule'), { target: { value: '99|JEUNES|1|CADETS|A' } })
    expect(await screen.findByText('Cadets · Poule A · Phase 1')).toBeInTheDocument()
    expect(screen.getByLabelText('Compétition')).toHaveValue('')
    expect(screen.getByText(/« Championnat Jeunes du Haut-Rhin » n’existe pas encore/)).toBeInTheDocument()
    expect(screen.getByLabelText('Joueurs par rencontre')).toHaveValue('3')
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled()
  })

  it('leaves the PDF when the site does not answer, and tries again', async () => {
    relay.mockReturnValue(null)
    mount('landser')
    expect(await screen.findByText(/Le site de l’AGR ne répond pas/)).toBeInTheDocument()
    expect(screen.getByText('Ou choisir le PDF du calendrier…')).toBeInTheDocument()
    relay.mockImplementation(agrPage)
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('Vos équipes')).toBeInTheDocument()
  })
})

// #858 — the Bas-Rhin's site: its sectors, its formats, its ententes.
describe('from the AGR’s site, in the Bas-Rhin', () => {
  const division = (id: string, over: Partial<Division>): Division =>
    ({ id, phaseId: 'phase-agr-27-1', displayName: 'Promotion Honneur', rank: 1, playersPerGame: 4, isArchived: false, competitionId: 'c-bas', organizationId: 'agr-67', ...over })
  beforeEach(() => { relay.mockImplementation((ref) => (ref.site === '67' ? agr67Page(ref) : agrPage(ref))) })
  const choose = async (key: string) => fireEvent.change(await screen.findByLabelText('Poule'), { target: { value: key } })

  it('lets the general admin choose the site, and lists its poules sector by sector', async () => {
    mount()
    expect(await screen.findByRole('option', { name: 'Cadets · Poule A' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Organisation'), { target: { value: '67' } })
    await screen.findAllByRole('option', { name: 'Division I · Poule A' })
    expect(within(screen.getByLabelText('Poule')).getAllByRole('group').map((g) => g.getAttribute('label'))).toEqual([
      'Phase 1 · Messieurs', 'Phase 1 · Erstein - Sélestat · Messieurs', 'Phase 1 · Haguenau - Wissembourg · Messieurs',
    ])
  })

  it('files the poule in its own sector’s division, with how it is played there', async () => {
    mount(undefined, [division('stras', { sector: '2' }), division('hag', { sector: '4', rank: 2 })])
    fireEvent.change(await screen.findByLabelText('Organisation'), { target: { value: '67' } })
    await choose('4|MESSIEURS|1|PROMOTION HONNEUR|A')
    expect(await screen.findByText('Promotion Honneur · Poule A · Phase 1 · Haguenau - Wissembourg')).toBeInTheDocument()
    expect(screen.getByLabelText('Division')).toHaveValue('hag')
    expect(screen.getByRole('option', { name: 'Promotion Honneur · Haguenau - Wissembourg' })).toBeInTheDocument()
    expect(screen.getByLabelText('Joueurs par rencontre')).toHaveDisplayValue('4 (18 parties)')
    fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
    await screen.findByRole('button', { name: 'Importer un autre calendrier' })
    expect(importSchedule.mock.calls[0][0]).toMatchObject({
      divisionId: 'hag', organizationId: 'agr-67', sector: '4', playersPerGame: 4, scoreTotal: 18, competitionId: 'c-bas',
    })
  })

  it('proposes a division of no known sector only while this poule may be its own', async () => {
    mount(undefined, [division('blank', {})])
    fireEvent.change(await screen.findByLabelText('Organisation'), { target: { value: '67' } })
    await choose('4|MESSIEURS|1|PROMOTION HONNEUR|A')
    expect(await screen.findByText(/elle prendra celui du calendrier, Haguenau - Wissembourg/)).toBeInTheDocument()
    expect(screen.getByText(/enregistrée à 4 joueurs et 14 parties par rencontre.*si c’est 4 joueurs et 18 parties/)).toBeInTheDocument()
  })

  it('creates one beside a poule A of other clubs', async () => {
    mount(undefined, [division('blank', {})], phases, { ...NOTHING, groups: [{ id: 'g', divisionId: 'blank', number: 1, teamIds: [], isArchived: false }] })
    fireEvent.change(await screen.findByLabelText('Organisation'), { target: { value: '67' } })
    await choose('4|MESSIEURS|1|PROMOTION HONNEUR|A')
    await screen.findByText('Promotion Honneur · Poule A · Phase 1 · Haguenau - Wissembourg')
    expect(screen.getByLabelText('Division')).toHaveValue('')
  })

  it('files the entente of the club’s own team under the club', async () => {
    const landser = clubs.find((c) => c.id === 'landser')!
    const was = landser.affiliations
    landser.affiliations = [{ federationId: 'agr', affiliationNumber: '670901', organizationId: 'agr-67' }]
    try {
      mount('landser')
      fireEvent.click(await screen.findByRole('button', { name: /1 — phase 1/ }))
      expect(await screen.findByLabelText('ENT. SOULTZ S/F/BREMMELBACH')).toHaveValue('landser')
    } finally { landser.affiliations = was }
  })
})

// #852 — an invited club fills its own corner of data every club shares: with
// no championship of its own, a Bas-Rhin calendar used to fall in the Haut-Rhin's.
describe('never another organisation’s championship', () => {
  const only = (...ids: string[]): Placed => ({ ...NOTHING, competitions: competitions.filter((c) => ids.includes(c.id)) })
  const division = (over: Partial<Division>): Division =>
    ({ id: 'd', phaseId: 'phase-agr-27-1', displayName: 'Promotion Honneur', rank: 1, playersPerGame: 4, isArchived: false, competitionId: 'c-haut', organizationId: 'agr-68', ...over })

  async function asBasRhinClub(divisions: Division[], placed: Placed) {
    relay.mockImplementation((ref) => (ref.site === '67' ? agr67Page(ref) : agrPage(ref)))
    const landser = clubs.find((c) => c.id === 'landser')!
    const was = landser.affiliations
    landser.affiliations = [{ federationId: 'agr', affiliationNumber: '670901' }]
    try {
      mount('landser', divisions, phases, placed)
      fireEvent.click(await screen.findByRole('button', { name: /1 — phase 1/ }))
      await screen.findByText('Promotion Honneur · Poule A · Phase 1 · Haguenau - Wissembourg')
    } finally { landser.affiliations = was }
  }

  it('waits for the Bas-Rhin’s when only the Haut-Rhin’s exists', async () => {
    await asBasRhinClub([division({})], only('c-haut'))
    expect(screen.getByLabelText('Compétition')).toHaveValue('')
    expect(within(screen.getByLabelText('Compétition')).queryByText('Championnat du Haut-Rhin')).toBeNull()
    expect(screen.getByText(/« Championnat du Bas-Rhin » n’existe pas encore/)).toBeInTheDocument()
    // The Haut-Rhin's division of the same name is not offered either.
    expect(within(screen.getByLabelText('Division')).getAllByRole('option')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled()
  })

  it('knows a neutral name by the divisions already in it', async () => {
    await asBasRhinClub([division({ competitionId: 'c-agr' })], only('c-agr'))
    expect(screen.getByLabelText('Compétition')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled()
  })

  it('does not double a division left in the wrong championship: it is put right first', async () => {
    await asBasRhinClub([division({ organizationId: 'agr-67', sector: '4' })], only('c-haut', 'c-bas'))
    expect(screen.getByLabelText('Compétition')).toHaveValue('c-bas')
    expect(screen.getByText(/est rangée dans « Championnat du Haut-Rhin », le championnat d’une autre organisation/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled()
  })

  it('shows a club admin what the calendar settles, without letting them change it', async () => {
    open('landser', [division({})])
    expect(await screen.findByLabelText('Division')).toHaveValue('d')
    for (const label of ['Organisation', 'Phase', 'Compétition', 'Division']) expect(screen.getByLabelText(label)).toBeDisabled()
    expect(screen.getByLabelText('Joueurs par rencontre')).toBeEnabled()
  })

  it('asks the general admin which organisation a PDF is from', async () => {
    open(undefined, [])
    expect(await screen.findByText(/Dites d’abord de quelle organisation/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Organisation'), { target: { value: 'agr-67' } })
    expect(screen.getByLabelText('Compétition')).toHaveValue('c-bas')
    expect(screen.getByRole('button', { name: 'Importer' })).toBeEnabled()
  })
})
