import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { useAuth } from '@/contexts/AuthContext'
import { clubPageFederations, ownFederations } from '@/lib/adminScope'
import { clubFederationIds, federationChoices, federationOfPhase } from '@/lib/federations'
import type { Club, Federation, Phase } from '@/types'

/**
 * The federation the member is looking at, one for the whole site (#852).
 * Each screen used to keep its own « FFTT | AGR », so opening an AGR team and
 * coming back fell on the FFTT, and Journées never knew what Équipes was on.
 * Kept for the tab: a reload stays on it, a new visit starts afresh.
 */
type FederationInUse = readonly [string | undefined, (federationId: string) => void]

const FederationContext = createContext<FederationInUse | null>(null)

/** The phase last looked at in each federation, by federation id. */
type ChosenPhases = readonly [Readonly<Record<string, string>>, (federationId: string, phaseId: string) => void]

const PhaseContext = createContext<ChosenPhases | null>(null)

const withPhase = (federationId: string, phaseId: string) => (prev: Readonly<Record<string, string>>) =>
  prev[federationId] === phaseId ? prev : { ...prev, [federationId]: phaseId }

const KEY = 'pp-club-federation'
const PHASES_KEY = 'pp-club-phases'

function stored(): string | undefined {
  try {
    return sessionStorage.getItem(KEY) ?? undefined
  } catch {
    return undefined
  }
}

function storedPhases(): Record<string, string> {
  try {
    const held: unknown = JSON.parse(sessionStorage.getItem(PHASES_KEY) ?? '{}')
    return held && typeof held === 'object' && !Array.isArray(held) ? held as Record<string, string> : {}
  } catch {
    return {}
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
  const [phases, setPhases] = useState(storedPhases)
  const setPhase = useCallback((federationId: string, phaseId: string) => setPhases(withPhase(federationId, phaseId)), [])
  useEffect(() => {
    try {
      sessionStorage.setItem(PHASES_KEY, JSON.stringify(phases))
    } catch {
      // As above.
    }
  }, [phases])
  const chosenPhases = useMemo(() => [phases, setPhase] as const, [phases, setPhase])
  return (
    <FederationContext.Provider value={value}>
      <PhaseContext.Provider value={chosenPhases}>{children}</PhaseContext.Provider>
    </FederationContext.Provider>
  )
}

function useChosenPhases(): ChosenPhases {
  const shared = useContext(PhaseContext)
  // A screen rendered on its own, in a test, keeps its choice to itself.
  const [own, setOwn] = useState<Readonly<Record<string, string>>>({})
  const choose = useCallback((federationId: string, phaseId: string) => setOwn(withPhase(federationId, phaseId)), [])
  return shared ?? [own, choose]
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

/** Looking at a team or a match is looking at its federation and its phase: both stay in force after. */
export function useViewedPhase(phaseId: string | undefined) {
  const { phases } = useAppData()
  const [, setCurrent] = useFederationInUse()
  const [, setPhase] = useChosenPhases()
  const phase = phaseId ? phases?.find((p) => p.id === phaseId) : undefined
  const federationId = phase && federationOfPhase(phase)
  const viewed = phase?.id
  useEffect(() => {
    if (!federationId || !viewed) return
    setCurrent(federationId)
    setPhase(federationId, viewed)
  }, [federationId, viewed, setCurrent, setPhase])
}

/**
 * [the phase a list shows, choose another], among those of `scope` — the
 * federation in force. The one last looked at in that federation, on any
 * screen (#852): paging to phase 1 on Équipes leaves Journées on phase 1. Each
 * federation keeps its own, so switching there and back loses neither; until
 * somebody chose, `scope.defaultPhase`. `opening` is what a link names.
 */
export function usePhaseInUse(
  scope: { federationId: string; phases: Phase[]; defaultPhase: Phase | undefined },
  opening?: string,
): [Phase | undefined, (phaseId: string) => void] {
  const { phases: all } = useAppData()
  const [chosen, setPhase] = useChosenPhases()
  const [pending, setPending] = useState(opening)
  const { federationId, phases, defaultPhase } = scope
  // Filed under the phase's own federation: a team or a link may name one of the other.
  const choose = useCallback((phaseId: string) => {
    const phase = all?.find((p) => p.id === phaseId)
    if (phase) setPhase(federationOfPhase(phase), phaseId)
  }, [all, setPhase])
  useEffect(() => {
    if (!pending) return
    choose(pending)
    setPending(undefined)
  }, [pending, choose])
  const id = pending ?? chosen[federationId]
  return [phases.find((p) => p.id === id) ?? defaultPhase, choose]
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
