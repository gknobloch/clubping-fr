import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ErrorBoundary } from './ErrorBoundary'

const reportError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/reportError', () => ({ reportError, SITE_VERSION: 'abc1234' }))

// #887 — a broken screen is said, not blank.
const Broken = () => { throw new Error('no such team') }

describe('ErrorBoundary', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); reportError.mockClear() })
  afterEach(() => vi.restoreAllMocks())

  it('shows a way out, and reports what broke', () => {
    render(<ErrorBoundary><Broken /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('Quelque chose s’est mal passé')
    expect(screen.getByRole('button', { name: 'Recharger' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Revenir à l’accueil' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: 'Signaler un problème' }).getAttribute('href')).toMatch(/^mailto:clubping@leskno\.fr.*abc1234/)
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ message: 'no such team' }),
      { source: 'screen', componentStack: expect.stringContaining('Broken') })
  })

  it('keeps what is around it, and tries again on another page', () => {
    const at = (path: string, page: React.ReactNode) => (
      <><nav>Menu</nav><ErrorBoundary resetKey={path}>{page}</ErrorBoundary></>
    )
    const { rerender } = render(at('/equipes', <Broken />))
    expect(screen.getByText('Menu')).toBeInTheDocument()
    rerender(at('/joueurs', <p>Les joueurs</p>))
    expect(screen.getByText('Les joueurs')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
