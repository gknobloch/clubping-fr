import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AppState } from 'react-native'

// Minimum gap between automatic foreground refetches. A manual pull-to-refresh
// always forces a fetch and ignores this.
const FOREGROUND_REFETCH_THROTTLE_MS = 30_000
import type {
  Club,
  ClubChannel,
  Season,
  Phase,
  Division,
  Group,
  Team,
  Player,
  PlayerPhasePoints,
  MatchDay,
  Game,
  GameAvailability,
  GameSelection,
  AvailabilityOverriddenBy,
  AvailabilityStatus,
  Competition,
  CompetitionGroup,
  Federation,
  PlayerSeasonCategory,
  PlayerSeasonLicence,
  ClubFirstSteps,
  MemberGroup,
  Training,
  TrainingSession,
  TrainingAvailability,
  User,
} from '@shared/types'
import type { PlayerImportWrites } from '@shared/lib/ffttPlayers'
import { gameScore, scoreBody, withScore, withSides, type GameScore } from '@shared/lib/gameScore'
import type { SheetSide } from '@shared/lib/matchSheet'
import type { MissingGameLine } from '@shared/lib/poolResults'
import {
  MEMBER_GROUP_MESSAGES, groupNameTaken, normalizeGroupName, withGroupMembers, withMemberGroups,
  type MemberGroupResult,
} from '@shared/lib/memberGroups'
import {
  TRAINING_FAILED, trainingRefusal, validateTrainingDraft, withAddedDates, withAnswer, withSessionState,
  type TrainingDraft, type TrainingResult,
} from '@shared/lib/trainings'
import { deriveMatchDayDate } from '@shared/lib/matchdays'
import { scopeOverClub } from '@shared/lib/adminScope'
import { scopeAfterAdding, scopeAfterRemoving } from '@shared/lib/clubAdmins'
import { clubFederationIds } from '@shared/lib/federations'
import { apiUrl } from '@/constants/api'
import { dataHeaders, getSessionToken, getSessionUserId, onSessionChange } from '@/utils/api'
import { noteOwnYes } from '@/utils/storeReview'
import { clearCache, readCache, writeCache } from '@/utils/offlineCache'

const MOVE_FAILED = 'Le match n’a pas pu être modifié. Réessayez.'

// ---------------------------------------------------------------------------
// State shape
// ---------------------------------------------------------------------------
interface DataState {
  /** This is the reader's part of the data, not every club's (#889). */
  isPartial?: boolean
  /** The federations (#643) — reference data, the same for everyone. */
  federations: Federation[]
  clubs: Club[]
  seasons: Season[]
  phases: Phase[]
  divisions: Division[]
  groups: Group[]
  teams: Team[]
  players: Player[]
  playerPhasePoints: PlayerPhasePoints[]
  playerSeasonCategories: PlayerSeasonCategory[]
  playerSeasonLicences: PlayerSeasonLicence[]
  /** The member's own club's groups (#602) — every club's for a general admin. */
  memberGroups: MemberGroup[]
  /** The first steps of a club that came in by an invitation (#852). */
  clubFirstSteps: ClubFirstSteps[]
  /** The member's own club's trainings (#608), scoped like its groups. */
  trainings: Training[]
  trainingSessions: TrainingSession[]
  trainingAvailabilities: TrainingAvailability[]
  competitions: Competition[]
  /** The club's competition → group links (#604). */
  competitionGroups: CompetitionGroup[]
  matchDays: MatchDay[]
  games: Game[]
  gameAvailabilities: GameAvailability[]
  gameSelections: GameSelection[]
  users: User[]
}

const emptyState: DataState = {
  federations: [],
  clubs: [],
  seasons: [],
  phases: [],
  divisions: [],
  groups: [],
  teams: [],
  players: [],
  playerPhasePoints: [],
  playerSeasonCategories: [],
  playerSeasonLicences: [],
  memberGroups: [],
  clubFirstSteps: [],
  trainings: [],
  trainingSessions: [],
  trainingAvailabilities: [],
  competitions: [],
  competitionGroups: [],
  matchDays: [],
  games: [],
  gameAvailabilities: [],
  gameSelections: [],
  users: [],
}

/**
 * A payload — from the API or from the offline cache — brought up to the
 * current shape. An offline cache written before #384 has no
 * `playerPhasePoints`, one written before #482/#488 has neither category
 * nor licence, and one written before #498 knows nothing of competitions; a
 * cold start hydrates from it before the first fetch, so the screens would read
 * them off `undefined`.
 *
 * An empty `competitions` is the right answer for such a cache, and harmless:
 * a team whose division belongs to no competition is restricted by nobody. The
 * same goes for `memberGroups` (#602): a club with no group filters nothing.
 */
const withDefaults = (data: DataState): DataState => ({
  ...data,
  playerPhasePoints: data.playerPhasePoints ?? [],
  playerSeasonCategories: data.playerSeasonCategories ?? [],
  playerSeasonLicences: data.playerSeasonLicences ?? [],
  memberGroups: data.memberGroups ?? [],
  clubFirstSteps: data.clubFirstSteps ?? [],
  // A cache written before #608 has no trainings, which is what it shows.
  trainings: data.trainings ?? [],
  trainingSessions: data.trainingSessions ?? [],
  trainingAvailabilities: data.trainingAvailabilities ?? [],
  competitions: data.competitions ?? [],
  competitionGroups: data.competitionGroups ?? [],
  // A cache written before #643 knows no federation; a club or competition
  // without one reads as the FFTT's, which is what that data was.
  federations: data.federations ?? [],
})

// ---------------------------------------------------------------------------
// Context value
// ---------------------------------------------------------------------------
type PlayerProfilePatch = Partial<Pick<Player, 'email' | 'phone' | 'birthDate' | 'birthPlace'>>
/** Either half alone, or both at once. */
export type GameChange = { date?: string; time?: string; homeTeamId?: string; awayTeamId?: string }

type TeamPatch = { playerIds?: string[]; captainId?: string; whatsappLink?: string | null }

interface DataContextValue extends DataState {
  loading: boolean
  refreshing: boolean
  error: string | null
  /** True when the displayed data comes from cache, not a fresh fetch this
   *  session (cold-start hydration, or the latest fetch failed). Drives the
   *  offline banner. */
  stale: boolean
  /** ISO timestamp of the last successful fetch, or null if never synced. */
  lastSyncedAt: string | null
  refresh: () => void
  /** Every club's data, for as long as the caller holds it — see `useFullData` (#889). */
  wantFullData: () => () => void
  /** A match from outside the reader's part — see `useMatchLookup`. */
  lookUpMatch: (gameId: string) => void
  /** The last match looked up, found or not. */
  matchLookedUp: string | null
  /**
   * Optimistic, except for an address: the API alone knows whether somebody of
   * another club uses it (#870), so a patch carrying `email` waits for its
   * answer and changes nothing when refused. Resolves to the sentence to show,
   * or null.
   */
  updatePlayer: (id: string, patch: PlayerProfilePatch) => Promise<string | null>
  updateTeam: (id: string, patch: TeamPatch) => void
  setAvailability: (
    playerId: string,
    gameId: string,
    status: AvailabilityStatus,
    /** Set when somebody answers for this player — see `availabilityOverride`. */
    overriddenBy?: AvailabilityOverriddenBy,
  ) => Promise<void>
  clearAvailability: (playerId: string, gameId: string) => Promise<void>
  setGameSelection: (
    teamId: string,
    gameId: string,
    playerIds: string[],
    /** The published sheet's, every name known (#866). */
    imported?: boolean,
    /** Whose letters the match sheet uses (#869); omitted, they stay as they are. */
    sheetSide?: SheetSide,
  ) => Promise<void>
  /**
   * Enter a match's result (#793), or clear it with `null`. Captain or club
   * admin of either side. `imported` when it is the published one (#866): from
   * then on the API refuses a change by hand.
   */
  setGameScore: (gameId: string, score: GameScore | null, imported?: boolean) => Promise<void>
  /**
   * Fill the blank result of a game from the match sheet just opened
   * (`sheetScoreFill`, #865). Never replaces one. Saved for everyone only with
   * `save`; without it the score is on this screen alone, until a refresh.
   */
  fillGameScore: (gameId: string, score: GameScore, save: boolean) => Promise<void>
  /**
   * Change a match (#861): its date and its time, and which side receives
   * (`homeTeamId` / `awayTeamId`, together). Awaited, and refused offline:
   * a member told « enregistré » about a date nobody else will see turns up on
   * the wrong evening. `null` is success, else why it failed.
   */
  moveGame: (gameId: string, change: GameChange) => Promise<string | null>
  /**
   * Create the rencontres a results import found missing (#840), with their
   * score — `POST /groups/:id/published-games`, one call per poule. Awaited,
   * like the licence import: « 3 rencontres ajoutées » must not be said of
   * writes that never left the phone. How many were created; null on failure.
   */
  createPublishedGames: (lines: MissingGameLine[]) => Promise<number | null>
  /** Upload (or replace) a player's avatar. `base64` is the raw image bytes. */
  setAvatar: (playerId: string, base64: string, contentType: string) => Promise<void>
  /** Remove a player's avatar. */
  removeAvatar: (playerId: string) => Promise<void>
  /**
   * Record what the federation listed for a club and season — a replacement,
   * not an addition (#488). Written when the listing is fetched, since who
   * holds a licence is a fact about FFTT's answer and not about which fields
   * an admin then ticks.
   */
  setClubSeasonLicences: (clubId: string, seasonId: string, playerIds: string[]) => Promise<void>
  /**
   * Write one reviewed FFTT import (#555), and reject if any part of it did
   * not land.
   *
   * Deliberately not optimistic, unlike everything else here. The rest of this
   * context patches one row the member is looking at; this writes a club at
   * once, and announcing "12 créés" over writes that never left the phone is
   * the failure #495 spells out — a silent failure is recoverable, a success
   * claimed wrongly is not. It refetches rather than splicing eighty rows in
   * by hand: after a write of this size the server is the only thing that
   * knows what the club now holds.
   */
  applyPlayerImport: (writes: PlayerImportWrites) => Promise<void>
  /**
   * Create or rename one of a club's groups (#602). Awaited, like on the web:
   * a name the club already uses is the API's to refuse, and the sheet has to
   * stay open to say so.
   */
  addMemberGroup: (clubId: string, displayName: string) => Promise<MemberGroupResult>
  renameMemberGroup: (clubId: string, groupId: string, displayName: string) => Promise<MemberGroupResult>
  /** Removes the grouping only — nobody leaves the club. */
  deleteMemberGroup: (clubId: string, groupId: string) => void
  /** Replace who is in one group. */
  setMemberGroupMembers: (clubId: string, groupId: string, memberIds: string[]) => void
  /** Replace which of the club's groups one member is in. */
  setGroupsOfMember: (clubId: string, memberId: string, groupIds: string[]) => void
  /** Restrict a competition to one of the club's groups, or lift it with null (#604). */
  setCompetitionGroup: (clubId: string, competitionId: string, groupId: string | null) => void
  /** A club's communication channels (#135), editable from the app since #604. */
  addClubChannel: (clubId: string, data: Omit<ClubChannel, 'id' | 'sortOrder'>) => void
  updateClubChannel: (clubId: string, channelId: string, patch: Partial<Omit<ClubChannel, 'id'>>) => void
  deleteClubChannel: (clubId: string, channelId: string) => void
  /**
   * Appoint a member of the club as one of its admins, or stand one down
   * (#474). Awaited: the cap and the never-zero rule are the API's, and its
   * French refusal is what the screen shows.
   */
  addClubAdmin: (clubId: string, userId: string, federationId?: string) => Promise<ClubAdminResult>
  removeClubAdmin: (clubId: string, userId: string, federationId?: string) => Promise<ClubAdminResult>
  /** Answer for a guided session (#608); `null` withdraws the answer. */
  setTrainingAvailability: (
    trainingId: string, date: string, playerId: string, status: AvailabilityStatus | null,
  ) => void
  /**
   * Call a session off or restore it — the evening the gym is closed, decided
   * in the gym.
   */
  setTrainingSessionState: (
    clubId: string, trainingId: string, date: string, state: { cancelled: boolean; note?: string },
  ) => void
  /**
   * Take a guided date out of the series — one entered by mistake. Unlike
   * cancelling, the session is gone, and the answers given for it with it.
   */
  deleteTrainingDate: (clubId: string, trainingId: string, date: string) => void
  /**
   * Create or edit a series (#608) — awaited, as on the web: the API checks
   * the times and the weekday, and the sheet stays open to say why it refused.
   */
  addTraining: (clubId: string, draft: TrainingDraft) => Promise<TrainingResult>
  updateTraining: (clubId: string, id: string, draft: TrainingDraft) => Promise<TrainingResult>
  /** The series, its dates and their answers. */
  deleteTraining: (clubId: string, id: string) => void
  /** Add dates to a guided series. */
  addTrainingDates: (clubId: string, trainingId: string, dates: string[]) => void
}

export type ClubAdminResult = { ok: true } | { ok: false; message: string }

const DataContext = createContext<DataContextValue | null>(null)

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------
const federationsOf = (clubs: Club[], clubId: string) => {
  const club = clubs.find((c) => c.id === clubId)
  return club ? clubFederationIds(club) : []
}

/** What a load asks for: this reader's part, plus one match from outside it — or everything (#889). */
const dataPath = (full: boolean, matchId: string | null) =>
  full ? '/data' : `/data?scope=club${matchId ? `&match=${encodeURIComponent(matchId)}` : ''}`

export function DataProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<DataState>(emptyState)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [apiAvailable, setApiAvailable] = useState(false)
  const [stale, setStale] = useState(false)
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const lastFetchAt = useRef(0)
  /** How many open screens need every club's data, and the outside match asked for (#889). */
  const fullWanted = useRef(0)
  const matchWanted = useRef<string | null>(null)
  const [matchLookedUp, setMatchLookedUp] = useState<string | null>(null)

  // `mode` decides which spinner reflects the fetch: 'initial' uses the
  // full-screen loading flag, 'refresh' uses the lightweight one so the UI
  // (pull-to-refresh, foreground refetch) doesn't blank out existing content,
  // and 'background' uses neither — it's the cold start that already hydrated
  // from cache, where a spinner would hide content we can display right now.
  const load = useCallback(
    async (mode: 'initial' | 'refresh' | 'background' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true)
      else if (mode === 'initial') setLoading(true)
      setError(null)
      const matchAsked = matchWanted.current
      try {
        const res = await fetch(apiUrl(dataPath(fullWanted.current > 0, matchAsked)), { headers: dataHeaders() })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data: DataState = await res.json()
        const syncedAt = new Date().toISOString()
        setState(withDefaults(data))
        setApiAvailable(true)
        setStale(false)
        setLastSyncedAt(syncedAt)
        lastFetchAt.current = Date.now()
        // Persist for the next cold start, under the member it was fetched for
        // (#509). Best-effort; never blocks the UI.
        writeCache(getSessionUserId(), data, syncedAt)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erreur réseau')
        setApiAvailable(false)
        // Keep whatever data we already have (cached or previously loaded) on
        // screen and flag it as stale so the offline banner appears.
        setStale(true)
      } finally {
        setMatchLookedUp(matchAsked)
        setLoading(false)
        setRefreshing(false)
      }
    },
    [],
  )

  const refresh = useCallback(() => load('refresh'), [load])

  const partialRef = useRef(false)
  partialRef.current = !!state.isPartial
  const wantFullData = useCallback(() => {
    fullWanted.current += 1
    if (partialRef.current) void load('background')
    return () => { fullWanted.current -= 1 }
  }, [load])
  const lookUpMatch = useCallback((gameId: string) => {
    matchWanted.current = gameId
    void load('background')
  }, [load])

  useEffect(() => {
    let cancelled = false
    // The member we have already hydrated for, so a second notification about
    // the same session does not re-read the cache and re-raise `stale`.
    let hydratedFor: string | null = null

    /**
     * Show what we hold for `memberId`, then refresh.
     *
     * Keyed on the member and not merely on "is there a cache", because the
     * entry may belong to somebody else — a club phone passed on, and, once
     * there are several, a profile switch that never passes through a sign-out
     * (#509). `readCache` refuses those; here that simply reads as "nothing to
     * show yet".
     *
     * Nothing is hydrated before a member is known. AuthProvider is a CHILD of
     * this provider, so its effect runs first, but it reaches storage through
     * an await — at our own mount the id is still null, and this is called
     * again the moment it lands.
     */
    const hydrate = async (memberId: string | null) => {
      if (!memberId || memberId === hydratedFor) {
        if (!cancelled) load(hydratedFor ? 'refresh' : 'initial')
        return
      }
      hydratedFor = memberId
      const cached = await readCache<DataState>(memberId)
      if (cancelled) return
      if (cached) {
        setState(withDefaults(cached.data))
        setLastSyncedAt(cached.lastSyncedAt)
        setStale(true)
        setLoading(false)
      }
      // 'background' when the cache gave us something to show: the fetch must
      // not raise `loading` again, or React would only commit that later value
      // and the spinner would cover the cached content for the whole request.
      load(cached ? 'background' : 'initial')
    }

    hydrate(getSessionUserId())

    // React to the session changing (sign-in, sign-out, the member landing
    // after a restore). Only a token going to null is a sign-out — and only
    // then is the cache emptied, so the next member on a shared phone starts
    // clean. A member we simply do not know yet is not a sign-out, and clearing
    // there would destroy the cache an offline boot is about to read (#513).
    const unsubscribe = onSessionChange(() => {
      if (getSessionToken() === null) {
        clearCache()
        hydratedFor = null
        setState(emptyState)
        setStale(false)
        setLastSyncedAt(null)
        load()
        return
      }
      hydrate(getSessionUserId())
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [load])

  // Refetch when the app returns to the foreground, so changes made elsewhere
  // (e.g. on the web app) show up without a full restart. Throttled so rapid
  // app switching doesn't spam the API — pull-to-refresh bypasses this.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return
      if (Date.now() - lastFetchAt.current < FOREGROUND_REFETCH_THROTTLE_MS) return
      load('refresh')
    })
    return () => sub.remove()
  }, [load])

  const updatePlayer = useCallback(
    async (id: string, patch: PlayerProfilePatch): Promise<string | null> => {
      const awaited = 'email' in patch
      if (awaited) {
        try {
          const res = await fetch(apiUrl(`/players/${id}`), {
            method: 'PATCH',
            headers: dataHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(patch),
          })
          if (!res.ok) {
            const refusal = (await res.json().catch(() => null)) as { message?: string } | null
            return refusal?.message ?? "L'enregistrement a échoué."
          }
        } catch {
          return 'Connexion indisponible. Réessayez plus tard.'
        }
      }
      // The API turns an empty e-mail into NULL and then omits the key, so the
      // optimistic row holds undefined rather than '' to match a reload (#315).
      const local = 'email' in patch && !patch.email ? { ...patch, email: undefined } : patch
      setState((prev) => ({
        ...prev,
        players: prev.players.map((p) => (p.id === id ? { ...p, ...local } : p)),
      }))
      if (apiAvailable && !awaited) {
        fetch(apiUrl(`/players/${id}`), {
          method: 'PATCH',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(patch),
        }).catch(() => {})
      }
      return null
    },
    [apiAvailable],
  )

  const updateTeam = useCallback(
    (id: string, patch: TeamPatch) => {
      setState((prev) => ({
        ...prev,
        teams: prev.teams.map((t) => {
          if (t.id !== id) return t
          const next = { ...t }
          if (patch.playerIds !== undefined) next.playerIds = patch.playerIds
          if (patch.captainId !== undefined) next.captainId = patch.captainId
          if ('whatsappLink' in patch) next.whatsappLink = patch.whatsappLink ?? undefined
          return next
        }),
      }))
      if (apiAvailable) {
        fetch(apiUrl(`/teams/${id}`), {
          method: 'PATCH',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(patch),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const setAvailability = useCallback(
    async (
      playerId: string,
      gameId: string,
      status: AvailabilityStatus,
      overriddenBy?: AvailabilityOverriddenBy,
    ) => {
      // Availabilities are keyed on (gameId, playerId) since 0033 (#282) — there
      // is no record ID to carry, and the API upserts on that pair.
      setState((prev) => {
        const existing = prev.gameAvailabilities.find(
          (a) => a.playerId === playerId && a.gameId === gameId,
        )
        if (existing) {
          return {
            ...prev,
            gameAvailabilities: prev.gameAvailabilities.map((a) =>
              a.playerId === playerId && a.gameId === gameId ? { ...a, status, overriddenBy } : a,
            ),
          }
        }
        return {
          ...prev,
          gameAvailabilities: [
            ...prev.gameAvailabilities,
            { playerId, gameId, status, overriddenBy },
          ],
        }
      })

      // A « Oui » of one's own is when the app may ask for a review (#781).
      if (status === 'available' && !overriddenBy && playerId === getSessionUserId()) noteOwnYes()

      if (apiAvailable) {
        fetch(apiUrl('/game-availabilities/set'), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          // The upsert writes this column every time, so answering for
          // yourself sends `undefined` and clears somebody else's override.
          body: JSON.stringify({ playerId, gameId, status, overriddenBy }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  // Clear a player's response for a game (tapping the active option again).
  const clearAvailability = useCallback(
    async (playerId: string, gameId: string) => {
      setState((prev) => ({
        ...prev,
        gameAvailabilities: prev.gameAvailabilities.filter(
          (a) => !(a.playerId === playerId && a.gameId === gameId),
        ),
      }))

      if (apiAvailable) {
        fetch(apiUrl('/game-availabilities/clear'), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ playerId, gameId }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const setGameSelection = useCallback(
    async (teamId: string, gameId: string, playerIds: string[], imported = false, sheetSide?: SheetSide) => {
      // Always generate an ID; the server uses it only when creating a new record
      // (existing records are updated by their DB id).
      const id = `sel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

      const put = (ids: string[], locked: boolean, letters?: SheetSide) => setState((prev) => {
        const existing = prev.gameSelections.find(
          (s) => s.teamId === teamId && s.gameId === gameId,
        )
        if (existing) {
          return {
            ...prev,
            gameSelections: prev.gameSelections.map((s) =>
              s.teamId === teamId && s.gameId === gameId
                // The letters survive a line-up composed again (#869), as in the API.
                ? { ...s, playerIds: ids, imported: locked, sheetSide: letters ?? s.sheetSide }
                : s,
            ),
          }
        }
        return {
          ...prev,
          gameSelections: [
            ...prev.gameSelections,
            { id, teamId, gameId, playerIds: ids, imported: locked, sheetSide: letters },
          ],
        }
      })
      put(playerIds, imported, sheetSide)

      if (apiAvailable) {
        fetch(apiUrl('/game-selections/set'), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            id, teamId, gameId, playerIds, ...(imported ? { imported: true } : {}), ...(sheetSide ? { sheetSide } : {}),
          }),
        }).then(async (res) => {
          // Imported since this screen loaded (#866): the sheet's stands.
          if (res.status !== 409) return
          const held = await res.json()
          put(held.playerIds ?? [], true, held.sheetSide)
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const setGameScore = useCallback(
    async (gameId: string, score: GameScore | null, imported = false) => {
      const put = (value: GameScore | null, locked: boolean) => setState((prev) => ({
        ...prev,
        games: prev.games.map((g) => (g.id === gameId ? withScore(g, value, locked) : g)),
      }))
      put(score, imported)

      if (apiAvailable) {
        fetch(apiUrl(`/games/${encodeURIComponent(gameId)}/score`), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            ...scoreBody(score),
            ...(imported ? { imported: true } : {}),
          }),
        }).then(async (res) => {
          // Imported since this screen loaded (#866): that result stands.
          const held = res.status === 409 ? gameScore(await res.json()) : null
          if (held) put(held, true)
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const fillGameScore = useCallback(
    async (gameId: string, score: GameScore, save: boolean) => {
      const put = (value: GameScore, replace: boolean, locked: boolean) => setState((prev) => ({
        ...prev,
        games: prev.games.map((g) => (g.id === gameId && (replace || !gameScore(g)) ? withScore(g, value, locked) : g)),
      }))
      put(score, false, true)
      if (!apiAvailable || !save) return
      try {
        const res = await fetch(apiUrl(`/games/${encodeURIComponent(gameId)}/score`), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ ...scoreBody(score), onlyIfEmpty: true }),
        })
        // Somebody entered a result since this screen loaded: theirs stands.
        if (res.status !== 409) return
        const body = await res.json()
        const held = gameScore(body)
        if (held) put(held, true, !!body.scoreImported)
      } catch {
        // As for a typed score: the next opening of the sheet tries again.
      }
    },
    [apiAvailable],
  )

  const moveGame = useCallback(
    async (gameId: string, change: GameChange): Promise<string | null> => {
      if (!apiAvailable) return 'Connexion indisponible. Réessayez plus tard.'
      try {
        const res = await fetch(apiUrl(`/games/${encodeURIComponent(gameId)}`), {
          method: 'PATCH',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(change),
        })
        if (res.status === 403) return 'Vous ne pouvez pas modifier ce match.'
        if (!res.ok) return MOVE_FAILED
      } catch {
        return MOVE_FAILED
      }
      setState((prev) => {
        // The API marks the slot as set by hand, so no import overwrites it
        // (#294), and derives the journée's date from its matches (#271).
        const games = prev.games.map((g) => (g.id === gameId
          ? {
              ...withSides(g, change.homeTeamId ?? g.homeTeamId, change.awayTeamId ?? g.awayTeamId),
              ...change,
              ...(change.date ? { source: 'manual' as const } : {}),
            }
          : g))
        const matchDayId = games.find((g) => g.id === gameId)?.matchDayId
        return {
          ...prev,
          games,
          matchDays: prev.matchDays.map((m) => (change.date && m.id === matchDayId
            ? { ...m, date: deriveMatchDayDate(games.filter((g) => g.matchDayId === m.id), m.date) }
            : m)),
        }
      })
      return null
    },
    [apiAvailable],
  )

  const createPublishedGames = useCallback(
    async (lines: MissingGameLine[]): Promise<number | null> => {
      if (!apiAvailable) return null
      let created = 0
      for (const groupId of [...new Set(lines.map((l) => l.missing.groupId))]) {
        try {
          const res = await fetch(apiUrl(`/groups/${encodeURIComponent(groupId)}/published-games`), {
            method: 'POST',
            headers: dataHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              games: lines.filter((l) => l.missing.groupId === groupId).map((l) => ({
                round: l.missing.round, homeTeamId: l.missing.homeTeamId, awayTeamId: l.missing.awayTeamId,
                date: l.missing.date, sourceGameId: l.missing.sourceGameId, score: l.missing.score,
              })),
            }),
          })
          if (!res.ok) return null
          const body = (await res.json()) as { matchDays: MatchDay[]; games: Game[] }
          setState((prev) => ({
            ...prev,
            matchDays: [
              ...prev.matchDays.map((m) => body.matchDays.find((n) => n.id === m.id) ?? m),
              ...body.matchDays.filter((n) => !prev.matchDays.some((m) => m.id === n.id)),
            ],
            games: [...prev.games, ...body.games.filter((n) => !prev.games.some((g) => g.id === n.id))],
          }))
          created += body.games.length
        } catch {
          return null
        }
      }
      return created
    },
    [apiAvailable],
  )

  const patchPlayerAvatar = useCallback((playerId: string, avatarUpdatedAt: string | undefined) => {
    setState((prev) => ({
      ...prev,
      players: prev.players.map((p) => (p.id === playerId ? { ...p, avatarUpdatedAt } : p)),
    }))
  }, [])

  const setAvatar = useCallback(
    async (playerId: string, base64: string, contentType: string) => {
      // Optimistic: bump the version immediately so the image refreshes.
      patchPlayerAvatar(playerId, new Date().toISOString())
      if (!apiAvailable) return
      const res = await fetch(apiUrl(`/users/${playerId}/avatar`), {
        method: 'PUT',
        headers: dataHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ data: base64, contentType }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const { avatarUpdatedAt } = (await res.json()) as { avatarUpdatedAt?: string }
      if (avatarUpdatedAt) patchPlayerAvatar(playerId, avatarUpdatedAt)
    },
    [apiAvailable, patchPlayerAvatar],
  )

  const removeAvatar = useCallback(
    async (playerId: string) => {
      patchPlayerAvatar(playerId, undefined)
      if (!apiAvailable) return
      const res = await fetch(apiUrl(`/users/${playerId}/avatar`), {
        method: 'DELETE',
        headers: dataHeaders(),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    },
    [apiAvailable, patchPlayerAvatar],
  )

  // --- FFTT player import (#555) ---------------------------------------------

  /** POST/PATCH/PUT that must land: it throws rather than swallowing. */
  const write = useCallback(
    async (path: string, method: 'POST' | 'PATCH' | 'PUT', body: unknown) => {
      const res = await fetch(apiUrl(path), {
        method,
        headers: dataHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    },
    [],
  )

  const setClubSeasonLicences = useCallback(
    async (clubId: string, seasonId: string, playerIds: string[]) => {
      await write(`/clubs/${clubId}/seasons/${seasonId}/licences`, 'PUT', { playerIds })
      setState((prev) => ({
        ...prev,
        playerSeasonLicences: [
          ...prev.playerSeasonLicences.filter(
            (l) => !(l.seasonId === seasonId && playerIds.includes(l.playerId)),
          ),
          ...playerIds.map((playerId) => ({ seasonId, playerId })),
        ],
      }))
    },
    [write],
  )

  const applyPlayerImport = useCallback(
    async (writes: PlayerImportWrites) => {
      // Creations first: the points and categories below are filed under ids
      // these rows are about to carry.
      for (const c of writes.creates) {
        await write('/players', 'POST', {
          id: c.id,
          firstName: c.firstName,
          lastName: c.lastName,
          licenseNumber: c.licenseNumber,
          email: '',
          phone: '',
          status: 'active',
          clubId: c.clubId,
          // A list of a federation without an API carries its licence here (#681).
          ...(c.licences ? { licences: c.licences } : {}),
        })
      }
      // A licensee of another club joins this one on their person (#731):
      // the API copies name, address and phone from the source profile.
      for (const p of writes.profiles) {
        await write(`/players/${p.sourceId}/profiles`, 'POST', {
          id: p.id, clubId: p.clubId,
          ...(p.licenseNumber ? { licenseNumber: p.licenseNumber } : {}),
          ...(p.licences ? { licences: p.licences } : {}),
          ...(p.transfer ? { transfer: p.transfer } : {}),
        })
      }
      for (const u of writes.updates) await write(`/players/${u.id}`, 'PATCH', u.patch)
      if (writes.points.length) {
        await write('/player-phase-points/batch', 'POST', { updates: writes.points })
      }
      if (writes.categories.length) {
        await write('/player-season-categories/batch', 'POST', { updates: writes.categories })
      }
      await load('refresh')
    },
    [write, load],
  )

  // --- Member groups (#602) --------------------------------------------------

  /** A create or rename whose refusal the sheet shows. `null` is success. */
  const groupWrite = useCallback(
    async (path: string, method: 'POST' | 'PATCH', body: unknown): Promise<string | null> => {
      try {
        const res = await fetch(apiUrl(path), {
          method,
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(body),
        })
        if (res.status === 409) return MEMBER_GROUP_MESSAGES.nameTaken
        return res.ok ? null : MEMBER_GROUP_MESSAGES.failed
      } catch {
        return MEMBER_GROUP_MESSAGES.failed
      }
    },
    [],
  )

  const addMemberGroup = useCallback(
    async (clubId: string, rawName: string): Promise<MemberGroupResult> => {
      const displayName = normalizeGroupName(rawName)
      if (!displayName) return { ok: false, message: MEMBER_GROUP_MESSAGES.empty }
      if (groupNameTaken(state.memberGroups, clubId, displayName)) {
        return { ok: false, message: MEMBER_GROUP_MESSAGES.nameTaken }
      }
      const group: MemberGroup = {
        id: `mgroup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clubId, displayName, memberIds: [],
      }
      const refusal = await groupWrite(`/clubs/${clubId}/member-groups`, 'POST', {
        id: group.id, displayName,
      })
      if (refusal) return { ok: false, message: refusal }
      setState((prev) => ({ ...prev, memberGroups: [...prev.memberGroups, group] }))
      return { ok: true, group }
    },
    [state.memberGroups, groupWrite],
  )

  const renameMemberGroup = useCallback(
    async (clubId: string, groupId: string, rawName: string): Promise<MemberGroupResult> => {
      const displayName = normalizeGroupName(rawName)
      if (!displayName) return { ok: false, message: MEMBER_GROUP_MESSAGES.empty }
      const current = state.memberGroups.find((g) => g.id === groupId)
      if (!current) return { ok: false, message: MEMBER_GROUP_MESSAGES.failed }
      if (groupNameTaken(state.memberGroups, clubId, displayName, groupId)) {
        return { ok: false, message: MEMBER_GROUP_MESSAGES.nameTaken }
      }
      const refusal = await groupWrite(`/clubs/${clubId}/member-groups/${groupId}`, 'PATCH', { displayName })
      if (refusal) return { ok: false, message: refusal }
      setState((prev) => ({
        ...prev,
        memberGroups: prev.memberGroups.map((g) => (g.id === groupId ? { ...g, displayName } : g)),
      }))
      return { ok: true, group: { ...current, displayName } }
    },
    [state.memberGroups, groupWrite],
  )

  const deleteMemberGroup = useCallback(
    (clubId: string, groupId: string) => {
      setState((prev) => ({
        ...prev,
        memberGroups: prev.memberGroups.filter((g) => g.id !== groupId),
        // A competition restricted to it opens back up, as the API does (#604).
        competitionGroups: prev.competitionGroups.filter((l) => l.groupId !== groupId),
      }))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/member-groups/${groupId}`), {
          method: 'DELETE',
          headers: dataHeaders(),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const setMemberGroupMembers = useCallback(
    (clubId: string, groupId: string, memberIds: string[]) => {
      setState((prev) => ({ ...prev, memberGroups: withGroupMembers(prev.memberGroups, groupId, memberIds) }))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/member-groups/${groupId}/members`), {
          method: 'PUT',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ memberIds }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const setGroupsOfMember = useCallback(
    (clubId: string, memberId: string, groupIds: string[]) => {
      setState((prev) => ({
        ...prev,
        memberGroups: withMemberGroups(prev.memberGroups, clubId, memberId, groupIds),
      }))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/members/${memberId}/member-groups`), {
          method: 'PUT',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ groupIds }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const setCompetitionGroup = useCallback(
    (clubId: string, competitionId: string, groupId: string | null) => {
      setState((prev) => ({
        ...prev,
        competitionGroups: [
          ...prev.competitionGroups.filter((l) => !(l.clubId === clubId && l.competitionId === competitionId)),
          ...(groupId ? [{ clubId, competitionId, groupId }] : []),
        ],
      }))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/competitions/${competitionId}/group`), {
          method: 'PUT',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ groupId }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  // --- Club channels (#135, editable in the app since #604) -----------------

  const patchClubChannels = useCallback(
    (clubId: string, update: (channels: ClubChannel[]) => ClubChannel[]) =>
      setState((prev) => ({
        ...prev,
        clubs: prev.clubs.map((c) => (c.id === clubId ? { ...c, channels: update(c.channels ?? []) } : c)),
      })),
    [],
  )

  const addClubChannel = useCallback(
    (clubId: string, data: Omit<ClubChannel, 'id' | 'sortOrder'>) => {
      const id = `chan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      let sortOrder = 0
      patchClubChannels(clubId, (channels) => {
        sortOrder = channels.length
        return [...channels, { ...data, id, sortOrder }]
      })
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/channels`), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ ...data, id, sortOrder }),
        }).catch(() => {})
      }
    },
    [apiAvailable, patchClubChannels],
  )

  const updateClubChannel = useCallback(
    (clubId: string, channelId: string, patch: Partial<Omit<ClubChannel, 'id'>>) => {
      patchClubChannels(clubId, (channels) => channels.map((ch) => (ch.id === channelId ? { ...ch, ...patch } : ch)))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/channels/${channelId}`), {
          method: 'PATCH',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(patch),
        }).catch(() => {})
      }
    },
    [apiAvailable, patchClubChannels],
  )

  const deleteClubChannel = useCallback(
    (clubId: string, channelId: string) => {
      patchClubChannels(clubId, (channels) => channels.filter((ch) => ch.id !== channelId))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/channels/${channelId}`), {
          method: 'DELETE',
          headers: dataHeaders(),
        }).catch(() => {})
      }
    },
    [apiAvailable, patchClubChannels],
  )

  // --- Club admins (#474, in the app since #604) ----------------------------

  const clubAdminRequest = useCallback(
    async (path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<ClubAdminResult> => {
      try {
        const res = await fetch(apiUrl(path), {
          method,
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
        if (res.ok) return { ok: true }
        const refusal = (await res.json().catch(() => null)) as { message?: string } | null
        return { ok: false, message: refusal?.message ?? "L'opération a échoué." }
      } catch {
        return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
      }
    },
    [],
  )

  const addClubAdmin = useCallback(
    async (clubId: string, userId: string, federationId?: string): Promise<ClubAdminResult> => {
      // For one of the club's federations (#877), or the whole club.
      const result = await clubAdminRequest(
        `/clubs/${encodeURIComponent(clubId)}/admins`, 'POST', { userId, ...(federationId ? { federationId } : {}) },
      )
      if (result.ok) {
        setState((prev) => ({
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? {
            ...u, role: 'club_admin', clubId,
            adminFederations: scopeOverClub(
              scopeAfterAdding(u, federationId ? [federationId] : undefined), federationsOf(prev.clubs, clubId),
            ),
          } : u)),
        }))
      }
      return result
    },
    [clubAdminRequest],
  )

  const removeClubAdmin = useCallback(
    async (clubId: string, userId: string, federationId?: string): Promise<ClubAdminResult> => {
      const result = await clubAdminRequest(
        `/clubs/${encodeURIComponent(clubId)}/admins/${encodeURIComponent(userId)}${federationId ? `?federation=${encodeURIComponent(federationId)}` : ''}`,
        'DELETE',
      )
      // Only the role goes: they stay a member of the club, and a player if
      // that is what they were.
      if (result.ok) {
        setState((prev) => ({
          ...prev,
          users: prev.users.map((u) => {
            if (u.id !== userId) return u
            const left = scopeAfterRemoving(u, federationId ? [federationId] : undefined, federationsOf(prev.clubs, clubId))
            return left ? { ...u, adminFederations: left } : { ...u, role: 'player', adminFederations: undefined }
          }),
        }))
      }
      return result
    },
    [clubAdminRequest],
  )

  // --- Trainings (#608) — optimistic, like a match availability ---
  const setTrainingAvailability = useCallback(
    (trainingId: string, date: string, playerId: string, status: AvailabilityStatus | null) => {
      setState((prev) => ({
        ...prev,
        trainingAvailabilities: withAnswer(prev.trainingAvailabilities, trainingId, date, playerId, status),
      }))
      if (apiAvailable) {
        fetch(apiUrl(status ? '/training-availabilities/set' : '/training-availabilities/clear'), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ trainingId, date, playerId, ...(status ? { status } : {}) }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const setTrainingSessionState = useCallback(
    (clubId: string, trainingId: string, date: string, next: { cancelled: boolean; note?: string }) => {
      setState((prev) => {
        const training = prev.trainings.find((t) => t.id === trainingId)
        if (!training) return prev
        return { ...prev, trainingSessions: withSessionState(prev.trainingSessions, training, date, next) }
      })
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/trainings/${trainingId}/sessions/${date}`), {
          method: 'PUT',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ cancelled: next.cancelled, note: next.note ?? '' }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const deleteTrainingDate = useCallback(
    (clubId: string, trainingId: string, date: string) => {
      setState((prev) => ({
        ...prev,
        trainingSessions: prev.trainingSessions.filter((x) => !(x.trainingId === trainingId && x.date === date)),
        trainingAvailabilities: prev.trainingAvailabilities.filter(
          (a) => !(a.trainingId === trainingId && a.date === date),
        ),
      }))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/trainings/${trainingId}/sessions/${date}`), {
          method: 'DELETE',
          headers: dataHeaders(),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const saveTraining = useCallback(
    async (clubId: string, draft: TrainingDraft, id?: string): Promise<TrainingResult> => {
      const invalid = validateTrainingDraft(draft)
      if (invalid) return { ok: false, message: invalid }
      // Nothing is claimed saved that never left the phone (#495's rule).
      if (!apiAvailable) return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
      try {
        const res = await fetch(
          apiUrl(id ? `/clubs/${clubId}/trainings/${id}` : `/clubs/${clubId}/trainings`),
          {
            method: id ? 'PATCH' : 'POST',
            headers: dataHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(draft),
          },
        )
        const body = (await res.json().catch(() => ({}))) as { training?: Training; error?: string }
        if (!res.ok || !body.training) return { ok: false, message: trainingRefusal(body.error) }
        // The server's copy: it keeps groups, addresses and managers to the club's own.
        const saved = body.training
        setState((prev) => ({
          ...prev,
          trainings: id ? prev.trainings.map((t) => (t.id === id ? saved : t)) : [...prev.trainings, saved],
        }))
        return { ok: true, training: saved }
      } catch {
        return { ok: false, message: TRAINING_FAILED }
      }
    },
    [apiAvailable],
  )

  const addTraining = useCallback(
    (clubId: string, draft: TrainingDraft) => saveTraining(clubId, draft),
    [saveTraining],
  )
  const updateTraining = useCallback(
    (clubId: string, id: string, draft: TrainingDraft) => saveTraining(clubId, draft, id),
    [saveTraining],
  )

  const deleteTraining = useCallback(
    (clubId: string, id: string) => {
      setState((prev) => ({
        ...prev,
        trainings: prev.trainings.filter((t) => t.id !== id),
        trainingSessions: prev.trainingSessions.filter((x) => x.trainingId !== id),
        trainingAvailabilities: prev.trainingAvailabilities.filter((a) => a.trainingId !== id),
      }))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/trainings/${id}`), { method: 'DELETE', headers: dataHeaders() })
          .catch(() => {})
      }
    },
    [apiAvailable],
  )

  const addTrainingDates = useCallback(
    (clubId: string, trainingId: string, dates: string[]) => {
      if (!dates.length) return
      setState((prev) => ({ ...prev, trainingSessions: withAddedDates(prev.trainingSessions, trainingId, dates) }))
      if (apiAvailable) {
        fetch(apiUrl(`/clubs/${clubId}/trainings/${trainingId}/sessions`), {
          method: 'POST',
          headers: dataHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ dates }),
        }).catch(() => {})
      }
    },
    [apiAvailable],
  )

  const value = useMemo<DataContextValue>(
    () => ({
      ...state,
      loading,
      refreshing,
      error,
      stale,
      lastSyncedAt,
      refresh,
      wantFullData,
      lookUpMatch,
      matchLookedUp,
      updatePlayer,
      updateTeam,
      setAvailability,
      clearAvailability,
      setGameSelection,
      setGameScore,
      fillGameScore,
      moveGame,
      createPublishedGames,
      setAvatar,
      removeAvatar,
      setClubSeasonLicences,
      applyPlayerImport,
      addMemberGroup,
      renameMemberGroup,
      deleteMemberGroup,
      setMemberGroupMembers,
      setGroupsOfMember,
      setCompetitionGroup,
      addClubChannel,
      updateClubChannel,
      deleteClubChannel,
      addClubAdmin,
      removeClubAdmin,
      setTrainingAvailability,
      setTrainingSessionState,
      deleteTrainingDate,
      addTraining,
      updateTraining,
      deleteTraining,
      addTrainingDates,
    }),
    [
      state, loading, refreshing, error, stale, lastSyncedAt, refresh, wantFullData, lookUpMatch, matchLookedUp, updatePlayer, updateTeam,
      setAvailability, clearAvailability, setGameSelection, setGameScore, fillGameScore, moveGame, createPublishedGames, setAvatar, removeAvatar,
      setClubSeasonLicences, applyPlayerImport,
      addMemberGroup, renameMemberGroup, deleteMemberGroup, setMemberGroupMembers, setGroupsOfMember,
      setCompetitionGroup, addClubChannel, updateClubChannel, deleteClubChannel,
      addClubAdmin, removeClubAdmin,
      setTrainingAvailability, setTrainingSessionState, deleteTrainingDate,
      addTraining, updateTraining, deleteTraining, addTrainingDates,
    ],
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

export function useAppData(): DataContextValue {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useAppData must be used within DataProvider')
  return ctx
}
