import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { Club, Federation, Player } from '@/types'
import { AddToClubDialog } from './AddToClubDialog'

// #644 — Gilles, at Rixheim for the FFTT, joins Landser for the AGR. The rule
// for who may is in src/lib/linkedProfiles.spec.ts and the copy in the API's
// suite; here, what the dialog asks and what it sends.

const federations: Federation[] = [
  { id: 'fftt', displayName: 'Fédération française de tennis de table', shortName: 'FFTT', isImported: true, sortOrder: 0 },
  { id: 'agr', displayName: 'AGR Tennis de Table', shortName: 'AGR', isImported: false, sortOrder: 1 },
]
const landser: Club = {
  id: 'club-agr-680036', affiliationNumber: '', displayName: 'Landser ASL', isArchived: false,
  addresses: [], channels: [], affiliations: [{ federationId: 'agr', affiliationNumber: '680036' }],
}
const gilles: Player = {
  id: 'p-gilles', firstName: 'Gilles', lastName: 'Knobloch', licenseNumber: '6810333',
  email: 'gilles@club.fr', phone: '', status: 'active', clubId: 'club-fftt-06680011',
}

const data = vi.hoisted(() => ({
  addProfileInClub: vi.fn(),
  federations: [] as Federation[],
}))
vi.mock('@/contexts/DataContext', () => ({ useAppData: () => data }))
const fftt = vi.hoisted(() => ({ fetchFfttPlayerFromBrowser: vi.fn() }))
vi.mock('@/lib/ffttPlayers', async (original) => ({ ...(await original<object>()), ...fftt }))
const session = vi.hoisted(() => ({ role: 'general_admin' }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', role: session.role } }) }))

beforeEach(() => {
  data.federations = federations
  session.role = 'general_admin'
  data.addProfileInClub.mockReset()
})

const renderDialog = (player: Player = gilles) => render(
  <MemoryRouter initialEntries={['/joueurs/p-gilles']}>
    <Routes>
      <Route path="/joueurs/p-gilles" element={<AddToClubDialog player={player} clubs={[landser]} onClose={() => {}} />} />
      <Route path="/joueurs/:id" element={<p>Fiche ouverte</p>} />
    </Routes>
  </MemoryRouter>,
)

describe('AddToClubDialog', () => {
  it("asks for the receiving club's licences only, and opens the new profile", async () => {
    data.addProfileInClub.mockResolvedValue({ ok: true, id: 'p-new' })
    const user = userEvent.setup()
    renderDialog()
    expect(screen.queryByLabelText('N° licence FFTT')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('N° licence AGR'), ' 1251178 ')
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))

    expect(data.addProfileInClub).toHaveBeenCalledWith('p-gilles', {
      clubId: 'club-agr-680036', licenseNumber: '', licences: [{ federationId: 'agr', number: '1251178' }],
    })
    expect(await screen.findByText('Fiche ouverte')).toBeInTheDocument()
  })

  it('says the API refusal, with a way to the profile already there', async () => {
    data.addProfileInClub.mockResolvedValue({ ok: false, message: 'Ce licencié a déjà un profil dans ce club.', id: 'p-old' })
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Ce licencié a déjà un profil dans ce club.')
    await user.click(screen.getByRole('button', { name: 'Voir ce profil' }))
    expect(screen.getByText('Fiche ouverte')).toBeInTheDocument()
  })

  it('warns that a licensee without an address will not be linked', () => {
    renderDialog({ ...gilles, email: undefined })
    expect(screen.getByText(/ne seront pas reliés/)).toBeInTheDocument()
  })

  describe('for a club admin (#870)', () => {
    const listed = (over: object = {}) => ({
      licence: '6812345', firstName: gilles.firstName, lastName: gilles.lastName, clubNumber: '06680011', clubName: 'RIXHEIM PPA',
      points: '', category: '', ...over,
    })
    const rixheim: Club = { ...landser, id: 'club-fftt-06680011', affiliationNumber: '06680011', displayName: 'Rixheim PPA', affiliations: [] }
    const add = async (number = '6812345') => {
      session.role = 'club_admin'
      const user = userEvent.setup()
      render(<MemoryRouter><AddToClubDialog player={gilles} clubs={[rixheim]} onClose={() => {}} /></MemoryRouter>)
      if (number) await user.type(screen.getByLabelText('N° licence FFTT'), number)
      await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    }

    it('adds whom the federation lists in the club under that number', async () => {
      fftt.fetchFfttPlayerFromBrowser.mockResolvedValue(listed())
      data.addProfileInClub.mockResolvedValue({ ok: true, id: 'p-new' })
      await add()
      expect(data.addProfileInClub).toHaveBeenCalledWith('p-gilles', { clubId: rixheim.id, licenseNumber: '6812345', licences: [] })
    })

    it('adds somebody without a licence, asking no federation, and says what stays behind', async () => {
      fftt.fetchFfttPlayerFromBrowser.mockClear()
      // Refused here so that the dialog stays open to be read.
      data.addProfileInClub.mockResolvedValue({ ok: false, message: 'Non' })
      await add('')
      expect(data.addProfileInClub).toHaveBeenCalledWith('p-gilles', { clubId: rixheim.id, licenseNumber: '', licences: [] })
      expect(fftt.fetchFfttPlayerFromBrowser).not.toHaveBeenCalled()
      expect(screen.getByText(/restent visibles de son autre club/)).toBeInTheDocument()
    })

    it.each([
      ['another club’s', listed({ clubNumber: '06680140', clubName: 'KEMBS TT' }), /KEMBS TT, pas à Rixheim PPA/],
      ['somebody else’s', listed({ firstName: 'Paul', lastName: 'Martin' }), /celle de Paul Martin/],
      ['an unknown number', 'not_found', /ne connaît pas/],
      ['no answer', null, /Impossible de contacter la FFTT/],
    ])('adds nobody on %s', async (_, answer, said) => {
      fftt.fetchFfttPlayerFromBrowser.mockResolvedValue(answer)
      await add()
      expect(await screen.findByRole('alert')).toHaveTextContent(said)
      expect(data.addProfileInClub).not.toHaveBeenCalled()
    })
  })

  it('says nothing of it to a club admin, who does not read another club’s addresses (#870)', () => {
    session.role = 'club_admin'
    renderDialog({ ...gilles, email: undefined })
    expect(screen.queryByText(/ne seront pas reliés/)).not.toBeInTheDocument()
  })
})
