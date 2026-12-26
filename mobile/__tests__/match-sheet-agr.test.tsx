import { fireEvent, render, screen } from '@testing-library/react-native'
import { MatchSheet } from '@/components/MatchSheet'

// ---------------------------------------------------------------------------
// Feuille de match AGR — #650. Ses lettres partent de U à l'extérieur, et à
// quatre le mieux classé joue en V : la feuille s'ouvre en l'y plaçant. La
// règle est `@shared/lib/matchSheet`, testée à part ; ici, que l'app la lit.
// ---------------------------------------------------------------------------

const four = [
  { id: 'a', firstName: 'Léa', lastName: 'Arnold', points: '45' },
  { id: 'b', firstName: 'Marc', lastName: 'Bauer', points: '25' },
  { id: 'c', firstName: 'Noé', lastName: 'Christ', points: '60' },
  { id: 'd', firstName: 'Ugo', lastName: 'Dietrich', points: '30' },
]

const open = (federationId: string, isHome: boolean, over: Partial<Parameters<typeof MatchSheet>[0]> = {}) =>
  render(
    <MatchSheet
      matchup="Kembs ASL TT 4 – Landser ASL 2"
      clubName="Landser ASL"
      affiliationNumber="680036"
      players={four}
      side={isHome ? 'home' : 'away'}
      federationId={federationId}
      onClose={() => {}}
      {...over}
    />,
  )

describe('MatchSheet at the AGR (#650)', () => {
  it('letters the visitors from U and opens with the best ranked in V', () => {
    open('agr', false)
    for (const l of ['U', 'V', 'W', 'X']) expect(screen.getByText(l)).toBeTruthy()
    expect(screen.queryByText('Z')).toBeNull()
    // Rows read top to bottom: Léa (U), then Marc in V.
    const lastNames = screen.getAllByText(/^(Arnold|Bauer|Christ|Dietrich)$/).map((n) => n.props.children)
    expect(lastNames).toEqual(['Arnold', 'Bauer', 'Christ', 'Dietrich'])
    expect(screen.getByText('Le mieux classé joue en A à domicile, en V à l’extérieur.')).toBeTruthy()
    // The value alone, where it repeats on every line (#735).
    expect(screen.getByText('45')).toBeTruthy()
    expect(screen.queryByText(/Classement \d/)).toBeNull()
  })

  it('opens at home with the best ranked in A', () => {
    open('agr', true)
    const lastNames = screen.getAllByText(/^(Arnold|Bauer|Christ|Dietrich)$/).map((n) => n.props.children)
    expect(lastNames).toEqual(['Bauer', 'Arnold', 'Christ', 'Dietrich'])
  })

  it('keeps the FFTT’s letters and free order', () => {
    open('fftt', false)
    for (const l of ['W', 'X', 'Y', 'Z']) expect(screen.getByText(l)).toBeTruthy()
    expect(screen.queryByText(/mieux classé/)).toBeNull()
  })
})

describe('MatchSheet — order and letters kept (#869)', () => {
  it('saves the letters, and the order they come with', () => {
    const onChange = jest.fn()
    open('agr', true, { onChange })
    fireEvent.press(screen.getByTestId('sheet-letters-away'))
    // Marc, the best ranked, in V.
    expect(onChange).toHaveBeenCalledWith(['a', 'b', 'c', 'd'], 'away')
    expect(screen.getByTestId('sheet-drag-a')).toBeTruthy()
  })

  it('is read by whoever does not run the team', () => {
    open('fftt', true)
    expect(screen.queryByTestId('sheet-drag-a')).toBeNull()
    expect(screen.getByTestId('sheet-letters-away').props.accessibilityState.disabled).toBe(true)
  })

  it('locks the official sheet’s, as it is', () => {
    const onChange = jest.fn()
    open('agr', true, { onChange, locked: true })
    const lastNames = screen.getAllByText(/^(Arnold|Bauer|Christ|Dietrich)$/).map((n) => n.props.children)
    expect(lastNames).toEqual(['Arnold', 'Bauer', 'Christ', 'Dietrich'])
    expect(screen.queryByTestId('sheet-drag-a')).toBeNull()
    fireEvent.press(screen.getByTestId('sheet-letters-away'))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText('Ordre et lettres de la feuille officielle importée.')).toBeTruthy()
  })
})
