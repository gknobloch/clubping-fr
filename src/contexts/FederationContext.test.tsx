import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { FederationProvider, useFederationInUse, usePhaseInUse, useViewedPhase } from './FederationContext'
import type { Phase } from '@/types'

vi.mock('@/contexts/DataContext', () => ({
  useAppData: () => ({ phases: [{ id: 'f1' }, { id: 'f2' }, { id: 'a1', federationId: 'agr' }] }),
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

// The phase looked at follows from list to list too, each federation its own.
describe('the phase in use', () => {
  const phases = [{ id: 'f1' }, { id: 'f2' }, { id: 'a1', federationId: 'agr' }] as Phase[]
  function List({ of = 'fftt', opening }: { of?: string; opening?: string }) {
    const own = phases.filter((p) => (p.federationId ?? 'fftt') === of)
    const [phase, choose] = usePhaseInUse({ federationId: of, phases: own, defaultPhase: own[own.length - 1] }, opening)
    return <button onClick={() => choose('f1')}>{phase?.id}</button>
  }
  const shown = () => screen.getByRole('button').textContent

  it('is the default until one is chosen, then holds from screen to screen and over a reload', () => {
    const { rerender, unmount } = render(show(<List key="1" />))
    expect(shown()).toBe('f2')
    fireEvent.click(screen.getByRole('button'))
    rerender(show(<List key="2" />))
    expect(shown()).toBe('f1')
    // The other federation has its own, and costs this one nothing.
    rerender(show(<List key="3" of="agr" />))
    expect(shown()).toBe('a1')
    unmount()
    render(show(<List />))
    expect(shown()).toBe('f1')
  })

  it('is the one of the team opened, or the one a link names', () => {
    const { rerender } = render(show(<Team phaseId="f1" />))
    rerender(show(<List key="1" />))
    expect(shown()).toBe('f1')
    rerender(show(<List key="2" opening="f2" />))
    expect(shown()).toBe('f2')
    rerender(show(<List key="3" />))
    expect(shown()).toBe('f2')
  })

  it('falls back when the stored one is gone, or unreadable', () => {
    sessionStorage.setItem('pp-club-phases', '{"fftt":"gone"}')
    render(show(<List />)).unmount()
    sessionStorage.setItem('pp-club-phases', 'nope')
    render(show(<List />))
    expect(shown()).toBe('f2')
  })
})
