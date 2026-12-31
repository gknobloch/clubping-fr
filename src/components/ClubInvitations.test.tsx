import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ClubInvitations } from './ClubInvitations'
import type { ClubInvitation, InvitationStatus } from '@/lib/clubInvitations'

const api = vi.hoisted(() => ({
  fetchInvitations: vi.fn(), deleteInvitation: vi.fn(), createInvitations: vi.fn(),
  renewInvitation: vi.fn(), revokeInvitation: vi.fn(), sendInvitation: vi.fn(),
}))
vi.mock('@/lib/invitationsApi', () => api)
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ token: null, user: null, profiles: [] }) }))
const data = vi.hoisted(() => ({
  clubs: [] as unknown[], teams: [], users: [], memberGroups: [], competitionGroups: [], mergeClubs: vi.fn(),
}))
vi.mock('@/contexts/DataContext', () => ({ useAppData: () => data }))

const invitation = (status: InvitationStatus): ClubInvitation => ({
  id: status, clubName: `Club ${status}`, ffttNumber: '06680901', agrNumber: '', agrName: '', organizationId: '', status,
  people: [{ email: 'lea@example.fr', firstName: 'Léa', lastName: 'Dubois' }],
  createdAt: '2026-12-01T10:00:00Z', expiresAt: '2099-02-01T10:00:00Z',
})

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  api.fetchInvitations.mockResolvedValue({ invitations: (['sent', 'revoked', 'expired'] as const).map(invitation) })
  api.deleteInvitation.mockResolvedValue({ ok: true })
  api.createInvitations.mockResolvedValue({ results: [] })
  data.clubs = []
  data.mergeClubs.mockReset()
})

describe('deleting an invitation (#907)', () => {
  it('is offered on a revoked or expired one, asked first, and reloads the list', async () => {
    const user = userEvent.setup()
    render(<ClubInvitations />)
    const menu = (status: string) => screen.findByRole('button', { name: `Actions — Club ${status}` })
    await user.click(await menu('sent'))
    expect(screen.getByRole('menuitem', { name: 'Révoquer' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Supprimer' })).toBeNull()
    await user.keyboard('{Escape}')
    await user.click(await menu('expired'))
    expect(screen.getByRole('menuitem', { name: 'Supprimer' })).toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(await menu('revoked'))
    await user.click(screen.getByRole('menuitem', { name: 'Supprimer' }))
    expect(api.deleteInvitation).not.toHaveBeenCalled()
    api.fetchInvitations.mockResolvedValue({ invitations: [invitation('sent')] })
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
    expect(api.deleteInvitation).toHaveBeenCalledWith('revoked', {})
    await waitFor(() => expect(screen.queryByText('Club revoked')).toBeNull())
  })
})

describe('the review of a CSV (#907)', () => {
  const review = async (csv: string) => {
    const user = userEvent.setup()
    render(<ClubInvitations />)
    await user.click(await screen.findByRole('button', { name: 'Inviter depuis un CSV' }))
    await user.upload(screen.getByLabelText('Fichier CSV'), new File([csv], 'clubs.csv', { type: 'text/csv' }))
    return user
  }
  const warning = /Chaque personne administrera la FFTT et l’AGR/

  it('says which federation each one is invited for, and sends it', async () => {
    const user = await review('Club;N° FFTT;N° AGR;Emails FFTT;Emails AGR\nVALMONT TT;06680902;680902;lea.dubois@example.fr;paul.simon@example.fr\n')
    const people = (await screen.findAllByRole('listitem')).map((li) => li.textContent)
    expect(people).toContain('FFTT : Lea Dubois · lea.dubois@example.fr')
    expect(people).toContain('AGR : Paul Simon · paul.simon@example.fr')
    expect(screen.queryByText(warning)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Créer 2 liens' }))
    expect(api.createInvitations.mock.calls[0][0][0].people).toMatchObject([{ federations: ['fftt'] }, { federations: ['agr'] }])
  })
  it('warns when a club of both has two people and the file does not say', async () => {
    await review('Club;N° FFTT;N° AGR;Emails\nVALMONT TT;06680902;680902;"lea@example.fr, paul@example.fr"\n')
    expect(await screen.findByText(warning)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toContain('FFTT et AGR : lea@example.fr')
  })

  const twoRecords = () => {
    const club = (id: string, displayName: string, affiliationNumber: string, affiliations: unknown[]) =>
      ({ id, displayName, affiliationNumber, affiliations, addresses: [], channels: [], isArchived: false })
    const fftt = club('club-fftt-06680902', 'Valmont TT', '06680902', [])
    const agr = club('club-agr-680902', 'Asl Valmont', '', [{ federationId: 'agr', affiliationNumber: '680902' }])
    data.clubs = [fftt, agr]
    data.mergeClubs.mockImplementation(async () => {
      data.clubs = [{ ...fftt, affiliations: agr.affiliations }]
      return { ok: true }
    })
  }
  const line = 'Club;N° FFTT;N° AGR;Emails\nVALMONT TT;06680902;680902;lea@example.fr\n'

  it('merges our two records of a club on the spot, then ticks its line', async () => {
    twoRecords()
    const user = await review(line)
    expect(await screen.findByRole('checkbox', { name: /VALMONT TT/ })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Fusionner « Valmont TT » et « Asl Valmont »…' }))
    const merge = screen.getByRole('dialog', { name: 'Fusionner « Valmont TT »' })
    expect(within(merge).getByTestId('merge-club-summary')).toHaveTextContent('Gardé : Valmont TT')
    await user.click(within(merge).getByRole('button', { name: 'Fusionner' }))
    expect(data.mergeClubs).toHaveBeenCalledWith('club-agr-680902', 'club-fftt-06680902')
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /VALMONT TT/ })).toBeChecked())
    expect(screen.queryByRole('button', { name: /^Fusionner/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Créer le lien' })).toBeEnabled()
  })
  it('does not tick a club that said no because it was merged', async () => {
    twoRecords()
    api.fetchInvitations.mockResolvedValue({ invitations: [{ ...invitation('declined'), ffttNumber: '06680902' }] })
    const user = await review(line)
    await user.click(await screen.findByRole('button', { name: /^Fusionner « Valmont TT » et/ }))
    await user.click(within(screen.getByRole('dialog', { name: /Fusionner/ })).getByRole('button', { name: 'Fusionner' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /VALMONT TT/ })).toBeEnabled())
    expect(screen.getByRole('checkbox', { name: /VALMONT TT/ })).not.toBeChecked()
  })
})
