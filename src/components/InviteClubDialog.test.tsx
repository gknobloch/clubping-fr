import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { agr67Page } from '@/lib/__fixtures__/agrBasRhin'
import { agrPage } from '@/lib/__fixtures__/agrDirectory'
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
const address = () => screen.getByLabelText('Adresse e-mail du correspondant')

beforeEach(() => {
  localStorage.clear()
  api.sendInvitation.mockReset().mockResolvedValue({ ok: true, sent: 1, failed: 0 })
  api.createInvitations.mockReset().mockResolvedValue({ results: [{ ok: true, id: 'i', token: 'a'.repeat(64) }] })
  api.agr.mockReset().mockResolvedValue('')
  api.search.mockReset().mockResolvedValue('<liste/>')
  api.detail.mockReset().mockResolvedValue(record('lea@example.fr'))
})

describe('InviteClubDialog', () => {
  it('finds a club of the AGR alone among ours, and invites that record', async () => {
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'beauval{Enter}')
    await user.click(await screen.findByRole('button', { name: /Beauval ASL.*AGR 680901.*déjà dans l’application/ }))
    expect(screen.getByLabelText('N° AGR')).toHaveValue('680901')
    expect(api.detail).not.toHaveBeenCalled()
    await user.type(address(), 'a@example.fr')
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      clubId: 'club-agr-680901', agrNumber: '680901', organizationId: 'agr-68', emails: ['a@example.fr'],
    })
  })

  it('finds a club in the AGR’s directory, and proposes its correspondent’s addresses (#857)', async () => {
    api.agr.mockImplementation(async (ref: { page: string }, site: string) => (site === '67' ? agr67Page(ref) : agrPage(ref)))
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'landser{Enter}')
    await user.click(await screen.findByRole('button', { name: /Landser ASL.*AGR 680036/ }))
    expect(await screen.findByText('Adresse publiée par l’AGR : Léa Dubois.')).toBeInTheDocument()
    expect(address()).toHaveValue('lea.dubois@example.fr, club@example.fr')
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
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
    await user.click(await screen.findByRole('button', { name: /Rohrwiller AS.*AGR 670904/ }))
    expect(await screen.findByText('Adresse publiée par l’AGR : Léo Morel.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Créer le lien' }))
    expect(api.createInvitations.mock.calls[0][0][0]).toMatchObject({
      agrNumber: '670904', organizationId: 'agr-67', emails: ['leo.morel@example.fr'], venue: { city: 'Rohrwiller' },
    })
  })

  it('a town lists the AGR’s clubs beside the FFTT’s, however many those are', async () => {
    api.agr.mockImplementation(async (_: unknown, site: string) => (site === '67' ? '<option value="670109">STBG CTS</option>' : ''))
    api.search.mockResolvedValue(`<liste>${Array.from({ length: 15 }, (_, i) =>
      `<club><numero>066709${10 + i}</numero><nom>STRASBOURG ${i}</nom></club>`).join('')}</liste>`)
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'strasbourg{Enter}')
    expect(await screen.findByRole('button', { name: /Strasbourg CTS.*AGR 670109/ })).toBeInTheDocument()
    expect(screen.getByText(/16 clubs trouvés, 13 affichés/)).toBeInTheDocument()
  })

  it('says when the AGR does not answer, and still lists the FFTT’s', async () => {
    api.agr.mockResolvedValue(null)
    api.search.mockResolvedValue('<liste><club><numero>06680903</numero><nom>VALMONT PPC</nom></club></liste>')
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'valmont{Enter}')
    expect(await screen.findByRole('button', { name: /Valmont PPC/ })).toBeInTheDocument()
    expect(screen.getByText('L’AGR ne répond pas : ses clubs ne sont pas cherchés.')).toBeInTheDocument()
  })

  it('opened on a club, proposes its correspondent’s address', async () => {
    render(<InviteClubDialog club={valmont} onClose={() => {}} />)
    expect(await screen.findByText('Adresse publiée par la FFTT : Léa Dubois.')).toBeInTheDocument()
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

  it('a number corrected after the pick is another club', async () => {
    const user = userEvent.setup()
    render(<InviteClubDialog onClose={() => {}} />)
    await user.type(screen.getByLabelText('Rechercher un club'), 'valmont{Enter}')
    await user.click(await screen.findByRole('button', { name: /Valmont TT/ }))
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
