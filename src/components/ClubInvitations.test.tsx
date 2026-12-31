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
vi.mock('@/contexts/DataContext', () => ({ useAppData: () => ({ clubs: [] }) }))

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
    expect(await screen.findByText(
      'Léa Dubois · lea.dubois@example.fr · pour FFTT, Paul Simon · paul.simon@example.fr · pour AGR'.replace('Léa', 'Lea'),
    )).toBeInTheDocument()
    expect(screen.queryByText(warning)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Créer 2 liens' }))
    expect(api.createInvitations.mock.calls[0][0][0].people).toMatchObject([{ federations: ['fftt'] }, { federations: ['agr'] }])
  })
  it('warns when a club of both has two people and the file does not say', async () => {
    await review('Club;N° FFTT;N° AGR;Emails\nVALMONT TT;06680902;680902;"lea@example.fr, paul@example.fr"\n')
    expect(await screen.findByText(warning)).toBeInTheDocument()
  })
})
