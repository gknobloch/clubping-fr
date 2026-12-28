import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { agr67Page } from '@/lib/__fixtures__/agrBasRhin'
import { AGR_CLUB, agrPage } from '@/lib/__fixtures__/agrDirectory'
import type { Club } from '@/types'
import { InviteClubDialog } from './InviteClubDialog'

const landser: Club = {
  id: 'club-agr-680901', affiliationNumber: '', displayName: 'Beauval ASL', isArchived: false,
  addresses: [], channels: [], affiliations: [{ federationId: 'agr', affiliationNumber: '680901', organizationId: 'agr-68' }],
}
const valmont: Club = {
  id: 'club-fftt-06680902', affiliationNumber: '06680902', displayName: 'Valmont TT', isArchived: false, addresses: [], channels: [],
}
const api = vi.hoisted(() => ({ createInvitations: vi.fn(), sendInvitation: vi.fn(), search: vi.fn(), detail: vi.fn(), agr: vi.fn() }))
vi.mock('@/contexts/DataContext', () => ({ useAppData: () => ({ clubs: [landser, valmont], fetchAgrDirectory: api.agr }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({
  token: null, user: { firstName: 'Jade', lastName: 'Morel' },
  profiles: [
    { id: 'a', role: 'player', clubId: 'x', clubName: 'Clairval TT' },
    { id: 'b', role: 'player', clubId: 'y', clubName: 'Autreville TT', managed: true },
  ],
}) }))
vi.mock('@/lib/invitationsApi', () => ({
  createInvitations: api.createInvitations, sendInvitation: api.sendInvitation,
}))
vi.mock('@/lib/ffttClub', async (original) => ({
  ...(await original<typeof import('@/lib/ffttClub')>()),
  fetchClubSearchXmlFromBrowser: api.search,
  fetchClubDetailXmlFromBrowser: api.detail,
}))

const record = (mail: string) => `<liste><club><numero>06680902</numero><nom>VALMONT TT</nom>
  <nomcor>DUBOIS</nomcor><prenomcor>Léa</prenomcor><mailcor>${mail}</mailcor></club></liste>`
const address = () => screen.getByLabelText('Adresse e-mail')
const people = () => api.createInvitations.mock.calls[0][0][0].people

beforeEach(() => {
  localStorage.clear()
  api.sendInvitation.mockReset().mockResolvedValue({ ok: true })
  api.createInvitations.mockReset().mockImplementation(async (drafts: Array<{ people: Array<{ email: string }> }>) => ({
    results: [{ ok: true, id: 'i', links: drafts[0].people.map((p, n) => ({ email: p.email, token: 'ab'[n].repeat(64) })) }],
  }))
  api.agr.mockReset().mockResolvedValue('')
  api.search.mockReset().mockResolvedValue('<liste/>')
  api.detail.mockReset().mockResolvedValue(record('lea@example.fr'))
})

describe('InviteClubDialog', () => {
  it('finds a club of the AGR alone among ours, and invites that record', async () => {
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'beauval{Enter}')
    await user.click(await screen.findByRole('checkbox', { name: /Beauval ASL.*AGR 680901.*déjà dans l’application/ }))
    expect(screen.getByLabelText('N° AGR')).toHaveValue('680901')
    expect(api.detail).not.toHaveBeenCalled()
    await user.type(address(), 'a@example.fr')
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      clubId: 'club-agr-680901', agrNumber: '680901', organizationId: 'agr-68', people: [{ email: 'a@example.fr', firstName: '', lastName: '' }],
    })
  })

  it('finds a club in the AGR’s directory, and proposes its correspondent’s addresses (#857)', async () => {
    api.agr.mockImplementation(async (ref: { page: string }, site: string) => (site === '67' ? agr67Page(ref) : agrPage(ref)))
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'landser{Enter}')
    await user.click(await screen.findByRole('checkbox', { name: /Landser ASL.*AGR 680036/ }))
    expect(await screen.findByText('Adresses publiées par l’AGR. Correspondant : Léa Dubois.')).toBeInTheDocument()
    expect(screen.getByLabelText('Adresse e-mail 1')).toHaveValue('lea.dubois@example.fr')
    expect(screen.getByLabelText('Prénom 1')).toHaveValue('Léa')
    // Not hers, and it names nobody: left to be typed.
    expect(screen.getByLabelText('Adresse e-mail 2')).toHaveValue('club@example.fr')
    expect(screen.getByLabelText('Nom 2')).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))
    expect(people()).toEqual([
      { email: 'lea.dubois@example.fr', firstName: 'Léa', lastName: 'Dubois' }, { email: 'club@example.fr', firstName: '', lastName: '' },
    ])
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      clubName: 'Landser ASL', agrNumber: '680036', agrName: 'LANDSER ASL', organizationId: 'agr-68', ffttNumber: '',
      venue: { label: 'Salle Communale', street: 'Rue du Stade', postalCode: '', city: 'Landser' },
    })
  })

  it('finds a club of the Bas-Rhin on its own site (#858)', async () => {
    api.agr.mockImplementation(async (ref: { page: string }, site: string) => (site === '67' ? agr67Page(ref) : agrPage(ref)))
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'rohrwiller{Enter}')
    await user.click(await screen.findByRole('checkbox', { name: /Rohrwiller AS.*AGR 670904/ }))
    expect(await screen.findByText('Adresse publiée par l’AGR. Correspondant : Léo Morel.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      agrNumber: '670904', organizationId: 'agr-67', people: [{ email: 'leo.morel@example.fr', firstName: 'Léo', lastName: 'Morel' }], venue: { city: 'Rohrwiller' },
    })
  })

  // « Kembs TT » at the FFTT is « KEMBS ASL TT » at the AGR (#852).
  const kembs = (first: string, last: string, mail: string) => {
    api.search.mockResolvedValue('<liste><club><numero>06680140</numero><nom>KEMBS TT</nom></club></liste>')
    api.detail.mockResolvedValue(`<liste><club><numero>06680140</numero><nom>KEMBS TT</nom>
      <nomcor>DUBOIS</nomcor><prenomcor>Léa</prenomcor><mailcor>lea@example.fr</mailcor></club></liste>`)
    api.agr.mockImplementation(async (ref: { page: string }, site: string) => (site === '67' ? '' : ref.page === 'clubs' ? agrPage(ref)
      : AGR_CLUB.replace('LANDSER  ASL ( 680036 )', 'KEMBS  ASL TT ( 680032 )').replace('L&eacute;a DUBOIS', `${first} ${last}`)
        .replace(/<textarea([^>]*)>[^<]*/, `<textarea$1>${mail}`)))
  }
  /** By its number: its line at the AGR is not in the list, so it is asked below. */
  const inviteKembs = async () => {
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), '06680140{Enter}')
    await user.click(await screen.findByRole('checkbox', { name: /Kembs TT.*FFTT 06680140/ }))
    return user
  }

  it('the same correspondent in both federations makes one invitation for both', async () => {
    kembs('Lea', 'DUBOIS', 'autre@example.fr')
    const user = await inviteKembs()
    const both = await screen.findByRole('checkbox', { name: /aussi à l’AGR, n° 680032, avec Léa Dubois : l’invitation couvre les deux/ })
    expect(both).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      clubName: 'Kembs TT', ffttNumber: '06680140', agrNumber: '680032', agrName: 'KEMBS ASL TT', organizationId: 'agr-68',
      people: [{ email: 'lea@example.fr' }],
    })
  })

  it('unticked, it covers the federation picked and no other', async () => {
    kembs('Léa', 'DUBOIS', 'lea@example.fr')
    const user = await inviteKembs()
    // Named by both, so they run both.
    expect(await screen.findByRole('checkbox', { name: 'AGR' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'FFTT' })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: /les deux fédérations/ }))
    expect(screen.queryByRole('checkbox', { name: 'AGR' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({ ffttNumber: '06680140', agrNumber: '', agrName: '', organizationId: '' })
  })

  it('another correspondent keeps them apart, until invited too', async () => {
    kembs('Paul', 'MOREL', 'paul.morel@example.fr')
    const user = await inviteKembs()
    expect(await screen.findByText(/Le même club à l’AGR \? « KEMBS ASL TT », n° 680032, avec un autre correspondant : Paul Morel/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({ ffttNumber: '06680140', agrNumber: '', people: [{ email: 'lea@example.fr' }] })
  })

  it('and once invited beside the first, both federations are covered', async () => {
    kembs('Paul', 'MOREL', 'paul.morel@example.fr')
    const user = await inviteKembs()
    await user.click(await screen.findByRole('button', { name: /C’est le même club/ }))
    expect(screen.getByRole('checkbox', { name: /avec Paul Morel : l’invitation couvre les deux/ })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      ffttNumber: '06680140', agrNumber: '680032', people: [{ email: 'lea@example.fr' }, { email: 'paul.morel@example.fr' }],
    })
  })

  const kembsOfOurs: Club = {
    ...valmont, id: 'club-fftt-06680140', affiliationNumber: '06680140', displayName: 'Kembs TT',
    affiliations: [{ federationId: 'agr', affiliationNumber: '680032', organizationId: 'agr-68' }],
  }

  it('a club with both numbers has both correspondents invited', async () => {
    kembs('Paul', 'MOREL', 'paul.morel@example.fr')
    const user = userEvent.setup()
    render(<InviteClubDialog club={kembsOfOurs} onClose={() => {}} />)
    expect(await screen.findByText(
      'Adresses publiées par la FFTT et l’AGR. Correspondants : Léa Dubois (FFTT), Paul Morel (AGR).',
    )).toBeInTheDocument()
    // Each runs the side that names them (#877), until ticked otherwise.
    const paul = screen.getByRole('group', { name: 'Administre 2' })
    expect(within(paul).getByRole('checkbox', { name: 'AGR' })).toBeChecked()
    expect(within(paul).getByRole('checkbox', { name: 'AGR' })).toBeDisabled()
    expect(within(paul).getByRole('checkbox', { name: 'FFTT' })).not.toBeChecked()
    // One of them taken off is said, and can be put back.
    await user.click(screen.getByRole('button', { name: 'Retirer paul.morel@example.fr' }))
    expect(screen.getByText('Correspondant à l’AGR : Paul Morel, sans invitation pour l’instant.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'L’inviter aussi' }))
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      clubId: 'club-fftt-06680140', ffttNumber: '06680140', agrNumber: '680032',
      people: [
        { email: 'lea@example.fr', firstName: 'Léa', federations: ['fftt'] },
        { email: 'paul.morel@example.fr', firstName: 'Paul', federations: ['agr'] },
      ],
    })
    // The links say whose each is.
    expect(screen.getByText('Kembs TT (AGR)')).toBeInTheDocument()
  })

  it('ticked for the other side too, one of them runs the whole club', async () => {
    kembs('Paul', 'MOREL', 'paul.morel@example.fr')
    const user = userEvent.setup()
    render(<InviteClubDialog club={kembsOfOurs} onClose={() => {}} />)
    const lea = await screen.findByRole('group', { name: 'Administre 1' })
    await user.click(within(lea).getByRole('checkbox', { name: 'AGR' }))
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))
    expect(people()[0]).not.toHaveProperty('federations')
    expect(people()[1]).toMatchObject({ federations: ['agr'] })
  })

  it('and one alone when both name the same person', async () => {
    kembs('Léa', 'DUBOIS', 'autre@example.fr')
    render(<InviteClubDialog club={kembsOfOurs} onClose={() => {}} />)
    expect(await screen.findByText('Adresse publiée par la FFTT. Correspondant : Léa Dubois.')).toBeInTheDocument()
    expect(address()).toHaveValue('lea@example.fr')
    expect(screen.queryByText(/sans invitation/)).not.toBeInTheDocument()
  })

  it('says which federation could not be read', async () => {
    kembs('Paul', 'MOREL', 'paul.morel@example.fr')
    api.agr.mockResolvedValue(null)
    render(<InviteClubDialog club={kembsOfOurs} onClose={() => {}} />)
    expect(await screen.findByText(/par la FFTT\. .*La fiche AGR n’a pas pu être lue : ajoutez son correspondant\./)).toBeInTheDocument()
  })

  it('the second number typed by hand brings its correspondent too', async () => {
    kembs('Paul', 'MOREL', 'paul.morel@example.fr')
    const user = await inviteKembs()
    await screen.findByText(/Le même club à l’AGR/)
    await user.type(screen.getByLabelText('N° AGR'), '680032')
    expect(await screen.findByLabelText('Adresse e-mail 2')).toHaveValue('paul.morel@example.fr')
    expect(screen.queryByText(/Le même club à l’AGR/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      ffttNumber: '06680140', agrNumber: '680032', agrName: 'KEMBS ASL TT', organizationId: 'agr-68',
    })
  })

  it('works from the AGR’s side too', async () => {
    kembs('Léa', 'DUBOIS', 'lea@example.fr')
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), '680032{Enter}')
    await user.click(await screen.findByRole('checkbox', { name: /Kembs ASL TT.*AGR 680032/ }))
    expect(await screen.findByRole('checkbox', { name: /aussi à la FFTT, n° 06680140, avec Léa Dubois/ })).toBeChecked()
    // The FFTT's name prevails.
    expect(screen.getByLabelText('Nom du club')).toHaveValue('Kembs TT')
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({ clubName: 'Kembs TT', ffttNumber: '06680140', agrNumber: '680032', agrName: 'KEMBS ASL TT', organizationId: 'agr-68' })
  })

  it('ticking a club ticks it in the other federation too, under its FFTT name, for both correspondents', async () => {
    kembs('Paul', 'MOREL', 'paul.morel@example.fr')
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'kembs{Enter}')
    const agr = await screen.findByRole('checkbox', { name: /Kembs ASL TT.*AGR 680032/ })
    const fftt = screen.getByRole('checkbox', { name: /Kembs TT.*FFTT 06680140/ })
    await user.click(agr)
    expect(agr).toBeChecked()
    expect(fftt).toBeChecked()
    expect(screen.getByLabelText('Nom du club')).toHaveValue('Kembs TT')
    expect(screen.getByLabelText('N° FFTT')).toHaveValue('06680140')
    expect(screen.getByLabelText('N° AGR')).toHaveValue('680032')
    expect(await screen.findByText(/Correspondants : Léa Dubois \(FFTT\), Paul Morel \(AGR\)\./)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      clubName: 'Kembs TT', ffttNumber: '06680140', agrNumber: '680032', agrName: 'KEMBS ASL TT', organizationId: 'agr-68',
      people: [{ email: 'lea@example.fr' }, { email: 'paul.morel@example.fr' }],
    })
  })

  it('unticked, the other federation is left out and not asked about again', async () => {
    kembs('Léa', 'DUBOIS', 'lea@example.fr')
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'kembs{Enter}')
    const fftt = await screen.findByRole('checkbox', { name: /Kembs TT.*FFTT 06680140/ })
    await user.click(fftt)
    await user.click(screen.getByRole('checkbox', { name: /Kembs ASL TT.*AGR 680032/ }))
    expect(screen.getByLabelText('N° AGR')).toHaveValue('')
    await waitFor(() => expect(address()).toHaveValue('lea@example.fr'))
    expect(screen.queryByText(/aussi à l’AGR|Le même club à l’AGR/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({ clubName: 'Kembs TT', ffttNumber: '06680140', agrNumber: '', agrName: '' })
  })

  it('nothing ticked empties the form', async () => {
    kembs('Léa', 'DUBOIS', 'lea@example.fr')
    const user = await inviteKembs()
    await waitFor(() => expect(address()).toHaveValue('lea@example.fr'))
    await user.click(screen.getByRole('checkbox', { name: /Kembs TT.*FFTT 06680140/ }))
    expect(screen.getByLabelText('Nom du club')).toHaveValue('')
    expect(screen.getByLabelText('N° FFTT')).toHaveValue('')
    expect(address()).toHaveValue('')
  })

  it('a town lists the AGR’s clubs beside the FFTT’s, however many those are', async () => {
    api.agr.mockImplementation(async (_: unknown, site: string) => (site === '67' ? '<option value="670109">STBG CTS</option>' : ''))
    api.search.mockResolvedValue(`<liste>${Array.from({ length: 15 }, (_, i) =>
      `<club><numero>066709${10 + i}</numero><nom>STRASBOURG ${i}</nom></club>`).join('')}</liste>`)
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'strasbourg{Enter}')
    expect(await screen.findByRole('checkbox', { name: /Strasbourg CTS.*AGR 670109/ })).toBeInTheDocument()
    expect(screen.getByText(/16 clubs trouvés, 13 affichés/)).toBeInTheDocument()
  })

  it('says when the AGR does not answer, and still lists the FFTT’s', async () => {
    api.agr.mockResolvedValue(null)
    api.search.mockResolvedValue('<liste><club><numero>06680903</numero><nom>VALMONT PPC</nom></club></liste>')
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'valmont{Enter}')
    expect(await screen.findByRole('checkbox', { name: /Valmont PPC/ })).toBeInTheDocument()
    expect(screen.getByText('L’AGR ne répond pas : ses clubs ne sont pas cherchés.')).toBeInTheDocument()
  })

  it('opened on a club, proposes its correspondent’s address', async () => {
    render(<InviteClubDialog club={valmont} onClose={() => {}} />)
    expect(await screen.findByText('Adresse publiée par la FFTT. Correspondant : Léa Dubois.')).toBeInTheDocument()
    expect(address()).toHaveValue('lea@example.fr')
    expect(screen.queryByLabelText('Rechercher un club')).not.toBeInTheDocument()
  })

  it('never replaces an address typed here', async () => {
    let answer: (xml: string) => void = () => {}
    api.detail.mockReturnValue(new Promise<string>((r) => { answer = r }))
    const user = userEvent.setup()
    render(<InviteClubDialog club={valmont} onClose={() => {}} />)
    await user.type(address(), 'moi@example.fr')
    answer(record('lea@example.fr'))
    await waitFor(() => expect(screen.queryByText('Lecture de la fiche FFTT…')).not.toBeInTheDocument())
    expect(address()).toHaveValue('moi@example.fr')
  })

  it('several addresses in one field become as many people, each named by their own', async () => {
    api.detail.mockResolvedValue(null)
    const user = userEvent.setup()
    render(<InviteClubDialog club={valmont} onClose={() => {}} />)
    await user.type(address(), 'lea.dubois@example.fr, paul.simon@example.fr')
    await user.tab()
    expect(screen.getByLabelText('Prénom 2')).toHaveValue('Paul')
    await user.clear(screen.getByLabelText('Prénom 1'))
    await user.type(screen.getByLabelText('Prénom 1'), 'Léa')
    await user.click(screen.getByRole('button', { name: 'Ajouter une personne' }))
    await user.type(screen.getByLabelText('Adresse e-mail 3'), 'pas une adresse')
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))
    expect(screen.getByRole('alert')).toHaveTextContent('« pas une adresse » n’est pas une adresse e-mail.')
    await user.click(screen.getByRole('button', { name: 'Retirer pas une adresse' }))
    await user.click(screen.getByRole('button', { name: 'Créer les 2 liens' }))

    // Each their own link, and their own greeting.
    await user.click(await screen.findByRole('button', { name: 'Envoyer les 2 invitations' }))
    expect(await screen.findByText('Envoyée à paul.simon@example.fr')).toBeInTheDocument()
    expect(api.sendInvitation.mock.calls.map(([, token, text]) => [token[0], text.split('\n')[0], text.includes(`/invitation/${token}`)]))
      .toEqual([['a', 'Bonjour Léa,', true], ['b', 'Bonjour Paul,', true]])
  })

  it('a number corrected after the pick is another club', async () => {
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'valmont{Enter}')
    await user.click(await screen.findByRole('checkbox', { name: /Valmont TT/ }))
    await screen.findByText(/Adresse publiée/)
    await user.clear(screen.getByLabelText('N° FFTT'))
    await user.type(screen.getByLabelText('N° FFTT'), '06680909')
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    const [draft] = api.createInvitations.mock.calls[0][0]
    expect(draft).toMatchObject({ ffttNumber: '06680909', venue: { street: '' } })
    expect(draft).not.toHaveProperty('clubId')
  })

  it('says when the FFTT does not answer, and when nothing is found', async () => {
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'inconnu{Enter}')
    expect(await screen.findByText(/Aucun club trouvé/)).toBeInTheDocument()
    api.search.mockResolvedValue(null)
    await user.click(screen.getByRole('button', { name: 'Rechercher' }))
    expect(await screen.findByText(/La FFTT ne répond pas/)).toBeInTheDocument()
  })

  it('sends the invitation only when asked, as it reads on screen', async () => {
    const user = userEvent.setup()
    render(<InviteClubDialog club={valmont} onClose={() => {}} />)
    await waitFor(() => expect(address()).toHaveValue('lea@example.fr'))
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    const message = await screen.findByLabelText('Message de l’invitation')
    expect(screen.getByText(/rien n’est encore parti/)).toBeInTheDocument()
    expect(api.sendInvitation).not.toHaveBeenCalled()

    // Without its link it would invite nobody to anything.
    await user.clear(message)
    expect(screen.getByRole('alert')).toHaveTextContent('{lien}')
    expect(screen.getByRole('button', { name: 'Envoyer l’invitation' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Revenir au texte proposé' }))

    await user.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }))
    expect(await screen.findByText('Envoyée à lea@example.fr')).toBeInTheDocument()
    const [id, token, text] = api.sendInvitation.mock.calls[0]
    expect([id, token]).toEqual(['i', 'a'.repeat(64)])
    // The correspondent's first name, and the sender's own club — not one they only manage.
    expect(text).toMatch(/^Bonjour Léa,/)
    expect(text).toContain('Je suis Jade Morel et je joue à Clairval.')
    expect(text).toContain(`/invitation/${'a'.repeat(64)}`)
    expect(screen.queryByRole('button', { name: 'Envoyer l’invitation' })).toBeNull()
  })

  it('says what was not sent, and lets it be tried again', async () => {
    api.sendInvitation.mockRejectedValueOnce(new Error('L’invitation n’a pas pu être envoyée.'))
    const user = userEvent.setup()
    render(<InviteClubDialog club={valmont} onClose={() => {}} />)
    await waitFor(() => expect(address()).toHaveValue('lea@example.fr'))
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    await user.click(await screen.findByRole('button', { name: 'Envoyer l’invitation' }))
    expect(await screen.findByText('L’invitation n’a pas pu être envoyée.')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Envoyer l’invitation' }))
    expect(await screen.findByText('Envoyée à lea@example.fr')).toBeInTheDocument()
  })
})
