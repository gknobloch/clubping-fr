import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { FederationProvider, useFederationInUse, useViewedPhase } from './FederationContext'

vi.mock('@/contexts/DataContext', () => ({
  useAppData: () => ({ phases: [{ id: 'f1' }, { id: 'a1', federationId: 'agr' }] }),
}))

// #852 — one federation for the whole site, not one per page.
function Page({ opening }: { opening?: string }) {
  const [current, choose] = useFederationInUse(opening)
  return <button onClick={() => choose('fftt')}>{current ?? 'none'}</button>
}
function Team({ phaseId }: { phaseId?: string }) {
  useViewedPhase(phaseId)
  return null
}
const show = (page: React.ReactNode) => <FederationProvider>{page}</FederationProvider>

beforeEach(() => sessionStorage.clear())

describe('the federation in use', () => {
  it('is nobody’s choice to begin with, and outlives the page that chose it', () => {
    const { rerender } = render(show(<Page key="1" />))
    expect(screen.getByRole('button')).toHaveTextContent('none')
    fireEvent.click(screen.getByRole('button'))
    rerender(show(<Page key="2" />))
    expect(screen.getByRole('button')).toHaveTextContent('fftt')
  })

  it('is the one a link names, then the one of the team opened, then the one picked', () => {
    const { rerender } = render(show(<Page key="1" opening="agr" />))
    expect(screen.getByRole('button')).toHaveTextContent('agr')
    rerender(show(<Team phaseId="f1" />))
    rerender(show(<Page key="2" />))
    expect(screen.getByRole('button')).toHaveTextContent('fftt')
    rerender(show(<Team phaseId="a1" />))
    rerender(show(<Page key="3" />))
    expect(screen.getByRole('button')).toHaveTextContent('agr')
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('button')).toHaveTextContent('fftt')
  })

  it('survives a reload, and an unknown phase changes nothing', () => {
    const first = render(show(<Team phaseId="a1" />))
    first.unmount()
    const { rerender } = render(show(<Team phaseId="gone" />))
    rerender(show(<Page />))
    expect(screen.getByRole('button')).toHaveTextContent('agr')
  })
})
