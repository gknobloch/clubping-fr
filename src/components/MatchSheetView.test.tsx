import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MatchSheetView, type MatchSheetPlayer } from './MatchSheetView'

// #383 — the aid for filling the official sheet at the table; #869 — saved.

const players: MatchSheetPlayer[] = [
  { id: 'p1', firstName: 'Hugo', lastName: 'Bernard', license: '9900015', points: '1200' },
  { id: 'p2', firstName: 'Inès', lastName: 'Bernard', license: '9900020' },
  { id: 'p3', firstName: 'Paul', lastName: 'Martin', license: '9900011', points: '900' },
]

type Props = Parameters<typeof MatchSheetView>[0]

/** The sheet over a line-up that keeps what `onChange` saves, as the match screen does. */
function Held({ onChange, ...props }: Props) {
  const [ids, setIds] = useState(props.players.map((p) => p.id))
  const [side, setSide] = useState(props.side)
  return (
    <MatchSheetView
      {...props}
      players={ids.map((id) => props.players.find((p) => p.id === id)!)}
      side={side}
      onChange={onChange && ((next, at) => { onChange(next, at); setIds(next); setSide(at) })}
    />
  )
}

const setup = (overrides: Partial<Props> = {}) =>
  render(
    <Held
      matchup="Rixheim PPA 5 – Kembs TT 3"
      clubName="Rixheim PPA"
      affiliationNumber="06680011"
      players={players}
      side="home"
      onChange={vi.fn()}
      onClose={vi.fn()}
      {...overrides}
    />,
  )

/** Position letters, in row order. */
const letters = () =>
  screen.getAllByRole('listitem').map((li) => (li.textContent ?? '').trim().charAt(0))

const names = () =>
  screen.getAllByRole('listitem').map((li) => (li.textContent ?? '').replace(/[▲▼]/g, '').slice(1, 12))

describe('MatchSheetView (#383)', () => {
  it('shows the club identity and the line-up', () => {
    setup()
    expect(screen.getByText('Rixheim PPA')).toBeInTheDocument()
    expect(screen.getByText('06680011')).toBeInTheDocument()
    expect(screen.getByText('Joueurs (3)')).toBeInTheDocument()
    expect(screen.getByText('9900015')).toBeInTheDocument()
  })

  // Unset points arrive as '' from the roster, which must read as missing
  // rather than as an empty "pts".
  it('renders missing points as a dash', () => {
    setup({ players: [{ id: 'p1', firstName: 'Hugo', lastName: 'Bernard', points: '' }] })
    // Two dashes: no licence on this line either.
    expect(screen.getAllByText('—')).toHaveLength(2)
    expect(screen.queryByText(/pts/)).not.toBeInTheDocument()
  })

  it('prints points at the FFTT and the classement alone at the AGR (#646, #735)', () => {
    const { unmount } = setup()
    expect(screen.getByText('1200 pts')).toBeInTheDocument()
    unmount()
    setup({ federationId: 'agr', players: [{ id: 'p1', firstName: 'Hugo', lastName: 'Bernard', points: '45' }] })
    expect(screen.getByText('45')).toBeInTheDocument()
    expect(screen.queryByText(/Classement/)).not.toBeInTheDocument()
  })

  it('defaults to A.. at home and ..Z away', () => {
    const { unmount } = setup({ side: 'home' })
    expect(letters()).toEqual(['A', 'B', 'C'])
    unmount()

    setup({ side: 'away' })
    expect(letters()).toEqual(['X', 'Y', 'Z'])
  })

  it('switches letter set on demand', async () => {
    setup({ side: 'home' })
    await userEvent.click(screen.getByRole('button', { name: 'XYZ' }))
    expect(letters()).toEqual(['X', 'Y', 'Z'])
  })

  // The letter belongs to the position on the sheet, not to the player, so
  // reordering moves names while A, B, C stay top to bottom.
  it('reorders players while the letters stay in place', async () => {
    setup()
    expect(names()[0]).toContain('Hugo')

    await userEvent.click(screen.getByRole('button', { name: /Descendre Hugo/ }))

    expect(names()[0]).toContain('Inès')
    expect(names()[1]).toContain('Hugo')
    expect(letters()).toEqual(['A', 'B', 'C'])
  })

  it('cannot move the first row up or the last row down', () => {
    setup()
    expect(screen.getByRole('button', { name: /Monter Hugo/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Descendre Paul/ })).toBeDisabled()
  })

  it('saves the order and the letters (#869)', async () => {
    const onChange = vi.fn()
    setup({ onChange })
    await userEvent.click(screen.getByRole('button', { name: /Descendre Hugo/ }))
    expect(onChange).toHaveBeenLastCalledWith(['p2', 'p1', 'p3'], 'home')
    await userEvent.click(screen.getByRole('button', { name: 'XYZ' }))
    expect(onChange).toHaveBeenLastCalledWith(['p2', 'p1', 'p3'], 'away')
    expect(screen.queryByText(/n'est pas enregistré/)).not.toBeInTheDocument()
  })

  it('is read by whoever does not run the team', () => {
    setup({ onChange: undefined })
    expect(screen.queryByRole('button', { name: /Descendre/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'XYZ' })).toBeDisabled()
  })

  it('locks the official sheet’s order and letters, as they are (#869)', () => {
    // The AGR's reserved line is not enforced on what was actually played.
    setup({
      locked: true, side: 'away', federationId: 'agr',
      players: [...players, { id: 'p4', firstName: 'Zoé', lastName: 'Zimmer', points: '25' }],
    })
    expect(letters()).toEqual(['U', 'V', 'W', 'X'])
    expect(names()[3]).toContain('Zoé')
    expect(screen.queryByRole('button', { name: /Descendre/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ABCD' })).toBeDisabled()
    expect(screen.getByText('Ordre et lettres de la feuille officielle importée.')).toBeInTheDocument()
  })

  it('points at the line-up step when nothing is picked yet', () => {
    setup({ players: [] })
    expect(screen.getByText(/Aucun joueur sélectionné/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ABC' })).not.toBeInTheDocument()
  })

  describe('at the AGR (#650)', () => {
    const four: MatchSheetPlayer[] = [
      { id: 'a', firstName: 'Léa', lastName: 'Arnold', points: '45' },
      { id: 'b', firstName: 'Marc', lastName: 'Bauer', points: '25' },
      { id: 'c', firstName: 'Noé', lastName: 'Christ', points: '60' },
      { id: 'd', firstName: 'Ugo', lastName: 'Dietrich', points: '30' },
    ]

    it('letters the away side from U, and opens with the best ranked in V', () => {
      setup({ federationId: 'agr', side: 'away', players: four })
      expect(letters()).toEqual(['U', 'V', 'W', 'X'])
      expect(names()[1]).toContain('Marc')
      expect(screen.getByText('Le mieux classé joue en A à domicile, en V à l’extérieur.')).toBeInTheDocument()
    })

    it('refuses a move that takes the best ranked off their line, and says why', async () => {
      setup({ federationId: 'agr', side: 'home', players: four })
      expect(names()[0]).toContain('Marc')
      await userEvent.click(screen.getByRole('button', { name: /Descendre Marc/ }))
      expect(names()[0]).toContain('Marc')
      expect(screen.getByRole('alert')).toHaveTextContent('En A, le mieux classé de l’équipe (classement 25)')
      // The rest moves freely.
      await userEvent.click(screen.getByRole('button', { name: /Descendre Noé/ }))
      expect(names()[3]).toContain('Noé')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('re-places the best ranked when the side changes', async () => {
      setup({ federationId: 'agr', side: 'home', players: four })
      await userEvent.click(screen.getByRole('button', { name: 'UVWX' }))
      expect(names()[1]).toContain('Marc')
    })
  })
})
