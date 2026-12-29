import { api, authHeaders, forgetFailedSaves } from '@/lib/apiWrite'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { DEV_LOGIN, useAuth } from '@/contexts/AuthContext'
import type { Division } from '@/types'
import type {
  Address,
  Club,
  ClubAffiliation,
  ClubChannel,
  ClubFirstSteps,
  DelegationPerson,
  Delegations,
  FederationLicence,
  Competition,
  CompetitionGroup,
  DataState,
  Federation,
  Organization,
  Season,
  SeasonStatus,
  Phase,
  Group,
  Team,
  Player,
  PlayerPhasePoints,
  PlayerSeasonCategory,
  PlayerSeasonLicence,
  MemberGroup,
  Training,
  TrainingSession,
  TrainingAvailability,
  MatchDay,
  Game,
  GameAvailability,
  GameSelection,
  AvailabilityStatus,
  AvailabilityOverriddenBy,
  User,
} from '@/types'
import {
  mockDivisions,
  mockClubs,
  mockSeasons,
  mockPhases,
  mockGroups,
  mockTeams,
  mockPlayers,
  mockPlayerPhasePoints,
  mockPlayerSeasonCategories,
  mockPlayerSeasonLicences,
  mockMatchDays,
  mockGames,
  mockGameAvailabilities,
  mockGameSelections,
  mockUsers,
  mockCompetitions,
  mockFederations,
  mockCompetitionGroups,
  mockMemberGroups,
  mockTrainings,
  mockTrainingSessions,
  mockTrainingAvailabilities,
} from '@/mock/data'
import { clearCache, readCache, writeCache } from '@/lib/offlineCache'
import type { AgrDirectoryFetch, AgrDirectoryRef } from '@/lib/agrDirectory'
import { isSessionRefused } from '@/lib/sessionRefusal'
import { fillVenuesFromFftt, type ClubVenue, type VenueFillResult } from '@/lib/clubVenues'
import { fetchClubDetailXmlFromBrowser } from '@/lib/ffttClub'
import type { FirstStepMark } from '@/lib/firstSteps'
import { withoutDivision } from '@/lib/ffttDivisions'
import { seasonIdFromName } from '@/lib/season'
import { ffttPhaseIdForName, phaseIdFor } from '@/lib/ffttPhases'
import { withActivePhase, withActiveSeason, withPhaseAlignedToSeason } from '@/lib/seasonActivation'
import type { AgrScheduleJournee } from '@/lib/agrScheduleDocument'
import { fetchFfttCurrentSeasonFromBrowser, fetchSmartpingFromBrowser, fetchTextFromBrowser } from '@/lib/ffttClient'
import { parseSmartpingPools, smartpingPoolsUrl, type SmartpingPool } from '@/lib/ffttSmartping'
import { clubIdFromAffiliation, freeTeamId, gameIdFor } from '@/lib/entityIds'
import { clubFederationIds, clubIdForAffiliation, FFTT_FEDERATION_ID } from '@/lib/federations'
import { transferEffect } from '@/lib/licenceTransfer'
import { clubTeamsFromDafunker, type FfttClubTeam } from '@/lib/ffttTeams'
import { selectPoolForGroup, type FfttPool } from '@/lib/ffttGames'
import {
  dafunkerClubTeamsUrl, dafunkerResultsUrl, parseDafunkerClubTeamsXml, parseDafunkerEquipesXml, parseDafunkerResultsXml,
} from '@/lib/ffttGamesXml'
import {
  fetchPoolResults as fetchPoolResultsFrom, fetchPublishedPoolResults as fetchPublishedPoolResultsFrom,
  fetchPoolSheetLineups as fetchPoolSheetLineupsFrom, fetchPlayedGameFrom,
  type MissingGameLine, type ResultsSource, type PoolGameResult, type PublishedPoolResults, type ResultsFetchers,
} from '@/lib/poolResults'
import type { AgrPoolRef } from '@/lib/agrResults'
import type { AgrSite } from '@/lib/agrSites'
import type { AgrSheetRef } from '@/lib/agrGameSheet'
import type { PlayedGameFetch, SheetLineupLine } from '@/lib/ffttGameSheet'
import { deriveMatchDayDate } from '@/lib/matchdays'
import type { SheetSide } from '@/lib/matchSheet'
import { gameScore, scoreBody, withScore, withSides, type GameScore } from '@/lib/gameScore'
import { scopeOverClub } from '@/lib/adminScope'
import { scopeAfterAdding, scopeAfterRemoving } from '@/lib/clubAdmins'
import {
  MEMBER_GROUP_MESSAGES, groupNameTaken, normalizeGroupName, withGroupMembers, withMemberGroups,
  type MemberGroupResult,
} from '@/lib/memberGroups'
import {
  TRAINING_FAILED, trainingRefusal, validateTrainingDraft, withAddedDates, withAnswer, withSessionState,
  type TrainingDraft, type TrainingResult,
} from '@/lib/trainings'


// DataState moved to src/types (#285): it is the GET /api/data contract, so
// the API is annotated with the same declaration this file asserts against.

/**
 * A fresh local id. Exported since #555: the FFTT import has to know the id of
 * a licensee it is creating *before* the creation, so it can file that
 * person's points and category under it in the same pass.
 */
export function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

// An empty e-mail is how the forms say "no address"; the API stores NULL and
// /api/data then omits the key, so local state holds undefined rather than ''
// — otherwise the optimistic row would disagree with the one after a reload,
// and `email ?? fallback` chains would pick the empty string (#315).
function withoutEmptyEmail<T extends { email?: string }>(p: T): T {
  return 'email' in p && !p.email ? { ...p, email: undefined } : p
}

/** Response of GET /api/seasons/fftt-current. */
export interface FfttCurrentSeason {
  id: string
  displayName: string
  /** Whether this season already exists in our database. */
  exists: boolean
  /** Local status when it exists — 'archived' means it should be re-activated, not imported. */
  status?: SeasonStatus
}

/** A page of the AGR's results, relayed by the API (#831); null when unreachable. */
async function fetchAgrPageThroughApi(pool: AgrPoolRef | null, site: AgrSite): Promise<string | null> {
  try {
    const r = await fetch('/api/agr-results', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ pool, site }) })
    if (!r.ok) return null
    const body = (await r.json()) as { html?: unknown }
    return typeof body.html === 'string' ? body.html : null
  } catch {
    return null
  }
}

/**
 * The AGR's consultation menu, or a rencontre's sheet, relayed by the API
 * (#846) — which runs the sheet's two steps itself. `''` when the AGR has no
 * sheet for it; null when unreachable.
 */
async function fetchAgrSheetThroughApi(rencontre: AgrSheetRef | null, site: AgrSite): Promise<string | null> {
  try {
    const r = await fetch('/api/agr-sheet', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ rencontre, site }) })
    if (!r.ok) return null
    const body = (await r.json()) as { html?: unknown }
    return typeof body.html === 'string' ? body.html : null
  } catch {
    return null
  }
}

/**
 * A page of the AGR's directory or calendars, relayed by the API (#857). `''`
 * when the AGR has none for it; null when unreachable.
 */
async function fetchAgrDirectoryThroughApi(ref: AgrDirectoryRef, site: AgrSite): Promise<string | null> {
  try {
    const r = await fetch('/api/agr-directory', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ ...ref, site }) })
    if (!r.ok) return null
    const body = (await r.json()) as { html?: unknown }
    return typeof body.html === 'string' ? body.html : null
  } catch {
    return null
  }
}

/** How the web reads published results and sheets: the FFTT from the browser, the AGR through the API. */
/** A division's pools, listed on smartping (#853); null when FFTT is unreachable. */
async function fetchDivisionPools(divisionId: string): Promise<SmartpingPool[] | null> {
  const r = await fetchSmartpingFromBrowser(smartpingPoolsUrl(divisionId))
  return r ? parseSmartpingPools(r.body) : null
}

const RESULTS_FETCHERS: ResultsFetchers = {
  fftt: fetchTextFromBrowser, agr: fetchAgrPageThroughApi, agrSheet: fetchAgrSheetThroughApi,
}

/** One contest in the FFTT competitions preview (GET /api/fftt/competitions-preview, #482). */
export interface FfttCompetitionPreview {
  /**
   * FFTT's id for this contest — exact for the season, and how a request
   * names it. Fresh every season: a competition is matched on it season by
   * season, then on its FFTT name (#853).
   */
  id: string
  /** FFTT's own name for it. */
  name: string
  /** Already held locally: the import skips it. */
  exists: boolean
  /** Our name for it when we hold it — a general admin may have renamed it. */
  localName?: string
}

/**
 * A competition we hold that no FFTT contest has been matched to this season:
 * what a contest FFTT renamed could be (#853). Offered, never assumed.
 */
export interface AdoptableCompetition {
  id: string
  displayName: string
}

/** GET /api/fftt/competitions-preview. */
export interface FfttCompetitionsPreview {
  competitions: FfttCompetitionPreview[]
  adoptable: AdoptableCompetition[]
}

/** One championship the admin ticked, with the name they want it stored under. */
export interface FfttCompetitionSelection {
  /** FFTT's contest id for the season. */
  contestId: string
  /** Blank or absent falls back to FFTT's own name. */
  name?: string
  /** A competition we hold that this contest is, under a new FFTT name (#853). */
  adoptId?: string
}

/** Response of POST /api/competitions/import. */
export interface FfttCompetitionsImportResult {
  created: Competition[]
  skipped: Array<{ name: string }>
  /** Contests filed under a competition we already held (#853). */
  adopted?: Array<{ id: string; name: string }>
}

/** One division in the FFTT import preview (GET /api/fftt/divisions-preview). */
export interface FfttDivisionPreview {
  id: string
  name: string
  rank: number
  playersPerGame: number
  /** Already present locally for that phase — will be skipped on import. */
  exists: boolean
  /**
   * Present, but filed under no competition (#482): importing attaches it.
   * This is why an import where everything already exists is still worth
   * running — and why the button must not read "Rien à importer" then.
   */
  attachable?: boolean
}

export interface FfttDivisionsPreview {
  contest: { id: string; name: string }
  /**
   * The competition the import will file these divisions under (#482). The
   * import is pinned to one FFTT contest, so it already knows; `exists: false`
   * means the competition does not exist yet and the import will create it.
   */
  competition: { id?: string; displayName: string; exists: boolean }
  /** When the competition is new: those it could be instead, FFTT having renamed it (#853). */
  adoptable?: AdoptableCompetition[]
  phaseExists: boolean
  divisions: FfttDivisionPreview[]
}

/** Response of POST /api/divisions/import. */
export interface FfttDivisionsImportResult {
  phase: Phase
  createdPhase: boolean
  created: Division[]
  skipped: Array<{ id: string; name: string }>
}

/** One team in the FFTT import preview (GET /api/fftt/teams-preview, #229). */
export interface FfttTeamPreview {
  /** FFTT team id — becomes the local team id on import. */
  id: string
  /** Simplified display name, e.g. "PPA Rixheim 2" (consistent with existing teams). */
  name: string
  number: number
  /** FFTT phase (1..3); null when undetectable from the labels. */
  phase: number | null
  divisionId: string
  divisionName: string
  /** False = the division will be auto-imported (needs a detectable phase). */
  divisionExists: boolean
  poolNumber: number | null
  /**
   * The FFTT contest it is engaged in (#853): its id, and the name to show —
   * ours when the competition exists here, FFTT's otherwise.
   */
  contestId?: string
  contestName?: string
  competitionName?: string
  /** Already present locally — will be skipped on import. */
  exists: boolean
  /** Its number is held, in that phase, by a team of another championship. */
  numberTaken?: boolean
  /** Already present, but FFTT engages it in another poule: an import moves it (#422). */
  moved?: boolean
  /** Known only as another club's opponent so far: an import sets it up (#852). */
  incomplete?: boolean
  /** The poule it sits in today, when it moves. */
  fromPoolNumber?: number | null
  fromDivisionName?: string | null
  /** Whether the import can create — or move — this team. */
  importable: boolean
}

export interface FfttTeamsPreview {
  club: { id: string; displayName: string }
  season: FfttCurrentSeason
  teams: FfttTeamPreview[]
}

/** Response of POST /api/teams/import. */
export interface FfttTeamsImportResult {
  createdPhases: Phase[]
  createdDivisions: Division[]
  /** Created + updated groups in their final state (client-side upsert). */
  groups: Group[]
  createdTeams: Team[]
  /** Teams FFTT now engages in another poule, moved rather than skipped (#422). */
  movedTeams?: Array<{ id: string; groupId: string; previousGroupId: string }>
  /** Teams known only as opponents until now, set up by this import (#852). */
  completedTeams?: Array<Pick<Team,
    'id' | 'teamId' | 'gameLocationId' | 'defaultDay' | 'defaultTime' | 'captainId' | 'playerIds' | 'color'>>
  /** Fixtures of the poule the moved teams left, removed with them. */
  deletedGames?: string[]
  deletedMatchDays?: string[]
  skipped: Array<{ id: string; label: string; reason: 'already_exists' | 'division_missing' | 'invalid_location' }>
}

/** Per-team venue / day / time chosen in the import dialog (#229 follow-up). */
export interface TeamImportOverride {
  id: string
  gameLocationId: string
  defaultDay: string
  defaultTime: string
  /** The captain, who becomes the roster's first member (#852); absent: none yet. */
  captainId?: string
}

/** One group in the FFTT games preview (GET /api/fftt/games-preview, #231). */
export interface FfttGamesGroupPreview {
  groupId: string
  /** Set when the group can't be imported; the count fields are then absent.
   *  'calendar_not_published' = the FFTT hasn't put this division's calendar
   *  on apiv2 yet (season start) — retry later, nothing is wrong locally. */
  error?: 'group_not_found' | 'fftt_unavailable' | 'pool_not_found' | 'calendar_not_published'
  /** Present alongside `error` too, whenever the group exists locally. */
  groupNumber?: number
  divisionName?: string
  /** Distinct rounds (journées) found on FFTT. */
  rounds?: number
  matches?: number
  newMatchDays?: number
  newGames?: number
  existingGames?: number
  /** Already present, but on a different date than FFTT now publishes (#289). */
  dateMismatches?: number
  /** Already present but with no FFTT match id, which the import would link (#294). */
  ffttIdsToLink?: number
  /** Present locally, absent from the pool FFTT now publishes (#422). */
  obsoleteGames?: number
  /** Of those, how many carry a slot agreed by hand — removing them loses it. */
  obsoleteManualGames?: number
  /** Teams of the group playing none of the pool's matches any more (#422). */
  departingTeams?: number
  /** Opponent teams that would be auto-created for this group. */
  newTeams?: number
}

export interface FfttGamesPreview {
  groups: FfttGamesGroupPreview[]
  /** Deduplicated across all requested groups. */
  totals: { newClubs: number; newTeams: number }
}

/** The two things a games import can do beyond adding what is missing (#289, #422). */
export interface ImportGamesOptions {
  /** Take FFTT's dates for fixtures already present. */
  updateDates?: boolean
  /** Remove the fixtures and teams the pool no longer holds. */
  removeObsolete?: boolean
}

/** Response of POST /api/games/import. */
export interface FfttGamesImportResult {
  createdClubs: Club[]
  createdTeams: Team[]
  /** Groups whose team list changed, in their final state (client-side upsert). */
  groups: Group[]
  createdMatchDays: MatchDay[]
  /** Journées whose derived date changed since the last import (re-import sync). */
  updatedMatchDays: MatchDay[]
  createdGames: Game[]
  /** Existing games whose FFTT date changed since the last import (re-import sync); their time is never touched. */
  updatedGames: Game[]
  skippedGroups: Array<{ groupId: string; reason: 'group_not_found' | 'fftt_unavailable' | 'pool_not_found' | 'calendar_not_published' }>
  existingGames: number
  /** Ids of the fixtures removed because the pool no longer holds them (#422). */
  deletedGames?: string[]
  /** Of those, how many carried a slot agreed by hand. */
  deletedManualGames?: number
  /** Journées deleted because they were left with no game at all. */
  deletedMatchDays?: string[]
  /** Teams dropped from a group's roster, having left the pool. */
  departedTeams?: number
  /** Already present and agreed by hand, left exactly as they are (#294). */
  manualKept?: number
  /** Games that gained their FFTT match id in this run (#294). */
  ffttIdsBackfilled?: number
  skippedMatches: number
}

/** One pool/group in the FFTT groups import preview (POST /api/fftt/groups-preview, #237). */
export interface FfttGroupPreview {
  /** FFTT pool id — becomes the local group id on import. */
  id: string
  /** Poule number parsed from the FFTT name; null when unreadable. */
  number: number | null
  /** Already present locally for that division — will be skipped on import. */
  exists: boolean
}

export interface FfttGroupsPreview {
  divisionId: string
  divisionName: string
  groups: FfttGroupPreview[]
}

/** Response of POST /api/groups/import (#237). */
export interface FfttGroupsImportResult {
  created: Group[]
  skipped: Array<{ id: string; number: number | null }>
}

// --- Schedule document import (#260) ---
// Alternative to the FFTT-API imports above: the browser parses an uploaded
// PDF/image itself (see src/lib/ffttScheduleDocument.ts) and the admin
// confirms, per document, which existing phase/division/group/club/team it
// maps to — so unlike the FFTT flows there is no server preview round trip;
// the "preview" is the confirmation table built from data already in this
// context, and this single call both validates and persists.
export interface ScheduleDocImportTeam { name: string; number: number; affiliationNumber: string; day?: string; time?: string }
export interface ScheduleDocImportMatch { homeName: string; homeNumber: number; awayName: string; awayNumber: number; date: string | null; time?: string }
export interface ScheduleDocImportJournee { number: number; date: string; matches: ScheduleDocImportMatch[] }

export interface ScheduleDocImportInput {
  seasonId: string
  phaseNumber: number
  /** Existing division id chosen by the admin; null to create one from newDivisionLabel. */
  divisionId: string | null
  newDivisionLabel: string
  /** Existing group id chosen by the admin; null to create one numbered newGroupNumber. */
  groupId: string | null
  newGroupNumber: number | null
  teams: ScheduleDocImportTeam[]
  journees: ScheduleDocImportJournee[]
}

/** What POST /api/federation-schedules/import takes (#647): the reviewed calendar. */
export interface FederationScheduleImportInput {
  federationId: string
  phaseId: string
  competitionId: string
  division: string
  /** An existing division of the phase to put the poule in (#647); absent, it is found by name or created. */
  divisionId?: string
  /** The organisation the poule is played in (#692) — the AGR's Haut-Rhin or Bas-Rhin. */
  organizationId?: string
  /** What the calendar's header says (#852), which the API holds the choices above to. */
  championship?: string
  seasonId?: string
  phaseNumber?: number
  /** The sector the calendar names, by the AGR's code (#858). */
  sector?: string
  poolNumber: number
  playersPerGame: number
  /** The parties of a match, where the players do not say it (#858). */
  scoreTotal?: number
  /** What phase 2 of this division is (#649) — asked when importing phase 1. */
  secondPhase?: 'return_leg' | 'new_groups'
  notes: string[]
  /** Each name of the calendar: an existing club, or null to create it bare. */
  clubs: Array<{ name: string; clubId: string | null; number?: string }>
  /** The review named the teams this calendar takes out of another poule (#763); without it, the API refuses to move them. */
  moveTeams?: boolean
  /** The captains of the caller's own teams, named in the review (#852). */
  captains?: Array<{ club: string; number: number; playerId: string }>
  /** The players the federation publishes for those teams (#857): fills a roster nobody has made. */
  rosters?: Array<{ club: string; number: number; playerIds: string[] }>
  journees: AgrScheduleJournee[]
}

/** What it answers: what was created, and what was found again. */
export interface FederationScheduleImportSummary {
  divisionId: string
  groupId: string
  created: { division: boolean; group: boolean; clubs: number; teams: number; matchDays: number; games: number }
  updatedGames: number
  /** Teams taken out of another poule of the phase, and their fixtures there removed (#763). */
  moved?: { teams: number; games: number }
  /** Teams the poule held twice, made one again, and their matches (#852). */
  folded?: { teams: number; games: number }
  /** The return leg built into phase 2 alongside (#649), when phase 2 exists. */
  returnLeg?: ReturnLegCreated
  /** The calendar's clubs with no address, to be filled from what their federation publishes (#857). */
  clubsWithoutHall?: Club[]
}

/** What preparing a return leg created (#649). */
export interface ReturnLegCreated {
  division: boolean; group: boolean; teams: number; matchDays: number; games: number
}

export type ReturnLegResult = { ok: true; created: ReturnLegCreated } | { ok: false; message: string }

export type FederationScheduleImportResult =
  | { ok: true; summary: FederationScheduleImportSummary }
  | { ok: false; message: string }

/** Response of POST /api/schedule-documents/import (#260). */
export interface ScheduleDocImportResult {
  createdPhases: Phase[]
  createdDivisions: Division[]
  createdGroups: Group[]
  createdClubs: Club[]
  createdTeams: Team[]
  /** Every touched group (created or team-list-updated), in its final state. */
  groups: Group[]
  createdMatchDays: MatchDay[]
  /** Existing journées whose derived date changed because a newly-imported game landed under them (#271). */
  updatedMatchDays: MatchDay[]
  createdGames: Game[]
  /** Ids of the fixtures removed because this edition no longer states them (#422). */
  deletedGames?: string[]
  /** Of those, how many carried a slot agreed by hand. */
  deletedManualGames?: number
  /** Journées deleted because they were left with no game at all. */
  deletedMatchDays?: string[]
  /** Teams dropped from a group's roster, absent from the document. */
  departedTeams?: number
  skippedSchedules: Array<{ index: number; reason: string }>
  existingGames: number
  /** Already present with a different date/time than the document states (#298). */
  slotMismatches?: number
  /** Existing games whose date/time this run took from the document (#298). */
  updatedGameSlots?: number
  /** Matches whose home/away team name couldn't be joined back to a roster entry (OCR variance between the roster line and that match's line) — not imported. */
  skippedMatches: number
  /** Which side(s) of each skipped match couldn't be resolved, and what name/number the parser read (bounded to 30 entries). */
  skippedMatchDetails: Array<{ side: 'home' | 'away'; name: string; number: number }>
}

/** A player write whose refusal the form has to say (#870): null is success. */
async function playerWrite(path: string, method: 'POST' | 'PATCH', body: unknown): Promise<string | null> {
  try {
    const res = await fetch(`/api${path}`, { method, headers: authHeaders(), body: JSON.stringify(body) })
    if (res.ok) return null
    const refusal = (await res.json().catch(() => null)) as { message?: string } | null
    return refusal?.message ?? "L'enregistrement a échoué."
  } catch {
    return 'Connexion indisponible. Réessayez plus tard.'
  }
}

/**
 * A member-group write whose refusal the screen has to hear (#602). `null` is
 * success; anything else is the sentence to show.
 */
async function memberGroupWrite(path: string, method: 'POST' | 'PATCH', body: unknown): Promise<string | null> {
  try {
    const res = await fetch(`/api${path}`, { method, headers: authHeaders(), body: JSON.stringify(body) })
    if (res.status === 409) return MEMBER_GROUP_MESSAGES.nameTaken
    return res.ok ? null : MEMBER_GROUP_MESSAGES.failed
  } catch {
    return MEMBER_GROUP_MESSAGES.failed
  }
}

/**
 * The answer to an admin appointment: the API decides (the cap and the
 * never-zero rule are its to enforce), and its French refusal comes back for
 * display rather than being rebuilt here (#474).
 */
export type ClubAdminResult = { ok: true } | { ok: false; message: string }

/** What `addProfileInClub` writes on the receiving club (#644). */
export interface ProfileInClub {
  /** Minted by the caller, so an import can file points under it (#731). */
  id?: string
  clubId: string
  /** Its FFTT licence, when the receiving club is in the FFTT. */
  licenseNumber?: string
  licences?: FederationLicence[]
  /** The federation whose licence leaves the source's club for this one (#852). */
  transfer?: string
}

/** A delegate named, or why not — the API's sentence (#655). */
export type DelegateResult = { ok: true; delegate: DelegationPerson } | { ok: false; message: string }

/** The new profile's id, or why there is none — `id` names one already there. */
export type ProfileResult = { ok: true; id: string } | { ok: false; message: string; id?: string }

export type CreatePlayerResult = { ok: true; player: Player } | { ok: false; message: string }

/** Who to appoint: a member the club already has, or someone new by name. */
export type ClubAdminTarget =
  | { userId: string }
  | { firstName: string; lastName: string; email: string; phone?: string }

interface DataContextValue extends DataState {
  /** The last reload did not land; what was on screen still is. */
  reloadFailed: boolean
  /** Every club's data, for as long as the caller holds it — see `useFullData` (#889). */
  wantFullData: () => () => void
  /** A match from outside the reader's part — see `useMatchLookup`. */
  lookUpMatch: (gameId: string) => void
  /** The last match looked up, found or not. */
  matchLookedUp: string | null
  retryLoad: () => void
  updateDivision: (id: string, patch: Partial<Division>) => void
  /** Create a competition — general admin only, enforced by the API (#482). */
  addCompetition: (data: Omit<Competition, 'id'>) => Competition
  updateCompetition: (id: string, patch: Partial<Competition>) => void
  /** Deleting one detaches its divisions rather than taking them with it. */
  deleteCompetition: (id: string) => void
  /**
   * Restrict a competition to one of the club's groups, or lift it with null
   * (#604). The competition's categories still apply on top.
   */
  setCompetitionGroup: (clubId: string, competitionId: string, groupId: string | null) => void
  archiveDivision: (id: string) => void
  deleteDivision: (id: string) => void
  updateClub: (id: string, patch: Partial<Club>) => void
  /**
   * Give a licensee a profile in another club, copied from this one and linked
   * to it by the same address (#644). Waits for the API: it creates a person.
   */
  addProfileInClub: (playerId: string, profile: ProfileInClub) => Promise<ProfileResult>
  /**
   * A person's delegations (#655) — not part of the payload: only the person
   * and a general admin read them, from « Mon compte » and the fiche. Null when
   * they cannot be read.
   */
  fetchDelegations: (personId: string) => Promise<Delegations | null>
  /** Name a delegate, by member (general admin) or by address (the person). */
  addDelegate: (personId: string, target: { delegateId: string } | { email: string }) => Promise<DelegateResult>
  /** Withdraw a delegation, or step down from one. False when it did not land. */
  removeDelegate: (personId: string, delegateId: string) => Promise<boolean>
  /** A shared address settled (#655): `delegateId` keeps it and becomes the delegate of `personId`, whose address is emptied. */
  addressToDelegate: (personId: string, delegateId: string) => Promise<{ ok: true } | { ok: false; message: string }>
  /** Two people found to be one (#655): `personId` joins `targetId`, profiles and all. */
  mergePeople: (personId: string, targetId: string) => Promise<{ ok: true } | { ok: false; message: string }>
  /**
   * Delete a profile nobody ever used (#733) — a duplicate made by mistake.
   * Awaited: whether it was ever used is the API's to say.
   */
  deleteUnusedProfile: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>
  /**
   * Declare or correct the club's affiliation to a federation other than the
   * FFTT (#643) — the FFTT number goes through `updateClub`.
   */
  setClubAffiliation: (clubId: string, affiliation: ClubAffiliation) => void
  /** Leave a federation; what the club plays there is not touched. */
  removeClubAffiliation: (clubId: string, federationId: string) => void
  archiveClub: (id: string) => void
  deleteClub: (id: string) => void
  /**
   * Fold `removeId` into `keepId` (#730): its teams, members, addresses,
   * affiliations and groups move over and the row is deleted. Awaited, and
   * the data fetched again: only the server knows every row it moved.
   */
  mergeClubs: (removeId: string, keepId: string) => Promise<{ ok: true } | { ok: false; message: string }>
  addClubAddress: (clubId: string, data: Omit<Address, 'id'>) => Address
  /**
   * Reads each club's hall from FFTT and writes it where the club has no
   * address at all (#613) — an opponent the imports created bare. Runs after
   * every import on its own; the general admin's backfill calls it by hand.
   */
  fillMissingClubVenues: (clubs: Club[], onProgress?: (done: number, total: number) => void) => Promise<VenueFillResult>
  updateClubAddress: (clubId: string, addressId: string, patch: Partial<Address>) => void
  deleteClubAddress: (clubId: string, addressId: string) => void
  setClubLogo: (clubId: string, base64: string, contentType: string) => void
  removeClubLogo: (clubId: string) => void
  addClubChannel: (clubId: string, data: Omit<ClubChannel, 'id' | 'sortOrder'>) => ClubChannel
  updateClubChannel: (clubId: string, channelId: string, patch: Partial<Omit<ClubChannel, 'id'>>) => void
  deleteClubChannel: (clubId: string, channelId: string) => void
  reorderClubChannels: (clubId: string, orderedIds: string[]) => void
  updateSeason: (id: string, patch: Partial<Season>) => void
  archiveSeason: (id: string) => void
  deleteSeason: (id: string) => void
  /** Check the FFTT API for the current season; null when unreachable. */
  checkFfttSeason: () => Promise<FfttCurrentSeason | null>
  /** Import the FFTT current season (active) and archive the previous one; null on failure. */
  importFfttSeason: () => Promise<Season | null>
  /** Locally cached FFTT organizations; refresh=true re-syncs from FFTT. Null on failure. */
  fetchOrganizations: (refresh?: boolean) => Promise<Organization[] | null>
  /** Preview the FFTT divisions for (organization, season, phase 1|2). */
  /** The championships FFTT runs for an (organisation, season) (#482). */
  fetchCompetitionsPreview: (organizationId: string, seasonId: string) => Promise<FfttCompetitionsPreview | null>
  importFfttCompetitions: (
    organizationId: string, seasonId: string, selections: FfttCompetitionSelection[],
  ) => Promise<FfttCompetitionsImportResult | null>
  fetchDivisionsPreview: (organizationId: string, seasonId: string, phase: number, contestId?: string) => Promise<FfttDivisionsPreview | 'no_contest' | null>
  /** Import the FFTT divisions (creates the phase if missing, skips existing). */
  importFfttDivisions: (
    organizationId: string, seasonId: string, phase: number,
    contestId?: string,
    /** Which divisions to act on; omitted means every one the preview offered. */
    divisionIds?: string[],
    /** A competition we hold that the contest is, FFTT having renamed it (#853). */
    adoptCompetitionId?: string,
  ) => Promise<FfttDivisionsImportResult | null>
  /** Preview a club's FFTT teams (#229); 'club_not_found' or null on failure. */
  fetchTeamsPreview: (clubId: string) => Promise<FfttTeamsPreview | 'club_not_found' | null>
  /** Import a club's FFTT teams with the chosen defaults (venue / day / time). */
  importFfttTeams: (clubId: string, teams: TeamImportOverride[]) => Promise<FfttTeamsImportResult | null>
  /** Preview the FFTT calendars of the given groups (#231); null on failure. */
  fetchGamesPreview: (groupIds: string[], teamId?: string) => Promise<FfttGamesPreview | null>
  /** Import the FFTT calendars (journées + matchs, auto-creating opponents). */
  importFfttGames: (groupIds: string[], teamId?: string, options?: ImportGamesOptions) => Promise<FfttGamesImportResult | null>
  /**
   * The results published for the given poules — by the FFTT (#804) or the
   * AGR (#831), each poule asked of its own source — laid on our
   * games, home first in each game's order; null when no source answered.
   * Writes nothing — a result is written by `setGameScore`.
   */
  fetchPoolResults: (groupIds: string[]) => Promise<PoolGameResult[] | null>
  /** `fetchPoolResults`, and the played rencontres the sources publish that we lack (#840). */
  fetchPublishedPoolResults: (groupIds: string[]) => Promise<PublishedPoolResults | null>
  /**
   * The match sheets of published rencontres with a side `manages` admits,
   * against our line-ups — the FFTT's (#844) and the AGR's (#846). Writes
   * nothing: a line-up is written by `setGameSelection`.
   */
  fetchPoolSheetLineups: (
    published: Pick<PublishedPoolResults, 'ffttFixtures' | 'agrFixtures'>,
    manages: (teamId: string) => boolean,
  ) => Promise<{ lines: SheetLineupLine[]; unread: string[] }>
  /**
   * One game's sheet, for « Qui a joué » (#807, #848), from its poule's
   * source (`resultsGroupOf`): the FFTT's read from the browser, the AGR's
   * through `/api/agr-sheet`. Writes nothing.
   */
  /** A page of the directory or calendars of an AGR site (#857, #858); null when unreachable. */
  fetchAgrDirectory: AgrDirectoryFetch
  fetchPlayedGame: (
    game: Pick<Game, 'id' | 'matchDayId'>,
    where: { groupId: string; source: ResultsSource },
  ) => Promise<PlayedGameFetch>
  /**
   * Create the rencontres a results import found missing (#840), with their
   * score — `POST /groups/:id/published-games`, one call per poule. Awaited,
   * not optimistic: it writes calendar rows the screen does not hold yet, and
   * « 3 rencontres ajoutées » must not be said of writes that never landed.
   * Resolves to how many were created; null if a poule's write failed.
   */
  createPublishedGames: (lines: MissingGameLine[]) => Promise<number | null>
  /** Preview a division's FFTT groups/pools (#237); null on failure. */
  fetchGroupsPreview: (divisionId: string) => Promise<FfttGroupsPreview | null>
  /** Import a division's FFTT groups not already present locally. */
  importFfttGroups: (divisionId: string) => Promise<FfttGroupsImportResult | null>
  /** Import schedule documents (PDF/image, #260) confirmed by the admin; null on failure. */
  importScheduleDocuments: (schedules: ScheduleDocImportInput[], updateSlots?: boolean, removeObsolete?: boolean) => Promise<ScheduleDocImportResult | null>
  /** A poule calendar of a federation without an API (#647); the data is fetched again once written. */
  importFederationSchedule: (input: FederationScheduleImportInput) => Promise<FederationScheduleImportResult>
  /** Mirror a phase-1 poule into phase 2, home and away swapped (#649); the data is fetched again once written. */
  prepareReturnLeg: (groupId: string) => Promise<ReturnLegResult>
  updatePhase: (id: string, patch: Partial<Phase>) => void
  archivePhase: (id: string) => void
  deletePhase: (id: string) => void
  updateGroup: (id: string, patch: Partial<Group>) => void
  archiveGroup: (id: string) => void
  deleteGroup: (id: string) => void
  /** Delete every journée/match (and their availabilities/selections) of a group — keeps the group and its teams (#270). */
  resetGroupGames: (id: string) => void
  updateTeam: (id: string, patch: Partial<Team>) => void
  /** Move a team to another poule (#422): its fixtures in the one it leaves go with it. */
  moveTeamToGroup: (teamId: string, groupId: string) => Promise<void>
  archiveTeam: (id: string) => void
  deleteTeam: (id: string) => void
  addClub: (data: Omit<Club, 'id'>) => Club
  /** Returns null when the display name is not a valid season name (YYYY/YYYY+1). */
  addSeason: (data: Omit<Season, 'id'>) => Season | null
  addPhase: (data: Omit<Phase, 'id'>) => Phase
  addDivision: (data: Omit<Division, 'id'>) => Division
  addGroup: (data: Omit<Group, 'id'>) => Group
  addTeam: (data: Omit<Team, 'id'>) => Team
  moveDivisionUp: (divisionId: string) => void
  moveDivisionDown: (divisionId: string) => void
  /**
   * Optimistic, except for an address: the API alone knows whether somebody of
   * another club uses it (#870), so a patch carrying `email` waits for its
   * answer and changes nothing when refused. Resolves to the sentence to show,
   * or null.
   */
  updatePlayer: (id: string, patch: Partial<Player>) => Promise<string | null>
  /** Create one licensee and wait for the API's answer — the form's way in (#870). */
  createPlayer: (data: Omit<Player, 'id'>) => Promise<CreatePlayerResult>
  addPlayer: (data: Omit<Player, 'id'> & { id?: string }) => Player
  /** Appoint a club admin — at most 5 per club, decided by the API (#474). */
  addClubAdmin: (clubId: string, target: ClubAdminTarget, federationId?: string) => Promise<ClubAdminResult>
  /** Stand one down; refused for the last admin a club has (#474). */
  removeClubAdmin: (clubId: string, userId: string, federationId?: string) => Promise<ClubAdminResult>
  /** Upsert points for (phase, player) — the FFTT import's only write (#384). */
  setPlayerPhasePoints: (updates: PlayerPhasePoints[]) => void
  playerSeasonCategories: PlayerSeasonCategory[]
  /** Write the category a player holds for a season; '' clears the row (#482). */
  setPlayerSeasonCategories: (updates: PlayerSeasonCategory[]) => void
  clearPlayerSeasonCategory: (seasonId: string, playerId: string) => void
  playerSeasonLicences: PlayerSeasonLicence[]
  /** Replace what the FFTT listed for a club and season — see #488. */
  setClubSeasonLicences: (clubId: string, seasonId: string, playerIds: string[]) => void
  /** First steps of the clubs the viewer administers that came by an invitation (#852). */
  clubFirstSteps: ClubFirstSteps[]
  markFirstStep: (clubId: string, mark: FirstStepMark) => void
  memberGroups: MemberGroup[]
  /** Create one of a club's groups (#602). Awaited: a clashing name is the API's to refuse. */
  addMemberGroup: (clubId: string, displayName: string) => Promise<MemberGroupResult>
  renameMemberGroup: (clubId: string, groupId: string, displayName: string) => Promise<MemberGroupResult>
  /** Removes the grouping only — nobody leaves the club. */
  deleteMemberGroup: (clubId: string, groupId: string) => void
  /** Replace who is in one group. */
  setMemberGroupMembers: (clubId: string, groupId: string, memberIds: string[]) => void
  /** Replace which of the club's groups one member is in. */
  setGroupsOfMember: (clubId: string, memberId: string, groupIds: string[]) => void
  trainings: Training[]
  trainingSessions: TrainingSession[]
  trainingAvailabilities: TrainingAvailability[]
  /** Create a training series (#608). Awaited: the API checks times and weekday. */
  addTraining: (clubId: string, draft: TrainingDraft) => Promise<TrainingResult>
  updateTraining: (clubId: string, id: string, draft: TrainingDraft) => Promise<TrainingResult>
  /** The series, its dates and their answers. */
  deleteTraining: (clubId: string, id: string) => void
  /** Add dates to a guided series. */
  addTrainingDates: (clubId: string, trainingId: string, dates: string[]) => void
  /** Call a date off, restore it, or leave a note — an exception on a regular slot. */
  setTrainingSessionState: (
    clubId: string, trainingId: string, date: string, state: { cancelled: boolean; note?: string },
  ) => void
  /** Remove a guided date entered by mistake, with its answers. */
  deleteTrainingDate: (clubId: string, trainingId: string, date: string) => void
  /** Answer for a guided session; `null` withdraws the answer. */
  setTrainingAvailability: (
    trainingId: string, date: string, playerId: string, status: AvailabilityStatus | null,
  ) => void
  setAvatar: (id: string, base64: string, contentType: string) => Promise<void>
  removeAvatar: (id: string) => Promise<void>
  matchDays: MatchDay[]
  games: Game[]
  updateMatchDay: (id: string, patch: Partial<MatchDay>) => void
  addMatchDay: (data: Omit<MatchDay, 'id'>) => MatchDay
  updateGame: (id: string, patch: Partial<Game>) => void
  /**
   * Enter a match's result (#793), or clear it with `null`. Captain or club
   * admin of either side. `imported` when it is the published one (#866): from
   * then on the API refuses a change by hand.
   */
  setGameScore: (id: string, score: GameScore | null, imported?: boolean) => void
  /**
   * Fill the blank result of a game from the match sheet just opened
   * (`sheetScoreFill`, #865). Never replaces one. Saved for everyone only with
   * `save`; without it the score is on this screen alone, until a refresh.
   */
  fillGameScore: (id: string, score: GameScore, save: boolean) => void
  addGame: (data: Omit<Game, 'id'>) => Game
  gameAvailabilities: GameAvailability[]
  setGameAvailability: (
    gameId: string,
    playerId: string,
    status: AvailabilityStatus,
    overriddenBy?: AvailabilityOverriddenBy
  ) => void
  clearGameAvailability: (gameId: string, playerId: string) => void
  gameSelections: GameSelection[]
  /**
   * ISO timestamp of the cached data currently on screen, or null when the
   * data came from the network. Drives the offline banner (#387).
   */
  staleSince: string | null
  /**
   * Fetch everything again, over what is on screen. `forget` the changes that
   * were not saved (#884) once it is back: the screen no longer shows them.
   */
  reloadData: (forget: boolean) => void
  getGameSelectionPlayerIds: (gameId: string, teamId: string) => string[]
  /** `imported` when it is the published sheet's, every name known (#866). */
  setGameSelection: (gameId: string, teamId: string, playerIds: string[], imported?: boolean, sheetSide?: SheetSide) => void
  setGameSelectionBatch: (
    updates: Array<{ gameId: string; teamId: string; playerIds: string[] }>
  ) => void
}

const DataContext = createContext<DataContextValue | null>(null)

/** What a load asks for: this reader's part, plus one match from outside it — or everything (#889). */
const dataPath = (full: boolean, matchId: string | null) =>
  full ? '/api/data' : `/api/data?scope=club${matchId ? `&match=${encodeURIComponent(matchId)}` : ''}`

interface DataProviderProps {
  children: React.ReactNode
  /** When provided, skip API fetch and use this data (for tests). */
  initialData?: DataState
}

export function DataProvider({ children, initialData }: DataProviderProps) {
  const { token, logout, user, loading: authLoading, refreshProfiles } = useAuth()
  const [divisions, setDivisions] = useState<Division[]>(initialData?.divisions ?? [])
  const [competitions, setCompetitions] = useState<Competition[]>(initialData?.competitions ?? [])
  const [federations, setFederations] = useState<Federation[]>(initialData?.federations ?? [])
  // Reference data (#692): another federation's organisations, and the FFTT's a division names.
  const [organizations, setOrganizations] = useState<Organization[]>(initialData?.organizations ?? [])
  const [competitionGroups, setCompetitionGroups] = useState<CompetitionGroup[]>(
    initialData?.competitionGroups ?? [],
  )
  const [clubs, setClubs] = useState<Club[]>(initialData?.clubs ?? [])
  const [seasons, setSeasons] = useState<Season[]>(initialData?.seasons ?? [])
  const [phases, setPhases] = useState<Phase[]>(initialData?.phases ?? [])
  const [groups, setGroups] = useState<Group[]>(initialData?.groups ?? [])
  const [teams, setTeams] = useState<Team[]>(initialData?.teams ?? [])
  const [players, setPlayers] = useState<Player[]>(initialData?.players ?? [])
  // Every member, players and non-playing admins alike. The payload has always
  // carried this; before #474 nothing on the web read it, so it was dropped on
  // the floor. A club's admins cannot be found in `players`: an invited
  // secretary is a user who never appears there.
  const [users, setUsers] = useState<User[]>(initialData?.users ?? [])
  const [playerPhasePoints, setPlayerPhasePointsState] = useState<PlayerPhasePoints[]>(
    initialData?.playerPhasePoints ?? []
  )
  const [playerSeasonCategories, setPlayerSeasonCategoriesState] = useState<PlayerSeasonCategory[]>(
    initialData?.playerSeasonCategories ?? [],
  )
  const [playerSeasonLicences, setPlayerSeasonLicencesState] = useState<PlayerSeasonLicence[]>(
    initialData?.playerSeasonLicences ?? [],
  )
  const [clubFirstSteps, setClubFirstSteps] = useState<ClubFirstSteps[]>(initialData?.clubFirstSteps ?? [])
  const [memberGroups, setMemberGroups] = useState<MemberGroup[]>(initialData?.memberGroups ?? [])
  const [trainings, setTrainings] = useState<Training[]>(initialData?.trainings ?? [])
  const [trainingSessions, setTrainingSessions] = useState<TrainingSession[]>(initialData?.trainingSessions ?? [])
  const [trainingAvailabilities, setTrainingAvailabilities] = useState<TrainingAvailability[]>(
    initialData?.trainingAvailabilities ?? [],
  )
  const [matchDays, setMatchDays] = useState<MatchDay[]>(initialData?.matchDays ?? [])
  const [games, setGames] = useState<Game[]>(initialData?.games ?? [])
  const [gameAvailabilities, setGameAvailabilities] = useState<GameAvailability[]>(
    initialData?.gameAvailabilities ?? []
  )
  const [gameSelections, setGameSelections] = useState<GameSelection[]>(
    initialData?.gameSelections ?? []
  )
  const [loading, setLoading] = useState(!initialData)
  const [persist, setPersist] = useState(!initialData)
  const [error, setError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)
  /** Set for a load asked for by `reloadData`, over data already on screen. */
  const quietReload = useRef<{ forget: boolean; userId: string | null } | null>(null)
  const [isPartial, setIsPartial] = useState(!!initialData?.isPartial)
  const partialRef = useRef(isPartial)
  partialRef.current = isPartial
  /** How many open dialogs need every club's data, and the outside match asked for (#889). */
  const fullWanted = useRef(0)
  const matchWanted = useRef<string | null>(null)
  const [matchLookedUp, setMatchLookedUp] = useState<string | null>(null)
  const [reloadFailed, setReloadFailed] = useState(false)
  /** Whose fetched data is on screen: a reload for them replaces it in place. */
  const fetchedFor = useRef<string | null>(null)
  /** When set, the screen is showing cached data: the last fetch did not land. */
  const [staleSince, setStaleSince] = useState<string | null>(null)

  // A cache belongs to one member. Dropping it as soon as nobody is signed in
  // keeps the next person on a shared phone from meeting the previous one's
  // club, and costs only a refetch (#387).
  //
  // Only once auth has settled (#872): while a session is being restored there
  // is no member yet either, and clearing then emptied the cache on every
  // start, just before the start that needed it could read it.
  const userId = user?.id ?? null
  useEffect(() => {
    if (initialData || authLoading) return
    if (!userId) clearCache()
  }, [initialData, authLoading, userId])

  useEffect(() => {
    if (initialData) return
    // Wait for auth to settle first. The cache is keyed to the member, so
    // loading before we know who they are would both miss it and cost a second
    // fetch the moment they arrived (#387).
    if (authLoading) return
    let cancelled = false
    // Kept until it is answered: another reload may take this one's place.
    const quiet = quietReload.current?.userId === userId ? quietReload.current : null
    quietReload.current = quiet
    setError(null)
    setReloadFailed(false)
    // Their data is already up: neither the spinner, which would close the
    // dialog that asked for this, nor the older copy the cache holds.
    const fetched = !!userId && fetchedFor.current === userId
    if (!fetched) fetchedFor.current = null
    const inPlace = fetched || !!quiet
    const matchAsked = matchWanted.current

    function applyData(data: DataState) {
      setIsPartial(!!data.isPartial)
      setSeasons(data.seasons)
      setPhases(data.phases)
      setDivisions(data.divisions)
      setCompetitions(data.competitions ?? [])
      // A cache written before #643 knows no federation; every screen reads a
      // missing one as the FFTT, which is what that data was.
      setFederations(data.federations ?? [])
      setOrganizations(data.organizations ?? [])
      // Defaulted: a cache written before #604 carries none, and "no club has
      // restricted anything" is the right reading of that.
      setCompetitionGroups(data.competitionGroups ?? [])
      setClubs(data.clubs)
      setGroups(data.groups)
      setTeams(data.teams)
      setPlayers(data.players)
      setUsers(data.users ?? [])
      setPlayerPhasePointsState(data.playerPhasePoints ?? [])
      setPlayerSeasonCategoriesState(data.playerSeasonCategories ?? [])
      setPlayerSeasonLicencesState(data.playerSeasonLicences ?? [])
      // Defaulted like the tables before it: a cache written before #602
      // carries none, and "no groups" is the right reading of that.
      setMemberGroups(data.memberGroups ?? [])
      setClubFirstSteps(data.clubFirstSteps ?? [])
      // Likewise before #608: a cache with no trainings has none to show.
      setTrainings(data.trainings ?? [])
      setTrainingSessions(data.trainingSessions ?? [])
      setTrainingAvailabilities(data.trainingAvailabilities ?? [])
      setMatchDays(data.matchDays)
      setGames(data.games)
      setGameAvailabilities(data.gameAvailabilities)
      setGameSelections(data.gameSelections)
    }

    function fallbackToMock() {
      console.warn('API unavailable, falling back to mock data (no persistence)')
      setPersist(false)
      applyData({
        federations: mockFederations,
        seasons: mockSeasons, phases: mockPhases, divisions: mockDivisions,
        competitions: mockCompetitions,
        competitionGroups: mockCompetitionGroups,
        clubs: mockClubs, groups: mockGroups, teams: mockTeams, players: mockPlayers,
        playerPhasePoints: mockPlayerPhasePoints,
        playerSeasonCategories: mockPlayerSeasonCategories,
        playerSeasonLicences: mockPlayerSeasonLicences,
        memberGroups: mockMemberGroups,
        trainings: mockTrainings,
        trainingSessions: mockTrainingSessions,
        trainingAvailabilities: mockTrainingAvailabilities,
        matchDays: mockMatchDays, games: mockGames,
        gameAvailabilities: mockGameAvailabilities,
        gameSelections: mockGameSelections, users: mockUsers,
      })
    }

    // Show the last known data straight away, before the network is asked.
    // Offline that is the whole answer; online it just removes the spinner.
    const cached = userId ? readCache(userId) : null
    if (inPlace) {
      // Nothing to show meanwhile: it is on screen.
    } else if (cached) {
      applyData(cached.data)
      setStaleSince(cached.fetchedAt)
      setLoading(false)
    } else {
      setLoading(true)
    }

    fetch(dataPath(fullWanted.current > 0, matchAsked), { headers: authHeaders() })
      .then((r) => {
        if (isSessionRefused(r)) {
          // Session expired/invalid — force a re-login rather than showing
          // stale or fake data.
          logout()
          return null
        }
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((data: DataState | null) => {
        if (cancelled || !data) return
        applyData(data)
        fetchedFor.current = userId
        setMatchLookedUp(matchAsked)
        setStaleSince(null)
        if (userId) writeCache(userId, data)
        quietReload.current = null
        if (quiet?.forget) forgetFailedSaves()
      })
      .catch((err) => {
        if (cancelled) return
        setReloadFailed(true)
        setMatchLookedUp(matchAsked)
        quietReload.current = null
        if (inPlace) {
          console.warn('Failed to reload /api/data', err)
          if (cached) setStaleSince(cached.fetchedAt)
          // « Recharger » offline: what the server last told us is still what
          // is saved, and without it the notice could never be got rid of.
          if (cached && quiet?.forget) {
            applyData(cached.data)
            forgetFailedSaves()
          }
        } else if (cached) {
          // Cached data is on screen already: say it is old and let the member
          // carry on reading. Replacing a readable line-up with an error page
          // is the failure this issue is about.
          //
          // Ahead of the mock fallback deliberately, including in dev: a cache
          // only exists because a real fetch once succeeded for this member, so
          // it beats fixtures. Falling through to mock here also left the
          // banner claiming a date for data that was not theirs.
          console.warn('Failed to refresh /api/data, serving cached data', err)
          setStaleSince(cached.fetchedAt)
        } else if (DEV_LOGIN) {
          // No real backend in local dev / E2E — mock data keeps the app usable.
          setStaleSince(null)
          fallbackToMock()
        } else {
          console.error('Failed to load /api/data', err)
          setError('Impossible de charger les données. Vérifiez votre connexion.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
    // Refetch when the session token changes (e.g. after login) or on retry.
  }, [initialData, token, retryNonce, logout, userId, authLoading])

  const wantFullData = useCallback(() => {
    fullWanted.current += 1
    if (partialRef.current) setRetryNonce((n) => n + 1)
    return () => { fullWanted.current -= 1 }
  }, [])
  const lookUpMatch = useCallback((gameId: string) => {
    matchWanted.current = gameId
    setRetryNonce((n) => n + 1)
  }, [])
  const retryLoad = useCallback(() => setRetryNonce((n) => n + 1), [])
  /** A team filed in a poule not loaded yet: its other teams and its calendar. */
  const loadPoule = useCallback(() => {
    if (partialRef.current) setRetryNonce((n) => n + 1)
  }, [])

  // Coming back online is the moment the cache stops being the best answer.
  useEffect(() => {
    if (initialData) return
    const onOnline = () => setRetryNonce((n) => n + 1)
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [initialData])

  // What another session could not save is not this one's to send (#884).
  useEffect(() => forgetFailedSaves, [token])

  const reloadData = useCallback((forget: boolean) => {
    quietReload.current = { forget, userId }
    setRetryNonce((n) => n + 1)
  }, [userId])

  // --- Seasons ---
  // Mirrors the API's rule (src/lib/seasonActivation.ts): one active season for
  // every federation and one active phase in each (#645), the previous one
  // archived when older and 'upcoming' when newer, every active phase in the
  // active season.
  const updateSeason = useCallback((id: string, patch: Partial<Season>) => {
    const next = (() => {
      const patched = seasons.map((s) => (s.id === id ? { ...s, ...patch } : s))
      return patch.status === 'active' ? withActiveSeason(patched, id) : patched
    })()
    setSeasons(next)
    if (patch.status === 'active') setPhases((prev) => withPhaseAlignedToSeason(prev, id))
    if (persist) api(`/seasons/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist, seasons])

  const addSeason = useCallback((data: Omit<Season, 'id'>): Season | null => {
    // Season ids are derived from the name, aligned with FFTT (#217) — one
    // season for every federation (#645).
    const id = seasonIdFromName(data.displayName)
    if (!id) return null
    const season: Season = { ...data, displayName: data.displayName.trim(), id }
    const next = season.status === 'active' ? withActiveSeason([...seasons, season], id) : [...seasons, season]
    setSeasons(next)
    if (season.status === 'active') setPhases((prev) => withPhaseAlignedToSeason(prev, id))
    if (persist) api('/seasons', { method: 'POST', body: JSON.stringify(season) })
    return season
  }, [persist, seasons])

  const archiveSeason = useCallback((id: string) => {
    setSeasons((prev) => prev.map((s) => (s.id === id ? { ...s, status: 'archived' } : s)))
    if (persist) api(`/seasons/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'archived' }) })
  }, [persist])

  // --- FFTT season sync (#217) ---
  const checkFfttSeason = useCallback(async (): Promise<FfttCurrentSeason | null> => {
    try {
      const r = await fetch('/api/seasons/fftt-current', { headers: authHeaders() })
      if (!r.ok) return null
      return (await r.json()) as FfttCurrentSeason
    } catch {
      return null
    }
  }, [])

  const importFfttSeason = useCallback(async (): Promise<Season | null> => {
    try {
      const r = await fetch('/api/seasons/import-current', {
        method: 'POST',
        headers: authHeaders(),
      })
      if (!r.ok) return null
      const { season } = (await r.json()) as { season: Season }
      const next = withActiveSeason([...seasons, season], season.id)
      setSeasons(next)
      // A freshly imported season has no phases yet → no FFTT phase stays active.
      setPhases((prev) => withPhaseAlignedToSeason(prev, season.id))
      return season
    } catch {
      return null
    }
  }, [seasons])

  // --- FFTT divisions import (#219) ---
  const fetchOrganizations = useCallback(async (refresh = false): Promise<Organization[] | null> => {
    try {
      const r = await fetch('/api/fftt/organizations' + (refresh ? '/refresh' : ''), {
        method: refresh ? 'POST' : 'GET',
        headers: authHeaders(),
      })
      if (!r.ok) return null
      const body = (await r.json()) as { organizations: Organization[] }
      return body.organizations
    } catch {
      return null
    }
  }, [])

  const fetchCompetitionsPreview = useCallback(async (
    organizationId: string, seasonId: string,
  ): Promise<FfttCompetitionsPreview | null> => {
    try {
      const params = new URLSearchParams({ organizationId, seasonId })
      const r = await fetch(`/api/fftt/competitions-preview?${params}`, { headers: authHeaders() })
      if (!r.ok) return null
      const body = (await r.json()) as Partial<FfttCompetitionsPreview>
      return { competitions: body.competitions ?? [], adoptable: body.adoptable ?? [] }
    } catch {
      return null
    }
  }, [])

  const importFfttCompetitions = useCallback(async (
    organizationId: string, seasonId: string, selections: FfttCompetitionSelection[],
  ): Promise<FfttCompetitionsImportResult | null> => {
    try {
      const r = await fetch('/api/competitions/import', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ organizationId, seasonId, selections }),
      })
      if (!r.ok) return null
      const result = (await r.json()) as FfttCompetitionsImportResult
      if (result.created.length) setCompetitions((prev) => [...prev, ...result.created])
      return result
    } catch {
      return null
    }
  }, [])

  const fetchDivisionsPreview = useCallback(async (
    organizationId: string, seasonId: string, phase: number, contestId?: string,
  ): Promise<FfttDivisionsPreview | 'no_contest' | null> => {
    try {
      const params = new URLSearchParams({
        organizationId, seasonId, phase: String(phase),
        ...(contestId ? { contestId } : {}),
      })
      const r = await fetch(`/api/fftt/divisions-preview?${params}`, { headers: authHeaders() })
      if (r.status === 404) return 'no_contest'
      if (!r.ok) return null
      return (await r.json()) as FfttDivisionsPreview
    } catch {
      return null
    }
  }, [])

  const importFfttDivisions = useCallback(async (
    organizationId: string, seasonId: string, phase: number,
    contestId?: string, divisionIds?: string[], adoptCompetitionId?: string,
  ): Promise<FfttDivisionsImportResult | null> => {
    try {
      const r = await fetch('/api/divisions/import', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          organizationId, seasonId, phase, contestId, divisionIds,
          ...(adoptCompetitionId ? { adoptCompetitionId } : {}),
        }),
      })
      if (!r.ok) return null
      const result = (await r.json()) as FfttDivisionsImportResult
      if (result.createdPhase) setPhases((prev) => [...prev, result.phase])
      if (result.created.length) setDivisions((prev) => [...prev, ...result.created])
      return result
    } catch {
      return null
    }
  }, [])

  // --- FFTT teams import (#229, transport reworked in #231 follow-up) ---
  // FFTT blocks Cloudflare's egress IPs, so the FFTT reads happen here in the
  // browser (dafunker's xml_equipe, #853 — apiv2's GraphQL is closed; the
  // season comes from smartping) and the parsed payload is handed to our API,
  // which validates and persists. The payload of the last successful preview
  // is kept per club so the import sends exactly what the admin previewed.
  const teamsPayloadRef = useRef<Record<string, { season: { id: string; displayName: string }; ffttTeams: FfttClubTeam[] }>>({})

  const fetchTeamsPreview = useCallback(async (
    clubId: string,
  ): Promise<FfttTeamsPreview | 'club_not_found' | null> => {
    try {
      const club = clubs.find((cl) => cl.id === clubId)
      if (!club) return 'club_not_found'
      const [season, xml] = await Promise.all([
        fetchFfttCurrentSeasonFromBrowser(),
        fetchTextFromBrowser(dafunkerClubTeamsUrl(club.affiliationNumber)),
      ])
      if (!season || xml === null) return null
      const ffttTeams = clubTeamsFromDafunker(parseDafunkerEquipesXml(xml))
      const r = await fetch('/api/fftt/teams-preview', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ clubId, season, ffttTeams }),
      })
      if (r.status === 404) return 'club_not_found'
      if (!r.ok) return null
      teamsPayloadRef.current[clubId] = { season, ffttTeams }
      return (await r.json()) as FfttTeamsPreview
    } catch {
      return null
    }
  }, [clubs])

  /**
   * Drop from local state what an import just deleted server-side (#422):
   * fixtures a rebuilt poule no longer holds, and the journées they emptied.
   * Availabilities and compositions go with them, exactly as the API's
   * cascade does — leaving them would keep answers to matches that are gone.
   */
  const applyImportDeletions = useCallback((
    deletedGames?: string[], deletedMatchDays?: string[],
  ) => {
    if (deletedGames?.length) {
      const gone = new Set(deletedGames)
      setGames((prev) => prev.filter((g) => !gone.has(g.id)))
      setGameAvailabilities((prev) => prev.filter((a) => !gone.has(a.gameId)))
      setGameSelections((prev) => prev.filter((sel) => !gone.has(sel.gameId)))
    }
    if (deletedMatchDays?.length) {
      const gone = new Set(deletedMatchDays)
      setMatchDays((prev) => prev.filter((m) => !gone.has(m.id)))
    }
  }, [])

  const importFfttTeams = useCallback(async (
    clubId: string, overrides: TeamImportOverride[],
  ): Promise<FfttTeamsImportResult | null> => {
    try {
      const payload = teamsPayloadRef.current[clubId]
      if (!payload) return null
      const r = await fetch('/api/teams/import', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ clubId, teams: overrides, ...payload }),
      })
      if (!r.ok) return null
      const result = (await r.json()) as FfttTeamsImportResult
      if (result.createdPhases.length) setPhases((prev) => [...prev, ...result.createdPhases])
      if (result.createdDivisions.length) setDivisions((prev) => [...prev, ...result.createdDivisions])
      if (result.groups.length) {
        // Upsert: the import both creates pools and appends teams to existing ones.
        setGroups((prev) => [
          ...prev.filter((g) => !result.groups.some((u) => u.id === g.id)),
          ...result.groups,
        ])
      }
      if (result.createdTeams.length) setTeams((prev) => [...prev, ...result.createdTeams])
      if (result.completedTeams?.length) {
        const settings = new Map(result.completedTeams.map((t) => [t.id, t]))
        setTeams((prev) => prev.map((t) => ({ ...t, ...settings.get(t.id) })))
      }
      if (result.movedTeams?.length) {
        const movedTo = new Map(result.movedTeams.map((t) => [t.id, t.groupId]))
        setTeams((prev) => prev.map((t) => {
          const groupId = movedTo.get(t.id)
          if (!groupId) return t
          // divisionId is derived from the group (#282), and the response's
          // groups carry the destination in its final state.
          return { ...t, groupId, divisionId: result.groups.find((g) => g.id === groupId)?.divisionId ?? t.divisionId }
        }))
      }
      applyImportDeletions(result.deletedGames, result.deletedMatchDays)
      loadPoule()
      return result
    } catch {
      return null
    }
  }, [applyImportDeletions, loadPoule])

  // --- FFTT games import (#231, browser-side transport like the teams) ---
  // The browser fetches each requested group's schedule from dafunker
  // (FFTT/dafunker block Cloudflare egress) and hands the parsed payload to
  // our API. The payload of the last successful preview is kept per group
  // set so the import sends exactly what the admin previewed.
  //
  // dafunker's xml_result_equ.php returns one pool at a time: `cx_poule`
  // must be that pool's dafunker-space id. Resolving it is three-tier:
  //  0. The group's own FFTT pool id (`Group.groupId`), which every import
  //     stores: one request a group, where asking the clubs first took one
  //     per club of every poule (#883).
  //  1. For what that leaves, xml_equipe.php lists a club's teams together
  //     with their (D1, cx_poule) — asked of the group's own teams' clubs.
  //  2. The division's pools listed on smartping (#853), each read on
  //     dafunker with its id as cx_poule, reconciled via selectPoolForGroup,
  //     for whatever tiers 0-1 still didn't resolve.
  const gamesPayloadRef = useRef<Record<string, Array<{ divisionId: string; pools: FfttPool[] }>>>({})

  const fetchGamesPreview = useCallback(async (groupIds: string[], teamId?: string): Promise<FfttGamesPreview | null> => {
    try {
      // Requested groups with an FFTT-aligned (numeric) division id;
      // non-numeric ones predate the FFTT imports and can't be queried.
      const requested = groupIds
        .map((gid) => groups.find((g) => g.id === gid))
        .filter((g): g is Group => !!g && /^\d+$/.test(g.divisionId))
      const divisionIds = [...new Set(requested.map((g) => g.divisionId))]

      const byDivision = new Map<string, FfttPool[]>()
      const addPools = (divisionId: string, pools: FfttPool[]) => {
        if (pools.length === 0) return
        byDivision.set(divisionId, [...(byDivision.get(divisionId) ?? []), ...pools])
      }
      const isResolved = (g: Group) => !!selectPoolForGroup(byDivision.get(g.divisionId) ?? [], g)

      // Tier 0: the group's own FFTT pool id (#278) — one request per group.
      const direct = await Promise.all(requested.filter((g) => g.groupId).map(async (g) => {
        const xml = await fetchTextFromBrowser(dafunkerResultsUrl(g.divisionId, g.groupId!))
        return xml === null ? null : { divisionId: g.divisionId, pools: parseDafunkerResultsXml(xml) }
      }))
      for (const r of direct) if (r) addPools(r.divisionId, r.pools)

      // Tier 1: look up (D1, cx_poule) via the affiliation numbers of the
      // remaining groups' own teams' clubs.
      const unresolved = requested.filter((g) => !isResolved(g))
      const affiliationNumbers = [...new Set(
        unresolved.flatMap((g) => teams
          .filter((t) => t.groupId === g.id)
          .map((t) => clubs.find((c) => c.id === t.clubId)?.affiliationNumber)
          .filter((n): n is string => !!n)),
      )]
      const clubTeamPools = (await Promise.all(affiliationNumbers.map(async (aff) => {
        const xml = await fetchTextFromBrowser(dafunkerClubTeamsUrl(aff))
        return xml === null ? [] : parseDafunkerClubTeamsXml(xml)
      }))).flat()
      const lookedUp = await Promise.all(unresolved.map(async (g) => {
        const match = clubTeamPools.find((p) => p.divisionId === g.divisionId && p.poolNumber === g.number)
        if (!match) return null
        const xml = await fetchTextFromBrowser(dafunkerResultsUrl(g.divisionId, match.cxPoule))
        return xml === null ? null : { divisionId: g.divisionId, pools: parseDafunkerResultsXml(xml) }
      }))
      for (const r of lookedUp) if (r) addPools(r.divisionId, r.pools)

      // Tier 2: every pool of the divisions still missing one for a requested
      // group — listed on smartping, read on dafunker.
      const unresolvedDivisions = divisionIds.filter((divisionId) =>
        requested.some((g) => g.divisionId === divisionId && !isResolved(g)))
      const fallback = await Promise.all(unresolvedDivisions.map(async (divisionId) => {
        const listed = await fetchDivisionPools(divisionId)
        if (!listed) return null
        const pools = await Promise.all(listed.map(async (pool) => {
          const xml = await fetchTextFromBrowser(dafunkerResultsUrl(divisionId, pool.id))
          if (xml === null) return []
          // dafunker numbers the pool it was asked for; the id is smartping's.
          // A pool with no calendar yet is still the group's pool.
          const read = parseDafunkerResultsXml(xml)[0]
          return [{ id: pool.id, poolNumber: pool.poolNumber ?? read?.poolNumber ?? null, matches: read?.matches ?? [] }]
        }))
        return { divisionId, pools: pools.flat() }
      }))
      for (const r of fallback) if (r) addPools(r.divisionId, r.pools)

      const pools = divisionIds.map((divisionId) => ({ divisionId, pools: byDivision.get(divisionId) ?? [] }))
      // Every FFTT-aligned division came back empty → same as FFTT being down.
      if (divisionIds.length > 0 && pools.every((p) => p.pools.length === 0)) return null

      const r = await fetch('/api/fftt/games-preview', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ groupIds, pools, ...(teamId ? { teamId } : {}) }),
      })
      if (!r.ok) return null
      gamesPayloadRef.current[groupIds.join(',')] = pools
      return (await r.json()) as FfttGamesPreview
    } catch {
      return null
    }
  }, [groups, teams, clubs])

  // --- Published results (#804, #831) ---
  // The FFTT's are fetched from the browser like the calendar (FFTT/dafunker
  // block Cloudflare); the AGR's through the API, its site sending no CORS
  // header. Matched here against the games the screen already holds: there is
  // nothing for the API to decide before a score is written, and writing goes
  // through POST /games/:id/score like a score typed by hand.
  const fetchPoolResults = useCallback(
    (groupIds: string[]): Promise<PoolGameResult[] | null> =>
      fetchPoolResultsFrom(
        groupIds,
        { groups, divisions, competitions, matchDays, games, teams, clubs },
        RESULTS_FETCHERS,
      ),
    [groups, teams, clubs, divisions, competitions, matchDays, games],
  )

  const fetchPublishedPoolResults = useCallback(
    (groupIds: string[]): Promise<PublishedPoolResults | null> =>
      fetchPublishedPoolResultsFrom(
        groupIds,
        { groups, divisions, competitions, matchDays, games, teams, clubs },
        RESULTS_FETCHERS,
      ),
    [groups, teams, clubs, divisions, competitions, matchDays, games],
  )

  const fetchPoolSheetLineups = useCallback(
    (published: Pick<PublishedPoolResults, 'ffttFixtures' | 'agrFixtures'>, manages: (teamId: string) => boolean) =>
      fetchPoolSheetLineupsFrom(
        published,
        { groups, divisions, matchDays, games, teams, clubs, players, gameSelections },
        manages,
        RESULTS_FETCHERS,
      ),
    [groups, divisions, matchDays, games, teams, clubs, players, gameSelections],
  )

  const fetchPlayedGame = useCallback(
    (game: Pick<Game, 'id' | 'matchDayId'>, where: { groupId: string; source: ResultsSource }) =>
      fetchPlayedGameFrom(game, where, { groups, divisions, matchDays, games, teams, clubs }, RESULTS_FETCHERS),
    [groups, divisions, matchDays, games, teams, clubs],
  )

  const createPublishedGames = useCallback(async (lines: MissingGameLine[]): Promise<number | null> => {
    const addRows = (newMatchDays: MatchDay[], newGames: Game[]) => {
      setMatchDays((prev) => [
        ...prev.map((m) => newMatchDays.find((n) => n.id === m.id) ?? m),
        ...newMatchDays.filter((n) => !prev.some((m) => m.id === n.id)),
      ])
      setGames((prev) => [...prev, ...newGames.filter((n) => !prev.some((g) => g.id === n.id))])
    }
    if (!persist) {
      // No backend (tests, `npm run dev`): the same rows, derived here.
      addRows(
        lines.filter((l) => l.createsMatchDay).map((l) => ({
          id: l.matchDayId, groupId: l.missing.groupId, number: l.missing.round, date: l.missing.date ?? '',
        })),
        lines.map((l) => withScore<Game>({
          id: l.gameId, matchDayId: l.matchDayId, homeTeamId: l.missing.homeTeamId, awayTeamId: l.missing.awayTeamId,
          ...(l.missing.date ? { date: l.missing.date } : {}),
          ...(l.missing.sourceGameId ? { gameId: l.missing.sourceGameId, source: 'fftt' as const } : {}),
        }, l.missing.score, true)),
      )
      return lines.length
    }
    let created = 0
    for (const groupId of [...new Set(lines.map((l) => l.missing.groupId))]) {
      const body = {
        games: lines.filter((l) => l.missing.groupId === groupId).map((l) => ({
          round: l.missing.round, homeTeamId: l.missing.homeTeamId, awayTeamId: l.missing.awayTeamId,
          date: l.missing.date, sourceGameId: l.missing.sourceGameId, score: l.missing.score,
        })),
      }
      try {
        const r = await fetch(`/api/groups/${encodeURIComponent(groupId)}/published-games`, {
          method: 'POST', headers: authHeaders(), body: JSON.stringify(body),
        })
        if (!r.ok) return null
        const res = (await r.json()) as { matchDays: MatchDay[]; games: Game[] }
        addRows(res.matchDays, res.games)
        created += res.games.length
      } catch {
        return null
      }
    }
    return created
  }, [persist])

  // An opponent's hall, from FFTT (#613). Awaited rather than optimistic: the
  // API only fills a blank, and a refusal (a club that already has an address,
  // or one with its own admin) must leave the screen as it was.
  const fillClubVenue = useCallback(async (clubId: string, venue: ClubVenue): Promise<boolean> => {
    try {
      const r = await fetch(`/api/clubs/${clubId}/fftt-venue`, {
        method: 'POST', headers: authHeaders(), body: JSON.stringify(venue),
      })
      if (!r.ok) return false
      const { address } = (await r.json()) as { address: Address }
      setClubs((prev) => prev.map((c) =>
        c.id === clubId && (c.addresses ?? []).length === 0 ? { ...c, addresses: [address] } : c))
      return true
    } catch {
      return false
    }
  }, [])

  const fillMissingClubVenues = useCallback(
    (targets: Club[], onProgress?: (done: number, total: number) => void) =>
      fillVenuesFromFftt(targets, {
        fetchXml: fetchClubDetailXmlFromBrowser, fetchAgr: fetchAgrDirectoryThroughApi, write: fillClubVenue, onProgress,
      }),
    [fillClubVenue],
  )

  const importFfttGames = useCallback(async (
    groupIds: string[], teamId?: string, options?: ImportGamesOptions,
  ): Promise<FfttGamesImportResult | null> => {
    try {
      const pools = gamesPayloadRef.current[groupIds.join(',')]
      if (!pools) return null
      const r = await fetch('/api/games/import', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          groupIds, pools, ...(teamId ? { teamId } : {}),
          ...(options?.updateDates ? { updateDates: true } : {}),
          ...(options?.removeObsolete ? { removeObsolete: true } : {}),
        }),
      })
      if (!r.ok) return null
      const result = (await r.json()) as FfttGamesImportResult
      if (result.createdClubs.length) {
        setClubs((prev) => [...prev, ...result.createdClubs])
        // In the background: the import's summary does not wait on FFTT.
        void fillMissingClubVenues(result.createdClubs)
      }
      if (result.createdTeams.length) setTeams((prev) => [...prev, ...result.createdTeams])
      if (result.groups.length) {
        setGroups((prev) => [
          ...prev.filter((g) => !result.groups.some((u) => u.id === g.id)),
          ...result.groups,
        ])
      }
      if (result.createdMatchDays.length || result.updatedMatchDays.length) {
        const upserts = [...result.createdMatchDays, ...result.updatedMatchDays]
        setMatchDays((prev) => [
          ...prev.filter((m) => !upserts.some((u) => u.id === m.id)),
          ...upserts,
        ])
      }
      if (result.createdGames.length || result.updatedGames.length) {
        const upserts = [...result.createdGames, ...result.updatedGames]
        setGames((prev) => [
          ...prev.filter((g) => !upserts.some((u) => u.id === g.id)),
          ...upserts,
        ])
      }
      applyImportDeletions(result.deletedGames, result.deletedMatchDays)
      loadPoule()
      return result
    } catch {
      return null
    }
  }, [applyImportDeletions, fillMissingClubVenues, loadPoule])

  // --- FFTT groups import (#237, same browser-side transport as the games
  // import above: FFTT blocks Cloudflare egress, so the browser lists the
  // division's pools on smartping (#853) and hands them to our API.) ---
  const groupsPayloadRef = useRef<Record<string, FfttPool[]>>({})

  const fetchGroupsPreview = useCallback(async (divisionId: string): Promise<FfttGroupsPreview | null> => {
    try {
      // Only FFTT-aligned (numeric) division ids can be queried on apiv2; a
      // division that predates the FFTT imports simply has no pools to offer.
      let pools: FfttPool[] = []
      if (/^\d+$/.test(divisionId)) {
        const listed = await fetchDivisionPools(divisionId)
        if (!listed) return null
        // The groups import reads pools, not matches: the calendar is the
        // games import's.
        pools = listed.map((p) => ({ id: p.id, poolNumber: p.poolNumber, matches: [] }))
      }
      const r = await fetch('/api/fftt/groups-preview', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ divisionId, pools }),
      })
      if (!r.ok) return null
      groupsPayloadRef.current[divisionId] = pools
      return (await r.json()) as FfttGroupsPreview
    } catch {
      return null
    }
  }, [])

  const importFfttGroups = useCallback(async (divisionId: string): Promise<FfttGroupsImportResult | null> => {
    try {
      const pools = groupsPayloadRef.current[divisionId]
      if (!pools) return null
      const r = await fetch('/api/groups/import', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ divisionId, pools }),
      })
      if (!r.ok) return null
      const result = (await r.json()) as FfttGroupsImportResult
      if (result.created.length) setGroups((prev) => [...prev, ...result.created])
      return result
    } catch {
      return null
    }
  }, [])

  // --- Schedule document import (#260, no server preview — see the type note above) ---
  const importScheduleDocuments = useCallback(async (
    schedules: ScheduleDocImportInput[], updateSlots?: boolean, removeObsolete?: boolean,
  ): Promise<ScheduleDocImportResult | null> => {
    try {
      const r = await fetch('/api/schedule-documents/import', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          schedules,
          ...(updateSlots ? { updateSlots: true } : {}),
          ...(removeObsolete ? { removeObsolete: true } : {}),
        }),
      })
      if (!r.ok) {
        console.error('schedule-documents/import failed', r.status, await r.text().catch(() => ''))
        return null
      }
      const result = (await r.json()) as ScheduleDocImportResult
      if (result.createdPhases.length) setPhases((prev) => [...prev, ...result.createdPhases])
      if (result.createdDivisions.length) setDivisions((prev) => [...prev, ...result.createdDivisions])
      if (result.createdClubs.length) {
        setClubs((prev) => [...prev, ...result.createdClubs])
        void fillMissingClubVenues(result.createdClubs)
      }
      if (result.createdTeams.length) setTeams((prev) => [...prev, ...result.createdTeams])
      if (result.groups.length) {
        setGroups((prev) => [
          ...prev.filter((g) => !result.groups.some((u) => u.id === g.id)),
          ...result.groups,
        ])
      }
      if (result.createdMatchDays.length || result.updatedMatchDays.length) {
        const upserts = [...result.createdMatchDays, ...result.updatedMatchDays]
        setMatchDays((prev) => [
          ...prev.filter((m) => !upserts.some((u) => u.id === m.id)),
          ...upserts,
        ])
      }
      if (result.createdGames.length) setGames((prev) => [...prev, ...result.createdGames])
      applyImportDeletions(result.deletedGames, result.deletedMatchDays)
      return result
    } catch {
      return null
    }
  }, [applyImportDeletions, fillMissingClubVenues])

  // --- A federation's calendar read off its PDF (#647) ---
  // Awaited, never optimistic: one call writes a whole poule — clubs, teams,
  // journées —, and only the server knows what it found again rather than
  // created. So the data is fetched again once it lands.
  const importFederationSchedule = useCallback(
    async (input: FederationScheduleImportInput): Promise<FederationScheduleImportResult> => {
      if (!persist) return { ok: false, message: 'Import indisponible hors connexion au serveur.' }
      try {
        const r = await fetch('/api/federation-schedules/import', {
          method: 'POST', headers: authHeaders(), body: JSON.stringify(input),
        })
        const body = (await r.json().catch(() => null)) as (FederationScheduleImportSummary & { message?: string }) | null
        if (!r.ok || !body) return { ok: false, message: body?.message ?? "L'import a échoué." }
        setRetryNonce((n) => n + 1)
        // In the background, as after an FFTT import (#613): the summary does
        // not wait on the federation. Read again once they are in — the fetch
        // just asked for may be answered before them.
        if (body.clubsWithoutHall?.length) {
          void fillMissingClubVenues(body.clubsWithoutHall).then((halls) => { if (halls.filled) setRetryNonce((n) => n + 1) })
        }
        return { ok: true, summary: body }
      } catch {
        return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
      }
    },
    [persist, fillMissingClubVenues],
  )

  // Awaited for the same reason: a whole poule's return leg at once (#649).
  const prepareReturnLeg = useCallback(
    async (groupId: string): Promise<ReturnLegResult> => {
      if (!persist) return { ok: false, message: 'Indisponible hors connexion au serveur.' }
      try {
        const r = await fetch(`/api/groups/${encodeURIComponent(groupId)}/return-leg`, {
          method: 'POST', headers: authHeaders(), body: '{}',
        })
        const body = (await r.json().catch(() => null)) as { created?: ReturnLegCreated; message?: string } | null
        if (!r.ok || !body?.created) return { ok: false, message: body?.message ?? 'La préparation a échoué.' }
        setRetryNonce((n) => n + 1)
        return { ok: true, created: body.created }
      } catch {
        return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
      }
    },
    [persist],
  )

  const deleteSeason = useCallback((id: string) => {
    // Cascade: find phases → divisions → groups → teams, match days, games, avail, selections
    const phaseIds = phases.filter((p) => p.seasonId === id).map((p) => p.id)
    const divIds = divisions.filter((d) => phaseIds.includes(d.phaseId)).map((d) => d.id)
    const grpIds = groups.filter((g) => divIds.includes(g.divisionId)).map((g) => g.id)
    const teamIds = teams.filter((t) => phaseIds.includes(t.phaseId)).map((t) => t.id)
    const mdIds = matchDays.filter((md) => grpIds.includes(md.groupId)).map((md) => md.id)
    const gameIds = games.filter((g) => mdIds.includes(g.matchDayId)).map((g) => g.id)

    setGameAvailabilities((prev) => prev.filter((a) => !gameIds.includes(a.gameId)))
    setGameSelections((prev) => prev.filter((s) => !gameIds.includes(s.gameId)))
    setGames((prev) => prev.filter((g) => !gameIds.includes(g.id)))
    setMatchDays((prev) => prev.filter((md) => !mdIds.includes(md.id)))
    setTeams((prev) => prev.filter((t) => !teamIds.includes(t.id)))
    setGroups((prev) => prev.filter((g) => !grpIds.includes(g.id)))
    setDivisions((prev) => prev.filter((d) => !divIds.includes(d.id)))
    setPhases((prev) => prev.filter((p) => !phaseIds.includes(p.id)))
    setSeasons((prev) => prev.filter((s) => s.id !== id))
    if (persist) api(`/seasons/${id}`, { method: 'DELETE' })
  }, [persist, phases, divisions, groups, teams, matchDays, games])

  // --- Phases ---
  // The same rule as the seasons above (src/lib/seasonActivation.ts):
  // activating a phase steps its federation's previous one down (#221, #645)
  // and activates its season (#227).
  const updatePhase = useCallback((id: string, patch: Partial<Phase>) => {
    const target = phases.find((p) => p.id === id)
    if (patch.status === 'active' && target) {
      setSeasons((prev) => withActiveSeason(prev, target.seasonId))
    }
    setPhases((prev) => {
      const patched = prev.map((p) => (p.id === id ? { ...p, ...patch } : p))
      return patch.status === 'active' && target
        ? withPhaseAlignedToSeason(withActivePhase(patched, id), target.seasonId)
        : patched
    })
    if (persist) api(`/phases/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist, phases])

  const addPhase = useCallback((data: Omit<Phase, 'id'>) => {
    // Deterministic id when the name is a known phase ("Phase 1" for season
    // 27 → "phase-27-1", the AGR's "phase-agr-27-1"), random fallback otherwise.
    const n = ffttPhaseIdForName(data.name)
    const id = n ? phaseIdFor(data.federationId, data.seasonId, n) : nextId('phase')
    const phase: Phase = { ...data, id }
    if (phase.status === 'active') setSeasons((prev) => withActiveSeason(prev, phase.seasonId))
    // Its season becoming active moves the other federations' phases onto it too.
    setPhases((prev) => (phase.status === 'active'
      ? withPhaseAlignedToSeason(withActivePhase([...prev, phase], id), phase.seasonId)
      : [...prev, phase]))
    if (persist) api('/phases', { method: 'POST', body: JSON.stringify(phase) })
    return phase
  }, [persist])

  const archivePhase = useCallback((id: string) => {
    setPhases((prev) => prev.map((p) => (p.id === id ? { ...p, status: 'archived' } : p)))
    if (persist) api(`/phases/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'archived' }) })
  }, [persist])

  const deletePhase = useCallback((id: string) => {
    // Cascade: divisions → groups → teams, match days → games → availabilities → selections
    const phaseDivIds = divisions.filter((d) => d.phaseId === id).map((d) => d.id)
    const phaseGroupIds = groups.filter((g) => phaseDivIds.includes(g.divisionId)).map((g) => g.id)
    const phaseMatchDayIds = matchDays.filter((md) => phaseGroupIds.includes(md.groupId)).map((md) => md.id)
    const phaseTeamIds = teams.filter((t) => t.phaseId === id).map((t) => t.id)
    const phaseGameIds = games.filter(
      (g) => phaseMatchDayIds.includes(g.matchDayId) || phaseTeamIds.includes(g.homeTeamId) || phaseTeamIds.includes(g.awayTeamId)
    ).map((g) => g.id)

    setGameSelections((prev) => prev.filter((s) => !phaseGameIds.includes(s.gameId)))
    setGameAvailabilities((prev) => prev.filter((a) => !phaseGameIds.includes(a.gameId)))
    setGames((prev) => prev.filter((g) => !phaseGameIds.includes(g.id)))
    setMatchDays((prev) => prev.filter((md) => !phaseMatchDayIds.includes(md.id)))
    setTeams((prev) => prev.filter((t) => !phaseTeamIds.includes(t.id)))
    setGroups((prev) => prev.filter((g) => !phaseGroupIds.includes(g.id)))
    setDivisions((prev) => prev.filter((d) => !phaseDivIds.includes(d.id)))
    setPhases((prev) => prev.filter((p) => p.id !== id))
    if (persist) api(`/phases/${id}`, { method: 'DELETE' })
  }, [persist, divisions, groups, matchDays, teams, games])

  // --- Divisions ---
  const updateDivision = useCallback((id: string, patch: Partial<Division>) => {
    setDivisions((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)))
    if (persist) api(`/divisions/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist])

  const addDivision = useCallback((data: Omit<Division, 'id'>) => {
    const id = nextId('div')
    const division: Division = { ...data, id }
    setDivisions((prev) => [...prev, division])
    if (persist) api('/divisions', { method: 'POST', body: JSON.stringify(division) })
    return division
  }, [persist])

  // --- Competitions (#482) ---
  const addCompetition = useCallback((data: Omit<Competition, 'id'>) => {
    const id = nextId('comp')
    const competition: Competition = { ...data, id }
    setCompetitions((prev) => [...prev, competition])
    if (persist) api('/competitions', { method: 'POST', body: JSON.stringify(competition) })
    return competition
  }, [persist])

  const updateCompetition = useCallback((id: string, patch: Partial<Competition>) => {
    setCompetitions((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
    if (persist) api(`/competitions/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist])

  // Mirrors the API's cascade: the divisions survive, detached; the clubs'
  // group links do not, since they name a competition that is gone.
  const deleteCompetition = useCallback((id: string) => {
    setCompetitions((prev) => prev.filter((c) => c.id !== id))
    setDivisions((prev) => prev.map((d) => (d.competitionId === id ? { ...d, competitionId: undefined } : d)))
    setCompetitionGroups((prev) => prev.filter((l) => l.competitionId !== id))
    if (persist) api(`/competitions/${id}`, { method: 'DELETE' })
  }, [persist])

  // Optimistic like the rest: the API refuses only what the screen never
  // offers — another club's group, a competition that does not exist.
  const setCompetitionGroup = useCallback(
    (clubId: string, competitionId: string, groupId: string | null) => {
      setCompetitionGroups((prev) => [
        ...prev.filter((l) => !(l.clubId === clubId && l.competitionId === competitionId)),
        ...(groupId ? [{ clubId, competitionId, groupId }] : []),
      ])
      if (persist) {
        api(`/clubs/${clubId}/competitions/${competitionId}/group`, {
          method: 'PUT', body: JSON.stringify({ groupId }),
        })
      }
    },
    [persist],
  )

  const moveDivisionUp = useCallback((divisionId: string) => {
    setDivisions((prev) => {
      const div = prev.find((d) => d.id === divisionId)
      if (!div) return prev
      const inPhase = prev.filter((d) => d.phaseId === div.phaseId).sort((a, b) => a.rank - b.rank)
      const idx = inPhase.findIndex((d) => d.id === divisionId)
      if (idx <= 0) return prev
      const other = inPhase[idx - 1]
      if (persist) {
        api(`/divisions/${divisionId}/move`, {
          method: 'POST',
          body: JSON.stringify({ otherId: other.id, myNewRank: other.rank, otherNewRank: div.rank }),
        })
      }
      return prev.map((d) =>
        d.id === div.id ? { ...d, rank: other.rank } : d.id === other.id ? { ...d, rank: div.rank } : d
      )
    })
  }, [persist])

  const moveDivisionDown = useCallback((divisionId: string) => {
    setDivisions((prev) => {
      const div = prev.find((d) => d.id === divisionId)
      if (!div) return prev
      const inPhase = prev.filter((d) => d.phaseId === div.phaseId).sort((a, b) => a.rank - b.rank)
      const idx = inPhase.findIndex((d) => d.id === divisionId)
      if (idx < 0 || idx >= inPhase.length - 1) return prev
      const other = inPhase[idx + 1]
      if (persist) {
        api(`/divisions/${divisionId}/move`, {
          method: 'POST',
          body: JSON.stringify({ otherId: other.id, myNewRank: other.rank, otherNewRank: div.rank }),
        })
      }
      return prev.map((d) =>
        d.id === div.id ? { ...d, rank: other.rank } : d.id === other.id ? { ...d, rank: div.rank } : d
      )
    })
  }, [persist])

  const archiveDivision = useCallback((id: string) => {
    setDivisions((prev) => prev.map((d) => (d.id === id ? { ...d, isArchived: true } : d)))
    if (persist) api(`/divisions/${id}`, { method: 'PATCH', body: JSON.stringify({ isArchived: true }) })
  }, [persist])

  const deleteDivision = useCallback((id: string) => {
    // Cascade: groups → teams → match days → games → availabilities → selections
    const divGroupIds = groups.filter((g) => g.divisionId === id).map((g) => g.id)
    const divTeamIds = teams.filter((t) => divGroupIds.includes(t.groupId)).map((t) => t.id)
    const divMatchDayIds = matchDays.filter((md) => divGroupIds.includes(md.groupId)).map((md) => md.id)
    const divGameIds = games.filter((g) => divMatchDayIds.includes(g.matchDayId)).map((g) => g.id)

    setGameSelections((prev) => prev.filter((s) => !divGameIds.includes(s.gameId)))
    setGameAvailabilities((prev) => prev.filter((a) => !divGameIds.includes(a.gameId)))
    setGames((prev) => prev.filter((g) => !divGameIds.includes(g.id)))
    setMatchDays((prev) => prev.filter((md) => !divMatchDayIds.includes(md.id)))
    setTeams((prev) => prev.filter((t) => !divTeamIds.includes(t.id)))
    setGroups((prev) => prev.filter((g) => !divGroupIds.includes(g.id)))
    // Its children move up to its parent, as the API does (#694).
    setDivisions((prev) => withoutDivision(prev, id))

    if (persist) api(`/divisions/${id}`, { method: 'DELETE' })
  }, [persist, groups, teams, matchDays, games])

  // --- Clubs ---
  const updateClub = useCallback((id: string, patch: Partial<Club>) => {
    setClubs((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
    if (persist) api(`/clubs/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist])

  // Clubs are keyed on their FFTT affiliation number (#275) — same id space as
  // the clubs the games/schedule imports auto-create — so the FFTT club import
  // and manual creation stop producing ids that a later migration has to clean
  // up. Falls back to a generated id when there is no usable number, or when
  // the FFTT-aligned one is already taken (the caller is expected to have
  // offered the existing club instead; a duplicate id would just fail to save).
  const setClubAffiliation = useCallback((clubId: string, affiliation: ClubAffiliation) => {
    setClubs((prev) => prev.map((c) => c.id !== clubId ? c : {
      ...c,
      affiliations: [
        ...(c.affiliations ?? []).filter((a) => a.federationId !== affiliation.federationId),
        affiliation,
      ],
    }))
    if (persist) {
      const declared = api(`/clubs/${clubId}/affiliations/${affiliation.federationId}`, {
        method: 'PUT',
        body: JSON.stringify({
          affiliationNumber: affiliation.affiliationNumber, name: affiliation.name ?? null,
          organizationId: affiliation.organizationId ?? null,
        }),
      })
      // Declaring it makes it theirs to run (#877), which the session has to hear.
      if (user?.adminFederations && !user.adminFederations.includes(affiliation.federationId)) {
        void declared.then(() => refreshProfiles?.())
      }
    }
  }, [persist, user?.adminFederations, refreshProfiles])

  const removeClubAffiliation = useCallback((clubId: string, federationId: string) => {
    setClubs((prev) => prev.map((c) => c.id !== clubId ? c : {
      ...c,
      affiliations: (c.affiliations ?? []).filter((a) => a.federationId !== federationId),
    }))
    if (persist) api(`/clubs/${clubId}/affiliations/${federationId}`, { method: 'DELETE' })
  }, [persist])

  // A club outside the FFTT takes its id from its first affiliation instead
  // (`club-agr-680036`, #643) — same reasoning, its own federation's id space.
  const addClub = useCallback((data: Omit<Club, 'id'>) => {
    const firstOther = data.affiliations?.[0]
    const preferred = data.affiliationNumber?.trim() || !firstOther
      ? clubIdFromAffiliation(data.affiliationNumber)
      : clubIdForAffiliation(firstOther.federationId, firstOther.affiliationNumber)
    const id = preferred && !clubs.some((c) => c.id === preferred) ? preferred : nextId('club')
    const club: Club = { ...data, id }
    setClubs((prev) => [...prev, club])
    if (persist) api('/clubs', { method: 'POST', body: JSON.stringify(club) })
    return club
  }, [persist, clubs])

  const archiveClub = useCallback((id: string) => {
    setClubs((prev) => prev.map((c) => (c.id === id ? { ...c, isArchived: true } : c)))
    if (persist) api(`/clubs/${id}`, { method: 'PATCH', body: JSON.stringify({ isArchived: true }) })
  }, [persist])

  // No cascade: the UI only offers this once it's confirmed the club has no
  // teams/players left (a club with dependents can be archived, not deleted).
  const deleteClub = useCallback((id: string) => {
    setClubs((prev) => prev.filter((c) => c.id !== id))
    if (persist) api(`/clubs/${id}`, { method: 'DELETE' })
  }, [persist])

  const mergeClubs = useCallback(
    async (removeId: string, keepId: string): Promise<{ ok: true } | { ok: false; message: string }> => {
      if (persist) {
        try {
          const res = await fetch(`/api/clubs/${encodeURIComponent(removeId)}/merge-into`, {
            method: 'POST', headers: authHeaders(), body: JSON.stringify({ targetId: keepId }),
          })
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { message?: string } | null
            return { ok: false, message: body?.message ?? "La fusion a échoué." }
          }
        } catch {
          return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
        }
        setRetryNonce((n) => n + 1)
        return { ok: true }
      }
      // Without a server (tests, the mock): what the screens read, moved.
      const repoint = <T extends { clubId?: string }>(list: T[]) =>
        list.map((x) => (x.clubId === removeId ? { ...x, clubId: keepId } : x))
      setClubs((prev) => {
        const removed = prev.find((c) => c.id === removeId)
        return prev.filter((c) => c.id !== removeId).map((c) => (c.id !== keepId || !removed ? c : {
          ...c,
          affiliationNumber: c.affiliationNumber || removed.affiliationNumber,
          addresses: [...c.addresses, ...removed.addresses.map((a) => ({ ...a, isDefault: c.addresses.length ? false : a.isDefault }))],
          channels: [...c.channels, ...removed.channels],
          affiliations: [
            ...(c.affiliations ?? []).map((a) => {
              const r = removed.affiliations?.find((x) => x.federationId === a.federationId)
              return r ? { ...r, ...a, affiliationNumber: a.affiliationNumber || r.affiliationNumber, name: a.name || r.name, organizationId: a.organizationId || r.organizationId } : a
            }),
            ...(removed.affiliations ?? []).filter((r) => !(c.affiliations ?? []).some((a) => a.federationId === r.federationId)),
          ],
        }))
      })
      setTeams(repoint)
      setPlayers(repoint)
      setUsers(repoint)
      setMemberGroups(repoint)
      setCompetitionGroups(repoint)
      setTrainings(repoint)
      return { ok: true }
    },
    [persist],
  )

  const addClubAddress = useCallback((clubId: string, data: Omit<Address, 'id'>) => {
    const id = nextId('addr')
    const address: Address = { ...data, id }
    setClubs((prev) =>
      prev.map((c) => {
        if (c.id !== clubId) return c
        const addresses = c.addresses ?? []
        const newAddresses = data.isDefault
          ? [...addresses.map((a) => ({ ...a, isDefault: false })), address]
          : addresses.length === 0
            ? [{ ...address, isDefault: true }]
            : [...addresses, address]
        return { ...c, addresses: newAddresses }
      })
    )
    if (persist) api(`/clubs/${clubId}/addresses`, { method: 'POST', body: JSON.stringify(address) })
    return address
  }, [persist])

  const updateClubAddress = useCallback(
    (clubId: string, addressId: string, patch: Partial<Address>) => {
      setClubs((prev) =>
        prev.map((c) => {
          if (c.id !== clubId) return c
          const addresses = (c.addresses ?? []).map((a) =>
            a.id === addressId ? { ...a, ...patch } : patch.isDefault === true ? { ...a, isDefault: false } : a
          )
          return { ...c, addresses }
        })
      )
      if (persist) api(`/clubs/${clubId}/addresses/${addressId}`, { method: 'PATCH', body: JSON.stringify(patch) })
    },
    [persist]
  )

  const deleteClubAddress = useCallback((clubId: string, addressId: string) => {
    setClubs((prev) =>
      prev.map((c) => {
        if (c.id !== clubId) return c
        let addresses = (c.addresses ?? []).filter((a) => a.id !== addressId)
        const deletedWasDefault = (c.addresses ?? []).find((a) => a.id === addressId)?.isDefault
        if (deletedWasDefault && addresses.length > 0 && !addresses.some((a) => a.isDefault)) {
          addresses = [{ ...addresses[0], isDefault: true }, ...addresses.slice(1)]
        }
        return { ...c, addresses }
      })
    )
    if (persist) api(`/clubs/${clubId}/addresses/${addressId}`, { method: 'DELETE' })
  }, [persist])

  // --- Club logo (#135) ---
  const setClubLogo = useCallback((clubId: string, base64: string, contentType: string) => {
    const updatedAt = new Date().toISOString()
    setClubs((prev) => prev.map((c) => (c.id === clubId ? { ...c, logoUpdatedAt: updatedAt } : c)))
    if (persist) api(`/clubs/${clubId}/logo`, { method: 'PUT', body: JSON.stringify({ data: base64, contentType }) })
  }, [persist])

  const removeClubLogo = useCallback((clubId: string) => {
    setClubs((prev) => prev.map((c) => (c.id === clubId ? { ...c, logoUpdatedAt: undefined } : c)))
    if (persist) api(`/clubs/${clubId}/logo`, { method: 'DELETE' })
  }, [persist])

  // --- Club communication channels (#135) ---
  const addClubChannel = useCallback((clubId: string, data: Omit<ClubChannel, 'id' | 'sortOrder'>) => {
    const id = nextId('chan')
    let sortOrder = 0
    setClubs((prev) =>
      prev.map((c) => {
        if (c.id !== clubId) return c
        const channels = c.channels ?? []
        sortOrder = channels.length
        return { ...c, channels: [...channels, { ...data, id, sortOrder }] }
      })
    )
    const channel: ClubChannel = { ...data, id, sortOrder }
    if (persist) api(`/clubs/${clubId}/channels`, { method: 'POST', body: JSON.stringify(channel) })
    return channel
  }, [persist])

  const updateClubChannel = useCallback(
    (clubId: string, channelId: string, patch: Partial<Omit<ClubChannel, 'id'>>) => {
      setClubs((prev) =>
        prev.map((c) => {
          if (c.id !== clubId) return c
          const channels = (c.channels ?? []).map((ch) => (ch.id === channelId ? { ...ch, ...patch } : ch))
          return { ...c, channels }
        })
      )
      if (persist) api(`/clubs/${clubId}/channels/${channelId}`, { method: 'PATCH', body: JSON.stringify(patch) })
    },
    [persist]
  )

  const deleteClubChannel = useCallback((clubId: string, channelId: string) => {
    setClubs((prev) =>
      prev.map((c) => {
        if (c.id !== clubId) return c
        return { ...c, channels: (c.channels ?? []).filter((ch) => ch.id !== channelId) }
      })
    )
    if (persist) api(`/clubs/${clubId}/channels/${channelId}`, { method: 'DELETE' })
  }, [persist])

  const reorderClubChannels = useCallback((clubId: string, orderedIds: string[]) => {
    setClubs((prev) =>
      prev.map((c) => {
        if (c.id !== clubId) return c
        const byId = new Map((c.channels ?? []).map((ch) => [ch.id, ch]))
        const channels = orderedIds
          .map((id, i) => { const ch = byId.get(id); return ch ? { ...ch, sortOrder: i } : null })
          .filter(Boolean) as ClubChannel[]
        return { ...c, channels }
      })
    )
    if (persist) api(`/clubs/${clubId}/channels/reorder`, { method: 'PUT', body: JSON.stringify({ ids: orderedIds }) })
  }, [persist])

  // --- Groups ---
  const updateGroup = useCallback((id: string, patch: Partial<Group>) => {
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)))
    if (persist) api(`/groups/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist])

  const addGroup = useCallback((data: Omit<Group, 'id'>) => {
    const id = nextId('group')
    const group: Group = { ...data, id }
    setGroups((prev) => [...prev, group])
    if (persist) api('/groups', { method: 'POST', body: JSON.stringify(group) })
    return group
  }, [persist])

  const archiveGroup = useCallback((id: string) => {
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, isArchived: true } : g)))
    if (persist) api(`/groups/${id}`, { method: 'PATCH', body: JSON.stringify({ isArchived: true }) })
  }, [persist])

  const deleteGroup = useCallback((id: string) => {
    // Cascade: remove teams in this group and their games/availabilities/selections
    const groupTeamIds = teams.filter((t) => t.groupId === id).map((t) => t.id)
    const groupMatchDayIds = matchDays.filter((md) => md.groupId === id).map((md) => md.id)
    const affectedGameIds = games
      .filter(
        (g) =>
          groupMatchDayIds.includes(g.matchDayId) ||
          groupTeamIds.includes(g.homeTeamId) ||
          groupTeamIds.includes(g.awayTeamId)
      )
      .map((g) => g.id)
    if (affectedGameIds.length > 0) {
      setGames((prev) => prev.filter((g) => !affectedGameIds.includes(g.id)))
      setGameAvailabilities((prev) => prev.filter((a) => !affectedGameIds.includes(a.gameId)))
      setGameSelections((prev) => prev.filter((s) => !affectedGameIds.includes(s.gameId)))
    }
    if (groupMatchDayIds.length > 0) {
      setMatchDays((prev) => prev.filter((md) => !groupMatchDayIds.includes(md.id)))
    }
    if (groupTeamIds.length > 0) {
      setTeams((prev) => prev.filter((t) => !groupTeamIds.includes(t.id)))
    }
    setGroups((prev) => prev.filter((g) => g.id !== id))
    if (persist) api(`/groups/${id}`, { method: 'DELETE' })
  }, [persist, teams, matchDays, games])

  // Same match-day/game/availability/selection cascade as deleteGroup above,
  // minus the group and team removal (#270) — for starting a group's
  // calendar over, e.g. after a bad FFTT/file import.
  const resetGroupGames = useCallback((id: string) => {
    const groupMatchDayIds = matchDays.filter((md) => md.groupId === id).map((md) => md.id)
    const affectedGameIds = games.filter((g) => groupMatchDayIds.includes(g.matchDayId)).map((g) => g.id)
    if (affectedGameIds.length > 0) {
      setGames((prev) => prev.filter((g) => !affectedGameIds.includes(g.id)))
      setGameAvailabilities((prev) => prev.filter((a) => !affectedGameIds.includes(a.gameId)))
      setGameSelections((prev) => prev.filter((s) => !affectedGameIds.includes(s.gameId)))
    }
    if (groupMatchDayIds.length > 0) {
      setMatchDays((prev) => prev.filter((md) => !groupMatchDayIds.includes(md.id)))
    }
    if (persist) api(`/groups/${id}/games`, { method: 'DELETE' })
  }, [persist, matchDays, games])

  // --- Teams ---
  const updateTeam = useCallback((id: string, patch: Partial<Team>) => {
    setTeams((prev) => {
      const team = prev.find((t) => t.id === id)
      if (!team) return prev
      const nextPlayerIds = patch.playerIds ?? team.playerIds ?? []
      const phaseId = patch.phaseId ?? team.phaseId
      const otherTeamsInPhase = prev.filter(
        (t) => t.phaseId === phaseId && t.id !== id
      )
      // A player belongs to one team per phase: joining this one removes them
      // from the others. Their points are untouched — since #384 those hang off
      // (phase, player) and do not move with the roster.
      const batchUpdates: Array<{ id: string; playerIds: string[] }> = []
      for (const other of otherTeamsInPhase) {
        const otherIds = other.playerIds ?? []
        if (otherIds.some((pid) => nextPlayerIds.includes(pid))) {
          batchUpdates.push({
            id: other.id,
            playerIds: otherIds.filter((pid) => !nextPlayerIds.includes(pid)),
          })
        }
      }
      if (persist) {
        api(`/teams/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
        if (batchUpdates.length) {
          api('/teams/batch', { method: 'POST', body: JSON.stringify({ updates: batchUpdates }) })
        }
      }
      return prev.map((t) => {
        if (t.id === id) return { ...t, ...patch }
        const u = batchUpdates.find((upd) => upd.id === t.id)
        if (u) return { ...t, playerIds: u.playerIds }
        return t
      })
    })
  }, [persist])

  /**
   * Move a team to another poule (#422) — what a repêchage does. The team keeps
   * its roster, its captain and its history; what it loses is the calendar of
   * the poule it leaves, which the API removes (with the availabilities and
   * compositions hanging off it) and reports back, so local state follows the
   * deletion instead of guessing at it.
   */
  const moveTeamToGroup = useCallback(async (teamId: string, groupId: string) => {
    const target = groups.find((g) => g.id === groupId)
    setTeams((prev) => prev.map((t) =>
      t.id === teamId ? { ...t, groupId, divisionId: target?.divisionId ?? t.divisionId } : t))
    setGroups((prev) => prev.map((g) => {
      if (g.id === groupId) {
        return g.teamIds.includes(teamId) ? g : { ...g, teamIds: [...g.teamIds, teamId] }
      }
      return g.teamIds.includes(teamId) ? { ...g, teamIds: g.teamIds.filter((id) => id !== teamId) } : g
    }))
    if (!persist) return
    const r = await api(`/teams/${teamId}`, { method: 'PATCH', body: JSON.stringify({ groupId }) })
    if (!r?.ok) return
    const moved = await r.json().catch(() => null) as
      { deletedGames?: string[]; deletedMatchDays?: string[] } | null
    applyImportDeletions(moved?.deletedGames, moved?.deletedMatchDays)
    loadPoule()
  }, [persist, groups, applyImportDeletions, loadPoule])

  const addTeam = useCallback((data: Omit<Team, 'id'>) => {
    // Derived from (club, phase, number) (#282) so a team created here and the
    // same team imported later land on one row instead of two — followed by
    // its competition when another championship's team holds that id (#855).
    const taken = new Set(teams.map((t) => t.id))
    const competitionId = divisions.find((d) => d.id === data.divisionId)?.competitionId ?? null
    const id = freeTeamId((x) => taken.has(x), data.clubId, data.phaseId, data.number, competitionId ?? data.teamId)
    const team: Team = { ...data, id }
    setTeams((prev) => {
      const phaseId = team.phaseId
      const newPlayerIds = team.playerIds ?? []
      const otherTeamsInPhase = prev.filter((t) => t.phaseId === phaseId)
      const batchUpdates: Array<{ id: string; playerIds: string[] }> = []
      const updated = prev.map((t) => {
        if (!otherTeamsInPhase.includes(t)) return t
        const otherIds = t.playerIds ?? []
        if (!otherIds.some((pid) => newPlayerIds.includes(pid))) return t
        const nextIds = otherIds.filter((pid) => !newPlayerIds.includes(pid))
        batchUpdates.push({ id: t.id, playerIds: nextIds })
        return { ...t, playerIds: nextIds }
      })
      if (persist) {
        void api('/teams', { method: 'POST', body: JSON.stringify(team) }).then((res) => { if (res?.ok) loadPoule() })
        if (batchUpdates.length) {
          api('/teams/batch', { method: 'POST', body: JSON.stringify({ updates: batchUpdates }) })
        }
      }
      return [...updated, team]
    })
    return team
  }, [persist, teams, divisions, loadPoule])

  const archiveTeam = useCallback((id: string) => {
    setTeams((prev) => prev.map((t) => (t.id === id ? { ...t, isArchived: true } : t)))
    if (persist) api(`/teams/${id}`, { method: 'PATCH', body: JSON.stringify({ isArchived: true }) })
  }, [persist])

  const deleteTeam = useCallback((id: string) => {
    const team = teams.find((t) => t.id === id)
    // Remove team from group teamIds
    if (team) {
      const group = groups.find((g) => g.id === team.groupId)
      if (group) {
        setGroups((prev) =>
          prev.map((g) =>
            g.id === group.id ? { ...g, teamIds: g.teamIds.filter((tid) => tid !== id) } : g
          )
        )
      }
    }
    // Remove games involving this team + their availabilities/selections
    const teamGameIds = games.filter((g) => g.homeTeamId === id || g.awayTeamId === id).map((g) => g.id)
    if (teamGameIds.length > 0) {
      setGames((prev) => prev.filter((g) => !teamGameIds.includes(g.id)))
      setGameAvailabilities((prev) => prev.filter((a) => !teamGameIds.includes(a.gameId)))
      setGameSelections((prev) => prev.filter((s) => !teamGameIds.includes(s.gameId)))
    }
    setTeams((prev) => prev.filter((t) => t.id !== id))
    if (persist) api(`/teams/${id}`, { method: 'DELETE' })
  }, [persist, teams, groups, games])

  // --- Players ---
  const updatePlayer = useCallback(async (id: string, patch: Partial<Player>): Promise<string | null> => {
    const awaited = persist && 'email' in patch
    if (awaited) {
      const refusal = await playerWrite(`/players/${id}`, 'PATCH', patch)
      if (refusal) return refusal
    }
    const local = withoutEmptyEmail(patch)
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, ...local } : p)))
    // `users` is the same row (#765): the imports read their namesakes there.
    setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...local } : u)))
    // Changing club leaves the old club's groups — the API does the same (#602).
    if (patch.clubId !== undefined) {
      setMemberGroups((prev) => prev.map((g) => (
        g.clubId !== patch.clubId && g.memberIds.includes(id)
          ? { ...g, memberIds: g.memberIds.filter((m) => m !== id) }
          : g
      )))
    }
    // The request keeps the empty key: PATCH only touches the columns it sees.
    if (persist && !awaited) api(`/players/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
    return null
  }, [persist])

  const showNewPlayer = useCallback((player: Player) => {
    setPlayers((prev) => [...prev, player])
    // And in `users`, where the AGR list looks for the club's namesakes
    // (#765): an FFTT import then an AGR one, without a reload between,
    // otherwise saw nobody and offered to create every licensee again.
    setUsers((prev) => [...prev, { ...player, role: 'player', isPlayer: true }])
  }, [])

  /** Licensees whose creation has not landed yet — see `setClubSeasonLicences`. */
  const creatingPlayers = useRef(new Set<Promise<unknown>>())

  // `id` is optional and normally left out. The FFTT import supplies one
  // because it has already filed points and a category under it (#555).
  const addPlayer = useCallback((data: Omit<Player, 'id'> & { id?: string }) => {
    const id = data.id ?? nextId('player')
    const player: Player = { ...withoutEmptyEmail(data), id }
    showNewPlayer(player)
    if (persist) {
      const landing = api('/players', { method: 'POST', body: JSON.stringify(player) })
      creatingPlayers.current.add(landing)
      void landing.finally(() => creatingPlayers.current.delete(landing))
    }
    return player
  }, [persist, showNewPlayer])

  const createPlayer = useCallback(async (data: Omit<Player, 'id'>): Promise<CreatePlayerResult> => {
    const player: Player = { ...withoutEmptyEmail(data), id: nextId('player') }
    const refusal = persist ? await playerWrite('/players', 'POST', player) : null
    if (refusal) return { ok: false, message: refusal }
    showNewPlayer(player)
    return { ok: true, player }
  }, [persist, showNewPlayer])

  const addProfileInClub = useCallback(
    async (playerId: string, profile: ProfileInClub): Promise<ProfileResult> => {
      const source = players.find((p) => p.id === playerId)
      if (!source) return { ok: false, message: 'Licencié introuvable.' }
      let id = profile.id ?? nextId('player')
      // The person's own details: hidden while they were only in another club
      // (#870), so they come with the answer — or do not, without a licence here.
      let contact: Pick<Player, 'phone' | 'email' | 'birthDate' | 'birthPlace'> = source
      if (persist) {
        try {
          const res = await fetch(`/api/players/${encodeURIComponent(playerId)}/profiles`, {
            method: 'POST', headers: authHeaders(), body: JSON.stringify(profile),
          })
          const body = (await res.json().catch(() => null)) as
            { id?: string; message?: string; contact?: typeof contact } | null
          if (!res.ok) return { ok: false, message: body?.message ?? "L'opération a échoué.", ...(body?.id ? { id: body.id } : {}) }
          if (body?.id) id = body.id
          if (body?.contact) contact = body.contact
        } catch {
          return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
        }
      }
      // What the server wrote, so the list shows it before the next fetch.
      const { transfer } = profile
      if (transfer) {
        const dropped = <T extends Player | User>(m: T): T => (transfer === FFTT_FEDERATION_ID ? { ...m, licenseNumber: '' }
          : { ...m, licences: (m.licences ?? []).filter((l) => l.federationId !== transfer) })
        const club = clubs.find((c) => c.id === source.clubId)
        const role = users.find((u) => u.id === source.id)?.role ?? 'player'
        const effect = transferEffect({ ...source, role }, club ? clubFederationIds(club) : [], transfer)
        const settle = <T extends Player | User>(prev: T[]) => prev.map((m): T => {
          if (m.id === source.id && m.status !== 'archived') return effect === 'archived' ? { ...m, status: 'archived' } : dropped(m)
          if (m.id !== id) return m
          const back = dropped(m)
          return { ...back, status: 'active', ...(transfer === FFTT_FEDERATION_ID ? { licenseNumber: profile.licenseNumber }
            : { licences: [...(back.licences ?? []), ...(profile.licences ?? [])] }) }
        })
        setPlayers(settle)
        setUsers(settle)
      }
      const created: Player = {
        id, clubId: profile.clubId, status: 'active',
        // The same person (#655): that is what links the two profiles.
        ...(source.personId ? { personId: source.personId } : {}),
        firstName: source.firstName, lastName: source.lastName,
        licenseNumber: profile.licenseNumber?.trim() ?? '',
        licences: (profile.licences ?? []).filter((l) => l.number.trim()),
        phone: contact.phone,
        ...(contact.email ? { email: contact.email } : {}),
        ...(contact.birthDate ? { birthDate: contact.birthDate } : {}),
        ...(contact.birthPlace ? { birthPlace: contact.birthPlace } : {}),
      }
      // A transfer may take up a profile the person had here: settled above.
      setPlayers((prev) => (prev.some((p) => p.id === id) ? prev : [...prev, created]))
      setUsers((prev) => (prev.some((u) => u.id === id)
        ? prev.map((u) => (u.id === id ? { ...u, isPlayer: true } : u))
        : [...prev, { ...created, role: 'player', isPlayer: true }]))
      return { ok: true, id }
    },
    [persist, players, users, clubs],
  )

  // --- Delegation (#655) ---
  // Awaited, like the club admins below: the API decides who may, and an
  // optimistic list would show a delegation the person never got.
  const fetchDelegations = useCallback(async (personId: string): Promise<Delegations | null> => {
    if (!persist) return { delegates: [], represents: [] }
    try {
      const res = await fetch(`/api/people/${encodeURIComponent(personId)}/delegations`, { headers: authHeaders() })
      return res.ok ? ((await res.json()) as Delegations) : null
    } catch {
      return null
    }
  }, [persist])

  const addDelegate = useCallback(
    async (personId: string, target: { delegateId: string } | { email: string }): Promise<DelegateResult> => {
      if (!persist) return { ok: true, delegate: { id: 'delegateId' in target ? target.delegateId : target.email } }
      try {
        const res = await fetch(`/api/people/${encodeURIComponent(personId)}/delegates`, {
          method: 'POST', headers: authHeaders(), body: JSON.stringify(target),
        })
        const body = (await res.json().catch(() => null)) as { delegate?: DelegationPerson; message?: string } | null
        if (!res.ok || !body?.delegate) return { ok: false, message: body?.message ?? "L'opération a échoué." }
        return { ok: true, delegate: body.delegate }
      } catch {
        return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
      }
    },
    [persist],
  )

  const removeDelegate = useCallback(async (personId: string, delegateId: string): Promise<boolean> => {
    if (!persist) return true
    try {
      const res = await fetch(
        `/api/people/${encodeURIComponent(personId)}/delegates/${encodeURIComponent(delegateId)}`,
        { method: 'DELETE', headers: authHeaders() },
      )
      return res.ok
    } catch {
      return false
    }
  }, [persist])

  const addressToDelegate = useCallback(
    async (personId: string, delegateId: string): Promise<{ ok: true } | { ok: false; message: string }> => {
      if (persist) {
        try {
          const res = await fetch(`/api/people/${encodeURIComponent(personId)}/address-to-delegate`, {
            method: 'POST', headers: authHeaders(), body: JSON.stringify({ delegateId }),
          })
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { message?: string } | null
            return { ok: false, message: body?.message ?? "L'opération a échoué." }
          }
        } catch {
          return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
        }
      }
      // What the API emptied: the person's address, on every profile of theirs.
      setUsers((prev) => prev.map((u) => (u.personId === personId ? { ...u, email: undefined } : u)))
      setPlayers((prev) => prev.map((p) => (p.personId === personId ? { ...p, email: undefined } : p)))
      return { ok: true }
    },
    [persist],
  )

  const deleteUnusedProfile = useCallback(
    async (id: string): Promise<{ ok: true } | { ok: false; message: string }> => {
      if (persist) {
        try {
          const res = await fetch(`/api/players/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() })
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { message?: string } | null
            return { ok: false, message: body?.message ?? "La suppression a échoué." }
          }
        } catch {
          return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
        }
      }
      setPlayers((prev) => prev.filter((p) => p.id !== id))
      setUsers((prev) => prev.filter((u) => u.id !== id))
      return { ok: true }
    },
    [persist],
  )

  const mergePeople = useCallback(
    async (personId: string, targetId: string): Promise<{ ok: true } | { ok: false; message: string }> => {
      if (persist) {
        try {
          const res = await fetch(`/api/people/${encodeURIComponent(personId)}/merge-into`, {
            method: 'POST', headers: authHeaders(), body: JSON.stringify({ targetId }),
          })
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { message?: string } | null
            return { ok: false, message: body?.message ?? "L'opération a échoué." }
          }
        } catch {
          return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
        }
      }
      // The merged profiles now read the target person's fields; blanks the
      // target had are filled server side, and the next fetch brings them.
      const join = <T extends { personId?: string; firstName?: string; lastName?: string; email?: string }>(list: T[]) => {
        const target = list.find((x) => x.personId === targetId)
        return list.map((x) => (x.personId === personId
          ? { ...x, personId: targetId, ...(target ? { firstName: target.firstName, lastName: target.lastName, email: target.email } : {}) }
          : x))
      }
      setUsers((prev) => join(prev))
      setPlayers((prev) => join(prev))
      return { ok: true }
    },
    [persist],
  )

  // --- Club admins (#474) ---
  // Unlike every other mutation here, these wait for the API and report back:
  // the cap of 5 and the never-zero rule are enforced server-side, so an
  // optimistic update would show an appointment the club never got. The
  // refusal arrives already worded in French — the same sentence the screens
  // would have built, so there is one place it can be wrong.
  const clubAdminRequest = useCallback(
    async (path: string, options: RequestInit): Promise<ClubAdminResult> => {
      if (!persist) return { ok: true }
      try {
        const res = await fetch(`/api${path}`, { headers: authHeaders(), ...options })
        if (res.ok) return { ok: true }
        const body = (await res.json().catch(() => null)) as { message?: string } | null
        return { ok: false, message: body?.message ?? "L'opération a échoué." }
      } catch {
        return { ok: false, message: 'Connexion indisponible. Réessayez plus tard.' }
      }
    },
    [persist],
  )

  const addClubAdmin = useCallback(
    async (clubId: string, target: ClubAdminTarget, federationId?: string): Promise<ClubAdminResult> => {
      // For one of the club's federations (#877), or the whole club.
      const result = await clubAdminRequest(`/clubs/${encodeURIComponent(clubId)}/admins`, {
        method: 'POST',
        body: JSON.stringify({ ...target, ...(federationId ? { federationId } : {}) }),
      })
      if (!result.ok) return result
      const club = clubs.find((c) => c.id === clubId)
      const scopeOf = (u: Pick<User, 'role' | 'adminFederations'>) =>
        scopeOverClub(scopeAfterAdding(u, federationId ? [federationId] : undefined), club ? clubFederationIds(club) : [])
      setUsers((prev) => {
        if ('userId' in target) {
          return prev.map((u) =>
            u.id === target.userId ? { ...u, role: 'club_admin', clubId, adminFederations: scopeOf(u) } : u,
          )
        }
        // The invited member is not a player, so they belong here and nowhere
        // else — no roster, no availabilities, nothing to add to `players`.
        return [
          ...prev,
          {
            id: nextId('user'), role: 'club_admin', isPlayer: false, clubId,
            firstName: target.firstName, lastName: target.lastName,
            email: target.email, phone: target.phone ?? '', status: 'active',
            adminFederations: scopeOf({ role: 'player' }),
          },
        ]
      })
      return result
    },
    [clubAdminRequest, clubs],
  )

  const removeClubAdmin = useCallback(
    async (clubId: string, adminId: string, federationId?: string): Promise<ClubAdminResult> => {
      const result = await clubAdminRequest(
        `/clubs/${encodeURIComponent(clubId)}/admins/${encodeURIComponent(adminId)}${federationId ? `?federation=${encodeURIComponent(federationId)}` : ''}`,
        { method: 'DELETE' },
      )
      if (!result.ok) return result
      // Only the role goes: they stay a member of the club, and a player if
      // that is what they were.
      const club = clubs.find((c) => c.id === clubId)
      setUsers((prev) => prev.map((u) => {
        if (u.id !== adminId) return u
        const left = scopeAfterRemoving(u, federationId ? [federationId] : undefined, club ? clubFederationIds(club) : [])
        return left ? { ...u, adminFederations: left } : { ...u, role: 'player', adminFederations: undefined }
      }))
      // Standing oneself down changes what this session may do.
      if (adminId === user?.id) void refreshProfiles?.()
      return result
    },
    [clubAdminRequest, clubs, user?.id, refreshProfiles],
  )

  // --- Player phase points (#384) ---
  // Written in one call because the FFTT import is their only writer, and it
  // lands a whole club at once. Upsert semantics on (phaseId, playerId), same
  // as the API's ON CONFLICT.
  const setPlayerPhasePoints = useCallback((updates: PlayerPhasePoints[]) => {
    if (!updates.length) return
    setPlayerPhasePointsState((prev) => {
      const next = prev.filter(
        (p) => !updates.some((u) => u.phaseId === p.phaseId && u.playerId === p.playerId),
      )
      return [...next, ...updates]
    })
    if (persist) {
      api('/player-phase-points/batch', { method: 'POST', body: JSON.stringify({ updates }) })
    }
  }, [persist])

  const setPlayerSeasonCategories = useCallback((updates: PlayerSeasonCategory[]) => {
    if (!updates.length) return
    setPlayerSeasonCategoriesState((prev) => {
      const next = prev.filter(
        (c) => !updates.some((u) => u.seasonId === c.seasonId && u.playerId === c.playerId),
      )
      return [...next, ...updates]
    })
    if (persist) {
      api('/player-season-categories/batch', { method: 'POST', body: JSON.stringify({ updates }) })
    }
  }, [persist])

  // "We do not know" is the absence of a row, not an empty category — the same
  // three-state care a club derogation takes (#482).
  const clearPlayerSeasonCategory = useCallback((seasonId: string, playerId: string) => {
    setPlayerSeasonCategoriesState((prev) => prev.filter(
      (c) => !(c.seasonId === seasonId && c.playerId === playerId),
    ))
    if (persist) {
      api(`/player-season-categories/${seasonId}/${playerId}`, { method: 'DELETE' })
    }
  }, [persist])

  // A replacement, not an addition: the set answers "who did the last import
  // list?", so whoever has dropped off it drops off here (#488).
  const setClubSeasonLicences = useCallback(
    (clubId: string, seasonId: string, playerIds: string[]) => {
      const club = new Set([...playerIds, ...players.filter((p) => p.clubId === clubId).map((p) => p.id)])
      setPlayerSeasonLicencesState((prev) => [
        ...prev.filter((l) => !(l.seasonId === seasonId && club.has(l.playerId))),
        ...playerIds.map((playerId) => ({ seasonId, playerId })),
      ])
      if (persist) {
        // The API keeps only the members it knows: the licensees an import has
        // just created must be there first, or they read « Sans licence ».
        void Promise.allSettled([...creatingPlayers.current]).then(() =>
          api(`/clubs/${clubId}/seasons/${seasonId}/licences`, {
            method: 'PUT', body: JSON.stringify({ playerIds }),
          }))
      }
    },
    [persist, players],
  )

  // --- Member groups (#602) ---
  // Creating and renaming wait for the API, which alone can say a name is
  // taken; the local check only spares the trip when this screen already knows.
  // Deleting and filing members are optimistic like everything else here.
  const addMemberGroup = useCallback(
    async (clubId: string, rawName: string): Promise<MemberGroupResult> => {
      const displayName = normalizeGroupName(rawName)
      if (!displayName) return { ok: false, message: MEMBER_GROUP_MESSAGES.empty }
      if (groupNameTaken(memberGroups, clubId, displayName)) {
        return { ok: false, message: MEMBER_GROUP_MESSAGES.nameTaken }
      }
      const group: MemberGroup = { id: nextId('mgroup'), clubId, displayName, memberIds: [] }
      if (persist) {
        const refusal = await memberGroupWrite(
          `/clubs/${clubId}/member-groups`, 'POST', { id: group.id, displayName },
        )
        if (refusal) return { ok: false, message: refusal }
      }
      setMemberGroups((prev) => [...prev, group])
      return { ok: true, group }
    },
    [persist, memberGroups],
  )

  const renameMemberGroup = useCallback(
    async (clubId: string, groupId: string, rawName: string): Promise<MemberGroupResult> => {
      const displayName = normalizeGroupName(rawName)
      if (!displayName) return { ok: false, message: MEMBER_GROUP_MESSAGES.empty }
      if (groupNameTaken(memberGroups, clubId, displayName, groupId)) {
        return { ok: false, message: MEMBER_GROUP_MESSAGES.nameTaken }
      }
      const current = memberGroups.find((g) => g.id === groupId)
      if (!current) return { ok: false, message: MEMBER_GROUP_MESSAGES.failed }
      if (persist) {
        const refusal = await memberGroupWrite(
          `/clubs/${clubId}/member-groups/${groupId}`, 'PATCH', { displayName },
        )
        if (refusal) return { ok: false, message: refusal }
      }
      setMemberGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, displayName } : g)))
      return { ok: true, group: { ...current, displayName } }
    },
    [persist, memberGroups],
  )

  const markFirstStep = useCallback((clubId: string, mark: FirstStepMark) => {
    setClubFirstSteps((prev) => prev.map((s) => {
      if (s.clubId !== clubId) return s
      // One side of the club put away leaves the other its own steps (#877).
      return mark === 'done' && user?.adminFederations
        ? { ...s, doneFederations: [...new Set([...s.doneFederations ?? [], ...user.adminFederations])] }
        : { ...s, [mark]: true }
    }))
    if (persist) api(`/clubs/${clubId}/first-steps`, { method: 'POST', body: JSON.stringify({ mark }) })
  }, [persist, user?.adminFederations])

  const deleteMemberGroup = useCallback((clubId: string, groupId: string) => {
    setMemberGroups((prev) => prev.filter((g) => g.id !== groupId))
    // A competition restricted to it opens back up, as the API does (#604).
    setCompetitionGroups((prev) => prev.filter((l) => l.groupId !== groupId))
    if (persist) api(`/clubs/${clubId}/member-groups/${groupId}`, { method: 'DELETE' })
  }, [persist])

  const setMemberGroupMembers = useCallback(
    (clubId: string, groupId: string, memberIds: string[]) => {
      setMemberGroups((prev) => withGroupMembers(prev, groupId, memberIds))
      if (persist) {
        api(`/clubs/${clubId}/member-groups/${groupId}/members`, {
          method: 'PUT', body: JSON.stringify({ memberIds }),
        })
      }
    },
    [persist],
  )

  const setGroupsOfMember = useCallback(
    (clubId: string, memberId: string, groupIds: string[]) => {
      setMemberGroups((prev) => withMemberGroups(prev, clubId, memberId, groupIds))
      if (persist) {
        api(`/clubs/${clubId}/members/${memberId}/member-groups`, {
          method: 'PUT', body: JSON.stringify({ groupIds }),
        })
      }
    },
    [persist],
  )

  // --- Trainings (#608) ---
  // A series is awaited, like a group's name: the API checks it, and the form
  // has to stay open to say why it refused. Everything else — dates,
  // exceptions, answers — is optimistic, as a match availability is.
  const saveTraining = useCallback(
    async (clubId: string, draft: TrainingDraft, id?: string): Promise<TrainingResult> => {
      const invalid = validateTrainingDraft(draft)
      if (invalid) return { ok: false, message: invalid }
      const local: Training = { ...draft, id: id ?? nextId('training'), clubId }
      let saved = local
      if (persist) {
        try {
          const res = await fetch(
            id ? `/api/clubs/${clubId}/trainings/${id}` : `/api/clubs/${clubId}/trainings`,
            { method: id ? 'PATCH' : 'POST', headers: authHeaders(), body: JSON.stringify(id ? draft : local) },
          )
          const body = await res.json().catch(() => ({})) as { training?: Training; error?: string }
          if (!res.ok || !body.training) return { ok: false, message: trainingRefusal(body.error) }
          // The server's copy: it keeps groups and addresses to the club's own.
          saved = body.training
        } catch {
          return { ok: false, message: TRAINING_FAILED }
        }
      }
      setTrainings((prev) => (id ? prev.map((t) => (t.id === id ? saved : t)) : [...prev, saved]))
      return { ok: true, training: saved }
    },
    [persist],
  )

  const addTraining = useCallback(
    (clubId: string, draft: TrainingDraft) => saveTraining(clubId, draft),
    [saveTraining],
  )
  const updateTraining = useCallback(
    (clubId: string, id: string, draft: TrainingDraft) => saveTraining(clubId, draft, id),
    [saveTraining],
  )

  const deleteTraining = useCallback((clubId: string, id: string) => {
    setTrainings((prev) => prev.filter((t) => t.id !== id))
    setTrainingSessions((prev) => prev.filter((s) => s.trainingId !== id))
    setTrainingAvailabilities((prev) => prev.filter((a) => a.trainingId !== id))
    if (persist) api(`/clubs/${clubId}/trainings/${id}`, { method: 'DELETE' })
  }, [persist])

  const addTrainingDates = useCallback((clubId: string, trainingId: string, dates: string[]) => {
    if (!dates.length) return
    setTrainingSessions((prev) => withAddedDates(prev, trainingId, dates))
    if (persist) {
      api(`/clubs/${clubId}/trainings/${trainingId}/sessions`, { method: 'POST', body: JSON.stringify({ dates }) })
    }
  }, [persist])

  const setTrainingSessionState = useCallback(
    (clubId: string, trainingId: string, date: string, state: { cancelled: boolean; note?: string }) => {
      const training = trainings.find((t) => t.id === trainingId)
      if (!training) return
      setTrainingSessions((prev) => withSessionState(prev, training, date, state))
      if (persist) {
        api(`/clubs/${clubId}/trainings/${trainingId}/sessions/${date}`, {
          method: 'PUT', body: JSON.stringify({ cancelled: state.cancelled, note: state.note ?? '' }),
        })
      }
    },
    [persist, trainings],
  )

  const deleteTrainingDate = useCallback((clubId: string, trainingId: string, date: string) => {
    setTrainingSessions((prev) => prev.filter((s) => !(s.trainingId === trainingId && s.date === date)))
    setTrainingAvailabilities((prev) => prev.filter((a) => !(a.trainingId === trainingId && a.date === date)))
    if (persist) api(`/clubs/${clubId}/trainings/${trainingId}/sessions/${date}`, { method: 'DELETE' })
  }, [persist])

  const setTrainingAvailability = useCallback(
    (trainingId: string, date: string, playerId: string, status: AvailabilityStatus | null) => {
      setTrainingAvailabilities((prev) => withAnswer(prev, trainingId, date, playerId, status))
      if (persist) {
        api(status ? '/training-availabilities/set' : '/training-availabilities/clear', {
          method: 'POST',
          body: JSON.stringify({ trainingId, date, playerId, ...(status ? { status } : {}) }),
        })
      }
    },
    [persist],
  )

  // Avatars are stored base64 in D1 behind PUT/DELETE /users/:id/avatar; the
  // players list only carries avatarUpdatedAt for cache-busting, so we bump it
  // optimistically and the Avatar component refetches.
  const setAvatar = useCallback(async (id: string, base64: string, contentType: string) => {
    const now = new Date().toISOString()
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, avatarUpdatedAt: now } : p)))
    if (!persist) return
    const res = await api(`/users/${id}/avatar`, {
      method: 'PUT',
      body: JSON.stringify({ data: base64, contentType }),
    })
    if (res?.ok) {
      const { avatarUpdatedAt } = (await res.json()) as { avatarUpdatedAt?: string }
      if (avatarUpdatedAt) {
        setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, avatarUpdatedAt } : p)))
      }
    }
  }, [persist])

  const removeAvatar = useCallback(async (id: string) => {
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, avatarUpdatedAt: undefined } : p)))
    if (persist) await api(`/users/${id}/avatar`, { method: 'DELETE' })
  }, [persist])

  // --- Match Days ---
  const updateMatchDay = useCallback((id: string, patch: Partial<MatchDay>) => {
    setMatchDays((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)))
    if (persist) api(`/match-days/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist])

  const addMatchDay = useCallback((data: Omit<MatchDay, 'id'>) => {
    const id = nextId('md')
    const matchDay: MatchDay = { ...data, id }
    setMatchDays((prev) => [...prev, matchDay])
    if (persist) api('/match-days', { method: 'POST', body: JSON.stringify(matchDay) })
    return matchDay
  }, [persist])

  // --- Games ---
  // A game's own date (#271) also shifts its match day's derived date (the
  // MIN of its games' dates). The API recomputes this server-side, but
  // these two actions are fire-and-forget (not awaited), so the optimistic
  // local matchDays state needs its own mirror of that derivation —
  // otherwise the grid/header would show a stale date until the next
  // refetch. See deriveMatchDayDate in lib/matchdays.ts.
  const syncMatchDayDate = (matchDayId: string, gamesForMatchDay: Game[]) => {
    setMatchDays((prev) => prev.map((md) =>
      md.id === matchDayId ? { ...md, date: deriveMatchDayDate(gamesForMatchDay, md.date) } : md))
  }

  const updateGame = useCallback((id: string, patch: Partial<Game>) => {
    setGames((prev) => {
      const next = prev.map((g) => (g.id === id
        ? { ...withSides(g, patch.homeTeamId ?? g.homeTeamId, patch.awayTeamId ?? g.awayTeamId), ...patch }
        : g))
      if ('date' in patch) {
        const game = next.find((g) => g.id === id)
        if (game) syncMatchDayDate(game.matchDayId, next.filter((g) => g.matchDayId === game.matchDayId))
      }
      return next
    })
    if (persist) api(`/games/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
  }, [persist])

  // A 409 from the score route carries the result held — entered or imported
  // since this page loaded: that one stands, and is shown.
  const showHeldScore = async (id: string, res: Response | undefined) => {
    if (res?.status !== 409) return
    const body = await res.json()
    const held = gameScore(body)
    if (held) setGames((prev) => prev.map((g) => (g.id === id ? withScore(g, held, !!body.scoreImported) : g)))
  }

  const setGameScore = useCallback((id: string, score: GameScore | null, imported = false) => {
    setGames((prev) => prev.map((g) => (g.id === id ? withScore(g, score, imported) : g)))
    if (!persist) return
    void api(`/games/${id}/score`, {
      method: 'POST',
      body: JSON.stringify({
        ...scoreBody(score),
        ...(imported ? { imported: true } : {}),
      }),
    }).then((res) => showHeldScore(id, res)).catch(console.error)
  }, [persist])

  const fillGameScore = useCallback((id: string, score: GameScore, save: boolean) => {
    setGames((prev) => prev.map((g) => (g.id === id && !gameScore(g) ? withScore(g, score, true) : g)))
    if (!persist || !save) return
    void api(`/games/${id}/score`, {
      method: 'POST',
      body: JSON.stringify({ ...scoreBody(score), onlyIfEmpty: true }),
    }, { quiet: true }).then((res) => showHeldScore(id, res)).catch(console.error)
  }, [persist])

  const addGame = useCallback((data: Omit<Game, 'id'>) => {
    const id = gameIdFor(data.matchDayId, data.homeTeamId, data.awayTeamId)
    const game: Game = { ...data, id }
    setGames((prev) => {
      const next = [...prev, game]
      if (game.date) syncMatchDayDate(game.matchDayId, next.filter((g) => g.matchDayId === game.matchDayId))
      return next
    })
    if (persist) api('/games', { method: 'POST', body: JSON.stringify(game) })
    return game
  }, [persist])

  // --- Game Availabilities ---
  const setGameAvailability = useCallback(
    (
      gameId: string,
      playerId: string,
      status: AvailabilityStatus,
      overriddenBy?: AvailabilityOverriddenBy
    ) => {
      setGameAvailabilities((prev) => {
        const existing = prev.find(
          (a) => a.gameId === gameId && a.playerId === playerId
        )
        if (existing) {
          if (persist) {
            api('/game-availabilities/set', {
              method: 'POST',
              body: JSON.stringify({ gameId, playerId, status, overriddenBy }),
            })
          }
          return prev.map((a) =>
            a.gameId === gameId && a.playerId === playerId ? { ...a, status, overriddenBy } : a
          )
        }
        if (persist) {
          api('/game-availabilities/set', {
            method: 'POST',
            body: JSON.stringify({ gameId, playerId, status, overriddenBy }),
          })
        }
        return [...prev, { gameId, playerId, status, overriddenBy }]
      })
    },
    [persist]
  )

  const clearGameAvailability = useCallback((gameId: string, playerId: string) => {
    setGameAvailabilities((prev) =>
      prev.filter((a) => !(a.gameId === gameId && a.playerId === playerId))
    )
    if (persist) api('/game-availabilities/clear', { method: 'POST', body: JSON.stringify({ gameId, playerId }) })
  }, [persist])

  // --- Game Selections ---
  const getGameSelectionPlayerIds = useCallback((gameId: string, teamId: string) => {
    return (
      gameSelections.find((s) => s.gameId === gameId && s.teamId === teamId)?.playerIds ?? []
    )
  }, [gameSelections])

  const setGameSelection = useCallback((
    gameId: string, teamId: string, playerIds: string[], imported = false, sheetSide?: SheetSide,
  ) => {
    // The letters survive a line-up composed again (#869), as in the API.
    const put = (ids: string[], locked: boolean, letters?: SheetSide) => setGameSelections((prev) => {
      const held = prev.find((s) => s.gameId === gameId && s.teamId === teamId)
      const rest = prev.filter((s) => s !== held)
      const side = letters ?? held?.sheetSide
      return ids.length === 0 ? rest : [...rest, {
        gameId, teamId, playerIds: ids, ...(locked ? { imported: true } : {}), ...(side ? { sheetSide: side } : {}),
      }]
    })
    put(playerIds, imported, sheetSide)
    if (!persist) return
    void api('/game-selections/set', {
      method: 'POST',
      body: JSON.stringify({
        gameId, teamId, playerIds, ...(imported ? { imported: true } : {}), ...(sheetSide ? { sheetSide } : {}),
      }),
    }).then(async (res) => {
      // Imported since this page loaded (#866): the sheet's stands.
      if (res?.status !== 409) return
      const held = await res.json()
      put(held.playerIds ?? [], true, held.sheetSide)
    }).catch(console.error)
  }, [persist])

  const setGameSelectionBatch = useCallback(
    (updates: Array<{ gameId: string; teamId: string; playerIds: string[] }>) => {
      setGameSelections((prev) => {
        let next = prev
        const apiUpdates: Array<{ gameId: string; teamId: string; playerIds: string[] }> = []
        for (const { gameId, teamId, playerIds } of updates) {
          next = next.filter((s) => !(s.gameId === gameId && s.teamId === teamId))
          if (playerIds.length > 0) {
            const existing = prev.find((s) => s.gameId === gameId && s.teamId === teamId)
            next = [
              ...next,
              existing ? { ...existing, playerIds } : { gameId, teamId, playerIds },
            ]
            apiUpdates.push({ gameId, teamId, playerIds })
          } else {
            apiUpdates.push({ gameId, teamId, playerIds: [] })
          }
        }
        if (persist) api('/game-selections/batch', { method: 'POST', body: JSON.stringify({ updates: apiUpdates }) })
        return next
      })
    },
    [persist]
  )

  const value = useMemo<DataContextValue>(
    () => ({
      staleSince,
      reloadData,
      federations,
      organizations,
      divisions,
      competitions,
      competitionGroups,
      clubs,
      seasons,
      phases,
      groups,
      teams,
      players,
      playerPhasePoints,
      playerSeasonCategories,
      playerSeasonLicences,
      matchDays,
      games,
      updateDivision,
      archiveDivision,
      deleteDivision,
      addCompetition,
      updateCompetition,
      deleteCompetition,
      setCompetitionGroup,
      updateClub,
      addProfileInClub,
      fetchDelegations,
      addDelegate,
      removeDelegate,
      addressToDelegate,
      mergePeople,
      deleteUnusedProfile,
      mergeClubs,
      setClubAffiliation,
      removeClubAffiliation,
      archiveClub,
      deleteClub,
      addClubAddress,
      fillMissingClubVenues,
      updateClubAddress,
      deleteClubAddress,
      setClubLogo,
      removeClubLogo,
      addClubChannel,
      updateClubChannel,
      deleteClubChannel,
      reorderClubChannels,
      updateSeason,
      archiveSeason,
      deleteSeason,
      checkFfttSeason,
      importFfttSeason,
      fetchOrganizations,
      fetchCompetitionsPreview,
      importFfttCompetitions,
      fetchDivisionsPreview,
      importFfttDivisions,
      fetchTeamsPreview,
      importFfttTeams,
      fetchGamesPreview,
      fetchPoolResults,
      fetchPublishedPoolResults,
      fetchPoolSheetLineups,
      fetchAgrDirectory: fetchAgrDirectoryThroughApi,
      fetchPlayedGame,
      createPublishedGames,
      importFfttGames,
      fetchGroupsPreview,
      importFfttGroups,
      importScheduleDocuments,
      importFederationSchedule,
      prepareReturnLeg,
      updatePhase,
      archivePhase,
      deletePhase,
      updateGroup,
      archiveGroup,
      deleteGroup,
      resetGroupGames,
      updateTeam,
      moveTeamToGroup,
      archiveTeam,
      deleteTeam,
      addClub,
      addSeason,
      addPhase,
      addDivision,
      addGroup,
      addTeam,
      moveDivisionUp,
      moveDivisionDown,
      isPartial,
      reloadFailed,
      wantFullData,
      lookUpMatch,
      matchLookedUp,
      retryLoad,
      users,
      updatePlayer,
      addPlayer,
      createPlayer,
      addClubAdmin,
      removeClubAdmin,
      setPlayerPhasePoints,
      setPlayerSeasonCategories,
      clearPlayerSeasonCategory,
      setClubSeasonLicences,
      clubFirstSteps,
      markFirstStep,
      memberGroups,
      addMemberGroup,
      renameMemberGroup,
      deleteMemberGroup,
      setMemberGroupMembers,
      setGroupsOfMember,
      trainings,
      trainingSessions,
      trainingAvailabilities,
      addTraining,
      updateTraining,
      deleteTraining,
      addTrainingDates,
      setTrainingSessionState,
      deleteTrainingDate,
      setTrainingAvailability,
      setAvatar,
      removeAvatar,
      updateMatchDay,
      addMatchDay,
      updateGame,
      setGameScore,
      fillGameScore,
      addGame,
      gameAvailabilities,
      setGameAvailability,
      clearGameAvailability,
      gameSelections,
      getGameSelectionPlayerIds,
      setGameSelection,
      setGameSelectionBatch,
    }),
    [
      reloadData,
      staleSince, isPartial, reloadFailed, wantFullData, lookUpMatch, matchLookedUp, retryLoad,
      federations, organizations, divisions, competitions, competitionGroups,
      clubs, seasons, phases, groups, teams, players, playerPhasePoints,
      playerSeasonCategories, setPlayerSeasonCategories, clearPlayerSeasonCategory,
      playerSeasonLicences, setClubSeasonLicences,
      clubFirstSteps, markFirstStep,
      memberGroups, addMemberGroup, renameMemberGroup, deleteMemberGroup,
      setMemberGroupMembers, setGroupsOfMember,
      trainings, trainingSessions, trainingAvailabilities, addTraining, updateTraining, deleteTraining,
      addTrainingDates, setTrainingSessionState, deleteTrainingDate, setTrainingAvailability,
      matchDays, games,
      updateDivision, archiveDivision, deleteDivision,
      addCompetition, updateCompetition, deleteCompetition, setCompetitionGroup,
      updateClub, addProfileInClub, fetchDelegations, addDelegate, removeDelegate, addressToDelegate, mergePeople, deleteUnusedProfile, archiveClub, deleteClub, mergeClubs, setClubAffiliation, removeClubAffiliation, addClubAddress, fillMissingClubVenues, updateClubAddress, deleteClubAddress,
      setClubLogo, removeClubLogo, addClubChannel, updateClubChannel, deleteClubChannel, reorderClubChannels,
      updateSeason, archiveSeason, deleteSeason, checkFfttSeason, importFfttSeason,
      fetchOrganizations, fetchCompetitionsPreview, importFfttCompetitions, fetchDivisionsPreview, importFfttDivisions, fetchTeamsPreview, importFfttTeams, fetchGamesPreview, importFfttGames, fetchPoolResults, fetchPublishedPoolResults, fetchPoolSheetLineups, fetchPlayedGame, createPublishedGames, fetchGroupsPreview, importFfttGroups, importScheduleDocuments, importFederationSchedule, prepareReturnLeg, updatePhase, archivePhase, deletePhase, updateGroup, archiveGroup, deleteGroup, resetGroupGames, updateTeam, moveTeamToGroup, archiveTeam, deleteTeam,
      addClub, addSeason, addPhase, addDivision, addGroup, addTeam,
      moveDivisionUp, moveDivisionDown,
      users, updatePlayer, addPlayer, createPlayer, addClubAdmin, removeClubAdmin,
      setPlayerPhasePoints, setAvatar, removeAvatar,
      updateMatchDay, addMatchDay, updateGame, setGameScore, fillGameScore, addGame,
      gameAvailabilities, setGameAvailability, clearGameAvailability,
      gameSelections, getGameSelectionPlayerIds, setGameSelection, setGameSelectionBatch,
    ]
  )

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-gray-500">Chargement...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 min-h-screen px-6 text-center">
        <p className="text-gray-600">{error}</p>
        <button
          type="button"
          onClick={() => setRetryNonce((n) => n + 1)}
          className="px-4 py-2 rounded-md bg-blue-600 text-white font-medium"
        >
          Réessayer
        </button>
      </div>
    )
  }

  return (
    <DataContext.Provider value={value}>
      {children}
    </DataContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAppData() {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useAppData must be used within DataProvider')
  return ctx
}
