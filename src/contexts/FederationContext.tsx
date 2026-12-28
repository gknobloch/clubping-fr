import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { useAuth } from '@/contexts/AuthContext'
import { clubPageFederations, ownFederations } from '@/lib/adminScope'
import { clubFederationIds, federationChoices, federationOfPhase } from '@/lib/federations'
import type { Club, Federation } from '@/types'

/**
 * The federation the member is looking at, one for the whole site (#852).
 * Each screen used to keep its own « FFTT | AGR », so opening an AGR team and
 * coming back fell on the FFTT, and Journées never knew what Équipes was on.
 * Kept for the tab: a reload stays on it, a new visit starts afresh.
 */
type FederationInUse = readonly [string | undefined, (federationId: string) => void]

const FederationContext = createContext<FederationInUse | null>(null)

const KEY = 'pp-club-federation'

function stored(): string | undefined {
  try {
    return sessionStorage.getItem(KEY) ?? undefined
  } catch {
    return undefined
  }
}

export function FederationProvider({ children }: { children: React.ReactNode }) {
  const [current, setState] = useState<string | undefined>(stored)
  const setCurrent = useCallback((federationId: string) => {
    setState(federationId)
    try {
      sessionStorage.setItem(KEY, federationId)
    } catch {
      // Storage refused: it still holds until the next reload.
    }
  }, [])
  const value = useMemo(() => [current, setCurrent] as const, [current, setCurrent])
  return <FederationContext.Provider value={value}>{children}</FederationContext.Provider>
}

/**
 * [the federation chosen, choose another]. `opening` is what a link names — a
 * journée's phase, say: in force from the first render, and for every screen
 * after. Undefined until somebody chose; `phaseScope` then takes the club's
 * first, as it does when the choice is not one the club has.
 */
export function useFederationInUse(opening?: string): FederationInUse {
  const shared = useContext(FederationContext)
  // A screen rendered on its own, in a test, keeps its choice to itself.
  const own = useState<string | undefined>(undefined)
  const [current, setCurrent] = shared ?? own
  const [pending, setPending] = useState(opening)
  useEffect(() => {
    if (!pending) return
    setCurrent(pending)
    setPending(undefined)
  }, [pending, setCurrent])
  return [pending ?? current, setCurrent]
}

/** Looking at a team or a match is looking at its federation: it stays in force after. */
export function useViewedPhase(phaseId: string | undefined) {
  const { phases } = useAppData()
  const [, setCurrent] = useFederationInUse()
  const phase = phaseId ? phases?.find((p) => p.id === phaseId) : undefined
  const federationId = phase && federationOfPhase(phase)
  useEffect(() => {
    if (federationId) setCurrent(federationId)
  }, [federationId, setCurrent])
}

/**
 * The federations of their club the member is part of (#877): what `phaseScope`
 * and `federationChoices` narrow the switch to. Undefined = all the club's.
 */
export function useOwnFederations(club: Club | undefined): string[] | undefined {
  const { user } = useAuth()
  const { players = [], teams = [], phases = [] } = useAppData()
  return useMemo(
    () => ownFederations(user, club, { members: players, teams, phases }),
    [user, club, players, teams, phases],
  )
}

/**
 * Which federation's side of a club its page shows — its administrators, its
 * competitions (#877). `federationId` is undefined for a club of one
 * federation, where there is nothing to tell apart.
 */
export function useClubFederation(club: Club | undefined): {
  options: Federation[]
  federationId: string | undefined
  choose: (federationId: string) => void
} {
  const { user } = useAuth()
  const { users = [], players = [], teams = [], phases = [], federations = [] } = useAppData()
  const [chosen, choose] = useFederationInUse()
  if (!club || clubFederationIds(club).length < 2) return { options: [], federationId: undefined, choose }
  const own = clubPageFederations(user, club, { users, members: players, teams, phases })
  const options = federationChoices(federations, club, own)
  return { options, federationId: (options.find((f) => f.id === chosen) ?? options[0])?.id, choose }
}
