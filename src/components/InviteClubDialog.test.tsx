import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Club } from '@/types'
import { InviteClubDialog } from './InviteClubDialog'

const landser: Club = {
  id: 'club-agr-680901', affiliationNumber: '', displayName: 'Beauval ASL', isArchived: false,
  addresses: [], channels: [], affiliations: [{ federationId: 'agr', affiliationNumber: '680901', organizationId: 'agr-68' }],
}
const valmont: Club = {
  id: 'club-fftt-06680902', affiliationNumber: '06680902', displayName: 'Valmont TT', isArchived: false, addresses: [], channels: [],
}
const api = vi.hoisted(() => ({ createInvitations: vi.fn(), search: vi.fn(), detail: vi.fn() }))
vi.mock('@/contexts/DataContext', () => ({ useAppData: () => ({ clubs: [landser, valmont] }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ token: null }) }))
vi.mock('@/lib/invitationsApi', () => ({ createInvitations: api.createInvitations }))
vi.mock('@/lib/ffttClub', async (original) => ({
  ...(await original<typeof import('@/lib/ffttClub')>()),
  fetchClubSearchXmlFromBrowser: api.search,
  fetchClubDetailXmlFromBrowser: api.detail,
}))

const record = (mail: string) => `<liste><club><numero>06680902</numero><nom>VALMONT TT</nom>
  <nomcor>DUBOIS</nomcor><prenomcor>Léa</prenomcor><mailcor>${mail}</mailcor></club></liste>`
const address = () => screen.getByLabelText('Adresse e-mail du correspondant')

beforeEach(() => {
  api.createInvitations.mockReset().mockResolvedValue({ results: [{ ok: true, id: 'i', token: 'a'.repeat(64) }] })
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
    await vi.waitFor(() => expect(screen.queryByText('Lecture de la fiche FFTT…')).not.toBeInTheDocument())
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
})
