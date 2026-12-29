import { Hono, type Context } from 'hono'
import { handle } from 'hono/cloudflare-pages'
import { HTTPException } from 'hono/http-exception'
import { authApp, requestToken, sessionRoot, userFromToken, type Env } from './auth'
import { clubReads, wholeReads, type DataReads } from './dataScope'
import { needsSession } from './authGuard'
import { errorReportsApp, reportServerError } from './errorReports'
import { adminScopeField, jsonParseCategories, jsonParseIds, trainingFromRow } from './rows'
import { pinAdminsTo } from './pinAdmins'
import {
  coversFederation, coversMember, coversWholeMember, scopeOverClub, viewerIn, type ScopedViewer, type ViewerIn,
} from '../../src/lib/adminScope'
import type { Address, AvailabilityOverriddenBy, AvailabilityStatus, ClubAffiliation, ClubChannel, Competition, DataState, FederationLicence } from '../../src/types'
import type {
  SeasonRow, PhaseRow, DivisionRow, ClubRow, ClubAddressRow, ClubChannelRow, GroupRow, TeamRow, PlayerPhasePointsRow, MatchDayRow, GameRow, GameAvailabilityRow, GameSelectionRow, UserRow,
  CompetitionRow, PlayerSeasonCategoryRow, PlayerSeasonLicenceRow,
  MemberGroupRow, MemberGroupMemberRow, CompetitionGroupRow,
  TrainingRow, TrainingSessionRow, TrainingAvailabilityRow,
  FederationRow, ClubFederationRow, FederationLicenceRow, OrganizationRow,
} from './rows'
import { PLAYER_CATEGORIES, type PlayerCategory } from '../../src/lib/playerCategories'
import { groupNameTaken, normalizeGroupName } from '../../src/lib/memberGroups'
import { buildTrainingEvent, isIsoDate, isTime, seriesCalendarDates, trainingEventUid } from '../../src/lib/trainings'
import { toIcsMany } from '../../src/lib/ics'
import { UNNAMED_HALL } from '../../src/lib/address'
import { isScoreValue, mayEnterPoolScore, mayEnterScore, publishesPoolResults, scoreFitsTotal, scoreTotalFor, faultFields, forfeitOf, type GameScore } from '../../src/lib/gameScore'
import { agrFormatOf, agrSiteOf, isAgrSite, matchAgrDivision } from '../../src/lib/agrSites'
import { sameOrder } from '../../src/lib/importedResults'
import { isSheetSide, type SheetSide } from '../../src/lib/matchSheet'
import { holdsPublishedGame, placeMissingGame } from '../../src/lib/missingPoolGames'
import { fetchAgrPageDirect, isAgrPoolRef } from '../../src/lib/agrResults'
import { fetchAgrSheetDirect, isAgrSheetRef } from '../../src/lib/agrGameSheet'
import { fetchAgrDirectoryDirect, isAgrDirectoryRef } from '../../src/lib/agrDirectory'
import {
  fixtureOverride, mayAnswerOnFixture, mayManageTeam,
  type AuthorityPlayer, type AuthorityTeam,
} from '../../src/lib/teamAuthority'
import { seasonIdFromName, seasonNumber } from '../../src/lib/season'
import { addressTakenMessage } from '../../src/lib/addressOwner'
import { usualHomeSlot } from '../../src/lib/agrScheduleDocument'
import { pdfTextLines } from '../../src/lib/pdfLines'
import { teamsLeavingTheirPoule } from '../../src/lib/scheduleTeamMoves'
import { clubNameFromFederation } from '../../src/lib/ffttNames'
import { clubMergeKeeper, clubMergeRefusal } from '../../src/lib/clubMerge'
import { personMergeRefusal } from '../../src/lib/namesakes'
import { divisionDisplayName, playersPerGameFor, PLAYERS_PER_GAME_DEFAULT, type FfttDivision } from '../../src/lib/ffttDivisions'
import {
  CURRENT_SEASON_HEADER, FFTT_CHAMPIONSHIP_CONTEST_NAME, SMARTPING_ORGANIZATIONS_URL, orderDivisionsByLevel,
  parseSmartpingContests, parseSmartpingDivisions, parseSmartpingOrganizations, seasonFromCurrentSeasonHeader,
  smartpingContestsUrl, smartpingDivisionsUrl,
} from '../../src/lib/ffttSmartping'
import { clubIdFromAffiliation, freeTeamId, gameIdFor, homeGameDate } from '../../src/lib/entityIds'
import { clubFederationIds, clubIdForAffiliation } from '../../src/lib/federations'
import { licenceOf } from '../../src/lib/licences'
import { transferEffect } from '../../src/lib/licenceTransfer'
import { pickByCompetition, pickTeamOfPoule } from '../../src/lib/teamCompetition'
import {
  championshipNameFor, competitionsForCalendar, divisionAdmits, knownAgrOrganization, misfiledDivision, misfiledMessage,
} from '../../src/lib/calendarChampionship'
import { newTeamColor, type ColoredTeam } from '../../src/lib/teamColors'
import { foldDoubledTeams } from './doubledTeams'
import { dateInSeason } from '../../src/lib/seasonDates'
import { FFTT_PHASES, ffttPhaseIdForName, localPhaseId, phaseIdFor, phaseOrderKey } from '../../src/lib/ffttPhases'
import { type FfttClubTeam } from '../../src/lib/ffttTeams'
import { selectPoolForGroup, type FfttMatch, type FfttMatchTeam, type FfttPool } from '../../src/lib/ffttGames'
import {
  departingTeamIds, emptiedMatchDayIds, obsoleteGames, playingTeamIds,
  type ExistingGameRef, type SourceRound,
} from '../../src/lib/poolChanges'
import {
  canAddClubAdmin, canRemoveClubAdmin, refusalMessage, scopeAfterAdding, scopeAfterRemoving,
  type AddRefusal, type RemoveRefusal,
} from '../../src/lib/clubAdmins'
import {
  isPlausibleEmail, isPlausibleLicenceNumber, isValidAffiliationNumber, REQUEST_REFUSAL_MESSAGES,
  type ClubAdminRequest, type ClubAdminRequestSnapshot, type ClubAdminRequestStatus,
} from '../../src/lib/clubAdminRequests'
import { sendEmails } from './email'
import { notificationsApp, notifyAvailabilityChange } from './notificationRoutes'
import { foldReviewPrompt, reviewPromptApp } from './reviewPromptRoutes'
import { clubInvitationsApp, invitationsApp } from './invitationRoutes'
import { isFirstStepMark } from '../../src/lib/firstSteps'
import { clientVersionApp } from './clientVersion'
import {
  clubConfirmationEmail, decisionEmail, newRequestForAdminEmail, type RequestSummary,
} from './onboardingEmails'

// Exported for tests: the session guard is only observable through a real
// request, so the suites that pin it down fetch this app directly (#320, #138).
export const app = new Hono<Env>().basePath('/api')

/**
 * Renames a club an import finds again, if its name is still the one a
 * federation printed in capitals — nobody wrote it so (#704). The import that
 * created it now spells it for people; this catches the clubs created before.
 * SQLite's upper() folds ASCII only, which is what « nobody typed a lowercase
 * letter » needs.
 */
const renameShoutingClub = (db: D1Database, clubId: string, raw: string) =>
  db.prepare('UPDATE clubs SET display_name = ? WHERE id = ? AND display_name = upper(display_name) AND display_name <> ?')
    .bind(clubNameFromFederation(raw), clubId, clubNameFromFederation(raw))

// Opaque generated id (#278), same shape as the web app's nextId(). The
// counter keeps a single request that creates several rows from colliding on
// one Date.now().
let generatedIdCounter = 0
const newId = (prefix: string) =>
  `${prefix}-${Date.now()}-${generatedIdCounter++}-${Math.random().toString(36).slice(2, 7)}`

// Session guard (#98): every /api route except the public auth + image
// endpoints (see needsSession) requires a valid Bearer session. AUTH_GUARD_DISABLED
// bypasses it entirely — an escape hatch for a local database with no sessions
// to hand out, not a mode anything deployed should ever run in (#138).
app.use('*', async (c, next) => {
  if (c.env.AUTH_GUARD_DISABLED === 'true') return next()
  if (!needsSession(c.req.method, new URL(c.req.url).pathname)) return next()
  // Bearer (mobile) or the session cookie (web, #370).
  const token = requestToken(c.req)
  const user = token
    ? await userFromToken(c.env.DB, token, c.req.header('X-Client-Version'))
    : null
  if (!user) return c.json({ error: 'unauthorized' }, 401)
  c.set('user', user)
  return next()
})

// Authentication (email OTP + Google/Apple OAuth).
app.route('/auth', authApp)

// Mobile push: device registration, the member's own switch, and the daily
// sweep the scheduled workflow calls (#495).
app.route('/notifications', notificationsApp)

// Asking for a store review, and the person's answer (#781).
app.route('/review-prompt', reviewPromptApp)

// Inviting a club by a link (#852): the general admin's side, and the link's.
app.route('/club-invitations', clubInvitationsApp)
app.route('/invitations', invitationsApp)

// The version floor the store clients check themselves against (#508).
app.route('/client-version', clientVersionApp)

// Errors, the clients' and our own (#887). The answer is what Hono's default
// handler gave; what is new is that somebody hears of it.
app.route('/error-reports', errorReportsApp)
app.onError(async (err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  console.error(err)
  await reportServerError(c, err)
  return c.text('Internal Server Error', 500)
})

// --- Helpers ---
const bool = (v: unknown) => v === 1 || v === true
const jsonStr = (v: unknown) => JSON.stringify(v)

/**
 * Whether `viewer` may be told when a given member last opened the app (#406).
 *
 * `GET /api/data` sends one payload to every client, so this is the only place
 * the restriction can live — a member's last visit is about them, not about the
 * club's sporting life, and it stays with the people who administer them:
 * a general admin sees everyone, a club admin sees their own club, and a player
 * sees nobody, themselves included.
 *
 * No viewer means AUTH_GUARD_DISABLED, the local-only escape hatch that already
 * serves this entire payload to an unauthenticated caller (#138). Withholding
 * one field there would hide the feature from local development and protect
 * nothing.
 */
function lastSeenVisibleTo(viewer: UserRow | undefined): (row: UserRow) => boolean {
  if (!viewer) return () => true
  if (viewer.role === 'general_admin') return () => true
  if (viewer.role === 'club_admin' && viewer.club_id) {
    const { club_id: adminClubId } = viewer
    return (row) => row.club_id === adminClubId
  }
  return () => false
}

/** The `lastSeenAt` field for a member row, or nothing at all. */
const lastSeenField = (r: UserRow, visible: (row: UserRow) => boolean) =>
  r.last_seen_at && visible(r) ? { lastSeenAt: new Date(r.last_seen_at).toISOString() } : {}

/**
 * Whose address, phone and birth details `viewer` may read (#870).
 *
 * Personal data stays inside a club: its members read each other's, and nobody
 * reads another club's. Everybody else is still a name, a club, a team and a
 * licence number — the sporting life every club reads about every other, and
 * what an import recognises a licensee by (#731, #852). A general admin sees
 * everyone, and a person always sees themselves, whichever of their profiles
 * they opened (#655). Asked here because `GET /api/data` is one payload for
 * every client: a screen that does not print a field has still been sent it.
 *
 * A member with no club shares one with nobody. No viewer is the local hatch
 * (#138), same reasoning as `lastSeenVisibleTo`.
 *
 * `withheld` is `contactWithheld`'s answer.
 */
function personalDataVisibleTo(
  viewer: UserRow | undefined, withheld: ReadonlySet<string>,
): (row: Pick<UserRow, 'id' | 'club_id' | 'person_id'>) => boolean {
  if (!viewer || viewer.role === 'general_admin') return () => true
  return (row) =>
    row.id === viewer.id
    || (!!viewer.club_id && row.club_id === viewer.club_id && !withheld.has(row.id))
    || (!!viewer.person_id && row.person_id === viewer.person_id)
}

/**
 * The profiles whose club does not read the person's contact details (#870).
 *
 * A club may enter a player who has no licence, also one who plays elsewhere;
 * that alone must not open to it what they gave the other club, or naming
 * anybody would be enough to read their phone. A licence here does. Somebody
 * who is in no other club gave their details to this one, and an administrator
 * works for it.
 */
function contactWithheld(
  rows: ReadonlyArray<Pick<UserRow, 'id' | 'role' | 'club_id' | 'person_id' | 'is_player' | 'license_number'>>,
  licensed: (id: string) => boolean,
): Set<string> {
  const clubs = new Map<string, Set<string>>()
  for (const r of rows) {
    if (r.person_id && r.club_id) clubs.set(r.person_id, (clubs.get(r.person_id) ?? new Set()).add(r.club_id))
  }
  return new Set(rows
    .filter((r) => r.role === 'player' && bool(r.is_player) && !r.license_number?.trim() && !licensed(r.id)
      && [...(clubs.get(r.person_id ?? '') ?? [])].some((club) => club !== r.club_id))
    .map((r) => r.id))
}

/**
 * Which clubs' member groups `viewer` is sent (#602).
 *
 * A group is how a club sorts its own people — « Bureau », « Jeunes » — and not
 * part of the sporting life every club can read about every other. So it goes
 * to the club's own members, whatever their role, and to a general admin, who
 * sees everything. A member with no club sees none. No viewer is the local
 * hatch (#138), same reasoning as `lastSeenVisibleTo`.
 *
 * Its trainings (#608), its channels and its teams' WhatsApp links (#870)
 * follow the same rule.
 */
function memberGroupsVisibleTo(viewer: UserRow | undefined): (clubId: string) => boolean {
  if (!viewer || viewer.role === 'general_admin') return () => true
  const own = viewer.club_id
  return own ? (clubId) => clubId === own : () => false
}

/**
 * The viewer the routes that write on somebody else judge against.
 *
 * `undefined` means AUTH_GUARD_DISABLED — the local-only escape hatch that
 * already serves the entire dataset to an unauthenticated caller (#138). The
 * same reasoning as `lastSeenVisibleTo` applies: refusing every appointment
 * there would hide the feature from local development and protect nothing, so
 * a missing viewer stands in as a general admin.
 */
const managingViewer = (c: { get: (k: 'user') => UserRow | undefined }): ManagingViewer => {
  const u = c.get('user')
  return u ? { role: u.role, clubId: u.club_id ?? undefined, ...adminScopeField(u) } : { role: 'general_admin' }
}

interface ManagingViewer extends ScopedViewer { clubId?: string }

/** How to find the federations of what a request names, through its phase (#645). */
const FEDERATIONS_OF = {
  phases: (holes: string) => `SELECT DISTINCT p.federation_id AS id FROM phases p WHERE p.id IN (${holes})`,
  teams: (holes: string) =>
    `SELECT DISTINCT p.federation_id AS id FROM teams t JOIN phases p ON p.id = t.phase_id WHERE t.id IN (${holes})`,
  groups: (holes: string) =>
    `SELECT DISTINCT p.federation_id AS id FROM groups g JOIN divisions d ON d.id = g.division_id
       JOIN phases p ON p.id = d.phase_id WHERE g.id IN (${holes})`,
  games: (holes: string) =>
    `SELECT DISTINCT p.federation_id AS id FROM games x JOIN match_days m ON m.id = x.match_day_id
       JOIN groups g ON g.id = m.group_id JOIN divisions d ON d.id = g.division_id
       JOIN phases p ON p.id = d.phase_id WHERE x.id IN (${holes})`,
} as const

/**
 * The viewer as the federation of these teams, poules, games or phases sees
 * them (#877): an administrator of the club's other side is a member there. The
 * rules below take only a viewer judged this way, so a route that forgets to
 * ask does not compile. Whoever runs the whole club costs no query.
 */
async function judgedFor<V extends ScopedViewer>(
  db: D1Database, viewer: V, what: keyof typeof FEDERATIONS_OF, ids: ReadonlyArray<string | null | undefined>,
): Promise<ViewerIn<V>> {
  const scope = viewer.role === 'club_admin' ? viewer.adminFederations : undefined
  const named = [...new Set(ids.filter((id): id is string => typeof id === 'string' && !!id))]
  for (let i = 0; scope && i < named.length; i += 90) {
    const chunk = named.slice(i, i + 90)
    const found = await db.prepare(FEDERATIONS_OF[what](chunk.map(() => '?').join(',')))
      .bind(...chunk).all<{ id: string | null }>()
    const outside = found.results.map((r) => r.id ?? 'fftt').find((id) => !coversFederation(viewer, id))
    if (outside) return viewerIn(viewer, outside)
  }
  const judged = { ...viewer }
  delete judged.adminFederations
  return judged as ViewerIn<V>
}

/**
 * Whether `viewer` administers `clubId` (#558) — a general admin everywhere, a
 * club admin at home, nobody else anywhere.
 *
 * The one question behind every club-scoped write: the appointments of #474,
 * the licence set of #488, and the player routes, whose only guard used to be
 * the browser's own `canEditPlayers`. A screen deciding what it may write is
 * not an authorisation, and since #555 there are two of them.
 *
 * On its own it is about the CLUB — its details, its groups, its trainings —
 * which any of its administrators runs. What belongs to one federation asks it
 * of a viewer judged for that federation (#877): `viewerIn`, or `judgedFor`.
 */
const administers = (viewer: { role: string; clubId?: string }, clubId: string | null | undefined) =>
  viewer.role === 'general_admin' ||
  (viewer.role === 'club_admin' && !!clubId && viewer.clubId === clubId)

/** The body a club-scope refusal carries, same as #488's licence set. */
const notAllowed = { error: 'not_allowed' } as const

/** Not a refusal: the fixture, team or licensee named does not exist (#569). */
const notFound = { error: 'not_found' } as const

/**
 * Whether `viewer` administers at least one of these clubs (#577).
 *
 * Several things this API writes belong to more than one club at once — a
 * fixture has two, a poule's calendar has as many as it has teams — and the
 * answer for those is *either* side, not a single owner to resolve first. A
 * negotiated slot (#294) concerns both teams, and the screens have always let
 * either of them edit it.
 *
 * An empty list therefore admits nobody but a general admin, which is the right
 * answer for a poule no club has entered yet.
 */
const administersAny = (viewer: ViewerIn<ManagingViewer>, clubIds: string[]) =>
  viewer.role === 'general_admin' || clubIds.some((id) => administers(viewer, id))

/** Chunked at 90: D1 binds one parameter per id, as `clearGamesByIds` does. */
async function clubIdsWhere(
  db: D1Database,
  sql: (holes: string) => string,
  ids: string[],
): Promise<string[]> {
  const found = new Set<string>()
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90)
    const r = await db
      .prepare(sql(chunk.map(() => '?').join(',')))
      .bind(...chunk)
      .all<{ club_id: string | null }>()
    for (const row of r.results) if (row.club_id) found.add(row.club_id)
  }
  return [...found]
}

/** The clubs fielding a team in these poules — who may touch their calendar. */
const clubsInGroups = (db: D1Database, groupIds: string[]) =>
  clubIdsWhere(db, (holes) => `SELECT DISTINCT club_id FROM teams WHERE group_id IN (${holes})`, groupIds)

/** The clubs fielding a team in any poule where this club fields one (#613). */
async function clubsSharingAPoule(db: D1Database, clubId: string): Promise<string[]> {
  const r = await db.prepare(
    `SELECT DISTINCT other.club_id AS club_id
       FROM teams mine
       JOIN teams other ON other.group_id = mine.group_id
      WHERE mine.club_id = ? AND mine.group_id != ''`,
  ).bind(clubId).all<{ club_id: string | null }>()
  return r.results.flatMap((row) => (row.club_id ? [row.club_id] : []))
}

/** The clubs these teams belong to. */
const clubsOfTeams = (db: D1Database, teamIds: string[]) =>
  clubIdsWhere(db, (holes) => `SELECT DISTINCT club_id FROM teams WHERE id IN (${holes})`, teamIds)

/** The two clubs playing a fixture. */
async function clubsOfGame(db: D1Database, gameId: string): Promise<string[]> {
  const r = await db.prepare(
    `SELECT DISTINCT t.club_id AS club_id
       FROM games g
       JOIN teams t ON t.id IN (g.home_team_id, g.away_team_id)
      WHERE g.id = ?`,
  ).bind(gameId).all<{ club_id: string | null }>()
  return r.results.map((x) => x.club_id).filter((x): x is string => !!x)
}

/** The poule a journée belongs to. */
const groupOfMatchDay = async (db: D1Database, matchDayId: string) =>
  (await db.prepare('SELECT group_id FROM match_days WHERE id = ?').bind(matchDayId)
    .first<{ group_id: string }>())?.group_id ?? null

/**
 * Only a general admin. A missing viewer is the local hatch (#138).
 *
 * Asked as its own question rather than as `administers(viewer, undefined)`,
 * which happens to give the same answer today: what these routes mean is "is
 * this a general admin?", not "does this person administer no club in
 * particular?", and the two would part company the first time `administers`
 * learned a new case.
 *
 * It answers for everything no club owns: the whole skeleton of the competition
 * — seasons, phases, divisions, poules, and the existence of a club — whether
 * it is being built (#576) or taken down (#570), as well as the competitions of
 * #482 and the onboarding queue of #474, which is where it used to be declared,
 * far from every caller but one.
 */
const isGeneralAdmin = (c: { get: (k: 'user') => UserRow | undefined }) => {
  const u = c.get('user')
  return !u || u.role === 'general_admin'
}

/**
 * Whether the caller is that member themselves (#571).
 *
 * The narrowest rule in this file, and narrower on purpose: nobody puts a
 * picture on somebody else's name, not a captain and not their club's admin.
 * `OWN_PROFILE_FIELDS` is the nearest thing to it (#558) and even that has an
 * administrator's side; this one has none. Should an admin ever need to take
 * an unsuitable image down, that is a decision to make rather than a
 * consequence of the rule — and `administers` already says how to say it.
 *
 * A missing viewer is the local hatch (#138).
 */
const isSelf = (c: { get: (k: 'user') => UserRow | undefined }, userId: string) => {
  const u = c.get('user')
  return !u || u.id === userId
}

/**
 * SQL: profile `o` is one of profile `u`'s person (#741) — `u` itself, or any
 * profile sharing its person. A profile written without a person (the deploy
 * window of 0063) is only itself. Binds nothing.
 */
const samePerson = (u: string, o: string) =>
  `(${o}.id = ${u}.id OR (${u}.person_id IS NOT NULL AND ${o}.person_id = ${u}.person_id))`

/**
 * The caller as the match rules read them (#569), or `null` under
 * AUTH_GUARD_DISABLED.
 *
 * `null` means "do not ask", and deliberately not what `managingViewer` does.
 * Standing a missing viewer in as a general admin works for everything that
 * asks `administers`, but a general admin answers for nobody
 * (`src/lib/teamAuthority.ts`), so the same trick would make it impossible to
 * set an availability at all on a local database with no sessions to hand out
 * — hiding the feature from local development, which is exactly what #138's
 * escape hatch exists to prevent.
 */
const authorityViewer = (c: { get: (k: 'user') => UserRow | undefined }): (ManagingViewer & { id: string }) | null => {
  const u = c.get('user')
  return u ? { id: u.id, ...managingViewer(c) } : null
}

/** Both sides of a fixture — no availability request names a team (#569). */
async function fixtureTeams(db: D1Database, gameId: string): Promise<AuthorityTeam[]> {
  const r = await db.prepare(
    `SELECT t.id AS id, t.club_id AS club_id, t.captain_id AS captain_id
       FROM games g
       JOIN teams t ON t.id IN (g.home_team_id, g.away_team_id)
      WHERE g.id = ?`,
  ).bind(gameId).all<{ id: string; club_id: string; captain_id: string | null }>()
  return r.results.map((t) => ({ id: t.id, clubId: t.club_id, captainId: t.captain_id ?? '' }))
}

/** One team, for the rules that are about a team rather than a fixture. */
async function authorityTeam(db: D1Database, teamId: string): Promise<AuthorityTeam | null> {
  const t = await db
    .prepare('SELECT id, club_id, captain_id FROM teams WHERE id = ?')
    .bind(teamId)
    .first<{ id: string; club_id: string; captain_id: string | null }>()
  return t ? { id: t.id, clubId: t.club_id, captainId: t.captain_id ?? '' } : null
}

/** The licensee being answered for. Their club is half the rule. */
async function authorityPlayer(db: D1Database, playerId: string): Promise<AuthorityPlayer | null> {
  const u = await db
    .prepare('SELECT id, club_id FROM profiles WHERE id = ?')
    .bind(playerId)
    .first<{ id: string; club_id: string | null }>()
  return u ? { id: u.id, clubId: u.club_id ?? '' } : null
}

// --- GET /api/data ---
//
// Every row of every club, unless the client asks for its reader's part
// (`?scope=club`, #889). Opt-in: installed apps and tabs from before it expect
// the whole, and their imports match against it.
async function dataReads(c: Context<Env>): Promise<DataReads> {
  const db = c.env.DB
  const viewer = c.get('user')
  const token = requestToken(c.req)
  if (c.req.query('scope') !== 'club' || !viewer || !token || viewer.role === 'general_admin') return wholeReads(db)
  const part = await clubReads(
    db, { id: viewer.id, isAdmin: viewer.role === 'club_admin' },
    await sessionRoot(db, token, viewer), c.req.query('match'),
  )
  return part ?? wholeReads(db)
}

app.get('/data', async (c) => {
  const db = c.env.DB
  const canSeeLastSeen = lastSeenVisibleTo(c.get('user'))
  const reads = await dataReads(c)
  const [
    seasonsR, phasesR, divisionsR, clubsR, addressesR, channelsR,
    groupsR, teamsR, phasePointsR, seasonCategoriesR, seasonLicencesR, matchDaysR, gamesR,
    availsR, selectionsR, usersR, avatarsR, clubLogosR,
    competitionsR, competitionGroupsR, memberGroupsR, memberGroupMembersR,
    trainingsR, trainingSessionsR, trainingAvailsR,
    federationsR, clubFederationsR, federationLicencesR, organizationsR, firstStepsR,
  ] = await Promise.all([
    db.prepare('SELECT * FROM seasons').all<SeasonRow>(),
    // The FFTT's first (#724): apps up to 1.7.0 take « the » active phase as
    // the first active one in this list, and with the AGR's active beside it
    // an FFTT member would open on the AGR's phase — no team, no matches. In
    // creation order otherwise, which is what they have always read.
    db.prepare("SELECT * FROM phases ORDER BY CASE COALESCE(federation_id, 'fftt') WHEN 'fftt' THEN 0 ELSE 1 END, rowid").all<PhaseRow>(),
    db.prepare('SELECT * FROM divisions').all<DivisionRow>(),
    reads.all<ClubRow>('clubs'),
    reads.all<ClubAddressRow>('club_addresses'),
    reads.all<ClubChannelRow>('club_channels', ' ORDER BY sort_order'),
    reads.all<GroupRow>('groups'),
    reads.all<TeamRow>('teams'),
    reads.all<PlayerPhasePointsRow>('player_phase_points'),
    reads.all<PlayerSeasonCategoryRow>('player_season_categories'),
    reads.all<PlayerSeasonLicenceRow>('player_season_licences'),
    reads.all<MatchDayRow>('match_days'),
    reads.all<GameRow>('games'),
    reads.all<GameAvailabilityRow>('game_availabilities'),
    reads.all<GameSelectionRow>('game_selections'),
    reads.all<UserRow>('profiles'),
    // Only the version marker — the image bytes are served separately so this
    // bulk payload stays light.
    // A photo is the person's (#741): each profile carries the most recent of
    // its person's, so Gilles at Landser shows the one he set at Rixheim.
    // From the few photos outwards: CROSS JOIN is how SQLite is told to keep
    // that order, instead of pairing up every member first (#880).
    db.prepare(
      `SELECT u.id AS user_id, MAX(a.updated_at) AS updated_at
         FROM user_avatars a CROSS JOIN users o ON o.id = a.user_id CROSS JOIN users u ON ${samePerson('o', 'u')}
        GROUP BY u.id`,
    ).all(),
    db.prepare('SELECT club_id, updated_at FROM club_logos').all(),
    db.prepare('SELECT * FROM competitions ORDER BY sort_order').all<CompetitionRow>(),
    reads.all<CompetitionGroupRow>('club_competition_groups'),
    reads.all<MemberGroupRow>('member_groups'),
    reads.all<MemberGroupMemberRow>('member_group_members'),
    reads.all<TrainingRow>('trainings'),
    reads.all<TrainingSessionRow>('training_sessions'),
    reads.all<TrainingAvailabilityRow>('training_availabilities'),
    db.prepare('SELECT * FROM federations ORDER BY sort_order').all<FederationRow>(),
    reads.all<ClubFederationRow>('club_federations'),
    reads.all<FederationLicenceRow>('federation_licences'),
    // The organisations that mean something here (#692): another federation's
    // (the AGR's two) and those a division names — not the FFTT's whole list,
    // which only its import dialogs browse.
    db.prepare(
      `SELECT id, type, identifier, name, federation_id FROM organizations
        WHERE federation_id != 'fftt' OR id IN (SELECT organization_id FROM divisions WHERE organization_id IS NOT NULL)
        ORDER BY federation_id, name`,
    ).all<OrganizationRow>(),
    db.prepare('SELECT club_id, checked_at, shared_at, done_at, done_federations FROM club_first_steps')
      .all<{ club_id: string; checked_at: number | null; shared_at: number | null; done_at: number | null; done_federations: string | null }>(),
  ])
  const avatarUpdatedAt = new Map(
    avatarsR.results.map((r) => [r.user_id as string, r.updated_at as string]),
  )
  const logoUpdatedAt = new Map(
    clubLogosR.results.map((r) => [r.club_id as string, r.updated_at as string]),
  )

  const addrByClub = new Map<string, Address[]>()
  for (const a of addressesR.results) {
    const cid = a.club_id
    if (!addrByClub.has(cid)) addrByClub.set(cid, [])
    addrByClub.get(cid)!.push({
      id: a.id, label: a.label, street: a.street,
      postalCode: a.postal_code, city: a.city, isDefault: bool(a.is_default),
    })
  }

  // A club's federations other than the FFTT (#643), whose number stays on
  // the club row — see clubAffiliations.
  const affiliationsByClub = new Map<string, ClubAffiliation[]>()
  for (const r of clubFederationsR.results) {
    affiliationsByClub.set(r.club_id, [...(affiliationsByClub.get(r.club_id) ?? []), {
      federationId: r.federation_id, affiliationNumber: r.affiliation_number,
      ...(r.name ? { name: r.name } : {}),
      ...(r.organization_id ? { organizationId: r.organization_id } : {}),
    }])
  }

  // A member's licences other than the FFTT (#644), whose number stays on the
  // user row — see licencesOf.
  const licencesByUser = new Map<string, FederationLicence[]>()
  for (const r of federationLicencesR.results) {
    licencesByUser.set(r.user_id, [...(licencesByUser.get(r.user_id) ?? []), {
      federationId: r.federation_id, number: r.number,
    }])
  }
  const canSeePersonal = personalDataVisibleTo(
    c.get('user'), contactWithheld(usersR.results, (id) => licencesByUser.has(id)),
  )

  // Channels are pre-sorted by sort_order in the query above.
  const channelsByClub = new Map<string, ClubChannel[]>()
  for (const ch of channelsR.results) {
    const cid = ch.club_id
    if (!channelsByClub.has(cid)) channelsByClub.set(cid, [])
    channelsByClub.get(cid)!.push({
      id: ch.id, type: ch.type, link: ch.link, sortOrder: ch.sort_order,
      ...(ch.display_name ? { displayName: ch.display_name } : {}),
    })
  }

  // teams.division_id was dropped in 0031 (#282): the group is the single
  // source of truth for a team's division, and the stored copy had drifted on
  // 24 of 148 production rows. Still projected onto the Team payload so the UI
  // can read it directly — derived here, never stored.
  const divisionByGroup = new Map(groupsR.results.map(g => [g.id, g.division_id]))

  // A club's groups go to that club only (#602) — see memberGroupsVisibleTo.
  const canSeeGroupsOf = memberGroupsVisibleTo(c.get('user'))
  // Trainings follow the same rule (#608): a club's schedule, and who says
  // they are coming, is its own. Sessions and answers are filtered through
  // their training's club.
  const visibleTrainings = trainingsR.results.filter((r) => canSeeGroupsOf(r.club_id))
  const visibleTrainingIds = new Set(visibleTrainings.map((r) => r.id))
  const membersByGroup = new Map<string, string[]>()
  for (const m of memberGroupMembersR.results) {
    membersByGroup.set(m.group_id, [...(membersByGroup.get(m.group_id) ?? []), m.user_id])
  }
  const memberGroups = memberGroupsR.results.filter((r) => canSeeGroupsOf(r.club_id)).map((r) => ({
    id: r.id, clubId: r.club_id, displayName: r.display_name,
    memberIds: membersByGroup.get(r.id) ?? [],
  }))
  // Scoped like the groups they point at (#604).
  const competitionGroups = competitionGroupsR.results
    .filter((r) => canSeeGroupsOf(r.club_id))
    .map((r) => ({ clubId: r.club_id, competitionId: r.competition_id, groupId: r.group_id }))

  // Annotated with the shared contract (#285) so a field renamed or dropped
  // here fails the build instead of reaching the client as undefined.
  const payload: DataState = {
    ...(reads.partial ? { isPartial: true } : {}),
    organizations: organizationsR.results.map((r) => ({
      id: r.id, type: r.type, identifier: r.identifier, name: r.name, federationId: r.federation_id,
    })),
    federations: federationsR.results.map((r) => ({
      id: r.id, displayName: r.display_name, shortName: r.short_name,
      isImported: bool(r.is_imported), sortOrder: r.sort_order,
    })),
    seasons: seasonsR.results.map(r => ({
      id: r.id, displayName: r.display_name, status: r.status,
    })),
    phases: phasesR.results.map(r => ({
      id: r.id, seasonId: r.season_id, name: r.name, displayName: r.display_name,
      federationId: r.federation_id ?? 'fftt',
      // There used to be a fallback here reading the pre-0012 is_active /
      // is_archived columns, on the grounds that PR previews shared the
      // production D1 and never ran migrations. Both halves are now false:
      // #296 gave previews their own migrated database, and 0012 dropped
      // those columns everywhere, so the fallback could only ever have
      // returned 'upcoming'. Typing the row (#285) is what surfaced it.
      status: r.status,
    })),
    divisions: divisionsR.results.map(r => ({
      id: r.id, phaseId: r.phase_id, displayName: r.display_name,
      rank: r.rank, playersPerGame: r.players_per_game,
      isArchived: bool(r.is_archived),
      ...(r.identifier ? { identifier: r.identifier } : {}),
      ...(r.parent_id ? { parentId: r.parent_id } : {}),
      ...(r.competition_id ? { competitionId: r.competition_id } : {}),
      // Explicit null check: jsonParseCategories(null) is [], which would turn
      // "inherit the competition" into "admit everyone" (#482).
      ...(r.categories !== null ? { categories: jsonParseCategories(r.categories) } : {}),
      ...(r.second_phase === 'return_leg' || r.second_phase === 'new_groups' ? { secondPhase: r.second_phase } : {}),
      ...(r.organization_id ? { organizationId: r.organization_id } : {}),
      ...(r.sector ? { sector: r.sector } : {}),
      ...(r.score_total ? { scoreTotal: r.score_total } : {}),
    })),
    // Pre-sorted by sort_order in the query above (#482).
    competitions: competitionsR.results.map(r => ({
      id: r.id, displayName: r.display_name, federationId: r.federation_id,
      categories: jsonParseCategories(r.categories),
      sortOrder: r.sort_order, isArchived: bool(r.is_archived),
      ...(r.fftt_contest_identifier ? { ffttContestIdentifier: r.fftt_contest_identifier } : {}),
      ...(r.fftt_contest_name ? { ffttContestName: r.fftt_contest_name } : {}),
    })),
    competitionGroups,
    clubs: clubsR.results.map(r => ({
      id: r.id, affiliationNumber: r.affiliation_number ?? '', displayName: r.display_name,
      isArchived: bool(r.is_archived),
      addresses: addrByClub.get(r.id) ?? [],
      // The club's own way to reach its members, like its groups (#870).
      channels: canSeeGroupsOf(r.id) ? channelsByClub.get(r.id) ?? [] : [],
      affiliations: affiliationsByClub.get(r.id) ?? [],
      ...(logoUpdatedAt.has(r.id)
        ? { logoUpdatedAt: logoUpdatedAt.get(r.id) }
        : {}),
    })),
    groups: groupsR.results.map(r => ({
      id: r.id, divisionId: r.division_id, number: r.number, teamIds: jsonParseIds(r.team_ids),
      isArchived: bool(r.is_archived),
      ...(r.group_id ? { groupId: r.group_id } : {}),
      ...(r.note ? { note: r.note } : {}),
    })),
    // Players are the projection of users where is_player = 1.
    players: usersR.results.filter(r => bool(r.is_player)).map(r => ({
      id: r.id, firstName: r.first_name ?? '', lastName: r.last_name ?? '',
      licenseNumber: r.license_number ?? '',
      licences: licencesByUser.get(r.id) ?? [],
      // Always a string on a player: another club's reads as blank (#870).
      phone: '',
      ...(r.person_id ? { personId: r.person_id } : {}),
      ...(canSeePersonal(r) ? {
        phone: r.phone,
        ...(r.email ? { email: r.email } : {}),
        ...(r.birth_date ? { birthDate: r.birth_date } : {}),
        ...(r.birth_place ? { birthPlace: r.birth_place } : {}),
      } : {}),
      status: r.status, clubId: r.club_id ?? '',
      ...lastSeenField(r, canSeeLastSeen),
      ...(avatarUpdatedAt.has(r.id as string)
        ? { avatarUpdatedAt: avatarUpdatedAt.get(r.id as string) }
        : {}),
    })),
    teams: teamsR.results.map(r => ({
      id: r.id, clubId: r.club_id, phaseId: r.phase_id, number: r.number,
      divisionId: divisionByGroup.get(r.group_id as string) ?? '',
      groupId: r.group_id, gameLocationId: r.game_location_id,
      defaultDay: r.default_day, defaultTime: r.default_time, captainId: r.captain_id,
      isArchived: bool(r.is_archived),
      ...(r.team_id ? { teamId: r.team_id } : {}),
      playerIds: jsonParseIds(r.player_ids),
      ...(r.color ? { color: r.color } : {}),
      ...(r.whatsapp_link && canSeeGroupsOf(r.club_id) ? { whatsappLink: r.whatsapp_link } : {}),
    })),
    // (phase_id, player_id) is the primary key (#384) — no surrogate id.
    playerPhasePoints: phasePointsR.results.map(r => ({
      phaseId: r.phase_id, playerId: r.player_id, points: r.points,
    })),
    // Likewise (season_id, player_id) for the category (#482): a licence is
    // issued for a season, so that is the grain it is stated at.
    playerSeasonCategories: seasonCategoriesR.results.map(r => ({
      seasonId: r.season_id, playerId: r.player_id, category: r.category,
    })),
    // A row is the whole content: the FFTT listed this licence (#488).
    playerSeasonLicences: seasonLicencesR.results.map(r => ({
      seasonId: r.season_id, playerId: r.player_id,
    })),
    memberGroups,
    // A club that came in by an invitation (#852), to its own administrators.
    clubFirstSteps: firstStepsR.results
      .filter((r) => administers(managingViewer(c), r.club_id))
      .map((r) => ({
        clubId: r.club_id, checked: !!r.checked_at, shared: !!r.shared_at, done: !!r.done_at,
        ...(r.done_federations ? { doneFederations: jsonParseIds(r.done_federations) } : {}),
      })),
    trainings: visibleTrainings.map(trainingFromRow),
    trainingSessions: trainingSessionsR.results
      .filter((r) => visibleTrainingIds.has(r.training_id))
      .map((r) => ({
        trainingId: r.training_id, date: r.date, cancelled: bool(r.cancelled),
        ...(r.note ? { note: r.note } : {}),
      })),
    trainingAvailabilities: trainingAvailsR.results
      .filter((r) => visibleTrainingIds.has(r.training_id))
      .map((r) => ({ trainingId: r.training_id, date: r.date, playerId: r.player_id, status: r.status })),
    matchDays: matchDaysR.results.map(r => ({
      id: r.id, groupId: r.group_id, number: r.number, date: r.date,
    })),
    games: gamesR.results.map(r => ({
      id: r.id, matchDayId: r.match_day_id, homeTeamId: r.home_team_id,
      awayTeamId: r.away_team_id, ...(r.time ? { time: r.time } : {}),
      // #292: this was missing. Games have owned their date since #271, but
      // the payload never carried it, so every client-side game.date was
      // undefined and the UI silently fell back to match_days.date — the MIN
      // across the journée. A Sunday fixture in a mostly-Saturday round showed
      // the Saturday.
      ...(r.date ? { date: r.date } : {}),
      ...(r.game_id ? { gameId: r.game_id } : {}),
      ...(r.source ? { source: r.source } : {}),
      // #793: both or neither, as the route writes them.
      ...(r.home_score != null && r.away_score != null
        ? {
            homeScore: r.home_score, awayScore: r.away_score,
            ...faultFields(r),
            ...(r.score_imported ? { scoreImported: true } : {}),
          } : {}),
    })),
    // (game_id, player_id) is the primary key since 0033 (#282) — no surrogate id.
    gameAvailabilities: availsR.results.map(r => ({
      gameId: r.game_id, playerId: r.player_id, status: r.status,
      ...(r.overridden_by ? { overriddenBy: r.overridden_by } : {}),
    })),
    gameSelections: selectionsR.results.map(r => ({
      gameId: r.game_id, teamId: r.team_id, playerIds: jsonParseIds(r.player_ids),
      ...(r.imported ? { imported: true } : {}),
      ...(isSheetSide(r.sheet_side) ? { sheetSide: r.sheet_side } : {}),
    })),
    users: usersR.results.map(r => ({
      id: r.id, role: r.role, isPlayer: bool(r.is_player),
      ...(r.first_name ? { firstName: r.first_name } : {}),
      ...(r.last_name ? { lastName: r.last_name } : {}),
      ...(r.license_number ? { licenseNumber: r.license_number } : {}),
      ...(licencesByUser.has(r.id) ? { licences: licencesByUser.get(r.id) } : {}),
      ...(r.person_id ? { personId: r.person_id } : {}),
      ...(canSeePersonal(r) ? {
        ...(r.email ? { email: r.email } : {}),
        ...(r.phone ? { phone: r.phone } : {}),
        ...(r.birth_date ? { birthDate: r.birth_date } : {}),
        ...(r.birth_place ? { birthPlace: r.birth_place } : {}),
      } : {}),
      ...(r.status ? { status: r.status } : {}),
      ...(r.club_id ? { clubId: r.club_id } : {}),
      ...adminScopeField(r),
      ...lastSeenField(r, canSeeLastSeen),
      // Every member, players or not (#741): a general admin's profile shows
      // the person's photo in the header too.
      ...(avatarUpdatedAt.has(r.id as string)
        ? { avatarUpdatedAt: avatarUpdatedAt.get(r.id as string) }
        : {}),
    })),
  }
  return c.json(payload)
})

// --- Seasons ---
const SEASON_STATUSES = ['active', 'upcoming', 'archived']

// Demotion is chronology-aware (#227): what stops being active is archived
// when it is older than what becomes active, but goes back to 'upcoming' when
// it is newer (rolling back to an older phase/season). One active season for
// every federation, one active phase in each (#645): the AGR's phase 2 may
// start on another date than the FFTT's, so activating one federation's phase
// never touches the other's — but every active phase sits in the active
// season. The same rule as src/lib/seasonActivation.ts, which the web applies
// optimistically.

/** Active phases of one federation. */
const ACTIVE_PHASES_OF_FEDERATION = `
  SELECT p.id, p.season_id, p.name FROM phases p
   WHERE p.status = 'active' AND COALESCE(p.federation_id, 'fftt') = ?`

async function demoteActivePhases(db: Env['Bindings']['DB'], exceptId: string, newKey: number, federationId: string) {
  const actives = await db.prepare(`${ACTIVE_PHASES_OF_FEDERATION} AND p.id != ?`).bind(federationId, exceptId).all()
  for (const r of actives.results) {
    const demoted = phaseOrderKey(r.season_id as string, r.name as string) < newKey ? 'archived' : 'upcoming'
    await db.prepare('UPDATE phases SET status = ? WHERE id = ?').bind(demoted, r.id).run()
  }
}

async function demoteActiveSeasons(db: Env['Bindings']['DB'], newSeasonId: string) {
  const actives = await db.prepare(
    "SELECT id FROM seasons WHERE status = 'active' AND id != ?",
  ).bind(newSeasonId).all()
  for (const r of actives.results) {
    const demoted = seasonNumber(r.id as string) < seasonNumber(newSeasonId) ? 'archived' : 'upcoming'
    await db.prepare('UPDATE seasons SET status = ? WHERE id = ?').bind(demoted, r.id).run()
  }
}

// Mirror of the phase→season cascade (#227): once a season is active, each
// federation's active phase is kept when it already belongs to it, otherwise
// switched to that federation's most recent non-archived phase in the season
// (Phase 2 over Phase 1) — or none when it has no phase there yet.
async function alignActivePhasesToSeason(db: Env['Bindings']['DB'], seasonId: string) {
  const feds = await db.prepare("SELECT DISTINCT COALESCE(federation_id, 'fftt') AS id FROM phases").all<{ id: string }>()
  for (const { id: federationId } of feds.results) {
    const active = await db.prepare(ACTIVE_PHASES_OF_FEDERATION).bind(federationId).all()
    const coherent = active.results.length > 0 && active.results.every(r => r.season_id === seasonId)
    if (coherent) continue
    const latest = await db.prepare(
      `SELECT id, name FROM phases WHERE season_id = ? AND COALESCE(federation_id, 'fftt') = ?
          AND status != 'archived' ORDER BY name DESC LIMIT 1`,
    ).bind(seasonId, federationId).first()
    // No phase to activate → compare against the season alone (phase 0).
    await demoteActivePhases(db, (latest?.id as string) ?? '', phaseOrderKey(seasonId, (latest?.name as string) ?? ''), federationId)
    if (latest) await db.prepare("UPDATE phases SET status = 'active' WHERE id = ?").bind(latest.id).run()
  }
}

// The FFTT GraphQL API and the dafunker proxy both occasionally hiccup on a
// single request (observed in production: a teams import failing with a 502
// right after an identical one had succeeded, more than once even with a
// single retry). A few attempts with growing backoff absorb that without
// masking a genuinely-down upstream; a per-attempt timeout keeps one slow
// request from eating the whole budget.
const RETRY_DELAYS_MS = [300, 700, 1500]
const FETCH_TIMEOUT_MS = 8000

async function fetchWithRetry(url: string, init?: RequestInit): Promise<Response | null> {
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt - 1]))
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      const res = await fetch(url, { ...init, signal: controller.signal })
      if (res.ok) return res
    } catch {
      // fall through to retry
    } finally {
      clearTimeout(timeout)
    }
  }
  return null
}

// FFTT's public smartping endpoints (#853) — GraphQL answers 401 since FFTT
// closed it. One GET, its JSON body and the season it was served for (every
// answer carries `Current-Season`); null when unreachable or not JSON.
async function fetchSmartping(url: string): Promise<{ body: unknown; season: string | null } | null> {
  const res = await fetchWithRetry(url, { headers: { Accept: 'application/json' } })
  if (!res) return null
  try {
    return { body: await res.json(), season: res.headers.get(CURRENT_SEASON_HEADER) }
  } catch {
    return null
  }
}

// The FFTT current season (#217): the header of the smallest listing there is.
async function fetchFfttCurrentSeason(): Promise<{ id: string; displayName: string } | null> {
  const r = await fetchSmartping(smartpingContestsUrl(1))
  return seasonFromCurrentSeasonHeader(r?.season)
}

// GET /seasons/fftt-current — the FFTT current season + whether it exists
// locally and with which status (an existing-but-archived season should be
// offered for activation, not silently ignored — #223).
app.get('/seasons/fftt-current', async (c) => {
  const fftt = await fetchFfttCurrentSeason()
  if (!fftt) return c.json({ error: 'fftt_unavailable' }, 502)
  const existing = await c.env.DB.prepare('SELECT status FROM seasons WHERE id = ?').bind(fftt.id).first()
  return c.json({ ...fftt, exists: !!existing, ...(existing ? { status: existing.status } : {}) })
})

// POST /seasons/import-current — import the FFTT current season, make it
// active, and archive the previously active season(s).
app.post('/seasons/import-current', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const fftt = await fetchFfttCurrentSeason()
  if (!fftt) return c.json({ error: 'fftt_unavailable' }, 502)
  const existing = await db.prepare('SELECT id FROM seasons WHERE id = ?').bind(fftt.id).first()
  if (existing) return c.json({ error: 'already_exists' }, 409)
  // The season is every federation's (#645): whichever was active steps down.
  const activeR = await db.prepare("SELECT id FROM seasons WHERE status = 'active'").all()
  await demoteActiveSeasons(db, fftt.id)
  await db.prepare("INSERT INTO seasons (id, display_name, status) VALUES (?, ?, 'active')")
    .bind(fftt.id, fftt.displayName).run()
  await alignActivePhasesToSeason(db, fftt.id)
  return c.json({
    season: { id: fftt.id, displayName: fftt.displayName, status: 'active' },
    archivedSeasonIds: activeR.results.map(r => r.id as string),
  })
})

app.post('/seasons', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const d = await c.req.json()
  // The id is always derived from the name (FFTT convention), never trusted
  // from the client — this is what prevents garbage seasons.
  const displayName = typeof d.displayName === 'string' ? d.displayName.trim() : ''
  // One season for every federation (#645): its phases say whose they are.
  const id = seasonIdFromName(displayName)
  if (!id) return c.json({ error: 'invalid_name' }, 400)
  const existing = await c.env.DB.prepare('SELECT id FROM seasons WHERE id = ?').bind(id).first()
  if (existing) return c.json({ error: 'already_exists' }, 409)
  const status = SEASON_STATUSES.includes(d.status) ? d.status : 'upcoming'
  if (status === 'active') await demoteActiveSeasons(c.env.DB, id)
  await c.env.DB.prepare('INSERT INTO seasons (id, display_name, status) VALUES (?, ?, ?)')
    .bind(id, displayName, status).run()
  if (status === 'active') await alignActivePhasesToSeason(c.env.DB, id)
  return c.json({ id, displayName, status })
})

app.patch('/seasons/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  const p = await c.req.json()
  const s: string[] = [], v: unknown[] = []
  if ('displayName' in p) {
    // Renaming keeps the id (fixed at creation) but must stay a valid season name.
    const displayName = typeof p.displayName === 'string' ? p.displayName.trim() : ''
    if (!seasonIdFromName(displayName)) return c.json({ error: 'invalid_name' }, 400)
    s.push('display_name = ?'); v.push(displayName)
  }
  if ('status' in p) {
    if (!SEASON_STATUSES.includes(p.status)) return c.json({ error: 'invalid_status' }, 400)
    s.push('status = ?'); v.push(p.status)
  }
  if (s.length) {
    // Single-active invariant: activating a season demotes the previous one
    // (archived when older, back to 'upcoming' when newer).
    if (p.status === 'active') await demoteActiveSeasons(c.env.DB, id)
    v.push(id)
    await c.env.DB.prepare(`UPDATE seasons SET ${s.join(', ')} WHERE id = ?`).bind(...v).run()
    // Season→phase cascade (#227), symmetric with the phase→season one.
    if (p.status === 'active') await alignActivePhasesToSeason(c.env.DB, id)
  }
  return c.json({ ok: true })
})

// --- FFTT divisions import (#219) ---

// GET /fftt/organizations — locally cached FFTT organizations (never hits FFTT).
app.get('/fftt/organizations', async (c) => {
  const r = await c.env.DB.prepare("SELECT id, type, identifier, name FROM organizations WHERE federation_id = 'fftt' ORDER BY type, name").all()
  return c.json({ organizations: r.results })
})

// POST /fftt/organizations/refresh — re-fetch the list from FFTT and replace the cache.
app.post('/fftt/organizations/refresh', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  // The public listing (#853): `/api/organizations/all` answers 401 since FFTT
  // closed its API, and this one carries no `@type` — it is read on the
  // identifier (`parseSmartpingOrganizations`).
  const listing = await fetchSmartping(SMARTPING_ORGANIZATIONS_URL)
  const members = listing ? parseSmartpingOrganizations(listing.body) : null
  if (!members?.length) return c.json({ error: 'fftt_unavailable' }, 502)
  const db = c.env.DB
  const now = new Date().toISOString()
  const stmts = [
    // The FFTT's list only: the AGR's organisations are not FFTT data (#692).
    db.prepare("DELETE FROM organizations WHERE federation_id = 'fftt'"),
    ...members.map((m) =>
      db.prepare('INSERT INTO organizations (id, type, identifier, name, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(m.id, m.type, m.identifier, m.name, now),
    ),
  ]
  // Chunked: D1 batches are capped well below the ~130 rows FFTT returns.
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50))
  const r = await db.prepare("SELECT id, type, identifier, name FROM organizations WHERE federation_id = 'fftt' ORDER BY type, name").all()
  return c.json({ organizations: r.results })
})

/** An FFTT contest — one championship — as the imports read it (#482, #853). */
interface FfttContest {
  /** FFTT's id: the same in every organisation, fresh every season. */
  id: string
  /** FFTT's name, trimmed — the only thing that carries over to next season. */
  name: string
}

/**
 * Every team championship FFTT runs for an organisation — its competitions.
 *
 * Smartping only serves the current season (#853), so asking for another one
 * answers with nothing to import rather than with this season's list under
 * the wrong number. Null when FFTT is unreachable.
 */
async function fetchFfttContests(
  organizationId: number,
  seasonId: number,
): Promise<FfttContest[] | null> {
  const r = await fetchSmartping(smartpingContestsUrl(organizationId))
  const contests = r ? parseSmartpingContests(r.body) : null
  if (!r || !contests) return null
  return r.season === String(seasonId) ? contests : []
}

/**
 * The contest a request means, out of everything FFTT runs for that scope:
 * by its id when the caller names one, else the men's team championship by
 * name — what an older client, which sends an identifier or nothing, always
 * got. Picked in JavaScript, so nothing from a request reaches FFTT but digits.
 */
async function resolveFfttContest(
  organizationId: number,
  seasonId: number,
  want: { contestId?: string },
): Promise<{ contests: FfttContest[]; contest: FfttContest | null } | null> {
  const contests = await fetchFfttContests(organizationId, seasonId)
  if (!contests) return null
  const contest = want.contestId
    ? contests.find((c) => c.id === want.contestId) ?? null
    : contests.find((c) => c.name === FFTT_CHAMPIONSHIP_CONTEST_NAME) ?? null
  return { contests, contest }
}

// The divisions of one contest and one phase, top of the ladder first. Smartping
// lists both phases together and publishes no parent (#853): the phase is read
// on each name's "(Phase N)" marker and the order on the name itself
// (`orderDivisionsByLevel`). Null when FFTT is unreachable.
async function fetchFfttDivisions(
  organizationId: number,
  phase: number,
  contest: FfttContest,
): Promise<{ divisions: FfttDivision[] } | null> {
  const r = await fetchSmartping(smartpingDivisionsUrl(organizationId, contest.id))
  const divisions = r ? parseSmartpingDivisions(r.body, phase) : null
  return divisions ? { divisions: orderDivisionsByLevel(divisions) } : null
}

/**
 * The competition row an FFTT contest belongs to, if we hold one (#853).
 *
 *   1. The contest's id for that season, recorded at a previous import
 *      (competition_fftt_contests): exact, and it holds through a rename
 *      FFTT makes mid-season.
 *   2. Otherwise FFTT's name (`fftt_contest_name`) — the only thing that
 *      carries over to a new season, the id being fresh every August. Only
 *      when exactly one competition carries it, and only one that has no id
 *      for this season yet: a row already tied to another contest this season
 *      is that contest's.
 *   3. Otherwise none: a new competition — or, when FFTT has renamed it over
 *      the summer, one an admin re-attaches by choosing it at import
 *      (`competitionForContest`'s `adoptId`).
 *
 * The identifier ("1") GraphQL gave until December 2026 is not published any
 * more; see migration 0080.
 */
async function findCompetitionForContest(
  db: Env['Bindings']['DB'],
  contest: FfttContest,
  seasonId: string,
): Promise<{ id: string; recorded: boolean } | null> {
  const byId = await db
    .prepare('SELECT competition_id FROM competition_fftt_contests WHERE season_id = ? AND contest_id = ?')
    .bind(seasonId, contest.id)
    .first<{ competition_id: string }>()
  if (byId) return { id: byId.competition_id, recorded: true }
  const byName = await db
    .prepare(
      `SELECT id FROM competitions c WHERE c.fftt_contest_name = ?
         AND NOT EXISTS (SELECT 1 FROM competition_fftt_contests x WHERE x.competition_id = c.id AND x.season_id = ?)`,
    )
    .bind(contest.name, seasonId)
    .all<{ id: string }>()
  return byName.results.length === 1 ? { id: byName.results[0].id, recorded: false } : null
}

/**
 * The competition an FFTT contest is, created the first time one is seen, and
 * its id for this season recorded either way — what the next import of the
 * season matches on.
 *
 * Created with NO categories, which admits every one of them. An import must
 * never start restricting who may be fielded — narrowing the competition is a
 * general admin's move, on /competitions, and until they make it this row only
 * records what the divisions belong to.
 *
 * The display name is the general admin's; `fftt_contest_name` is FFTT's and is
 * never touched by a rename on screen, which is what lets the two live side by
 * side. It follows FFTT: re-attaching a renamed contest (`adoptId`) stores the
 * new name, so next season finds it again.
 */
async function competitionForContest(
  db: Env['Bindings']['DB'],
  contest: FfttContest,
  seasonId: string,
  opts: {
    /** The name a general admin chose at import; FFTT's is the fallback. */
    displayName?: string
    /** An existing competition the admin says this contest is (a renamed one). */
    adoptId?: string
  } = {},
): Promise<string> {
  const found = await findCompetitionForContest(db, contest, seasonId)
  let id = found?.id
  if (!id && opts.adoptId) {
    const adoptable = await db
      .prepare(
        `SELECT id FROM competitions c WHERE c.id = ? AND COALESCE(c.federation_id, 'fftt') = 'fftt'
           AND NOT EXISTS (SELECT 1 FROM competition_fftt_contests x WHERE x.competition_id = c.id AND x.season_id = ?)`,
      )
      .bind(opts.adoptId, seasonId)
      .first<{ id: string }>()
    if (adoptable) {
      id = adoptable.id
      await db.prepare('UPDATE competitions SET fftt_contest_name = ? WHERE id = ?').bind(contest.name, id).run()
    }
  }
  if (!id) {
    id = newId('comp')
    const nextOrder = await db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM competitions')
      .first<{ next: number }>()
    await db.prepare(
      // An FFTT contest is the FFTT's, by definition (#643).
      `INSERT INTO competitions (id, display_name, categories, sort_order, is_archived, fftt_contest_name, federation_id)
       VALUES (?, ?, '[]', ?, 0, ?, 'fftt')`,
    ).bind(id, opts.displayName ?? contest.name, nextOrder?.next ?? 1, contest.name).run()
  }
  if (!found?.recorded) {
    await db.prepare('INSERT OR IGNORE INTO competition_fftt_contests (competition_id, season_id, contest_id) VALUES (?, ?, ?)')
      .bind(id, seasonId, contest.id).run()
  }
  return id
}

/**
 * The FFTT competitions a contest of this season could be, when it matches
 * none (#853): those with no contest recorded for the season yet. FFTT renames
 * a championship now and then ("…BEAUVAIS 2425"), and without the identifier
 * only the admin can tell a rename from a new one.
 */
async function adoptableCompetitions(db: Env['Bindings']['DB'], seasonId: string) {
  const r = await db
    .prepare(
      `SELECT id, display_name FROM competitions c
        WHERE COALESCE(c.federation_id, 'fftt') = 'fftt' AND c.is_archived = 0 AND c.fftt_contest_name IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM competition_fftt_contests x WHERE x.competition_id = c.id AND x.season_id = ?)
        ORDER BY c.sort_order, c.display_name`,
    )
    .bind(seasonId)
    .all<{ id: string; display_name: string }>()
  return r.results.map((x) => ({ id: x.id, displayName: x.display_name }))
}


/** The (organisation, season) an FFTT read is scoped to — two numbers, checked as such. */
const orgSeasonParams = (organizationId: unknown, seasonId: unknown) => {
  const org = Number(organizationId), season = Number(seasonId)
  if (!Number.isInteger(org) || org <= 0 || !Number.isInteger(season) || season <= 0) return null
  return { org, season }
}

const importParams = (
  organizationId: unknown, seasonId: unknown, phase: unknown, contestId: unknown,
) => {
  const scope = orgSeasonParams(organizationId, seasonId)
  const ph = Number(phase)
  if (!scope || !FFTT_PHASES.some((p) => Number(p.id) === ph)) return null
  // The contest is named by its FFTT id, which is exact. An older client sends
  // an identifier instead, or nothing at all — and nothing meant the men's team
  // championship, the only contest this import could read before #482.
  const wantId = typeof contestId === 'string' && /^\d{1,10}$/.test(contestId) ? contestId : undefined
  return { ...scope, ph, want: wantId ? { contestId: wantId } : {} }
}

/** An admin's choice of competition to re-attach a contest to, when it is an id at all. */
const adoptIdOf = (v: unknown): string | undefined =>
  typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : undefined

// Existing divisions of a phase, for skip-matching by FFTT id or name.
async function phaseDivisions(db: Env['Bindings']['DB'], phaseId: string) {
  const r = await db.prepare('SELECT id, display_name, rank, competition_id FROM divisions WHERE phase_id = ?')
    .bind(phaseId).all()
  // Which of them are filed under no competition yet (#482): a re-import fills
  // those in, and the preview has to be able to say so — otherwise an import
  // where every division already exists looks like it would do nothing at all.
  const unfiled = new Set(
    r.results.filter((x) => !x.competition_id)
      .flatMap((x) => [x.id as string, (x.display_name as string).toLowerCase()]),
  )
  return {
    ids: new Set(r.results.map((x) => x.id as string)),
    names: new Set(r.results.map((x) => (x.display_name as string).toLowerCase())),
    unfiled,
    maxRank: r.results.reduce((m, x) => Math.max(m, x.rank as number), 0),
  }
}

// GET /fftt/divisions-preview — ordered division list for (organization, season, phase),
// flagging the ones that already exist locally.
app.get('/fftt/divisions-preview', async (c) => {
  const p = importParams(
    c.req.query('organizationId'), c.req.query('seasonId'), c.req.query('phase'),
    c.req.query('contestId'),
  )
  if (!p) return c.json({ error: 'invalid_params' }, 400)
  const resolved = await resolveFfttContest(p.org, p.season, p.want)
  if (!resolved) return c.json({ error: 'fftt_unavailable' }, 502)
  if (!resolved.contest) return c.json({ error: 'no_contest' }, 404)
  const result = await fetchFfttDivisions(p.org, p.ph, resolved.contest)
  if (!result) return c.json({ error: 'fftt_unavailable' }, 502)
  // The FFTT's phase: the AGR plays a « Phase 1 » in the same, shared season (#645).
  const phaseRow = await c.env.DB.prepare("SELECT id FROM phases WHERE season_id = ? AND name = ? AND COALESCE(federation_id, 'fftt') = 'fftt'")
    .bind(String(p.season), `Phase ${p.ph}`).first()
  const existing = phaseRow
    ? await phaseDivisions(c.env.DB, phaseRow.id as string)
    : { ids: new Set<string>(), names: new Set<string>(), unfiled: new Set<string>(), maxRank: 0 }
  // Which competition the import would file these under — looked up, never
  // created: a preview writes nothing (#482).
  const found = await findCompetitionForContest(c.env.DB, resolved.contest, String(p.season))
  const competitionRow = found
    ? await c.env.DB.prepare('SELECT id, display_name FROM competitions WHERE id = ?')
      .bind(found.id).first<{ id: string; display_name: string }>()
    : null
  const divisions = result.divisions.map((d, i) => {
    const displayName = divisionDisplayName(d.name)
    const exists = existing.ids.has(d.id) || existing.names.has(displayName.toLowerCase())
    return {
      id: d.id, name: displayName, rank: i + 1,
      playersPerGame: playersPerGameFor(d.identifier || displayName),
      exists,
      // Present, but filed under nothing: importing would attach it (#482).
      attachable: exists && (existing.unfiled.has(d.id) || existing.unfiled.has(displayName.toLowerCase())),
    }
  })
  return c.json({
    contest: resolved.contest,
    competition: competitionRow
      ? { id: competitionRow.id, displayName: competitionRow.display_name, exists: true }
      : { displayName: resolved.contest.name, exists: false },
    // A contest we cannot place may be one FFTT renamed (#853): what it could be.
    ...(competitionRow ? {} : { adoptable: await adoptableCompetitions(c.env.DB, String(p.season)) }),
    phaseExists: !!phaseRow,
    divisions,
  })
})

// --- FFTT competitions import (#482) ---
//
// A competition is FFTT data, like clubs, divisions and teams are: the
// contests listing the divisions import reads names every championship an
// organisation runs this season. Typing one
// in by hand to mirror a row the federation already publishes is the
// duplication the rest of this app exists to avoid — so the import is the
// primary way in, and /competitions' manual add is the fallback for what FFTT
// does not run.

/** GET /fftt/competitions-preview — the contests of an (organisation, season). */
app.get('/fftt/competitions-preview', async (c) => {
  const p = orgSeasonParams(c.req.query('organizationId'), c.req.query('seasonId'))
  if (!p) return c.json({ error: 'invalid_params' }, 400)
  const contests = await fetchFfttContests(p.org, p.season)
  if (!contests) return c.json({ error: 'fftt_unavailable' }, 502)

  const season = String(p.season)
  const competitions = []
  for (const contest of contests) {
    const found = await findCompetitionForContest(c.env.DB, contest, season)
    const local = found
      ? await c.env.DB.prepare('SELECT display_name FROM competitions WHERE id = ?')
        .bind(found.id).first<{ display_name: string }>()
      : null
    competitions.push({
      // The FFTT id: exact for this season, and how a later request names it.
      id: contest.id,
      name: contest.name,
      // Held already — the import will skip it, and the name we show is ours
      // rather than FFTT's, since a general admin may have renamed it.
      exists: !!found,
      ...(local ? { localName: local.display_name } : {}),
    })
  }
  return c.json({
    competitions,
    // What a contest we cannot place could be, if FFTT renamed it (#853).
    adoptable: await adoptableCompetitions(c.env.DB, season),
  })
})

/** A display name the caller chose, or nothing when it is blank or absurd. */
const chosenName = (v: unknown): string | undefined => {
  const name = typeof v === 'string' ? v.trim() : ''
  return name && name.length <= 120 ? name : undefined
}

/**
 * POST /competitions/import — create the competitions the caller ticked.
 *
 * Re-fetches from FFTT rather than trusting the posted list, the same rule the
 * divisions import follows: the client says *which* contests it wants, and an
 * id FFTT does not run this season is ignored. The NAME is the caller's to choose,
 * though — FFTT's are export labels ("FED_Championnat de France par Equipes
 * Masculin"), and renaming one on /competitions the moment after importing it
 * is a step worth saving. Blank falls back to FFTT's.
 *
 * Each lands with no categories, so importing a competition restricts nobody
 * until a general admin narrows it.
 */
app.post('/competitions/import', async (c) => {
  if (!isGeneralAdmin(c)) return c.json({ error: 'not_allowed' }, 403)
  const b = await c.req.json<{ organizationId?: unknown; seasonId?: unknown; selections?: unknown }>()
  const p = orgSeasonParams(b.organizationId, b.seasonId)
  // Selected by FFTT id, exact for the season. `adoptId` says the contest is
  // a competition we hold under an older FFTT name (#853).
  const selections = (Array.isArray(b.selections) ? b.selections : [])
    .flatMap((raw) => {
      const sel = raw as { contestId?: unknown; name?: unknown; adoptId?: unknown }
      return typeof sel?.contestId === 'string' && /^\d{1,10}$/.test(sel.contestId)
        ? [{ contestId: sel.contestId, name: chosenName(sel.name), adoptId: adoptIdOf(sel.adoptId) }]
        : []
    })
  if (!p || selections.length === 0) return c.json({ error: 'invalid_params' }, 400)

  const contests = await fetchFfttContests(p.org, p.season)
  if (!contests) return c.json({ error: 'fftt_unavailable' }, 502)

  const asked = new Map(selections.map((sel) => [sel.contestId, sel]))
  const season = String(p.season)
  const created: Competition[] = []
  const skipped: Array<{ name: string }> = []
  const adopted: Array<{ id: string; name: string }> = []
  for (const contest of contests) {
    const sel = asked.get(contest.id)
    if (!sel) continue
    // Asked before creating, and through the same resolver the import uses.
    // Creating runs either way: on a held row it only records this season's
    // id, and never touches the display name.
    const before = await findCompetitionForContest(c.env.DB, contest, season)
    const id = await competitionForContest(c.env.DB, contest, season, { displayName: sel.name, adoptId: sel.adoptId })
    if (before) {
      skipped.push({ name: contest.name })
      continue
    }
    if (id === sel.adoptId) {
      adopted.push({ id, name: contest.name })
      continue
    }
    const row = await c.env.DB
      .prepare('SELECT * FROM competitions WHERE id = ?').bind(id).first<CompetitionRow>()
    if (row) {
      created.push({
        id: row.id, displayName: row.display_name,
        categories: jsonParseCategories(row.categories),
        sortOrder: row.sort_order, isArchived: bool(row.is_archived),
        ...(row.fftt_contest_identifier ? { ffttContestIdentifier: row.fftt_contest_identifier } : {}),
        ...(row.fftt_contest_name ? { ffttContestName: row.fftt_contest_name } : {}),
      })
    }
  }
  return c.json({ created, skipped, adopted })
})

type ImportedPhase = { id: string; seasonId: unknown; name: unknown; displayName: unknown; status: unknown }
type ImportedDivision = {
  id: string; phaseId: string; displayName: string; rank: number; playersPerGame: number; isArchived: boolean
  /** FFTT identifier, e.g. "GE3P1" (#275) — persisted so playersPerGameFor() can be re-derived. Absent for divisions created from a payload that has none. */
  identifier?: string
  /** FFTT id of the parent division (#236); the local match may not exist yet — see importDivisions. */
  parentId?: string
  /** The competition this division was filed under (#482). */
  competitionId?: string
  /** The FFTT organisation it was imported for (#692). */
  organizationId?: string
}

// Core of the divisions import: re-fetches from FFTT (never trusts a client
// list), creates the phase if missing (inactive), inserts the divisions not
// already present, ranked after any existing ones. Shared by
// POST /divisions/import and the teams import (#229), which auto-imports the
// divisions of a phase when a team's division is unknown locally.
async function importDivisions(
  db: Env['Bindings']['DB'],
  p: {
    org: number; season: number; ph: number
    want: { contestId?: string }
    /** A competition the admin says this contest is, FFTT having renamed it (#853). */
    adoptCompetitionId?: string
    /**
     * FFTT ids of the divisions to act on. Undefined imports every one FFTT
     * lists, which is what an older client sends and what the import always
     * did; an empty list is a caller who ticked nothing, and does nothing.
     */
    only?: Set<string>
  },
): Promise<
  | { phase: ImportedPhase; createdPhase: boolean; created: ImportedDivision[]; skipped: Array<{ id: string; name: string }> }
  | 'season_not_found' | 'fftt_unavailable' | 'no_divisions'
> {
  const season = await db.prepare('SELECT id, display_name FROM seasons WHERE id = ?').bind(String(p.season)).first()
  if (!season) return 'season_not_found'
  const resolved = await resolveFfttContest(p.org, p.season, p.want)
  if (!resolved) return 'fftt_unavailable'
  if (!resolved.contest) return 'no_divisions'
  const result = await fetchFfttDivisions(p.org, p.ph, resolved.contest)
  if (!result) return 'fftt_unavailable'
  if (result.divisions.length === 0) return 'no_divisions'

  const phaseName = `Phase ${p.ph}`
  let phaseRow = await db.prepare(
    // The FFTT's phase: the AGR plays a « Phase 1 » in the same, shared season (#645).
    "SELECT id, season_id, name, display_name, status FROM phases WHERE season_id = ? AND name = ? AND COALESCE(federation_id, 'fftt') = 'fftt'",
  ).bind(String(p.season), phaseName).first()
  const createdPhase = !phaseRow
  if (!phaseRow) {
    const displayName = `${season.display_name} ${phaseName}`
    const id = localPhaseId(p.season, p.ph)
    // Created 'upcoming' on purpose: activation stays a manual step on /phases.
    await db.prepare("INSERT INTO phases (id, season_id, name, display_name, status) VALUES (?, ?, ?, ?, 'upcoming')")
      .bind(id, String(p.season), phaseName, displayName).run()
    phaseRow = { id, season_id: String(p.season), name: phaseName, display_name: displayName, status: 'upcoming' }
  }
  const phaseId = phaseRow.id as string

  // The import is pinned to one contest, so it already knows which competition
  // these divisions belong to — the modal has been printing its name all along
  // (#482). Resolving it here is what stops a general admin re-stating it by
  // hand, division by division, on /divisions.
  const competitionId = await competitionForContest(db, resolved.contest, String(p.season), { adoptId: p.adoptCompetitionId })

  const existing = await phaseDivisions(db, phaseId)
  let rank = existing.maxRank
  const created: ImportedDivision[] = []
  const skipped: Array<{ id: string; name: string }> = []
  for (const d of result.divisions) {
    const displayName = divisionDisplayName(d.name)
    if (p.only && !p.only.has(d.id)) continue
    if (existing.ids.has(d.id) || existing.names.has(displayName.toLowerCase())) {
      skipped.push({ id: d.id, name: displayName })
      continue
    }
    rank += 1
    created.push({
      id: d.id, phaseId, displayName, rank,
      playersPerGame: playersPerGameFor(d.identifier || displayName), isArchived: false,
      ...(d.identifier ? { identifier: d.identifier } : {}), competitionId,
      // The organisation the import ran for (#692) — a league's GE divisions,
      // a committee's departmental ones: what the Organisation filter reads.
      organizationId: String(p.org),
      ...(d.parentId ? { parentId: d.parentId } : {}),
    })
  }
  if (created.length) {
    await db.batch(created.map((d) =>
      db.prepare('INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, parent_id, identifier, competition_id, organization_id) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)')
        .bind(d.id, d.phaseId, d.displayName, d.rank, d.playersPerGame, d.parentId ?? null, d.identifier ?? null, d.competitionId ?? null, d.organizationId ?? null),
    ))
  }
  // Divisions already present — imported before this existed, or created by
  // hand and matched by name — are filed too, but only where nothing is filed
  // yet. Re-importing must never move a division a general admin has since
  // filed somewhere else: this fills a blank, it does not overwrite a decision.
  if (skipped.length) {
    await db.batch(skipped.flatMap((d) => [
      db.prepare('UPDATE divisions SET competition_id = ? WHERE phase_id = ? AND (id = ? OR lower(display_name) = ?) AND competition_id IS NULL')
        .bind(competitionId, phaseId, d.id, d.name.toLowerCase()),
      // Same for its organisation (#692): a division imported before it was
      // recorded gets it from the next import, never overwritten.
      db.prepare('UPDATE divisions SET organization_id = ? WHERE phase_id = ? AND (id = ? OR lower(display_name) = ?) AND organization_id IS NULL')
        .bind(String(p.org), phaseId, d.id, d.name.toLowerCase()),
    ]))
  }
  return {
    phase: {
      id: phaseId, seasonId: phaseRow.season_id, name: phaseRow.name,
      displayName: phaseRow.display_name, status: phaseRow.status,
    },
    createdPhase,
    created,
    skipped,
  }
}

app.post('/divisions/import', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const b = await c.req.json()
  const p = importParams(b.organizationId, b.seasonId, b.phase, b.contestId)
  if (!p) return c.json({ error: 'invalid_params' }, 400)
  const only: Set<string> | undefined = Array.isArray(b.divisionIds)
    ? new Set<string>(b.divisionIds.filter((id: unknown): id is string => typeof id === 'string'))
    : undefined
  const result = await importDivisions(c.env.DB, { ...p, only, adoptCompetitionId: adoptIdOf(b.adoptCompetitionId) })
  if (result === 'season_not_found') return c.json({ error: 'season_not_found' }, 404)
  if (result === 'fftt_unavailable') return c.json({ error: 'fftt_unavailable' }, 502)
  if (result === 'no_divisions') return c.json({ error: 'no_divisions' }, 404)
  return c.json(result)
})

// --- FFTT teams import (#229, transport reworked in #231 follow-up) ---
// FFTT blocks Cloudflare's egress IPs: server-side fetches fail
// systematically (the fallback cache never saw a single successful fetch)
// while the same requests succeed from any browser — and apiv2 sends
// `access-control-allow-origin: *`. The client therefore queries apiv2
// GraphQL directly and sends the parsed payload here. This API stays
// authoritative over validation and persistence; an admin-supplied payload
// grants no privilege beyond the existing manual CRUD endpoints.

const NUMERIC_ID = /^\d{1,10}$/

// Strict shape validation of the client-fetched FFTT teams payload.
function parseTeamsPayload(raw: unknown): FfttClubTeam[] {
  if (!Array.isArray(raw)) return []
  const out: FfttClubTeam[] = []
  const seen = new Set<string>()
  for (const t of raw.slice(0, 60)) {
    if (!t || typeof t !== 'object') continue
    const x = t as Record<string, unknown>
    if (typeof x.id !== 'string' || !NUMERIC_ID.test(x.id) || seen.has(x.id)) continue
    if (typeof x.divisionId !== 'string' || !NUMERIC_ID.test(x.divisionId)) continue
    if (typeof x.poolId !== 'string' || !NUMERIC_ID.test(x.poolId)) continue
    if (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 1 || x.number > 99) continue
    if (x.phase !== null && !(typeof x.phase === 'number' && Number.isInteger(x.phase) && x.phase >= 1 && x.phase <= 3)) continue
    const poolNumber = typeof x.poolNumber === 'number' && Number.isInteger(x.poolNumber) && x.poolNumber >= 1 && x.poolNumber <= 99
      ? x.poolNumber : null
    const divisionParentId = typeof x.divisionParentId === 'string' && NUMERIC_ID.test(x.divisionParentId)
      ? x.divisionParentId : null
    seen.add(x.id)
    out.push({
      id: x.id,
      number: x.number,
      phase: x.phase as number | null,
      divisionId: x.divisionId,
      divisionName: (typeof x.divisionName === 'string' && x.divisionName.trim())
        ? divisionDisplayName(x.divisionName.trim().slice(0, 80)) : `Division ${x.divisionId}`,
      divisionIdentifier: typeof x.divisionIdentifier === 'string'
        ? x.divisionIdentifier.trim().slice(0, 20) : '',
      divisionParentId,
      poolId: x.poolId,
      poolNumber,
      label: typeof x.label === 'string' ? x.label.trim().slice(0, 80) : '',
      // The contest it is engaged in (#853) — read for display and filing only.
      ...(typeof x.contestId === 'string' && NUMERIC_ID.test(x.contestId)
        ? {
          contestId: x.contestId,
          contestName: typeof x.contestName === 'string' ? x.contestName.replace(/\s+/g, ' ').trim().slice(0, 120) : '',
        }
        : {}),
    })
  }
  return out.sort((a, b) => (a.phase ?? 9) - (b.phase ?? 9) || a.number - b.number)
}

function parseSeasonPayload(raw: unknown): { id: string; displayName: string } | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  if (typeof s.id !== 'string' || !/^\d{1,3}$/.test(s.id)) return null
  if (typeof s.displayName !== 'string' || !s.displayName || s.displayName.length > 20) return null
  return { id: s.id, displayName: s.displayName }
}

// Shared context for the teams preview and import: the club plus the
// validated client-fetched FFTT payload (current season + engaged teams).
async function teamsImportContext(db: Env['Bindings']['DB'], clubId: string, seasonRaw: unknown, teamsRaw: unknown) {
  const club = await db.prepare('SELECT id, affiliation_number, display_name FROM clubs WHERE id = ?')
    .bind(clubId).first()
  if (!club) return { error: 'club_not_found' as const }
  const season = parseSeasonPayload(seasonRaw)
  if (!season) return { error: 'invalid_payload' as const }
  const teams = parseTeamsPayload(teamsRaw)
  const seasonRow = await db.prepare('SELECT id, display_name FROM seasons WHERE id = ?').bind(season.id).first()
  return { club, teams, season: { ...season, exists: !!seasonRow }, seasonRow }
}

// Existing teams of a club, for skip-matching by FFTT id or (phase, number,
// competition) — a club numbers its teams per championship (#855).
async function clubTeamKeys(db: Env['Bindings']['DB'], clubId: string) {
  const r = await db.prepare(
    `SELECT t.id, t.phase_id, t.number, t.group_id, t.team_id, t.color, d.competition_id,
            (COALESCE(t.captain_id, '') = '' AND COALESCE(t.game_location_id, '') = ''
              AND COALESCE(t.player_ids, '[]') = '[]') AS bare
       FROM teams t LEFT JOIN groups g ON g.id = t.group_id LEFT JOIN divisions d ON d.id = g.division_id
      WHERE t.club_id = ? ORDER BY t.phase_id`,
  ).bind(clubId).all()
  const rows = r.results.map((t) => ({
    id: t.id as string, phaseId: t.phase_id as string, number: t.number as number,
    groupId: (t.group_id as string | null) ?? '', ffttId: (t.team_id as string | null) ?? null,
    competitionId: (t.competition_id as string | null) ?? null,
    color: (t.color as string | null) || null,
    /**
     * Created by somebody else's calendar, as an opponent, and never set up:
     * no hall, no captain, no roster. The club's own import completes it (#852)
     * — « déjà présente » left a club nothing to set it up with.
     */
    bare: bool(t.bare),
  }))
  return {
    rows,
    ids: new Set(rows.map((t) => t.id)),
    /**
     * The local row behind an FFTT engagement (#422): by FFTT team id, else by
     * (phase, number) within its competition — returning the team rather than
     * a yes/no, so an engagement that moved pool can be moved instead of
     * reported as already there. Phase-scoped: a move only means anything
     * within one.
     */
    find(ffttId: string, phaseId: string, number: number, competitionId: string | null) {
      return rows.find((t) => t.phaseId === phaseId && (t.ffttId === ffttId || t.id === ffttId))
        // By number only for a team that carries no FFTT id of its own (one
        // created by hand or from a PDF), and only in the same championship
        // (#855). One that carries another is another team: a youth
        // "RIXHEIM PPA 1" is not the senior team 1 (#853), and reading it as
        // a move dragged the senior team into a youth poule.
        ?? pickByCompetition(
          rows.filter((t) => t.phaseId === phaseId && t.number === number && !t.ffttId),
          competitionId,
        )
        ?? null
    },
    /**
     * Whether (phase, number) is held, in this same championship, by ANOTHER
     * team — one `find` does not return. A club numbers its teams once per
     * championship, so this is an inconsistency to show, not a case to
     * create. Another championship's team 1 is no obstacle (#855): the new
     * one takes the next id (`freeTeamId`). Both competitions must be known
     * to say so — an unknown one is never read as a clash.
     */
    taken(ffttId: string, phaseId: string, number: number, competitionId: string | null) {
      return !this.find(ffttId, phaseId, number, competitionId) && !!competitionId
        && rows.some((t) => t.phaseId === phaseId && t.number === number && t.competitionId === competitionId)
    },
    /** A team this run just created, so a payload listing it twice still
     *  matches instead of inserting it again. */
    register(row: (typeof rows)[number]) {
      rows.push(row)
    },
  }
}

/**
 * The local group an FFTT engagement belongs in: the one carrying its pool id,
 * else the one numbered like it in the same division (#278). Null when neither
 * exists yet — the import creates it.
 */
function localGroupForPool<T extends { divisionId: string; number: number; groupId?: string }>(
  groups: T[], pool: { divisionId: string; poolId: string; poolNumber: number | null },
): T | null {
  return groups.find((g) => g.groupId === pool.poolId)
    ?? (pool.poolNumber !== null
      ? groups.find((g) => g.divisionId === pool.divisionId && g.number === pool.poolNumber) ?? null
      : null)
}

// POST /fftt/teams-preview — the client-fetched FFTT teams flagged with what
// an import would do (already present, division to auto-create, …). POST
// because the browser sends the FFTT payload it fetched (see the transport
// note above); the flags are computed here, against D1.
app.post('/fftt/teams-preview', async (c) => {
  const b = await c.req.json()
  const clubId = typeof b.clubId === 'string' ? b.clubId : ''
  if (!clubId) return c.json({ error: 'invalid_params' }, 400)
  const ctx = await teamsImportContext(c.env.DB, clubId, b.season, b.ffttTeams)
  if ('error' in ctx) {
    return c.json({ error: ctx.error }, ctx.error === 'club_not_found' ? 404 : 400)
  }

  const divisionRows = await c.env.DB.prepare('SELECT id, display_name, phase_id, competition_id FROM divisions').all()
  const divisionById = new Map(divisionRows.results.map((d) => [d.id as string, d]))
  const groupRows = await c.env.DB.prepare('SELECT id, division_id, number, group_id FROM groups').all()
  const groups = groupRows.results.map((g) => ({
    id: g.id as string, divisionId: g.division_id as string, number: g.number as number,
    groupId: (g.group_id as string | null) ?? undefined,
  }))
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const existing = await clubTeamKeys(c.env.DB, clubId)
  // The phase a team lands in when its division is still to be created: the
  // FFTT's phase of that name in the season (#645).
  const phaseRows = await c.env.DB
    .prepare("SELECT id, name FROM phases WHERE season_id = ? AND COALESCE(federation_id, 'fftt') = 'fftt'")
    .bind(ctx.season.id).all<{ id: string; name: string }>()
  const phaseIdByName = new Map(phaseRows.results.map((p) => [p.name, p.id]))
  // Our name for each contest, when we hold the competition (#853), and its
  // id — what a team's number is unique within (#855).
  const competitionNames = new Map<string, string>()
  const competitionIds = new Map<string, string>()
  for (const contestId of new Set(ctx.teams.flatMap((t) => t.contestId ? [t.contestId] : []))) {
    const contest = ctx.teams.find((t) => t.contestId === contestId)!
    const found = await findCompetitionForContest(c.env.DB, { id: contestId, name: contest.contestName ?? '' }, ctx.season.id)
    const row = found
      ? await c.env.DB.prepare('SELECT display_name FROM competitions WHERE id = ?').bind(found.id).first<{ display_name: string }>()
      : null
    if (found) competitionIds.set(contestId, found.id)
    if (row) competitionNames.set(contestId, row.display_name)
  }

  return c.json({
    club: { id: ctx.club.id, displayName: ctx.club.display_name },
    season: ctx.season,
    teams: ctx.teams.map((t) => {
      const division = divisionById.get(t.divisionId)
      const phaseId = (division?.phase_id as string | undefined)
        ?? (t.phase !== null ? phaseIdByName.get(`Phase ${t.phase}`) : undefined)
      // The division's own filing first: it is what the team will sit in.
      const competitionId = (division?.competition_id as string | null | undefined)
        ?? (t.contestId ? competitionIds.get(t.contestId) : undefined) ?? null
      const local = phaseId ? existing.find(t.id, phaseId, t.number, competitionId) : null
      // Its number is held, in that phase and that championship, by another team.
      const numberTaken = !!phaseId && existing.taken(t.id, phaseId, t.number, competitionId)
      const exists = existing.ids.has(t.id) || !!local
      // Already here, but FFTT now engages it in another poule (#422): the
      // repêchage case. Reported as a move rather than as "déjà présente",
      // which is what made a mid-season change impossible to follow.
      const target = localGroupForPool(groups, t)
      const from = local ? groupById.get(local.groupId) : undefined
      const moved = !!local && (!target || target.id !== local.groupId)
      return {
        id: t.id,
        // Simplified display name, consistent with existing teams ("PPA Rixheim 2").
        name: `${ctx.club.display_name} ${t.number}`,
        number: t.number, phase: t.phase,
        divisionId: t.divisionId,
        divisionName: (division?.display_name as string | undefined) ?? t.divisionName,
        divisionExists: !!division,
        poolNumber: t.poolNumber,
        ...(t.contestId ? {
          contestId: t.contestId,
          contestName: t.contestName ?? '',
          competitionName: competitionNames.get(t.contestId) ?? t.contestName ?? '',
        } : {}),
        exists,
        /** Its number is another team's in this phase: it cannot be created (#853). */
        numberTaken,
        /** Engaged elsewhere than where it sits locally — an import moves it. */
        moved,
        /** Here as somebody's opponent, never set up: an import completes it (#852). */
        incomplete: !!local?.bare,
        /** The poule it currently sits in, when it moves. */
        fromPoolNumber: moved && from ? from.number : null,
        fromDivisionName: moved && from
          ? (divisionById.get(from.divisionId)?.display_name as string | undefined) ?? null
          : null,
        // Importable = not already there (or there but in another poule, or
        // still to set up), and
        // the division is known or can be auto-imported (needs a detectable
        // phase and an existing season).
        importable: (!exists || moved || !!local?.bare) && !numberTaken && ctx.season.exists && (!!division || t.phase !== null),
      }
    }),
  })
})

type TeamImportOverride = { id: string; gameLocationId: string; defaultDay: string; defaultTime: string; captainId?: unknown }

// POST /teams/import — validates the client-fetched FFTT payload (see the
// transport note above), auto-creates missing divisions (and their phase)
// from that payload, creates/reuses the FFTT pools as groups, and inserts
// only the requested teams with their own venue / day / time, a colour, and the
// captain chosen in the review — who is the roster's first member (#852).
app.post('/teams/import', async (c) => {
  const b = await c.req.json()
  const clubId = typeof b.clubId === 'string' ? b.clubId : ''
  if (!administers(viewerIn(managingViewer(c), 'fftt'), clubId)) return c.json(notAllowed, 403)
  const requested: TeamImportOverride[] = Array.isArray(b.teams)
    ? b.teams.filter((t: unknown): t is TeamImportOverride =>
        !!t && typeof t === 'object' &&
        typeof (t as TeamImportOverride).id === 'string' &&
        typeof (t as TeamImportOverride).gameLocationId === 'string' &&
        typeof (t as TeamImportOverride).defaultDay === 'string' &&
        typeof (t as TeamImportOverride).defaultTime === 'string')
    : []
  if (!clubId || requested.length === 0) return c.json({ error: 'invalid_params' }, 400)
  const db = c.env.DB

  const addressRows = await db.prepare('SELECT id FROM club_addresses WHERE club_id = ?').bind(clubId).all()
  const validLocationIds = new Set(addressRows.results.map((a) => a.id as string))
  // A captain is one of the club's own members; anything else is no captain.
  const memberRows = await db.prepare('SELECT id FROM users WHERE club_id = ?').bind(clubId).all<{ id: string }>()
  const memberIds = new Set(memberRows.results.map((m) => m.id))
  const captainOf = (o: TeamImportOverride) =>
    typeof o.captainId === 'string' && memberIds.has(o.captainId) ? o.captainId : ''

  const ctx = await teamsImportContext(db, clubId, b.season, b.ffttTeams)
  if ('error' in ctx) {
    return c.json({ error: ctx.error }, ctx.error === 'club_not_found' ? 404 : 400)
  }
  if (!ctx.season.exists || !ctx.seasonRow) return c.json({ error: 'season_not_found' }, 404)

  const requestedById = new Map(requested.map((r) => [r.id, r]))
  const teamsToImport = ctx.teams.filter((t) => requestedById.has(t.id))

  // Create missing divisions (and their phase) straight from the payload —
  // the #219 championship import can't run server-side anymore (FFTT blocks
  // Cloudflare egress) and remains the precise path for full division lists.
  const createdPhases: ImportedPhase[] = []
  const createdDivisions: ImportedDivision[] = []
  const divisionRows = await db.prepare('SELECT id, phase_id, competition_id FROM divisions').all()
  const divisionById = new Map(divisionRows.results.map((d) => [d.id as string, d]))
  // The FFTT's phases only — keyed by (season, name), which the AGR's share (#645).
  const phaseRowsAll = await db.prepare("SELECT id, season_id, name, display_name, status FROM phases WHERE COALESCE(federation_id, 'fftt') = 'fftt'").all()
  const phaseByKey = new Map(phaseRowsAll.results.map((p) => [`${p.season_id}|${p.name}`, p]))
  const rankRows = await db.prepare('SELECT phase_id, MAX(rank) AS max_rank FROM divisions GROUP BY phase_id').all()
  const maxRankByPhase = new Map(rankRows.results.map((r) => [r.phase_id as string, (r.max_rank as number | null) ?? 0]))
  const existing = await clubTeamKeys(db, clubId)

  for (const t of teamsToImport) {
    if (divisionById.has(t.divisionId) || t.phase === null) continue
    const phaseName = `Phase ${t.phase}`
    let phaseRow = phaseByKey.get(`${ctx.season.id}|${phaseName}`)
    // A team the guard below will refuse must not leave a division behind.
    const known = t.contestId
      ? (await findCompetitionForContest(db, { id: t.contestId, name: t.contestName ?? '' }, ctx.season.id))?.id ?? null
      : null
    if (phaseRow && existing.taken(t.id, phaseRow.id as string, t.number, known)) continue
    // Filed under its championship, as the divisions import files its own
    // (#482): the engagement names its contest since #853.
    const competitionId = t.contestId && t.contestName
      ? await competitionForContest(db, { id: t.contestId, name: t.contestName }, ctx.season.id)
      : null
    if (!phaseRow) {
      // Created 'upcoming' on purpose: activation stays a manual step on /phases.
      const id = localPhaseId(ctx.season.id, t.phase)
      const displayName = `${ctx.seasonRow.display_name} ${phaseName}`
      await db.prepare("INSERT INTO phases (id, season_id, name, display_name, status) VALUES (?, ?, ?, ?, 'upcoming')")
        .bind(id, ctx.season.id, phaseName, displayName).run()
      phaseRow = { id, season_id: ctx.season.id, name: phaseName, display_name: displayName, status: 'upcoming' }
      phaseByKey.set(`${ctx.season.id}|${phaseName}`, phaseRow)
      createdPhases.push({ id, seasonId: ctx.season.id, name: phaseName, displayName, status: 'upcoming' })
    }
    const rank = (maxRankByPhase.get(phaseRow.id as string) ?? 0) + 1
    maxRankByPhase.set(phaseRow.id as string, rank)
    // The payload now carries the division identifier (e.g. "GE7P1", #275),
    // so the known players-per-game overrides apply here too; older clients
    // that omit it still fall back to the default, adjustable on /divisions.
    // parentId (#236) is the FFTT id of a division that may not exist locally
    // yet (e.g. a lower pool imported before its parent) — same caveat as the
    // dedicated divisions import; the lock simply has no effect until it does.
    // Read on the identifier when an older payload carries one, else on the
    // name: FFTT no longer publishes the identifier (#853).
    const playersPerGame = playersPerGameFor(t.divisionIdentifier || t.divisionName)
    await db.prepare('INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, parent_id, identifier, competition_id) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)')
      .bind(t.divisionId, phaseRow.id, t.divisionName, rank, playersPerGame, t.divisionParentId, t.divisionIdentifier || null, competitionId).run()
    const division = {
      id: t.divisionId, phaseId: phaseRow.id as string, displayName: t.divisionName,
      rank, playersPerGame, isArchived: false,
      ...(competitionId ? { competitionId } : {}),
      ...(t.divisionIdentifier ? { identifier: t.divisionIdentifier } : {}),
      ...(t.divisionParentId ? { parentId: t.divisionParentId } : {}),
    }
    createdDivisions.push(division)
    divisionById.set(t.divisionId, { id: t.divisionId, phase_id: phaseRow.id, competition_id: competitionId })
  }

  const groupRows = await db.prepare('SELECT id, division_id, number, team_ids, is_archived, group_id FROM groups').all()
  const groups = groupRows.results.map((g) => ({
    id: g.id as string, divisionId: g.division_id as string, number: g.number as number,
    teamIds: jsonParseIds(g.team_ids), isArchived: bool(g.is_archived),
    groupId: (g.group_id as string | null) ?? undefined,
  }))

  const createdGroups: typeof groups = []
  const touchedGroups = new Map<string, (typeof groups)[number]>()
  /** Existing groups that just learned their FFTT pool id (#278). */
  const adoptedPoolIds = new Map<string, string>()
  const createdTeams: Array<Record<string, unknown>> = []
  /** Teams already here, engaged in another poule than the one they sit in (#422). */
  const movedTeams: Array<{ id: string; groupId: string; previousGroupId: string; ffttId: string }> = []
  /** Teams another club's calendar had created, set up here (#852). */
  const completedTeams: Array<{
    id: string; teamId: string; gameLocationId: string; defaultDay: string; defaultTime: string
    captainId: string; playerIds: string[]; color: string
  }> = []
  const skipped: Array<{ id: string; label: string; reason: 'already_exists' | 'division_missing' | 'invalid_location' | 'number_taken' }> = []

  for (const t of teamsToImport) {
    const override = requestedById.get(t.id)!
    const division = divisionById.get(t.divisionId)
    if (!division) {
      skipped.push({ id: t.id, label: t.label, reason: 'division_missing' })
      continue
    }
    const phaseId = division.phase_id as string
    // Read, never created here: a division filed under nothing stays so.
    const competitionId = (division.competition_id as string | null | undefined)
      ?? (t.contestId
        ? (await findCompetitionForContest(db, { id: t.contestId, name: t.contestName ?? '' }, ctx.season.id))?.id ?? null
        : null)
    // Re-verify existence right before insert (never trust the preview's
    // snapshot — a concurrent import or manual creation may have landed since).
    const local = existing.find(t.id, phaseId, t.number, competitionId)
    if (existing.taken(t.id, phaseId, t.number, competitionId)) {
      skipped.push({ id: t.id, label: t.label, reason: 'number_taken' })
      continue
    }

    // The pool FFTT engages it in, when we already know it: by FFTT pool id or
    // by (division, number) (#278). Looked up before the existence check — a
    // team already here needs it just as much, to tell whether it still sits
    // where FFTT says it plays (#422). Creating the pool comes later, once
    // this team is known to be processed: a team skipped below must not leave
    // an empty group behind.
    let group = localGroupForPool(groups, t) ?? undefined
    if (local && !local.bare && group && local.groupId === group.id) {
      skipped.push({ id: t.id, label: t.label, reason: 'already_exists' })
      continue
    }
    if ((!local || local.bare) && !validLocationIds.has(override.gameLocationId)) {
      skipped.push({ id: t.id, label: t.label, reason: 'invalid_location' })
      continue
    }
    if (!group) {
      // The local id is generated and the FFTT pool id is kept in its own
      // column (#278) — the two used to be the same value, which left groups
      // created by hand or from a PDF in a different id space.
      group = {
        id: newId('group'), divisionId: t.divisionId, number: t.poolNumber ?? 1,
        teamIds: [], isArchived: false, groupId: t.poolId,
      }
      groups.push(group)
      createdGroups.push(group)
    }
    // An existing group matched by (division, number) may predate the FFTT
    // import and carry no pool id yet — adopt the one FFTT just gave us.
    if (!group.groupId) {
      group.groupId = t.poolId
      adoptedPoolIds.set(group.id, t.poolId)
    }

    const captainId = captainOf(override)
    const settings = {
      gameLocationId: override.gameLocationId, defaultDay: override.defaultDay, defaultTime: override.defaultTime,
      captainId, playerIds: captainId ? [captainId] : [],
    }
    const newColor = () => newTeamColor({ phaseId, number: t.number, competitionId }, existing.rows.filter((r) => r !== local))

    if (local?.bare) {
      local.color ??= newColor()
      local.bare = false
      completedTeams.push({ id: local.id, teamId: t.id, ...settings, color: local.color })
      if (local.groupId === group.id) continue
    }
    if (local) {
      // Moved, not created (#422): venue, day, time, roster and captain are
      // the club's own settings and stay exactly as they are — the overrides
      // in the payload are ignored. Only where the team plays changes.
      movedTeams.push({ id: local.id, groupId: group.id, previousGroupId: local.groupId, ffttId: t.id })
      group.teamIds = [...group.teamIds, local.id]
      touchedGroups.set(group.id, group)
      const from = groups.find((g) => g.id === local.groupId)
      if (from) {
        from.teamIds = from.teamIds.filter((id) => id !== local.id)
        touchedGroups.set(from.id, from)
      }
      local.groupId = group.id
      continue
    }

    // Local id derived from (club, phase, number) (#282), followed by its
    // competition when another championship's team already holds that one
    // (#855); the FFTT team id is kept in its own column so a re-import
    // matches instead of duplicating.
    const team = {
      id: freeTeamId((id) => existing.ids.has(id), clubId, phaseId, t.number, competitionId ?? t.id), teamId: t.id, clubId, phaseId, number: t.number,
      divisionId: t.divisionId, groupId: group.id, ...settings, color: newColor(), isArchived: false,
    }
    group.teamIds = [...group.teamIds, team.id]
    touchedGroups.set(group.id, group)
    createdTeams.push(team)
    existing.ids.add(t.id)
    existing.ids.add(team.id)
    existing.register({
      id: team.id, phaseId, number: t.number, groupId: group.id, ffttId: t.id, competitionId, color: team.color, bare: false,
    })
  }

  const stmts = [
    ...createdGroups.map((g) =>
      db.prepare('INSERT INTO groups (id, division_id, number, team_ids, is_archived, group_id) VALUES (?, ?, ?, ?, 0, ?)')
        .bind(g.id, g.divisionId, g.number, jsonStr(g.teamIds), g.groupId ?? null)),
    ...[...adoptedPoolIds].map(([id, poolId]) =>
      db.prepare('UPDATE groups SET group_id = ? WHERE id = ?').bind(poolId, id)),
    ...[...touchedGroups.values()].filter((g) => !createdGroups.includes(g)).map((g) =>
      db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?').bind(jsonStr(g.teamIds), g.id)),
    ...createdTeams.map((t) =>
      db.prepare(
        `INSERT INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, color, is_archived, team_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      ).bind(t.id, t.clubId, t.phaseId, t.number, t.groupId, t.gameLocationId, t.defaultDay, t.defaultTime, t.captainId, jsonStr(t.playerIds), t.color, t.teamId ?? null)),
    ...completedTeams.map((t) =>
      db.prepare(
        `UPDATE teams SET game_location_id = ?, default_day = ?, default_time = ?, captain_id = ?, player_ids = ?, color = ?,
           team_id = COALESCE(team_id, ?) WHERE id = ?`,
      ).bind(t.gameLocationId, t.defaultDay, t.defaultTime, t.captainId, jsonStr(t.playerIds), t.color, t.teamId, t.id)),
    ...movedTeams.map((t) =>
      db.prepare('UPDATE teams SET group_id = ? WHERE id = ?').bind(t.groupId, t.id)),
    // A team that predates the FFTT import — created by hand or from a PDF —
    // carries no FFTT id; the engagement we just read gives it one.
    ...movedTeams.map((t) =>
      db.prepare('UPDATE teams SET team_id = ? WHERE id = ? AND team_id IS NULL').bind(t.ffttId, t.id)),
  ]
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50))

  // Their fixtures in the poule they left go with them (#422) — after the
  // batch, so the pool they join exists before anything is cleaned up.
  const deletedGames: string[] = []
  const deletedMatchDays: string[] = []
  for (const t of movedTeams) {
    const cleared = await clearTeamGamesOutsideGroup(db, t.id, t.previousGroupId, t.groupId)
    deletedGames.push(...cleared.deletedGames)
    deletedMatchDays.push(...cleared.deletedMatchDays)
  }

  return c.json({
    createdPhases,
    createdDivisions,
    // Created + updated groups, in their final state, for client-side upsert.
    groups: [...touchedGroups.values()],
    createdTeams,
    /** Teams FFTT now engages in another poule, moved rather than skipped (#422). */
    movedTeams: movedTeams.map((t) => ({ id: t.id, groupId: t.groupId, previousGroupId: t.previousGroupId })),
    /** Teams known only as opponents until now, with what was set (#852). */
    completedTeams,
    /** Fixtures of the poule they left, removed with them. */
    deletedGames,
    deletedMatchDays,
    skipped,
  })
})

// --- FFTT groups import (#237) ---
// Same trust model as the teams/games imports above: the browser fetched the
// division's pools from apiv2 (FFTT blocks Cloudflare egress), this API only
// accepts sane shapes and re-validates against D1 before persisting. Unlike
// the teams import (which only creates the pools that have an engaged team of
// the importing club), this creates every pool of the division — including
// ones with no team yet — so the group structure can be set up ahead of time.

/**
 * The most pools one division is taken to have. GE 7 Phase 1 has 45, and a
 * departmental division of a large committee more: 40 silently dropped the
 * rest of a division (#853). A bound, not a guess at the real maximum.
 */
const MAX_POOLS_PER_DIVISION = 300

/** A poule number as a payload may carry it: 1 to 999, or null. */
const poolNumberOf = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 999 ? raw : null

/** D1 batches are capped well below what a large division holds: written in chunks. */
const D1_BATCH_CHUNK = 50

function parsePoolsList(raw: unknown): Array<{ id: string; number: number | null }> {
  if (!Array.isArray(raw)) return []
  const out: Array<{ id: string; number: number | null }> = []
  const seen = new Set<string>()
  for (const p of raw.slice(0, MAX_POOLS_PER_DIVISION)) {
    if (!p || typeof p !== 'object') continue
    const x = p as Record<string, unknown>
    if (typeof x.id !== 'string' || !NUMERIC_ID.test(x.id) || seen.has(x.id)) continue
    const number = poolNumberOf(x.poolNumber)
    seen.add(x.id)
    out.push({ id: x.id, number })
  }
  return out
}

type GroupsImportContext =
  | { error: 'division_not_found' }
  | {
      division: { id: string; displayName: string }
      pools: Array<{ id: string; number: number | null }>
      /** FFTT pool ids already present locally (groups.group_id), not local group ids (#278). */
      existingIds: Set<string>
      existingNumbers: Set<number>
    }

async function groupsImportContext(db: Env['Bindings']['DB'], divisionId: string, poolsRaw: unknown): Promise<GroupsImportContext> {
  const division = await db.prepare('SELECT id, display_name FROM divisions WHERE id = ?').bind(divisionId).first()
  if (!division) return { error: 'division_not_found' }
  const existingRows = await db.prepare('SELECT id, number, group_id FROM groups WHERE division_id = ?').bind(divisionId).all()
  return {
    division: { id: division.id as string, displayName: division.display_name as string },
    pools: parsePoolsList(poolsRaw),
    existingIds: new Set(existingRows.results.flatMap((g) => g.group_id ? [g.group_id as string] : [])),
    existingNumbers: new Set(existingRows.results.map((g) => g.number as number)),
  }
}

// POST /fftt/groups-preview — the client-fetched division pools flagged with
// what an import would do (already present or not). POST because the browser
// sends the FFTT payload it fetched (see the transport note above).
app.post('/fftt/groups-preview', async (c) => {
  const b = await c.req.json()
  const divisionId = typeof b.divisionId === 'string' ? b.divisionId : ''
  if (!divisionId) return c.json({ error: 'invalid_params' }, 400)
  const ctx = await groupsImportContext(c.env.DB, divisionId, b.pools)
  if ('error' in ctx) return c.json({ error: ctx.error }, 404)
  return c.json({
    divisionId,
    divisionName: ctx.division.displayName,
    groups: ctx.pools.map((p) => ({
      id: p.id,
      number: p.number,
      exists: ctx.existingIds.has(p.id) || (p.number !== null && ctx.existingNumbers.has(p.number)),
    })),
  })
})

// POST /groups/import — creates the division's FFTT pools not already present
// locally (by pool id, or by poule number when the id is unknown), leaving
// existing groups (and their teams) untouched.
app.post('/groups/import', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const b = await c.req.json()
  const divisionId = typeof b.divisionId === 'string' ? b.divisionId : ''
  if (!divisionId) return c.json({ error: 'invalid_params' }, 400)
  const ctx = await groupsImportContext(c.env.DB, divisionId, b.pools)
  if ('error' in ctx) return c.json({ error: ctx.error }, 404)

  const created: Array<{ id: string; divisionId: string; number: number; teamIds: string[]; isArchived: boolean; groupId: string }> = []
  const skipped: Array<{ id: string; number: number | null }> = []
  for (const p of ctx.pools) {
    if (ctx.existingIds.has(p.id) || (p.number !== null && ctx.existingNumbers.has(p.number))) {
      skipped.push({ id: p.id, number: p.number })
      continue
    }
    const number = p.number ?? 1
    // Local id generated, FFTT pool id stored alongside it (#278).
    created.push({ id: newId('group'), divisionId, number, teamIds: [], isArchived: false, groupId: p.id })
    ctx.existingIds.add(p.id)
    ctx.existingNumbers.add(number)
  }
  for (let i = 0; i < created.length; i += D1_BATCH_CHUNK) {
    await c.env.DB.batch(created.slice(i, i + D1_BATCH_CHUNK).map((g) =>
      c.env.DB.prepare('INSERT INTO groups (id, division_id, number, team_ids, is_archived, group_id) VALUES (?, ?, ?, ?, 0, ?)')
        .bind(g.id, g.divisionId, g.number, jsonStr(g.teamIds), g.groupId)))
  }
  return c.json({ created, skipped })
})

// --- FFTT games import (#231) ---

// Fetch every pool of an FFTT division ("group" in their schema) with its
// matches, or null when FFTT is unreachable. The pool NAME (poule number)
// travels along because apiv2 pool ids are a different id space than the
// SPID cx_poule ids we use as local group ids — pools are matched to groups
// by team membership or poule number, never by id (see selectPoolForGroup).
// Strict shape validation of the client-fetched pools payload
// ([{ divisionId, pools: [{ id, poolNumber, matches: FfttMatch[] }] }]).
// Same trust model as the teams import: the browser fetched it from apiv2
// (FFTT blocks Cloudflare egress), the server only accepts sane shapes.
function parseMatchSide(raw: unknown): FfttMatchTeam | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  if (typeof s.teamId !== 'string' || !NUMERIC_ID.test(s.teamId)) return null
  if (typeof s.teamName !== 'string' || !s.teamName.trim()) return null
  const teamNumber = typeof s.teamNumber === 'number' && Number.isInteger(s.teamNumber) && s.teamNumber >= 1 && s.teamNumber <= 99
    ? s.teamNumber : null
  const clubIdentifier = typeof s.clubIdentifier === 'string' && /^\d{0,10}$/.test(s.clubIdentifier) ? s.clubIdentifier : ''
  return {
    teamId: s.teamId,
    teamName: s.teamName.trim().slice(0, 80),
    teamNumber,
    clubIdentifier,
    clubName: typeof s.clubName === 'string' ? s.clubName.trim().slice(0, 80) : '',
  }
}

function parsePoolsPayload(raw: unknown): Map<string, FfttPool[]> {
  const byDivision = new Map<string, FfttPool[]>()
  if (!Array.isArray(raw)) return byDivision
  for (const entry of raw.slice(0, 30)) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    if (typeof e.divisionId !== 'string' || !NUMERIC_ID.test(e.divisionId) || byDivision.has(e.divisionId)) continue
    if (!Array.isArray(e.pools)) continue
    const pools: FfttPool[] = []
    // Every pool of the division can travel when the calendar falls back to
    // listing them (#853): 30 could drop the very pool a group asked for.
    for (const p of (e.pools as unknown[]).slice(0, MAX_POOLS_PER_DIVISION)) {
      if (!p || typeof p !== 'object') continue
      const x = p as Record<string, unknown>
      if (typeof x.id !== 'string' || !NUMERIC_ID.test(x.id)) continue
      const poolNumber = poolNumberOf(x.poolNumber)
      const matches: FfttMatch[] = []
      const seenMatchIds = new Set<string>()
      for (const m of (Array.isArray(x.matches) ? x.matches as unknown[] : []).slice(0, 200)) {
        if (!m || typeof m !== 'object') continue
        const y = m as Record<string, unknown>
        if (typeof y.id !== 'string' || !NUMERIC_ID.test(y.id) || seenMatchIds.has(y.id)) continue
        if (typeof y.round !== 'number' || !Number.isInteger(y.round) || y.round < 1 || y.round > 99) continue
        if (typeof y.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(y.date)) continue
        const home = parseMatchSide(y.home)
        const away = parseMatchSide(y.away)
        if (!home || !away) continue
        seenMatchIds.add(y.id)
        matches.push({ id: y.id, round: y.round, date: y.date, home, away })
      }
      matches.sort((a, b) => a.round - b.round || a.id.localeCompare(b.id, undefined, { numeric: true }))
      pools.push({ id: x.id, poolNumber, matches })
    }
    byDivision.set(e.divisionId, pools)
  }
  return byDivision
}

type GamesGroupError = 'group_not_found' | 'fftt_unavailable' | 'pool_not_found' | 'calendar_not_published'
interface GamesGroupContext {
  groupId: string
  error?: GamesGroupError
  group?: { id: string; divisionId: string; number: number; teamIds: string[] }
  divisionName?: string
  phaseId?: string
  /** The competition the pool's division is filed under — its teams' numbering (#855). */
  competitionId?: string | null
  matches?: FfttMatch[]
}

// Shared context for the games preview and import: for each requested group,
// its division/phase and the matching pool's matches out of the validated
// client-fetched payload. A division absent from the payload means the
// browser couldn't fetch it from apiv2.
async function gamesImportContext(
  db: Env['Bindings']['DB'], groupIds: string[], poolsRaw: unknown,
  /** When set, keep only the fixtures this team plays (#287). */
  onlyTeamId: string | null = null,
): Promise<GamesGroupContext[]> {
  const groupRows = await db.prepare('SELECT id, division_id, number, team_ids FROM groups').all()
  const groupById = new Map(groupRows.results.map((g) => [g.id as string, g]))
  const divisionRows = await db.prepare(
    `SELECT d.id, d.display_name, d.phase_id, d.competition_id, p.season_id
       FROM divisions d LEFT JOIN phases p ON p.id = d.phase_id`,
  ).all()
  const divisionById = new Map(divisionRows.results.map((d) => [d.id as string, d]))
  const poolsByDivision = parsePoolsPayload(poolsRaw)

  // A team-scoped import matches FFTT sides by the team's FFTT id when it has
  // one, and by (club affiliation, number) otherwise — the same two keys the
  // resolver uses, so a team created by the PDF import is still recognised.
  let onlyTeam: { ffttId: string | null; affiliation: string | null; number: number | null } | null = null
  if (onlyTeamId) {
    const row = await db.prepare(
      `SELECT t.team_id, t.number, c.affiliation_number
       FROM teams t LEFT JOIN clubs c ON c.id = t.club_id WHERE t.id = ?`,
    ).bind(onlyTeamId).first() as { team_id: string | null; number: number | null; affiliation_number: string | null } | null
    if (row) {
      onlyTeam = {
        ffttId: row.team_id, affiliation: row.affiliation_number,
        number: row.number,
      }
    }
  }
  const playedByOnlyTeam = (side: FfttMatchTeam) => {
    if (!onlyTeam) return true
    if (onlyTeam.ffttId && side.teamId === onlyTeam.ffttId) return true
    return !!onlyTeam.affiliation
      && side.clubIdentifier === onlyTeam.affiliation
      && side.teamNumber === onlyTeam.number
  }

  return groupIds.map((groupId): GamesGroupContext => {
    const g = groupById.get(groupId)
    if (!g) return { groupId, error: 'group_not_found' }
    const division = divisionById.get(g.division_id as string)
    if (!division) return { groupId, error: 'group_not_found' }
    const group = {
      id: groupId, divisionId: g.division_id as string, number: g.number as number,
      teamIds: jsonParseIds(g.team_ids),
    }
    // Even error rows keep the division/poule identity so the UI can name
    // them ("GE 2 Phase 1 · Poule 9") instead of a raw group id.
    const identity = {
      groupId, group,
      divisionName: division.display_name as string,
      phaseId: division.phase_id as string,
      competitionId: (division.competition_id as string | null) ?? null,
    }
    const pools = poolsByDivision.get(g.division_id as string)
    if (pools === undefined) return { ...identity, error: 'fftt_unavailable' }
    const pool = selectPoolForGroup(pools, group)
    if (!pool) {
      // No pools at all, or only empty shells: the FFTT simply hasn't
      // published this division's calendar on apiv2 yet (season start) —
      // that's not a mismatch on our side.
      const published = pools.some((p) => p.matches.length > 0)
      return { ...identity, error: published ? 'pool_not_found' : 'calendar_not_published' }
    }
    // A date's year is the season's, whatever the source printed.
    const matches = (onlyTeam
      ? pool.matches.filter((m) => playedByOnlyTeam(m.home) || playedByOnlyTeam(m.away))
      : pool.matches
    ).map((m) => ({ ...m, date: dateInSeason(m.date, division.season_id as string | null) }))
    return { ...identity, matches }
  })
}

/** Every team with the competition its division is filed under (#855). */
const TEAMS_WITH_COMPETITION_SQL = `SELECT t.id, t.club_id, t.phase_id, t.number, t.default_day, d.competition_id
  FROM teams t LEFT JOIN groups g ON g.id = t.group_id LEFT JOIN divisions d ON d.id = g.division_id`

// Resolve an FFTT match side to a local team of the given phase: by FFTT id
// first (imported teams share ids), then by club affiliation + team number
// within the pool's competition — a club numbers its teams per championship,
// so its youth team 1 is not its senior team 1 (#855).
function makeTeamResolver(
  clubRows: Array<Record<string, unknown>>, teamRows: Array<Record<string, unknown>>,
) {
  const clubByAffiliation = new Map(clubRows.map((c) => [c.affiliation_number as string, c.id as string]))
  const teamByIdPhase = new Map(teamRows.map((t) => [`${t.id}|${t.phase_id}`, t.id as string]))
  type Candidate = { id: string; competitionId: string | null }
  const teamsByClubNumberPhase = new Map<string, Candidate[]>()
  const addCandidate = (key: string, candidate: Candidate) => {
    const list = teamsByClubNumberPhase.get(key)
    if (list) list.push(candidate)
    else teamsByClubNumberPhase.set(key, [candidate])
  }
  for (const t of teamRows) {
    addCandidate(`${t.club_id}|${t.number}|${t.phase_id}`, {
      id: t.id as string, competitionId: (t.competition_id as string | null | undefined) ?? null,
    })
  }
  const teamIds = new Set(teamRows.map((t) => t.id as string))
  // Each team's playing day, so the games import can put a home fixture on it (#287).
  const defaultDayById = new Map(teamRows.map((t) => [t.id as string, (t.default_day as string | null) ?? '']))
  return {
    clubByAffiliation,
    teamIds,
    /** The team's default playing day, '' when unknown or newly created without one. */
    defaultDayOf(teamId: string): string {
      return defaultDayById.get(teamId) ?? ''
    },
    resolve(side: FfttMatchTeam, phaseId: string, competitionId: string | null = null): string | null {
      const byId = teamByIdPhase.get(`${side.teamId}|${phaseId}`)
      if (byId) return byId
      // Second lookup key: the club id derived from the affiliation number
      // (#275). Going through clubByAffiliation alone is not enough — a club
      // whose affiliation_number is NULL is simply absent from that map, the
      // (club, number, phase) fallback below is skipped, and the caller
      // creates a team that already exists under another id space. That is
      // what produced the duplicate phase-27-1 teams in production: the
      // schedule-document import keys teams on doc-<affiliation>-<number>
      // while the games import uses the real FFTT team id, and only this
      // fallback can tell that they are the same team. Club ids are
      // deterministic (clubIdFor / clubIdFromAffiliation), so deriving the id
      // is safe: it resolves to nothing when no such club exists.
      const clubId = side.clubIdentifier
        ? clubByAffiliation.get(side.clubIdentifier) ?? clubIdFromAffiliation(side.clubIdentifier) ?? undefined
        : undefined
      if (clubId && side.teamNumber !== null) {
        const candidates = teamsByClubNumberPhase.get(`${clubId}|${side.teamNumber}|${phaseId}`) ?? []
        return pickByCompetition(candidates, competitionId)?.id ?? null
      }
      return null
    },
    register(
      teamId: string, clubId: string, number: number, phaseId: string, ffttTeamId: string, defaultDay = '',
      competitionId: string | null = null,
    ) {
      teamIds.add(teamId)
      defaultDayById.set(teamId, defaultDay)
      teamByIdPhase.set(`${ffttTeamId}|${phaseId}`, teamId)
      addCandidate(`${clubId}|${number}|${phaseId}`, { id: teamId, competitionId })
    },
  }
}

const parseGroupIds = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 100) : []

/**
 * The FFTT matches of one group as poolChanges reads them (#422): resolved to
 * local team ids and grouped by the journée they land on.
 *
 * A side that resolves to nothing gets a placeholder id instead of marking the
 * round incomplete. Resolution failure means something precise here — no such
 * team exists locally yet, so no local game can reference it — unlike the
 * document import, where an unreadable roster name says nothing about whether
 * the team is known. Marking these rounds incomplete would switch the whole
 * comparison off in exactly the case it exists for: a poule whose new
 * opponents are, by definition, not local teams yet.
 */
function ffttSourceRounds(
  matches: FfttMatch[],
  resolve: (side: FfttMatchTeam) => string | null,
  matchDayIdOf: (round: number) => string | undefined,
): SourceRound[] {
  const placeholder = (side: FfttMatchTeam) => `fftt:${side.teamId}`
  const byRound = new Map<number, SourceRound>()
  for (const m of matches) {
    let round = byRound.get(m.round)
    if (!round) {
      // '' when the journée doesn't exist locally yet: it holds no game, so it
      // can hold no obsolete one — but its pairings still count as "playing".
      round = { matchDayId: matchDayIdOf(m.round) ?? '', pairings: [] }
      byRound.set(m.round, round)
    }
    round.pairings.push({
      homeTeamId: resolve(m.home) ?? placeholder(m.home),
      awayTeamId: resolve(m.away) ?? placeholder(m.away),
    })
  }
  return [...byRound.values()]
}

/** Local games grouped by the group their journée belongs to (#422). */
function gamesByGroupId(
  mdRows: Array<Record<string, unknown>>, gameRows: Array<Record<string, unknown>>,
): Map<string, ExistingGameRef[]> {
  const groupIdByMatchDay = new Map(mdRows.map((m) => [m.id as string, m.group_id as string]))
  const byGroup = new Map<string, ExistingGameRef[]>()
  for (const g of gameRows) {
    const groupId = groupIdByMatchDay.get(g.match_day_id as string)
    if (!groupId) continue
    const list = byGroup.get(groupId) ?? []
    list.push({
      id: g.id as string, matchDayId: g.match_day_id as string,
      homeTeamId: g.home_team_id as string, awayTeamId: g.away_team_id as string,
      source: (g.source as string | null) ?? null,
    })
    byGroup.set(groupId, list)
  }
  return byGroup
}

// Games own their date (#271); match_days.date is now derived — the MIN of
// its games' dates, recomputed whenever games under it change. Guarded by
// the EXISTS check so a match_day with zero dated games (a freshly-created
// empty shell, or one whose games were all created without a date) is left
// alone and keeps whatever date it was given directly. One shared statement
// reused by every write path (bulk imports fold it into their own
// db.batch(); single-row endpoints call recomputeMatchDayDate directly).
function matchDayDateRecomputeStmt(db: Env['Bindings']['DB'], matchDayId: string) {
  return db.prepare(
    `UPDATE match_days SET date = (SELECT MIN(date) FROM games WHERE games.match_day_id = ? AND games.date IS NOT NULL)
     WHERE id = ? AND EXISTS (SELECT 1 FROM games WHERE games.match_day_id = ? AND games.date IS NOT NULL)`,
  ).bind(matchDayId, matchDayId, matchDayId)
}
async function recomputeMatchDayDate(db: Env['Bindings']['DB'], matchDayId: string) {
  await matchDayDateRecomputeStmt(db, matchDayId).run()
}

// POST /fftt/games-preview — per group: what an import would do
// (rounds/matches found, games and opponents to create). POST because the
// browser sends the FFTT pools payload it fetched (see the transport note on
// the teams import); the flags are computed here, against D1.
app.post('/fftt/games-preview', async (c) => {
  const b = await c.req.json()
  const groupIds = parseGroupIds(b.groupIds)
  if (groupIds.length === 0) return c.json({ error: 'invalid_params' }, 400)
  // Optional scope (#287): importing from a team card imports that team's
  // fixtures only, not every match of its pool.
  const onlyTeamId = typeof b.teamId === 'string' && b.teamId ? b.teamId : null
  const db = c.env.DB
  const ctxs = await gamesImportContext(db, groupIds, b.pools, onlyTeamId)

  const [clubRows, teamRows, mdRows, gameRows] = await Promise.all([
    db.prepare('SELECT id, affiliation_number FROM clubs').all(),
    db.prepare(TEAMS_WITH_COMPETITION_SQL).all(),
    db.prepare('SELECT id, group_id, number FROM match_days').all(),
    db.prepare('SELECT id, match_day_id, home_team_id, away_team_id, date, game_id, source FROM games').all(),
  ])
  const resolver = makeTeamResolver(clubRows.results, teamRows.results)
  const existingByGroup = gamesByGroupId(mdRows.results, gameRows.results)
  const matchDayKeys = new Set(mdRows.results.map((m) => `${m.group_id}|${m.number}`))
  const matchDayIdByKey = new Map(mdRows.results.map((m) => [`${m.group_id}|${m.number}`, m.id as string]))
  // A game already imported from a PDF carries no FFTT match id, so the id
  // check alone counted it as new and the preview promised matches the import
  // then skipped (#289). Recognise it by its pairing on the same journée —
  // the same second key the import itself uses.
  const ffttGameIds = new Set(
    gameRows.results.flatMap((g) => (g.game_id ? [g.game_id as string] : [g.id as string])),
  )
  const existingByPairing = new Map<string, { id: string; date: string | null; ffttId: string | null }>()
  for (const g of gameRows.results) {
    const key = (home: unknown, away: unknown) => `${g.match_day_id}|${home}|${away}`
    const entry = {
      id: g.id as string, date: (g.date as string | null) ?? null,
      ffttId: (g.game_id as string | null) ?? null,
    }
    existingByPairing.set(key(g.home_team_id, g.away_team_id), entry)
    existingByPairing.set(key(g.away_team_id, g.home_team_id), entry)
  }
  const gameIds = ffttGameIds

  const newClubIdentifiers = new Set<string>()
  const newTeamKeys = new Set<string>()
  const groups = ctxs.map((ctx) => {
    if (ctx.error || !ctx.group || !ctx.matches) {
      return {
        groupId: ctx.groupId,
        error: ctx.error ?? 'group_not_found',
        // Present whenever the group exists locally — lets the UI name the
        // row ("GE 2 Phase 1 · Poule 9") instead of showing a raw id.
        ...(ctx.group ? { groupNumber: ctx.group.number } : {}),
        ...(ctx.divisionName ? { divisionName: ctx.divisionName } : {}),
      }
    }
    const rounds = new Set<number>()
    let newGames = 0, existingGames = 0, newMatchDays = 0, dateMismatches = 0, ffttIdsToLink = 0
    const groupNewTeams = new Set<string>()
    const seenRounds = new Set<number>()
    for (const m of ctx.matches) {
      rounds.add(m.round)
      if (!seenRounds.has(m.round)) {
        seenRounds.add(m.round)
        if (!matchDayKeys.has(`${ctx.groupId}|${m.round}`)) newMatchDays++
      }
      // Already here, by FFTT match id or by pairing on the same journée.
      const mdId = matchDayIdByKey.get(`${ctx.groupId}|${m.round}`)
      const homeId = resolver.resolve(m.home, ctx.phaseId!, ctx.competitionId)
      const awayId = resolver.resolve(m.away, ctx.phaseId!, ctx.competitionId)
      const byPairing = mdId && homeId && awayId
        ? existingByPairing.get(`${mdId}|${homeId}|${awayId}`)
        : undefined
      if (gameIds.has(m.id) || byPairing) {
        existingGames++
        // Present but with no FFTT match id — imported from a document. The
        // import adopts the id (#294), which is real work even when there is
        // nothing new to create, so the preview has to report it or the
        // confirm button stays disabled and the link never happens.
        if (byPairing && !byPairing.ffttId) ffttIdsToLink++
        const storedDate = byPairing
          ? byPairing.date
          : gameRows.results.find((g) => (g.game_id ?? g.id) === m.id)?.date ?? null
        // Compare against the date an import would actually write — the home
        // club's day, not FFTT's nominal weekend (#299). Comparing to m.date
        // raw reported every correctly-shifted home fixture as "à une autre
        // date", offering to move it back onto the Sunday.
        const wouldWrite = homeGameDate(m.date, resolver.defaultDayOf(homeId ?? ''))
        if (storedDate && storedDate !== wouldWrite) dateMismatches++
      } else newGames++
      for (const side of [m.home, m.away]) {
        if (resolver.resolve(side, ctx.phaseId!, ctx.competitionId)) continue
        groupNewTeams.add(`${side.clubIdentifier}|${side.teamName}`)
        newTeamKeys.add(`${side.clubIdentifier}|${side.teamName}|${ctx.phaseId}`)
        if (side.clubIdentifier && !resolver.clubByAffiliation.has(side.clubIdentifier)) {
          newClubIdentifiers.add(side.clubIdentifier)
        }
      }
    }
    // What the import would REMOVE (#422): fixtures the pool no longer has,
    // and teams the repêchage moved out of it. Never in single-team mode —
    // that scope only sees a slice of the calendar, so everything else in the
    // pool would read as gone.
    let obsolete = { ids: [] as string[], manual: 0 }
    let departing: string[] = []
    if (!onlyTeamId) {
      const sourceRounds = ffttSourceRounds(
        ctx.matches,
        (side) => resolver.resolve(side, ctx.phaseId!, ctx.competitionId),
        (round) => matchDayIdByKey.get(`${ctx.groupId}|${round}`),
      )
      obsolete = obsoleteGames(existingByGroup.get(ctx.groupId) ?? [], sourceRounds)
      departing = departingTeamIds(ctx.group.teamIds, playingTeamIds(sourceRounds))
    }

    return {
      groupId: ctx.groupId,
      groupNumber: ctx.group.number,
      divisionName: ctx.divisionName,
      rounds: rounds.size,
      matches: ctx.matches.length,
      newMatchDays,
      newGames,
      existingGames,
      /** Present locally, absent from the pool FFTT now publishes (#422). */
      obsoleteGames: obsolete.ids.length,
      /** Of those, how many carry a slot agreed by hand (#294). */
      obsoleteManualGames: obsolete.manual,
      /** Teams of the group playing none of the pool's matches any more (#422). */
      departingTeams: departing.length,
      // Already present but on another date than FFTT now publishes (#289) —
      // a PDF calendar's real slot, or a genuine reschedule. Never applied
      // silently; the import only touches them when asked.
      dateMismatches,
      /** Existing games that would gain their FFTT match id (#294). */
      ffttIdsToLink,
      newTeams: groupNewTeams.size,
    }
  })

  return c.json({ groups, totals: { newClubs: newClubIdentifiers.size, newTeams: newTeamKeys.size } })
})

// POST /games/import — re-fetches from FFTT (never trusts a client list),
// auto-creates missing opponent clubs/teams, and inserts the games not
// already present (matched by FFTT match id, or same pairing on the same
// journée for manually created ones). Scores are not imported here (#231) —
// results come from « Résultats FFTT » (#804), through /games/:id/score; manual
// game times are never touched. Each game owns its own date (#271); a
// journée's (match_day's) date is derived — recomputed from its games by
// matchDayDateRecomputeStmt — so a round staggered across several real dates
// no longer collapses onto whichever match was imported last.
app.post('/games/import', async (c) => {
  const b = await c.req.json()
  const groupIds = parseGroupIds(b.groupIds)
  if (groupIds.length === 0) return c.json({ error: 'invalid_params' }, 400)
  // Every poule the import touches must be one the caller plays in (#577), not
  // merely one of them: the run writes both sides of every fixture it creates,
  // and `removeObsolete` can delete a whole calendar.
  const importViewer = await judgedFor(c.env.DB, managingViewer(c), 'groups', groupIds)
  for (const groupId of groupIds) {
    if (!administersAny(importViewer, await clubsInGroups(c.env.DB, [groupId]))) {
      return c.json(notAllowed, 403)
    }
  }
  const onlyTeamId = typeof b.teamId === 'string' && b.teamId ? b.teamId : null
  // Opt-in (#289): an existing game's date is only replaced by FFTT's when
  // asked. A PDF calendar states the real slot — day AND time — while FFTT
  // publishes a nominal weekend date, so overwriting by default would trade
  // good data for worse. Left off, a re-import still adds what is missing.
  const updateDates = b.updateDates === true
  // Opt-in too (#422): a pool rebuilt mid-season leaves fixtures that are no
  // longer played and teams that left. Nothing is ever removed unless asked,
  // and never in single-team mode, which sees only part of the calendar.
  const removeObsolete = b.removeObsolete === true && !onlyTeamId
  const db = c.env.DB
  const ctxs = await gamesImportContext(db, groupIds, b.pools, onlyTeamId)

  const [clubRows, teamRows, mdRows, gameRows] = await Promise.all([
    db.prepare('SELECT id, affiliation_number FROM clubs').all(),
    db.prepare(TEAMS_WITH_COMPETITION_SQL).all(),
    db.prepare('SELECT id, group_id, number, date FROM match_days').all(),
    db.prepare('SELECT id, match_day_id, home_team_id, away_team_id, date, game_id, source FROM games').all(),
  ])
  const resolver = makeTeamResolver(clubRows.results, teamRows.results)
  const existingByGroup = gamesByGroupId(mdRows.results, gameRows.results)
  const matchDayByKey = new Map(mdRows.results.map((m) => [`${m.group_id}|${m.number}`, m]))
  const gameIds = new Set(gameRows.results.map((g) => g.id as string))
  const existingGameDateById = new Map(gameRows.results.map((g) => [g.id as string, g.date as string | null]))
  // A slot agreed between clubs is never overwritten by an import (#294).
  const manualGameIds = new Set(
    gameRows.results.flatMap((g) => (g.source === 'manual' ? [g.id as string] : [])),
  )
  /** Games that carry no FFTT match id yet and can adopt the one FFTT just gave. */
  const ffttIdBackfill: Array<{ id: string; ffttId: string }> = []
  let manualKept = 0
  const pairingsByMatchDay = new Map<string, Set<string>>()
  // The row behind a pairing, so its date can be adjusted rather than only
  // recognised (#289).
  const existingGameByPairing = new Map<string, { id: string; date: string | null; ffttId: string | null; source: string | null }>()
  for (const g of gameRows.results) {
    const key = g.match_day_id as string
    if (!pairingsByMatchDay.has(key)) pairingsByMatchDay.set(key, new Set())
    pairingsByMatchDay.get(key)!.add(`${g.home_team_id}|${g.away_team_id}`)
    pairingsByMatchDay.get(key)!.add(`${g.away_team_id}|${g.home_team_id}`)
    const entry = {
      id: g.id as string, date: (g.date as string | null) ?? null,
      ffttId: (g.game_id as string | null) ?? null, source: (g.source as string | null) ?? null,
    }
    existingGameByPairing.set(`${key}|${g.home_team_id}|${g.away_team_id}`, entry)
    existingGameByPairing.set(`${key}|${g.away_team_id}|${g.home_team_id}`, entry)
  }

  const createdClubs: Array<Record<string, unknown>> = []
  /** Clubs found again, with the name the FFTT prints for them (#704). */
  const foundClubNames = new Map<string, string>()
  const createdTeams: Array<Record<string, unknown>> = []
  const createdMatchDays: Array<Record<string, unknown>> = []
  const updatedMatchDays: Array<Record<string, unknown>> = []
  const createdGames: Array<Record<string, unknown>> = []
  const updatedGames: Array<{ id: string; date: string }> = []
  // Every match_day that gained a new game or had an existing game's date
  // change — recomputed (derived date) after the batch, then re-read to
  // build the response's created/updatedMatchDays from the authoritative DB
  // state rather than JS-side guesswork.
  const touchedMatchDayIds = new Set<string>()
  const touchedGroups = new Map<string, { id: string; divisionId: string; number: number; teamIds: string[]; isArchived: boolean }>()
  const skippedGroups: Array<{ groupId: string; reason: GamesGroupError }> = []
  let existingGames = 0, skippedMatches = 0
  /** Fixtures the pool no longer has, removed only when asked (#422). */
  const obsoleteGameIds: string[] = []
  let obsoleteManualGames = 0
  /** Teams dropped from a group's roster because the pool changed (#422). */
  let departedTeams = 0

  // Auto-created club ids are FFTT-aligned on the affiliation number, which
  // doubles as the natural dedup key across groups in one import.
  const clubIdFor = (side: FfttMatchTeam): string | null => {
    if (!side.clubIdentifier) return null
    const printed = side.clubName || side.teamName.replace(/\s*\(?\d+\)?\s*$/, '')
    const existing = resolver.clubByAffiliation.get(side.clubIdentifier)
    if (existing) {
      if (printed) foundClubNames.set(existing, printed)
      return existing
    }
    const id = `club-fftt-${side.clubIdentifier}`
    const displayName = clubNameFromFederation(printed)
    createdClubs.push({ id, affiliationNumber: side.clubIdentifier, displayName, isArchived: false, addresses: [], channels: [] })
    resolver.clubByAffiliation.set(side.clubIdentifier, id)
    return id
  }

  for (const ctx of ctxs) {
    if (ctx.error || !ctx.group || !ctx.matches || !ctx.phaseId) {
      skippedGroups.push({ groupId: ctx.groupId, reason: ctx.error ?? 'group_not_found' })
      continue
    }
    const group = touchedGroups.get(ctx.groupId) ??
      { ...ctx.group, isArchived: false, teamIds: [...ctx.group.teamIds] }

    // NOT named teamIdFor: it used to be, which shadowed the imported
    // teamIdFor(clubId, phaseId, number) and turned the call below into a
    // recursive one with the wrong arguments. It returned null, and every
    // opponent team was inserted with a NULL id (#284).
    const resolveOrCreateTeam = (side: FfttMatchTeam): string | null => {
      const existing = resolver.resolve(side, ctx.phaseId!, ctx.competitionId)
      if (existing) return existing
      const clubId = clubIdFor(side)
      if (!clubId || side.teamNumber === null) return null
      // Derived from (club, phase, number) (#282), which is phase-scoped by
      // construction — the old "suffix the FFTT id when it's taken" hack is
      // gone. The FFTT team id lives in team_id. Another championship's team
      // of that number already holding the id, this one takes the next (#855).
      const id = freeTeamId(
        (taken) => resolver.teamIds.has(taken), clubId, ctx.phaseId!, side.teamNumber, ctx.competitionId ?? side.teamId,
      )
      // Belt and braces (#284): never queue a team without an id. The bug this
      // guards against pushed 84 NULL-id rows into production before anyone
      // noticed, because the caller only checks the RETURN value.
      if (!id) return null
      createdTeams.push({
        id, teamId: side.teamId, clubId, phaseId: ctx.phaseId, number: side.teamNumber,
        groupId: group.id, gameLocationId: '',
        defaultDay: '', defaultTime: '', captainId: '', playerIds: [], isArchived: false,
      })
      resolver.register(id, clubId, side.teamNumber, ctx.phaseId!, side.teamId, '', ctx.competitionId)
      if (!group.teamIds.includes(id)) group.teamIds.push(id)
      touchedGroups.set(group.id, group)
      return id
    }

    for (const m of ctx.matches) {
      const mdKey = `${ctx.groupId}|${m.round}`
      let md = matchDayByKey.get(mdKey)
      if (!md) {
        md = { id: `md-fftt-${ctx.groupId}-r${m.round}`, group_id: ctx.groupId, number: m.round, date: m.date }
        matchDayByKey.set(mdKey, md)
        createdMatchDays.push({ id: md.id, groupId: ctx.groupId, number: m.round, date: m.date })
        touchedMatchDayIds.add(md.id as string)
      }

      if (gameIds.has(m.id)) {
        existingGames++
        if (manualGameIds.has(m.id)) manualKept++
        else if (updateDates) {
          // Re-dating must apply the SAME rule as creating (#299): the home
          // club plays on its own day, so FFTT's nominal weekend date moves
          // back to it. Writing m.date raw here undid the shift the creating
          // import had already applied — a second run put every home fixture
          // back on the Sunday.
          const at = homeGameDate(m.date, resolver.defaultDayOf(resolver.resolve(m.home, ctx.phaseId!, ctx.competitionId) ?? ''))
          if (existingGameDateById.get(m.id) !== at) {
            updatedGames.push({ id: m.id, date: at })
            touchedMatchDayIds.add(md.id as string)
          }
        }
        continue
      }
      const homeId = resolveOrCreateTeam(m.home)
      const awayId = resolveOrCreateTeam(m.away)
      if (!homeId || !awayId) { skippedMatches++; continue }
      // A game for the same pairing on the same journée already exists —
      // created by hand or by the PDF import, which carries no FFTT match id.
      // Never duplicate it; adjust its date only when asked (#289).
      const pairings = pairingsByMatchDay.get(md.id as string)
      if (pairings?.has(`${homeId}|${awayId}`)) {
        existingGames++
        const existing = existingGameByPairing.get(`${md.id}|${homeId}|${awayId}`)
        // Adopt the FFTT match id (#294): a game created from a PDF has none,
        // so every later import had to fall back to matching by pairing. Once
        // it carries the id, the stronger key applies — and this says nothing
        // about the slot, so it happens even for a manually agreed one.
        if (existing && !existing.ffttId) ffttIdBackfill.push({ id: existing.id, ffttId: m.id })
        if (existing?.source === 'manual') manualKept++
        else if (updateDates && existing) {
          // Same shift as on creation (#299).
          const at = homeGameDate(m.date, resolver.defaultDayOf(homeId))
          if (existing.date !== at) {
            updatedGames.push({ id: existing.id, date: at })
            touchedMatchDayIds.add(md.id as string)
          }
        }
        continue
      }
      if (!pairingsByMatchDay.has(md.id as string)) pairingsByMatchDay.set(md.id as string, new Set())
      pairingsByMatchDay.get(md.id as string)!.add(`${homeId}|${awayId}`)
      pairingsByMatchDay.get(md.id as string)!.add(`${awayId}|${homeId}`)
      gameIds.add(m.id)
      // Derived local id, FFTT match id kept in game_id (#282) — the dedup
      // above still matches on the FFTT id, which is why it has its own column.
      // The home team plays on its own day (#287): FFTT's nominal weekend
      // date moves back to the preceding occurrence of default_day. Away games
      // keep FFTT's date — they are played at the opponent's venue on the
      // opponent's day.
      createdGames.push({
        id: gameIdFor(md.id as string, homeId, awayId), gameId: m.id,
        matchDayId: md.id, homeTeamId: homeId, awayTeamId: awayId,
        date: homeGameDate(m.date, resolver.defaultDayOf(homeId)),
      })
      touchedMatchDayIds.add(md.id as string)
    }

    // The other direction (#422): what this pool no longer holds. Computed
    // after the loop, so the resolver already knows the opponents this run
    // created — an unresolved side then means a team that is genuinely not
    // ours, not one we simply hadn't created yet.
    if (removeObsolete) {
      const sourceRounds = ffttSourceRounds(
        ctx.matches,
        (side) => resolver.resolve(side, ctx.phaseId!, ctx.competitionId),
        (round) => matchDayByKey.get(`${ctx.groupId}|${round}`)?.id as string | undefined,
      )
      const groupGames = existingByGroup.get(ctx.groupId) ?? []
      const obsolete = obsoleteGames(groupGames, sourceRounds)
      obsoleteGameIds.push(...obsolete.ids)
      obsoleteManualGames += obsolete.manual
      const departing = new Set(departingTeamIds(group.teamIds, playingTeamIds(sourceRounds)))
      if (departing.size) {
        // Only the group's membership: the team row stays, it may belong to a
        // club that uses the app, with its own roster and captain.
        group.teamIds = group.teamIds.filter((id) => !departing.has(id))
        departedTeams += departing.size
        touchedGroups.set(group.id, group)
      }
      // Their journées lose a game, so their derived date is recomputed too.
      const matchDayOf = new Map(groupGames.map((g) => [g.id, g.matchDayId]))
      for (const id of obsolete.ids) touchedMatchDayIds.add(matchDayOf.get(id)!)
    }
  }

  // Journées whose last game just went (#422) — an empty journée is a shell
  // the UI would still list. Computed across every touched group at once,
  // against the games this run creates as well as the ones it removes.
  const emptiedMatchDays = removeObsolete
    ? emptiedMatchDayIds(
        [...existingByGroup.values()].flat(), obsoleteGameIds,
        createdGames.map((g) => ({ matchDayId: g.matchDayId as string })),
      )
    : []

  const stmts = [
    // OR IGNORE on clubs/teams/match_days/games: their ids are fully
    // deterministic (club-fftt-<affiliation>, the FFTT team id, md-fftt-<group>-r<round>,
    // the FFTT match id), so a leftover/stale row this request's own
    // freshly-queried resolver didn't happen to recognize (e.g. a club row
    // from another import path with a mismatched/missing affiliation number)
    // can never collide with different data, only with itself; ignoring the
    // redundant insert keeps this safe instead of a hard 500 (see the same
    // pattern in /schedule-documents/import).
    ...createdClubs.map((cl) =>
      db.prepare('INSERT OR IGNORE INTO clubs (id, affiliation_number, display_name, is_archived) VALUES (?, ?, ?, 0)')
        .bind(cl.id, cl.affiliationNumber, cl.displayName)),
    ...[...foundClubNames].map(([id, raw]) => renameShoutingClub(db, id, raw)),
    ...createdTeams.map((t) =>
      db.prepare(
        `INSERT OR IGNORE INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, is_archived, team_id)
         VALUES (?, ?, ?, ?, ?, '', '', '', '', '[]', 0, ?)`,
      ).bind(t.id, t.clubId, t.phaseId, t.number, t.groupId, t.teamId ?? null)),
    ...[...touchedGroups.values()].map((g) =>
      db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?').bind(jsonStr(g.teamIds), g.id)),
    ...createdMatchDays.map((m) =>
      db.prepare('INSERT OR IGNORE INTO match_days (id, group_id, number, date) VALUES (?, ?, ?, ?)')
        .bind(m.id, m.groupId, m.number, m.date)),
    ...createdGames.map((g) =>
      db.prepare("INSERT OR IGNORE INTO games (id, match_day_id, home_team_id, away_team_id, time, date, game_id, source) VALUES (?, ?, ?, ?, NULL, ?, ?, 'fftt')")
        .bind(g.id, g.matchDayId, g.homeTeamId, g.awayTeamId, g.date, g.gameId ?? null)),
    ...updatedGames.map((g) =>
      // Re-dated from FFTT, so that is now the source of the slot.
      db.prepare("UPDATE games SET date = ?, source = 'fftt' WHERE id = ?").bind(g.date, g.id)),
    // Adopt the FFTT match id where the game had none (#294).
    ...ffttIdBackfill.map((g) =>
      db.prepare('UPDATE games SET game_id = ? WHERE id = ? AND game_id IS NULL').bind(g.ffttId, g.id)),
    // Fixtures the pool no longer holds, with their availabilities and
    // compositions, then the journées they leave empty (#422).
    ...clearGamesByIds(db, obsoleteGameIds),
    ...deleteMatchDaysByIds(db, emptiedMatchDays),
    // Last: recompute every touched journée's derived date from its (now
    // fully written) games.
    ...[...touchedMatchDayIds].map((id) => matchDayDateRecomputeStmt(db, id)),
  ]
  try {
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50))
  } catch (err) {
    console.error('games/import batch failed', err)
    await reportServerError(c, err)
    return c.json({ error: 'import_failed', message: err instanceof Error ? err.message : String(err) }, 500)
  }

  // Re-read every touched match_day's authoritative (derived) date rather
  // than recomputing it in JS — one source of truth (SQL), and it's what
  // gives a brand-new round the right date even when its matches were
  // processed out of date order.
  if (touchedMatchDayIds.size) {
    const ids = [...touchedMatchDayIds]
    const fresh = await db.prepare(
      `SELECT id, group_id, number, date FROM match_days WHERE id IN (${ids.map(() => '?').join(',')})`,
    ).bind(...ids).all()
    const createdMatchDayIds = new Set(createdMatchDays.map((m) => m.id as string))
    const priorDateById = new Map(mdRows.results.map((m) => [m.id as string, m.date as string]))
    for (const row of fresh.results) {
      const id = row.id as string
      const created = createdMatchDayIds.has(id) ? createdMatchDays.find((m) => m.id === id) : undefined
      if (created) {
        created.date = row.date
      } else if (priorDateById.get(id) !== row.date) {
        updatedMatchDays.push({ id, groupId: row.group_id, number: row.number, date: row.date })
      }
    }
  }

  return c.json({
    createdClubs,
    createdTeams,
    // Groups whose team list changed, in their final state (client-side upsert).
    groups: [...touchedGroups.values()],
    createdMatchDays,
    updatedMatchDays,
    createdGames,
    updatedGames,
    skippedGroups,
    existingGames,
    /** Fixtures removed because the pool no longer holds them (#422). */
    deletedGames: obsoleteGameIds,
    /** Of those, how many carried a slot agreed by hand. */
    deletedManualGames: obsoleteManualGames,
    /** Journées deleted because they were left with no game at all. */
    deletedMatchDays: emptiedMatchDays,
    /** Teams dropped from a group's roster, having left the pool. */
    departedTeams,
    /** Already present and agreed by hand, so left exactly as they are (#294). */
    manualKept,
    /** Games that gained their FFTT match id in this run (#294). */
    ffttIdsBackfilled: ffttIdBackfill.length,
    skippedMatches,
  })
})

// --- Schedule document import (#260) ---
// Alternative to the FFTT-API-based imports above: the browser parses an
// uploaded PDF/image (a poule schedule sheet) with a regex parser targeting
// FFTT's own export template (no LLM — see src/lib/ffttScheduleDocument.ts)
// and the admin confirms, per document, which existing phase/division/group
// it maps to (or that new ones should be created). The document never
// carries genuine FFTT ids for division/pool/team/match — only the club
// affiliation number is a real, stable FFTT identifier — so this reuses the
// *matching logic* of the imports above (makeTeamResolver, club-by-affiliation,
// team-by-club-number-phase) but not their NUMERIC_ID-gated payload shapes,
// which assume every id is FFTT-issued.

interface ScheduleDocTeamInput { name: string; number: number; affiliationNumber: string; day: string; time: string }
interface ScheduleDocMatchInput { homeName: string; homeNumber: number; awayName: string; awayNumber: number; date: string | null; time: string }
interface ScheduleDocJourneeInput { number: number; date: string; matches: ScheduleDocMatchInput[] }
interface ScheduleDocInput {
  seasonId: string
  phaseNumber: number
  /** Existing division chosen by the admin; null to create one from newDivisionLabel. */
  divisionId: string | null
  newDivisionLabel: string
  /** Existing group chosen by the admin; null to create one numbered newGroupNumber. */
  groupId: string | null
  newGroupNumber: number | null
  teams: ScheduleDocTeamInput[]
  journees: ScheduleDocJourneeInput[]
}

function parseScheduleDocTeams(raw: unknown): ScheduleDocTeamInput[] {
  if (!Array.isArray(raw)) return []
  const out: ScheduleDocTeamInput[] = []
  for (const t of raw.slice(0, 20)) {
    if (!t || typeof t !== 'object') continue
    const x = t as Record<string, unknown>
    if (typeof x.name !== 'string' || !x.name.trim()) continue
    if (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 1 || x.number > 99) continue
    if (typeof x.affiliationNumber !== 'string' || !/^\d{8}$/.test(x.affiliationNumber)) continue
    out.push({
      name: x.name.trim().slice(0, 80), number: x.number, affiliationNumber: x.affiliationNumber,
      // "Samedi" / "16h00" from the roster table (#294).
      day: typeof x.day === 'string' ? x.day.trim().slice(0, 12) : '',
      time: typeof x.time === 'string' ? x.time.trim().slice(0, 10) : '',
    })
  }
  return out
}

function parseScheduleDocJournees(raw: unknown): ScheduleDocJourneeInput[] {
  if (!Array.isArray(raw)) return []
  const out: ScheduleDocJourneeInput[] = []
  for (const j of raw.slice(0, 20)) {
    if (!j || typeof j !== 'object') continue
    const x = j as Record<string, unknown>
    if (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 1 || x.number > 99) continue
    if (typeof x.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) continue
    const matches: ScheduleDocMatchInput[] = []
    if (Array.isArray(x.matches)) {
      for (const m of x.matches.slice(0, 20)) {
        if (!m || typeof m !== 'object') continue
        const y = m as Record<string, unknown>
        if (typeof y.homeName !== 'string' || !y.homeName.trim()) continue
        if (typeof y.homeNumber !== 'number' || !Number.isInteger(y.homeNumber)) continue
        if (typeof y.awayName !== 'string' || !y.awayName.trim()) continue
        if (typeof y.awayNumber !== 'number' || !Number.isInteger(y.awayNumber)) continue
        const date = typeof y.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(y.date) ? y.date : null
        matches.push({
          homeName: y.homeName.trim().slice(0, 80), homeNumber: y.homeNumber,
          awayName: y.awayName.trim().slice(0, 80), awayNumber: y.awayNumber, date,
          // "19h30" and the like; kept short and free-form, same as the team
          // default it stands in for.
          time: typeof y.time === 'string' ? y.time.trim().slice(0, 10) : '',
        })
      }
    }
    out.push({ number: x.number, date: x.date, matches })
  }
  return out
}

function parseScheduleDocInput(raw: unknown): ScheduleDocInput | null {
  if (!raw || typeof raw !== 'object') return null
  const x = raw as Record<string, unknown>
  if (typeof x.seasonId !== 'string' || !/^\d{1,3}$/.test(x.seasonId)) return null
  if (typeof x.phaseNumber !== 'number' || !FFTT_PHASES.some((p) => Number(p.id) === x.phaseNumber)) return null
  const divisionId = typeof x.divisionId === 'string' && x.divisionId ? x.divisionId : null
  const newDivisionLabel = typeof x.newDivisionLabel === 'string' ? x.newDivisionLabel.trim().slice(0, 80) : ''
  if (!divisionId && !newDivisionLabel) return null
  const groupId = typeof x.groupId === 'string' && x.groupId ? x.groupId : null
  const newGroupNumber = typeof x.newGroupNumber === 'number'
    && Number.isInteger(x.newGroupNumber) && x.newGroupNumber >= 1 && x.newGroupNumber <= 99
    ? x.newGroupNumber : null
  if (!groupId && newGroupNumber === null) return null
  return {
    seasonId: x.seasonId, phaseNumber: x.phaseNumber, divisionId, newDivisionLabel, groupId, newGroupNumber,
    teams: parseScheduleDocTeams(x.teams), journees: parseScheduleDocJournees(x.journees),
  }
}

// The roster table and each journée's match rows are read by separate OCR
// passes over the same document, so the same team name can come back with
// slightly different spacing/punctuation each time it's read (confirmed
// against a real upload: one journée's mention of an otherwise-fine team
// silently failed to join because that one occurrence read with different
// whitespace) — normalize away everything but the letters/digits before
// keying the join, rather than requiring an exact string match.
function normalizeTeamNameKey(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

// Standard edit distance (insert/delete/substitute), used only as the
// fallback below when the exact normalized key misses.
function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const dp = new Array(b.length + 1)
  for (let j = 0; j <= b.length; j++) dp[j] = j
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j]
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j - 1], dp[j])
      prev = temp
    }
  }
  return dp[b.length]
}

// Confirmed against a real upload: the roster table and each journ\u00e9e's match
// rows are read by separate OCR passes, and normalizeTeamNameKey only
// absorbs spacing/punctuation drift between them \u2014 it can't fix an outright
// wrong letter ("ILLZACH TTSIB" on the roster line vs "ILLZACH TTSJB" on
// every single match line, an OCR I/J mix-up). When the exact key misses,
// fall back to the closest roster name *with the same team number* by edit
// distance \u2014 team number is a reliable, purely numeric anchor, so this only
// ever resolves ambiguity between candidates that already agree on it, and
// the distance cap keeps it to "one OCR slip", not "a different team".
function closestRosterNameForNumber(
  targetNormalized: string, candidates: Array<{ normalizedName: string; teamId: string }>,
): string | null {
  let best: { teamId: string; distance: number } | null = null
  for (const cand of candidates) {
    const distance = levenshtein(targetNormalized, cand.normalizedName)
    if (!best || distance < best.distance) best = { teamId: cand.teamId, distance }
  }
  if (!best) return null
  const maxAllowed = Math.max(1, Math.floor(targetNormalized.length * 0.2))
  return best.distance <= maxAllowed ? best.teamId : null
}

app.post('/schedule-documents/import', async (c) => {
  const b = await c.req.json<Record<string, unknown>>()
  const schedules = (Array.isArray(b.schedules) ? b.schedules.slice(0, 10) : [])
    .map(parseScheduleDocInput)
    .filter((s): s is ScheduleDocInput => s !== null)
  if (schedules.length === 0) return c.json({ error: 'invalid_params' }, 400)
  // Two rules in one route (#577). A schedule filed into an existing poule is
  // that poule's clubs' business; one that would mint a division or a group is
  // the competition's skeleton, and #576 says who builds that.
  const docViewer = await judgedFor(c.env.DB, managingViewer(c), 'groups', schedules.map((x) => x.groupId))
  for (const schedule of schedules) {
    if (!schedule.divisionId || !schedule.groupId) {
      if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
      continue
    }
    if (!administersAny(docViewer, await clubsInGroups(c.env.DB, [schedule.groupId]))) {
      return c.json(notAllowed, 403)
    }
  }
  // Opt-in, mirroring the FFTT import (#289/#294): the document is
  // authoritative on day and time, but refreshing an existing game is still
  // the user's call.
  const updateSlots = b.updateSlots === true
  // Opt-in as well (#422): a reissued calendar ("ANNULE ET REMPLACE") states a
  // pool whose composition changed, so what it no longer holds is gone —
  // fixtures and teams alike. Never applied unless asked.
  const removeObsolete = b.removeObsolete === true

  const db = c.env.DB
  const [seasonRows, phaseRows, divisionRows, groupRows, clubRows, teamRows, mdRows, gameRows] = await Promise.all([
    db.prepare('SELECT id, display_name FROM seasons').all(),
    db.prepare('SELECT id, season_id, name, display_name, status FROM phases').all(),
    db.prepare('SELECT id, phase_id, display_name, rank, players_per_game, competition_id FROM divisions').all(),
    db.prepare('SELECT id, division_id, number, team_ids FROM groups').all(),
    db.prepare('SELECT id, affiliation_number FROM clubs').all(),
    db.prepare(TEAMS_WITH_COMPETITION_SQL).all(),
    db.prepare('SELECT id, group_id, number, date FROM match_days').all(),
    db.prepare('SELECT id, match_day_id, home_team_id, away_team_id, date, time, source FROM games').all(),
  ])

  const seasonById = new Map(seasonRows.results.map((s) => [s.id as string, s]))
  const phaseExists = new Set(phaseRows.results.map((p) => p.id as string))
  const divisionExists = new Set(divisionRows.results.map((d) => d.id as string))
  /** The championship each division is filed under: its teams' numbering (#855). */
  const competitionOfDivisionId = new Map(divisionRows.results.map((d) => [d.id as string, (d.competition_id as string | null) ?? null]))
  const divisionMaxRankByPhase = new Map<string, number>()
  for (const d of divisionRows.results) {
    const k = d.phase_id as string
    divisionMaxRankByPhase.set(k, Math.max(divisionMaxRankByPhase.get(k) ?? 0, d.rank as number))
  }
  type GroupState = { id: string; divisionId: string; number: number; teamIds: string[]; isArchived: boolean }
  const groupById = new Map<string, GroupState>(groupRows.results.map((g) => [g.id as string, {
    id: g.id as string, divisionId: g.division_id as string, number: g.number as number,
    teamIds: jsonParseIds(g.team_ids), isArchived: false,
  }]))
  const groupNumbersByDivision = new Map<string, Set<number>>()
  for (const g of groupById.values()) {
    if (!groupNumbersByDivision.has(g.divisionId)) groupNumbersByDivision.set(g.divisionId, new Set())
    groupNumbersByDivision.get(g.divisionId)!.add(g.number)
  }
  const resolver = makeTeamResolver(clubRows.results, teamRows.results)
  const existingByGroup = gamesByGroupId(mdRows.results, gameRows.results)
  const matchDayByKey = new Map(mdRows.results.map((m) => [`${m.group_id}|${m.number}`, m]))
  const pairingsByMatchDay = new Map<string, Set<string>>()
  /** Existing games by (journée, home, away), so the document — which is
   *  authoritative on day and time — can refresh them instead of skipping. */
  const docExistingByPairing = new Map<string, { id: string; date: string | null; time: string | null; source: string | null }>()
  for (const g of gameRows.results) {
    const key = g.match_day_id as string
    if (!pairingsByMatchDay.has(key)) pairingsByMatchDay.set(key, new Set())
    pairingsByMatchDay.get(key)!.add(`${g.home_team_id}|${g.away_team_id}`)
    pairingsByMatchDay.get(key)!.add(`${g.away_team_id}|${g.home_team_id}`)
    const entry = {
      id: g.id as string, date: (g.date as string | null) ?? null,
      time: (g.time as string | null) ?? null, source: (g.source as string | null) ?? null,
    }
    docExistingByPairing.set(`${key}|${g.home_team_id}|${g.away_team_id}`, entry)
    docExistingByPairing.set(`${key}|${g.away_team_id}|${g.home_team_id}`, entry)
  }

  const createdPhases: Array<{ id: string; seasonId: string; name: string; displayName: string; status: string }> = []
  const createdDivisions: Array<{ id: string; phaseId: string; displayName: string; rank: number; playersPerGame: number; isArchived: boolean }> = []
  const createdGroupIds = new Set<string>()
  const createdClubs: Array<{ id: string; affiliationNumber: string; displayName: string; isArchived: boolean; addresses: []; channels: [] }> = []
  /** Clubs found again, with the name the document prints for them (#704). */
  const foundClubNames = new Map<string, string>()
  const createdTeams: Array<Record<string, unknown>> = []
  /** Existing teams with no playing day recorded, to seed from the roster (#294). */
  const teamDefaultsToFill: Array<{ id: string; day: string; time: string }> = []
  const touchedGroups = new Map<string, GroupState>()
  const createdMatchDays: Array<{ id: string; groupId: string; number: number; date: string }> = []
  const updatedMatchDays: Array<{ id: string; groupId: string; number: number; date: string }> = []
  const createdGames: Array<{ id: string; matchDayId: string; homeTeamId: string; awayTeamId: string; date: string | null; time?: string; gameId?: string }> = []
  // Every match_day that gained a game (created here, or an already-existing
  // one from an earlier FFTT/doc import) — recomputed (derived date) after
  // the batch, then re-read to build updatedMatchDays from the authoritative
  // DB state, same pattern as /games/import (#271).
  const touchedMatchDayIds = new Set<string>()
  const skippedSchedules: Array<{ index: number; reason: string }> = []
  const skippedMatchDetails: Array<{ side: 'home' | 'away'; name: string; number: number }> = []
  /** Existing games whose slot differs from the document's (#294). */
  let slotMismatches = 0
  /** Existing games left alone because their slot was agreed by hand. */
  let manualKept = 0
  const updatedGameSlots: Array<{ id: string; date: string | null; time: string | null }> = []
  let existingGames = 0
  let skippedMatches = 0
  /** Fixtures the document no longer states, removed only when asked (#422). */
  const obsoleteGameIds: string[] = []
  let obsoleteManualGames = 0
  /** Teams dropped from a group's roster because the pool changed (#422). */
  let departedTeams = 0

  let uidCounter = 0
  const localId = (prefix: string) => `${prefix}-doc-${Date.now()}-${uidCounter++}`

  const clubIdFor = (name: string, affiliationNumber: string): string => {
    const printed = name.replace(/\s*\d+\s*$/, '').trim() || name
    const existing = resolver.clubByAffiliation.get(affiliationNumber)
    if (existing) {
      foundClubNames.set(existing, printed)
      return existing
    }
    const id = `club-fftt-${affiliationNumber}`
    createdClubs.push({
      id, affiliationNumber, displayName: clubNameFromFederation(printed),
      isArchived: false, addresses: [], channels: [],
    })
    resolver.clubByAffiliation.set(affiliationNumber, id)
    return id
  }

  for (let i = 0; i < schedules.length; i++) {
    const s = schedules[i]
    const season = seasonById.get(s.seasonId)
    if (!season) { skippedSchedules.push({ index: i, reason: 'season_not_found' }); continue }

    const phaseId = localPhaseId(s.seasonId, s.phaseNumber)
    if (!phaseExists.has(phaseId)) {
      const phaseName = `Phase ${s.phaseNumber}`
      const displayName = `${season.display_name as string} ${phaseName}`
      phaseExists.add(phaseId)
      createdPhases.push({ id: phaseId, seasonId: s.seasonId, name: phaseName, displayName, status: 'upcoming' })
    }

    let divisionId = s.divisionId
    if (divisionId && !divisionExists.has(divisionId)) {
      skippedSchedules.push({ index: i, reason: 'division_not_found' }); continue
    }
    if (!divisionId) {
      const rank = (divisionMaxRankByPhase.get(phaseId) ?? 0) + 1
      divisionMaxRankByPhase.set(phaseId, rank)
      divisionId = localId('div')
      divisionExists.add(divisionId)
      createdDivisions.push({
        id: divisionId, phaseId, displayName: s.newDivisionLabel, rank,
        playersPerGame: PLAYERS_PER_GAME_DEFAULT, isArchived: false,
      })
    }

    let groupId = s.groupId
    if (groupId && !groupById.has(groupId)) { skippedSchedules.push({ index: i, reason: 'group_not_found' }); continue }
    if (!groupId) {
      const number = s.newGroupNumber!
      groupId = localId('group')
      const group: GroupState = { id: groupId, divisionId, number, teamIds: [], isArchived: false }
      groupById.set(groupId, group)
      createdGroupIds.add(groupId)
      if (!groupNumbersByDivision.has(divisionId)) groupNumbersByDivision.set(divisionId, new Set())
      groupNumbersByDivision.get(divisionId)!.add(number)
    }

    const group = touchedGroups.get(groupId) ?? { ...groupById.get(groupId)!, teamIds: [...groupById.get(groupId)!.teamIds] }

    // Resolve every roster team once, keyed by (normalized name, number) for
    // the match join below — see normalizeTeamNameKey for why the key isn't
    // the raw name. rosterByNumber backs the closestRosterNameForNumber
    // fallback when a match's own OCR reading of the name doesn't exactly
    // match the roster's.
    const teamKeyToId = new Map<string, string>()
    const rosterByNumber = new Map<number, Array<{ normalizedName: string; teamId: string }>>()
    for (const t of s.teams) {
      const side: FfttMatchTeam = {
        teamId: `doc-${t.affiliationNumber}-${t.number}`, teamName: t.name,
        teamNumber: t.number, clubIdentifier: t.affiliationNumber, clubName: t.name,
      }
      const competitionId = competitionOfDivisionId.get(divisionId) ?? null
      let teamId = resolver.resolve(side, phaseId, competitionId)
      if (!teamId) {
        const clubId = clubIdFor(t.name, t.affiliationNumber)
        // Derived (#282): the PDF path and the FFTT path now land on the same
        // id for the same team, instead of doc-* alongside the FFTT id. No
        // FFTT team id is available here, so team_id stays NULL. Followed by
        // the championship when another one's team holds that id (#855).
        teamId = freeTeamId((id) => resolver.teamIds.has(id), clubId, phaseId, t.number, competitionId ?? side.teamId)
        createdTeams.push({
          id: teamId, clubId, phaseId, number: t.number, groupId,
          // The roster states this club's playing day and time (#294), which
          // is what lets a fixture show a real slot instead of the journée's
          // week — an opponent created by the FFTT import has neither.
          gameLocationId: '', defaultDay: t.day, defaultTime: t.time,
          captainId: '', playerIds: [], isArchived: false,
        })
        resolver.register(teamId, clubId, t.number, phaseId, side.teamId, t.day, competitionId)
      } else if (t.day || t.time) {
        // Already known, but possibly without a playing day — adopt the
        // document's rather than leave the team blank. Never overwrite a day
        // already recorded: that one may have been set by hand.
        teamDefaultsToFill.push({ id: teamId, day: t.day, time: t.time })
      }
      if (!group.teamIds.includes(teamId)) group.teamIds.push(teamId)
      const normalizedName = normalizeTeamNameKey(t.name)
      teamKeyToId.set(`${normalizedName}|${t.number}`, teamId)
      if (!rosterByNumber.has(t.number)) rosterByNumber.set(t.number, [])
      rosterByNumber.get(t.number)!.push({ normalizedName, teamId })
    }
    touchedGroups.set(groupId, group)
    // The roster table IS the document's statement of the pool composition
    // (#422) — more direct than reading it back off the matches.
    const rosterTeamIds = [...new Set(teamKeyToId.values())]
    const docRounds: SourceRound[] = []

    const resolveMatchTeamId = (name: string, number: number): string | null => {
      const normalizedName = normalizeTeamNameKey(name)
      const exact = teamKeyToId.get(`${normalizedName}|${number}`)
      if (exact) return exact
      return closestRosterNameForNumber(normalizedName, rosterByNumber.get(number) ?? [])
    }

    for (const j of s.journees) {
      const mdKey = `${groupId}|${j.number}`
      let md = matchDayByKey.get(mdKey)
      if (!md) {
        md = { id: localId('md'), group_id: groupId, number: j.number, date: j.date }
        matchDayByKey.set(mdKey, md)
        createdMatchDays.push({ id: md.id as string, groupId, number: j.number, date: j.date })
        touchedMatchDayIds.add(md.id as string)
      }
      const sourceRound: SourceRound = { matchDayId: md.id as string, pairings: [] }
      docRounds.push(sourceRound)
      for (const m of j.matches) {
        const homeId = resolveMatchTeamId(m.homeName, m.homeNumber)
        const awayId = resolveMatchTeamId(m.awayName, m.awayNumber)
        // A team referenced in a match but absent from the roster table can't
        // be resolved to a club/affiliation — skip rather than guess, but
        // report exactly which side(s) and name/number: this used to fail
        // silently (or just as an opaque count), which made a single
        // OCR-garbled team name impossible to track down without re-reading
        // the raw OCR dump by hand.
        if (!homeId || !awayId) {
          skippedMatches++
          // Half-read journée (#422): a name the OCR mangled says nothing
          // about whether that fixture is still played, so this round is
          // excluded from the obsolescence comparison entirely.
          sourceRound.incomplete = true
          if (skippedMatchDetails.length < 30) {
            if (!homeId) skippedMatchDetails.push({ side: 'home', name: m.homeName, number: m.homeNumber })
            if (!awayId) skippedMatchDetails.push({ side: 'away', name: m.awayName, number: m.awayNumber })
          }
          continue
        }
        sourceRound.pairings.push({ homeTeamId: homeId, awayTeamId: awayId })
        const mdId = md.id as string
        const pairings = pairingsByMatchDay.get(mdId)
        // Dedup by pairing-on-journée, not by game id: unlike the FFTT games
        // import, these ids have no stable external source, so re-uploading
        // the same document must still recognize matches already imported.
        if (pairings?.has(`${homeId}|${awayId}`)) {
          existingGames++
          // The document states the real day and time, so an existing game
          // gets refreshed rather than skipped (#294) — but only when asked,
          // and never when its slot was agreed by hand.
          const existing = docExistingByPairing.get(`${mdId}|${homeId}|${awayId}`)
          const docDate = m.date ?? j.date
          if (existing) {
            if (existing.source === 'manual') manualKept++
            else if ((docDate && existing.date !== docDate) || (m.time && existing.time !== m.time)) {
              if (updateSlots) {
                updatedGameSlots.push({ id: existing.id, date: docDate, time: m.time || null })
                touchedMatchDayIds.add(mdId)
              } else slotMismatches++
            }
          }
          continue
        }
        if (!pairingsByMatchDay.has(mdId)) pairingsByMatchDay.set(mdId, new Set())
        pairingsByMatchDay.get(mdId)!.add(`${homeId}|${awayId}`)
        pairingsByMatchDay.get(mdId)!.add(`${awayId}|${homeId}`)
        // Derived (#282); a PDF calendar carries no FFTT match id, so gameId
        // stays undefined and the insert binds NULL.
        createdGames.push({
          id: gameIdFor(mdId, homeId, awayId), matchDayId: mdId,
          homeTeamId: homeId, awayTeamId: awayId, date: m.date ?? j.date,
          // A document states the real slot, so the game carries it outright
          // (#289) instead of leaning on the home club's defaults.
          time: m.time || undefined,
        })
        touchedMatchDayIds.add(mdId)
      }
    }

    // What this edition of the calendar no longer holds (#422). The roster
    // gives the pool's composition outright; the journées give the fixtures,
    // minus any round the OCR only half read.
    if (removeObsolete) {
      const obsolete = obsoleteGames(existingByGroup.get(groupId) ?? [], docRounds)
      obsoleteGameIds.push(...obsolete.ids)
      obsoleteManualGames += obsolete.manual
      const departing = new Set(departingTeamIds(group.teamIds, rosterTeamIds))
      if (departing.size) {
        // Group membership only — the team row belongs to its own club.
        group.teamIds = group.teamIds.filter((id) => !departing.has(id))
        departedTeams += departing.size
        touchedGroups.set(groupId, group)
      }
      const matchDayOf = new Map((existingByGroup.get(groupId) ?? []).map((g) => [g.id, g.matchDayId]))
      for (const id of obsolete.ids) touchedMatchDayIds.add(matchDayOf.get(id)!)
    }
  }

  // Journées left with no game at all once the obsolete ones are gone (#422).
  const emptiedMatchDays = removeObsolete
    ? emptiedMatchDayIds(
        [...existingByGroup.values()].flat(), obsoleteGameIds,
        createdGames.map((g) => ({ matchDayId: g.matchDayId })),
      )
    : []

  const stmts = [
    ...createdPhases.map((p) =>
      db.prepare("INSERT INTO phases (id, season_id, name, display_name, status) VALUES (?, ?, ?, ?, 'upcoming')")
        .bind(p.id, p.seasonId, p.name, p.displayName)),
    ...createdDivisions.map((d) =>
      db.prepare('INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, parent_id) VALUES (?, ?, ?, ?, ?, 0, NULL)')
        .bind(d.id, d.phaseId, d.displayName, d.rank, d.playersPerGame)),
    // OR IGNORE on clubs/teams: their ids are fully deterministic
    // (club-fftt-<affiliation>, and the FFTT-team-id-shaped doc-<affiliation>-<number>
    // for teams), so a leftover row from an earlier partial/retried import —
    // one this request's own freshly-queried resolver didn't happen to pick
    // up — can never collide with different data, only with itself; ignoring
    // the redundant insert keeps a retry safe instead of a hard 500.
    ...createdClubs.map((cl) =>
      db.prepare('INSERT OR IGNORE INTO clubs (id, affiliation_number, display_name, is_archived) VALUES (?, ?, ?, 0)')
        .bind(cl.id, cl.affiliationNumber, cl.displayName)),
    ...[...foundClubNames].map(([id, raw]) => renameShoutingClub(db, id, raw)),
    ...[...touchedGroups.values()].map((g) =>
      createdGroupIds.has(g.id)
        ? db.prepare('INSERT INTO groups (id, division_id, number, team_ids, is_archived) VALUES (?, ?, ?, ?, 0)')
          .bind(g.id, g.divisionId, g.number, jsonStr(g.teamIds))
        : db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?').bind(jsonStr(g.teamIds), g.id)),
    ...createdTeams.map((t) =>
      db.prepare(
        `INSERT OR IGNORE INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, is_archived, team_id)
         VALUES (?, ?, ?, ?, ?, '', '', '', '', '[]', 0, ?)`,
      ).bind(t.id, t.clubId, t.phaseId, t.number, t.groupId, t.teamId ?? null)),
    ...createdMatchDays.map((m) =>
      db.prepare('INSERT OR IGNORE INTO match_days (id, group_id, number, date) VALUES (?, ?, ?, ?)')
        .bind(m.id, m.groupId, m.number, m.date)),
    // Seed a playing day/time on teams that have none (#294) — COALESCE-style
    // guards so a value already recorded (possibly by hand) is never replaced.
    ...teamDefaultsToFill.filter((t) => !!t.day).map((t) =>
      db.prepare("UPDATE teams SET default_day = ? WHERE id = ? AND (default_day IS NULL OR default_day = '')").bind(t.day, t.id)),
    ...teamDefaultsToFill.filter((t) => !!t.time).map((t) =>
      db.prepare("UPDATE teams SET default_time = ? WHERE id = ? AND (default_time IS NULL OR default_time = '')").bind(t.time, t.id)),
    // Refresh the slot of games the document knows better (#294).
    ...updatedGameSlots.map((g) =>
      db.prepare("UPDATE games SET date = ?, time = coalesce(?, time), source = 'document' WHERE id = ? AND coalesce(source, '') <> 'manual'")
        .bind(g.date, g.time, g.id)),
    ...createdGames.map((g) =>
      db.prepare("INSERT OR IGNORE INTO games (id, match_day_id, home_team_id, away_team_id, time, date, game_id, source) VALUES (?, ?, ?, ?, ?, ?, ?, 'document')")
        .bind(g.id, g.matchDayId, g.homeTeamId, g.awayTeamId, g.time ?? null, g.date, g.gameId ?? null)),
    // Fixtures this edition dropped, with their availabilities and
    // compositions, then the journées they leave empty (#422).
    ...clearGamesByIds(db, obsoleteGameIds),
    ...deleteMatchDaysByIds(db, emptiedMatchDays),
    // Last: recompute every touched journée's derived date from its (now
    // fully written) games (#271).
    ...[...touchedMatchDayIds].map((id) => matchDayDateRecomputeStmt(db, id)),
  ]
  try {
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50))
  } catch (err) {
    console.error('schedule-documents/import batch failed', err)
    await reportServerError(c, err)
    return c.json({ error: 'import_failed', message: err instanceof Error ? err.message : String(err) }, 500)
  }

  // Re-read every touched match_day's authoritative (derived) date, same
  // pattern as /games/import: one source of truth (SQL), not JS-side
  // guesswork, and it's what catches a journée whose derived date shifted
  // because a game landed under an already-existing match_day.
  if (touchedMatchDayIds.size) {
    const ids = [...touchedMatchDayIds]
    const fresh = await db.prepare(
      `SELECT id, group_id, number, date FROM match_days WHERE id IN (${ids.map(() => '?').join(',')})`,
    ).bind(...ids).all()
    const createdMatchDayIds = new Set(createdMatchDays.map((m) => m.id))
    const priorDateById = new Map(mdRows.results.map((m) => [m.id as string, m.date as string]))
    for (const row of fresh.results) {
      const id = row.id as string
      const created = createdMatchDayIds.has(id) ? createdMatchDays.find((m) => m.id === id) : undefined
      if (created) {
        created.date = row.date as string
      } else if (priorDateById.get(id) !== row.date) {
        updatedMatchDays.push({ id, groupId: row.group_id as string, number: row.number as number, date: row.date as string })
      }
    }
  }

  const allGroups = [...touchedGroups.values()]
  return c.json({
    createdPhases,
    createdDivisions,
    createdGroups: allGroups.filter((g) => createdGroupIds.has(g.id)),
    createdClubs,
    createdTeams,
    // Every touched group (created or team-list-updated) in its final state.
    groups: allGroups,
    createdMatchDays,
    updatedMatchDays,
    createdGames,
    skippedSchedules,
    existingGames,
    /** Fixtures removed because this edition no longer states them (#422). */
    deletedGames: obsoleteGameIds,
    /** Of those, how many carried a slot agreed by hand. */
    deletedManualGames: obsoleteManualGames,
    /** Journées deleted because they were left with no game at all. */
    deletedMatchDays: emptiedMatchDays,
    /** Teams dropped from a group's roster, absent from the document. */
    departedTeams,
    /** Existing games whose slot differs from the document's (#294). */
    slotMismatches,
    /** Left exactly as they are because their slot was agreed by hand. */
    manualKept,
    updatedGameSlots: updatedGameSlots.length,
    skippedMatches,
    skippedMatchDetails,
  })
})

// --- A calendar of a federation without an API (#647) ---
//
// The AGR publishes a poule's calendar as a PDF and nothing else. The browser
// reads it (src/lib/agrScheduleDocument.ts), the admin reviews it — which
// existing club each name is, the phase, the competition —, and this writes
// it: the division and the poule (found again when they exist: Landser and
// Kembs import the same Promotion Honneur, and the second must not double it),
// the bare clubs it does not know, their teams, the journées and the matches,
// each with its own date and time.
//
// WHO. For a federation the app does not import from, there is no general
// admin's import to wait for: the admin of a club affiliated to it may build
// the poule their club plays in — which is why their club must be one the
// calendar names. Then #577's rule holds as everywhere: one club or the other.
//
// IDEMPOTENT. Run twice, it creates nothing the second time: division by
// (phase, name), poule by (division, number), team by (club, phase, number),
// journée by (poule, number), match by its two teams. A match found again
// takes the document's date and time unless someone set them by hand.

interface FederationScheduleInput {
  federationId: string
  phaseId: string
  competitionId: string
  division: string
  /** An existing division of the phase, chosen in the review (#647); absent, found by name or created. */
  divisionId?: string
  /** The organisation the poule is played in (#692) — the AGR's Haut-Rhin or Bas-Rhin. */
  organizationId?: string
  /** The sector the calendar names, by the AGR's code (#858). */
  sector?: string
  /** What the calendar's header says (#852). */
  championship?: string
  seasonId: string
  phaseNumber: number | null
  poolNumber: number
  playersPerGame: number
  /** The parties of a match, where the players do not say it (#858). */
  scoreTotal?: number
  /** What phase 2 of this division is (#649); absent leaves what is stored. */
  secondPhase?: 'return_leg' | 'new_groups'
  notes: string[]
  /** `number`: the club's number in the federation, when its directory gives one (#857). */
  clubs: Array<{ name: string; clubId: string | null; number?: string }>
  /** The review has said which teams leave another poule, and the admin confirmed (#763). */
  moveTeams: boolean
  /** The captains named in the review, for the caller's own teams (#852). */
  captains: Array<{ club: string; number: number; playerId: string }>
  /** The players the federation publishes for the caller's own teams (#857). */
  rosters: Array<{ club: string; number: number; playerIds: string[] }>
  journees: Array<{
    number: number
    matches: Array<{ date: string; time: string; home: { club: string; number: number }; away: { club: string; number: number } }>
  }>
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}h\d{2}$/

function parseFederationScheduleInput(b: Record<string, unknown>): FederationScheduleInput | null {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const side = (v: unknown) => {
    const o = v as { club?: unknown; number?: unknown } | null
    const club = str(o?.club)
    const number = Number(o?.number)
    return club && Number.isInteger(number) && number > 0 ? { club, number } : null
  }
  const journees = (Array.isArray(b.journees) ? b.journees : []).slice(0, 30).map((j) => {
    const o = j as { number?: unknown; matches?: unknown }
    const matches = (Array.isArray(o.matches) ? o.matches : []).slice(0, 20).map((m) => {
      const mm = m as { date?: unknown; time?: unknown; home?: unknown; away?: unknown }
      const home = side(mm.home), away = side(mm.away)
      const date = str(mm.date), time = str(mm.time)
      return home && away && DATE_RE.test(date) && (!time || TIME_RE.test(time)) ? { date, time, home, away } : null
    })
    return { number: Number(o.number), matches: matches.filter((m): m is NonNullable<typeof m> => m !== null), complete: matches.every(Boolean) }
  })
  const input = {
    federationId: str(b.federationId), phaseId: str(b.phaseId), competitionId: str(b.competitionId),
    division: str(b.division), poolNumber: Number(b.poolNumber),
    ...(str(b.divisionId) ? { divisionId: str(b.divisionId) } : {}),
    ...(str(b.organizationId) ? { organizationId: str(b.organizationId) } : {}),
    ...(/^\d{1,3}$/.test(str(b.sector)) ? { sector: str(b.sector) } : {}),
    // What the calendar's header says (#852); a page loaded before that does not send it.
    ...(typeof b.championship === 'string' ? { championship: b.championship } : {}),
    seasonId: str(b.seasonId), phaseNumber: Number(b.phaseNumber) || null,
    playersPerGame: [3, 6].includes(Number(b.playersPerGame)) ? Number(b.playersPerGame) : 4,
    ...(isScoreValue(b.scoreTotal) && b.scoreTotal > 0 ? { scoreTotal: b.scoreTotal } : {}),
    ...(b.secondPhase === 'return_leg' || b.secondPhase === 'new_groups' ? { secondPhase: b.secondPhase as 'return_leg' | 'new_groups' } : {}),
    notes: (Array.isArray(b.notes) ? b.notes : []).map(str).filter(Boolean).slice(0, 10),
    clubs: (Array.isArray(b.clubs) ? b.clubs : []).map((c) => {
      const o = c as { name?: unknown; clubId?: unknown; number?: unknown }
      return {
        name: str(o.name), clubId: str(o.clubId) || null,
        ...(/^\d{6}$/.test(str(o.number)) ? { number: str(o.number) } : {}),
      }
    }).filter((c) => c.name),
    moveTeams: b.moveTeams === true,
    captains: (Array.isArray(b.captains) ? b.captains : []).slice(0, 50).flatMap((c) => {
      const named = side(c), playerId = str((c as { playerId?: unknown } | null)?.playerId)
      return named && playerId ? [{ ...named, playerId }] : []
    }),
    rosters: (Array.isArray(b.rosters) ? b.rosters : []).slice(0, 50).flatMap((r) => {
      const named = side(r), ids = (r as { playerIds?: unknown } | null)?.playerIds
      const playerIds = [...new Set((Array.isArray(ids) ? ids : []).map(str).filter(Boolean))].slice(0, 20)
      return named && playerIds.length ? [{ ...named, playerIds }] : []
    }),
    journees: journees.map(({ number, matches }) => ({ number, matches })),
  }
  const valid = input.federationId && input.phaseId && input.competitionId && input.division
    && Number.isInteger(input.poolNumber) && input.poolNumber > 0
    && journees.length > 0 && journees.every((j) => Number.isInteger(j.number) && j.number > 0 && j.complete)
  return valid ? input : null
}

/** « ENT. SOULTZ S/F/BREMMELBACH » is two clubs' team, and neither's name (#858). */
const isEntente = (name: string) => /^ENT\b/i.test(name)

type PlacedDivisionRow = { id: string; display_name: string; rank: number; organization_id: string | null; sector: string | null; competition_id: string | null }

/** `matchAgrDivision` over a phase's rows: the same name, organisation and sector. */
const placedDivision = (name: string, organizationId: string | null, sector: string | null, rows: readonly PlacedDivisionRow[]) =>
  matchAgrDivision(name, { organizationId, sector }, rows.map(placedRow))?.row

const placedRow = (row: PlacedDivisionRow) => ({
  row, displayName: row.display_name, organizationId: row.organization_id ?? undefined, sector: row.sector ?? undefined,
  competitionId: row.competition_id ?? undefined,
})

app.post('/federation-schedules/import', async (c) => {
  const db = c.env.DB
  const input = parseFederationScheduleInput(await c.req.json<Record<string, unknown>>().catch(() => ({})))
  if (!input) return c.json({ error: 'invalid_params' }, 400)

  const federation = await db.prepare('SELECT id, is_imported FROM federations WHERE id = ?')
    .bind(input.federationId).first<{ id: string; is_imported: number }>()
  if (!federation) return c.json({ error: 'unknown_federation' }, 400)
  if (federation.is_imported) {
    return c.json({ error: 'imported_federation', message: 'Cette fédération s’importe depuis son API.' }, 400)
  }
  const phase = await db.prepare(
    "SELECT p.id, p.season_id, p.name FROM phases p WHERE p.id = ? AND COALESCE(p.federation_id, 'fftt') = ?",
  ).bind(input.phaseId, input.federationId).first<{ id: string; season_id: string; name: string }>()
  if (!phase) return c.json({ error: 'unknown_phase', message: 'Cette phase n’est pas une phase de la fédération.' }, 400)
  const competition = await db.prepare('SELECT id FROM competitions WHERE id = ? AND federation_id = ?')
    .bind(input.competitionId, input.federationId).first()
  if (!competition) return c.json({ error: 'unknown_competition', message: 'Cette compétition n’est pas une compétition de la fédération.' }, 400)
  if (input.organizationId) {
    const organization = await db.prepare('SELECT id FROM organizations WHERE id = ? AND federation_id = ?')
      .bind(input.organizationId, input.federationId).first()
    if (!organization) return c.json({ error: 'unknown_organization', message: 'Cette organisation n’est pas de la fédération.' }, 400)
  }
  const organizationId = input.organizationId ?? null

  // The championship is the calendar's own organisation's, adults' or youth's
  // (#852): filed in another one, its division and its teams would be mixed
  // with that one's. The review holds to the same rule.
  const fedCompetitions = (await db.prepare('SELECT id, display_name AS displayName FROM competitions WHERE federation_id = ?')
    .bind(input.federationId).all<{ id: string; displayName: string }>()).results
  const fedOrganizations = (await db.prepare('SELECT id, name FROM organizations WHERE federation_id = ?')
    .bind(input.federationId).all<{ id: string; name: string }>()).results
  const filed = (await db.prepare(
    'SELECT DISTINCT competition_id AS competitionId, organization_id AS organizationId FROM divisions WHERE competition_id IS NOT NULL AND organization_id IS NOT NULL',
  ).all<{ competitionId: string; organizationId: string }>()).results
  const calendar = { organizationId, championship: input.championship }
  if (!competitionsForCalendar(calendar, fedCompetitions, fedOrganizations, filed).some((x) => x.id === input.competitionId)) {
    return c.json({
      error: 'wrong_championship',
      message: `Ce calendrier ne va pas dans « ${fedCompetitions.find((x) => x.id === input.competitionId)?.displayName ?? ''} » : il lui faut « ${championshipNameFor(calendar, fedOrganizations)} ».`,
    }, 400)
  }

  // A number says which club a name is better than the name does (#857): one
  // somebody already holds is that club, never a second one created beside it.
  const numbers = [...new Set(input.clubs.flatMap((cl) => cl.number ?? []))]
  const holders = new Map<string, string>()
  if (numbers.length) {
    const rows = await db.prepare(
      `SELECT club_id, affiliation_number FROM club_federations
        WHERE federation_id = ? AND affiliation_number IN (${numbers.map(() => '?').join(',')})`,
    ).bind(input.federationId, ...numbers).all<{ club_id: string; affiliation_number: string }>()
    for (const r of rows.results) holders.set(r.affiliation_number, r.club_id)
  }
  let misattached: string | null = null
  for (const cl of input.clubs) {
    const holder = cl.number ? holders.get(cl.number) : undefined
    if (!cl.clubId && holder) cl.clubId = holder
    // Attached by hand to another club: whose number it is stays as it was.
    if (holder && holder !== cl.clubId) { delete cl.number; misattached = cl.name }
  }

  // Every name the matches use must be in the club list, resolved or to create.
  const named = new Map(input.clubs.map((cl) => [cl.name, cl.clubId]))
  for (const j of input.journees) {
    for (const m of j.matches) {
      if (!named.has(m.home.club) || !named.has(m.away.club)) return c.json({ error: 'invalid_params' }, 400)
    }
  }
  const resolvedIds = [...new Set([...named.values()].filter((id): id is string => !!id))]
  if (resolvedIds.length) {
    const found = await db.prepare(`SELECT id FROM clubs WHERE id IN (${resolvedIds.map(() => '?').join(',')})`)
      .bind(...resolvedIds).all<{ id: string }>()
    if (found.results.length !== resolvedIds.length) return c.json({ error: 'unknown_club' }, 400)
  }

  // Who: the general admin, or the admin of a club of this federation that
  // the calendar names (see the note above).
  const viewer = viewerIn(managingViewer(c), input.federationId)
  if (!isGeneralAdmin(c)) {
    const ownClub = viewer.clubId
    const affiliated = ownClub
      ? await db.prepare('SELECT affiliation_number, organization_id FROM club_federations WHERE club_id = ? AND federation_id = ?')
        .bind(ownClub, input.federationId).first<{ affiliation_number: string | null; organization_id: string | null }>()
      : null
    if (viewer.role !== 'club_admin' || !ownClub || !affiliated || !resolvedIds.includes(ownClub)) {
      return c.json(notAllowed, 403)
    }
    // What the calendar settles is not a club admin's to say otherwise (#852):
    // its phase, their club's organisation, the club a number is.
    if ((input.seasonId && input.seasonId !== phase.season_id)
      || (input.phaseNumber && ffttPhaseIdForName(phase.name) !== String(input.phaseNumber))) {
      return c.json({ error: 'wrong_phase', message: 'Ce calendrier est celui d’une autre phase.' }, 400)
    }
    const ownOrganizationId = knownAgrOrganization({
      federationId: input.federationId, affiliationNumber: affiliated.affiliation_number ?? '', organizationId: affiliated.organization_id ?? undefined,
    })
    if (organizationId && ownOrganizationId && organizationId !== ownOrganizationId) {
      return c.json({ error: 'wrong_organization', message: 'Ce calendrier n’est pas de l’organisation de votre club.' }, 400)
    }
    if (misattached) {
      return c.json({ error: 'wrong_club', message: `« ${misattached} » est déjà un autre club de l’application, d’après son numéro.` }, 400)
    }
  }

  // A name an earlier calendar of the same batch just wrote (#852): this one
  // was reviewed before that club was created. Who may import is settled above,
  // on what the review itself resolved.
  const unnamed = input.clubs.filter((cl) => !cl.clubId).map((cl) => cl.name)
  const byName = new Map<string, string>()
  if (unnamed.length) {
    const rows = await db.prepare(
      `SELECT club_id, name, organization_id FROM club_federations
        WHERE federation_id = ? AND name IN (${unnamed.map(() => '?').join(',')})`,
    ).bind(input.federationId, ...unnamed).all<{ club_id: string; name: string; organization_id: string | null }>()
    for (const r of rows.results) {
      if (organizationId && r.organization_id && r.organization_id !== organizationId) continue
      // Two clubs under one name: which, nobody said.
      byName.set(r.name, byName.has(r.name) ? '' : r.club_id)
    }
  }
  for (const cl of input.clubs) {
    const holderId = !cl.clubId && byName.get(cl.name)
    if (!holderId) continue
    cl.clubId = holderId
    resolvedIds.push(holderId)
  }

  // Division: the one the review chose, else found by name — « Prom. HONNEUR »
  // is « Promotion Honneur » —, in the calendar's organisation and sector
  // (`matchAgrDivision`, #858), else created. Poule by (division, number).
  // Of two that match, the one whose poule holds teams (#852): the other is
  // what a first import into the wrong championship left behind, empty.
  const divisions = await db.prepare(
    `SELECT id, display_name, rank, organization_id, sector, competition_id FROM divisions WHERE phase_id = ? AND is_archived = 0
      ORDER BY EXISTS (SELECT 1 FROM teams t JOIN groups g ON g.id = t.group_id WHERE g.division_id = divisions.id AND g.number = ?) DESC, rowid`,
  ).bind(input.phaseId, input.poolNumber).all<PlacedDivisionRow>()
  const place = { competitionId: input.competitionId, organizationId, sector: input.sector ?? null }
  let existingDivision: PlacedDivisionRow | undefined
  if (input.divisionId) {
    existingDivision = divisions.results.find((d) => d.id === input.divisionId)
    if (!existingDivision) {
      return c.json({ error: 'unknown_division', message: 'Cette division n’est pas une division de cette phase.' }, 400)
    }
    if (!divisionAdmits(placedRow(existingDivision), place)) {
      return c.json({ error: 'wrong_division', message: 'Cette division est d’un autre championnat, d’une autre organisation ou d’un autre secteur que ce calendrier.' }, 400)
    }
  } else {
    existingDivision = placedDivision(input.division, organizationId, input.sector ?? null,
      divisions.results.filter((d) => divisionAdmits(placedRow(d), place)))
    const misfiled = existingDivision ? undefined
      : misfiledDivision(input.division, place, divisions.results.map(placedRow), fedCompetitions, fedOrganizations)
    if (misfiled) {
      return c.json({
        error: 'misfiled_division',
        message: misfiledMessage(misfiled.displayName, fedCompetitions.find((x) => x.id === misfiled.competitionId)?.displayName ?? ''),
      }, 409)
    }
  }
  const divisionId = existingDivision?.id ?? newId('div')
  const stmts: D1PreparedStatement[] = []
  if (!existingDivision) {
    const rank = Math.max(0, ...divisions.results.map((d) => d.rank)) + 1
    stmts.push(db.prepare(
      'INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, parent_id, competition_id, second_phase, organization_id, sector, score_total) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?)',
    ).bind(divisionId, input.phaseId, input.division, rank, input.playersPerGame, input.competitionId, input.secondPhase ?? null,
      organizationId, input.sector ?? null, input.scoreTotal ?? null))
  } else {
    if (input.secondPhase) {
      stmts.push(db.prepare('UPDATE divisions SET second_phase = ? WHERE id = ?').bind(input.secondPhase, divisionId))
    }
    // A division with no organisation takes the poule's (#692); one it has stays.
    if (organizationId) {
      stmts.push(db.prepare('UPDATE divisions SET organization_id = ? WHERE id = ? AND organization_id IS NULL').bind(organizationId, divisionId))
    }
    // Its sector too, which one imported before #858 does not say.
    if (input.sector) {
      stmts.push(db.prepare('UPDATE divisions SET sector = ? WHERE id = ? AND sector IS NULL').bind(input.sector, divisionId))
    }
    // And how it is played, where the calendar's site says so and nothing
    // contradicts it (#852): at four a side instead of six, every result of
    // the division reads as impossible and is never written. One that already
    // holds a score was played as it is recorded, and stays.
    const site = agrSiteOf(organizationId)
    const known = site && agrFormatOf(site, input.sector, input.championship ?? '', input.division)
    if (known && known.playersPerGame === input.playersPerGame && (known.scoreTotal ?? null) === (input.scoreTotal ?? null)) {
      stmts.push(db.prepare(
        `UPDATE divisions SET players_per_game = ?1, score_total = ?2 WHERE id = ?3 AND NOT EXISTS (
           SELECT 1 FROM games JOIN match_days m ON m.id = games.match_day_id JOIN groups g ON g.id = m.group_id
            WHERE g.division_id = ?3 AND games.home_score IS NOT NULL)`,
      ).bind(known.playersPerGame, known.scoreTotal ?? null, divisionId))
    }
  }
  const pouleHere = () => db.prepare('SELECT id, team_ids FROM groups WHERE division_id = ? AND number = ?')
    .bind(divisionId, input.poolNumber).first<{ id: string; team_ids: string }>()
  let group = existingDivision ? await pouleHere() : null
  // A poule an earlier import left with its teams twice is put right first.
  const folded = group ? await foldDoubledTeams(db, group.id) : { teams: 0, games: 0 }
  if (folded.teams) group = await pouleHere()
  const groupId = group?.id ?? newId('group')
  const teamIds = new Set(group ? jsonParseIds(group.team_ids) : [])
  const note = input.notes.length ? input.notes.join('\n') : null

  // Clubs: those resolved keep their id and gain the federation's name for
  // the next import (never overwriting one); the others are created bare.
  const clubIdOf = new Map<string, string>()
  const createdClubs: string[] = []
  for (const cl of input.clubs) {
    if (cl.clubId) {
      clubIdOf.set(cl.name, cl.clubId)
      // The AGR name, number and organisation are learnt, never overwritten (#692, #857).
      stmts.push(db.prepare(
        `INSERT INTO club_federations (club_id, federation_id, affiliation_number, name, organization_id) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(club_id, federation_id) DO UPDATE SET name = COALESCE(club_federations.name, excluded.name),
           affiliation_number = COALESCE(NULLIF(club_federations.affiliation_number, ''), excluded.affiliation_number),
           organization_id = COALESCE(club_federations.organization_id, excluded.organization_id)`,
      ).bind(cl.clubId, input.federationId, cl.number ?? '', isEntente(cl.name) ? null : cl.name, organizationId),
      ...(isEntente(cl.name) ? [] : [renameShoutingClub(db, cl.clubId, cl.name)]))
      continue
    }
    // With its number, the id every other creation would give it (#643).
    const numbered = clubIdForAffiliation(input.federationId, cl.number)
    const id = numbered && !createdClubs.includes(numbered)
      && !(await db.prepare('SELECT 1 FROM clubs WHERE id = ?').bind(numbered).first()) ? numbered : newId('club')
    clubIdOf.set(cl.name, id)
    createdClubs.push(id)
    stmts.push(
      // Spelled for people (#704); the printed name stays the federation's,
      // the one its next calendar is matched against.
      db.prepare('INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES (?, \'\', ?, 0)').bind(id, clubNameFromFederation(cl.name)),
      db.prepare('INSERT INTO club_federations (club_id, federation_id, affiliation_number, name, organization_id) VALUES (?, ?, ?, ?, ?)')
        .bind(id, input.federationId, cl.number ?? '', cl.name, organizationId),
    )
  }

  // Teams by (club, phase, number) — a club may have two in one poule.
  const sides = new Map<string, { clubId: string; number: number; name: string }>()
  for (const j of input.journees) {
    for (const m of j.matches) {
      for (const sd of [m.home, m.away]) sides.set(`${sd.club}|${sd.number}`, { clubId: clubIdOf.get(sd.club)!, number: sd.number, name: sd.club })
    }
  }
  // Within the calendar's competition: a club numbers its teams per
  // championship (#855).
  const existingTeams = await db.prepare(
    `SELECT t.id, t.club_id, t.number, t.group_id, t.color, t.captain_id, t.player_ids, d.competition_id AS competitionId
       FROM teams t LEFT JOIN groups g ON g.id = t.group_id LEFT JOIN divisions d ON d.id = g.division_id
      WHERE t.phase_id = ?`,
  ).bind(input.phaseId).all<{ id: string; club_id: string; number: number; group_id: string; color: string | null; captain_id: string | null; player_ids: string | null; competitionId: string | null }>()
  const phaseTeamIds = new Set(existingTeams.results.map((t) => t.id))
  const teamIdOf = new Map<string, string>()
  // The clubs' teams of every phase, for their colours: a team keeps the one
  // it wore, a new one takes what its club does not use (#852).
  const colored = new Map<string, ColoredTeam[]>()
  if (resolvedIds.length) {
    const rows = await db.prepare(
      `SELECT t.club_id, t.phase_id, t.number, t.color, d.competition_id
         FROM teams t LEFT JOIN groups g ON g.id = t.group_id LEFT JOIN divisions d ON d.id = g.division_id
        WHERE t.club_id IN (${resolvedIds.map(() => '?').join(',')}) ORDER BY t.phase_id`,
    ).bind(...resolvedIds).all<{ club_id: string; phase_id: string; number: number; color: string | null; competition_id: string | null }>()
    for (const r of rows.results) {
      colored.set(r.club_id, [...(colored.get(r.club_id) ?? []), {
        phaseId: r.phase_id, number: r.number, color: r.color, competitionId: r.competition_id,
      }])
    }
  }
  let createdTeams = 0
  for (const [k, sd] of sides) {
    // This poule's own team before any other of that number (#852): two
    // divisions of one championship may each have it, and taking the other
    // one's moved it here beside the first.
    const existing = pickTeamOfPoule(
      existingTeams.results.filter((t) => t.club_id === sd.clubId && t.number === sd.number).map((t) => ({ ...t, groupId: t.group_id })),
      input.competitionId, group?.id,
    )
    const id = existing?.id
      ?? freeTeamId((taken) => phaseTeamIds.has(taken), sd.clubId, input.phaseId, sd.number, input.competitionId)
    phaseTeamIds.add(id)
    teamIdOf.set(k, id)
    teamIds.add(id)
    // Known only as an opponent so far: its colour is still ours to give.
    const bare = !!existing && !existing.color && !existing.captain_id && jsonParseIds(existing.player_ids).length === 0
    if (!existing || bare) {
      const own = { phaseId: input.phaseId, number: sd.number, competitionId: input.competitionId }
      const mine = (colored.get(sd.clubId) ?? []).filter((t) => !(existing && !t.color
        && t.phaseId === own.phaseId && t.number === own.number && t.competitionId === existing.competitionId))
      const color = newTeamColor(own, mine)
      colored.set(sd.clubId, [...mine, { ...own, color }])
      if (existing) {
        stmts.push(db.prepare('UPDATE teams SET color = ? WHERE id = ?').bind(color, id))
        continue
      }
      createdTeams++
      const slot = usualHomeSlot({ journees: input.journees }, sd.name, sd.number)
      stmts.push(db.prepare(
        `INSERT OR IGNORE INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, color, is_archived)
         VALUES (?, ?, ?, ?, ?, '', ?, ?, '', '[]', ?, 0)`,
      ).bind(id, sd.clubId, input.phaseId, sd.number, groupId, slot?.day ?? '', slot?.time ?? '', color))
    }
  }
  // The captains named in the review: only on a team of a club the caller
  // administers, only one of its members, and never over a captain it has.
  for (const cap of input.captains) {
    const k = `${cap.club}|${cap.number}`
    const teamId = teamIdOf.get(k), captainClubId = sides.get(k)?.clubId
    if (!teamId || !captainClubId || !administers(viewer, captainClubId)) continue
    stmts.push(db.prepare(
      `UPDATE teams SET captain_id = ?1, player_ids = CASE
           WHEN EXISTS (SELECT 1 FROM json_each(COALESCE(player_ids, '[]')) WHERE value = ?1) THEN player_ids
           ELSE json_insert(COALESCE(player_ids, '[]'), '$[#]', ?1) END
        WHERE id = ?2 AND COALESCE(captain_id, '') = ''
          AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND club_id = ?3)`,
    ).bind(cap.playerId, teamId, captainClubId))
  }
  // The players the federation publishes for those teams (#857): only members
  // of the club, only on a roster nobody has made — empty, or its captain
  // alone —, and never one who already plays for another team of the club in
  // this championship.
  const published = input.rosters.flatMap((r) => {
    const k = `${r.club}|${r.number}`
    const teamId = teamIdOf.get(k), clubId = sides.get(k)?.clubId
    return teamId && clubId && administers(viewer, clubId) ? [{ teamId, clubId, playerIds: r.playerIds }] : []
  })
  for (const r of published) {
    stmts.push(db.prepare(
      `UPDATE teams SET player_ids = (
           SELECT json_group_array(id) FROM (
             SELECT value AS id FROM json_each(COALESCE(teams.player_ids, '[]'))
             UNION ALL
             SELECT u.id FROM users u WHERE u.club_id = ?1 AND u.id IN (SELECT value FROM json_each(?2))
               AND u.id NOT IN (SELECT value FROM json_each(COALESCE(teams.player_ids, '[]')))
               AND NOT EXISTS (
                 SELECT 1 FROM teams o LEFT JOIN groups g ON g.id = o.group_id LEFT JOIN divisions d ON d.id = g.division_id,
                      json_each(COALESCE(o.player_ids, '[]')) e
                  WHERE o.club_id = ?1 AND o.phase_id = ?3 AND o.id <> teams.id AND o.is_archived = 0
                    AND COALESCE(d.competition_id, ?4) = ?4 AND e.value = u.id)))
        WHERE id = ?5 AND NOT EXISTS (
          SELECT 1 FROM json_each(COALESCE(teams.player_ids, '[]')) WHERE value <> COALESCE(teams.captain_id, ''))`,
    ).bind(r.clubId, jsonStr(r.playerIds), input.phaseId, input.competitionId, r.teamId))
  }
  // A team found again in another poule of the phase moves here (#763): a
  // calendar first imported in the wrong division, then in the right one,
  // finds the same rows (#282). Never silently — a wrong division chosen in
  // the review would pull a team out of the poule it does play in, fixtures
  // and answers with it —, so the review says it and confirms. And a club on
  // the app moves its own teams: #613's rule for who writes on a club the
  // import did not create.
  // The rows this calendar means, and no other: the youth's Landser 1 used to
  // take the seniors' Landser 1 out of its poule, by its number (#855).
  const meant = new Set(teamIdOf.values())
  const leaving = teamsLeavingTheirPoule(
    [...sides.values()],
    existingTeams.results.filter((t) => meant.has(t.id)).map((t) => ({ id: t.id, clubId: t.club_id, number: t.number, groupId: t.group_id })),
    group?.id ?? null,
  )
  if (leaving.length) {
    if (!input.moveTeams) {
      return c.json({
        error: 'teams_elsewhere', teamIds: leaving.map((t) => t.id),
        message: 'Des équipes de ce calendrier sont déjà dans une autre poule : confirmez leur déplacement.',
      }, 409)
    }
    if (!isGeneralAdmin(c)) {
      const others = [...new Set(leaving.map((t) => t.clubId).filter((id) => id !== viewer.clubId))]
      const administered = others.length
        ? await db.prepare(`SELECT 1 FROM profiles WHERE role = 'club_admin' AND club_id IN (${others.map(() => '?').join(',')}) LIMIT 1`)
          .bind(...others).first()
        : null
      if (administered) {
        return c.json({
          ...notAllowed,
          message: 'Une équipe de ce calendrier est dans une autre poule, et son club a ses administrateurs : c’est à eux de la déplacer.',
        }, 403)
      }
    }
    const gone = new Set(leaving.map((t) => t.id))
    const phaseGroups = await db.prepare(
      'SELECT g.id, g.team_ids FROM groups g JOIN divisions d ON d.id = g.division_id WHERE d.phase_id = ? AND g.id <> ?',
    ).bind(input.phaseId, groupId).all<{ id: string; team_ids: string }>()
    for (const g of phaseGroups.results) {
      const ids = jsonParseIds(g.team_ids)
      if (ids.some((id) => gone.has(id))) {
        stmts.push(db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?').bind(jsonStr(ids.filter((id) => !gone.has(id))), g.id))
      }
    }
    stmts.push(...leaving.map((t) => db.prepare('UPDATE teams SET group_id = ? WHERE id = ?').bind(groupId, t.id)))
  }
  stmts.push(group
    ? db.prepare('UPDATE groups SET team_ids = ?, note = ? WHERE id = ?').bind(jsonStr([...teamIds]), note, groupId)
    : db.prepare('INSERT INTO groups (id, division_id, number, team_ids, is_archived, note) VALUES (?, ?, ?, ?, 0, ?)')
      .bind(groupId, divisionId, input.poolNumber, jsonStr([...teamIds]), note))

  // Journées and matches.
  const matchDays = group
    ? (await db.prepare('SELECT id, number FROM match_days WHERE group_id = ?').bind(groupId).all<{ id: string; number: number }>()).results
    : []
  const games = matchDays.length
    ? (await db.prepare(
      `SELECT id, match_day_id, home_team_id, away_team_id, date, time, source FROM games
        WHERE match_day_id IN (${matchDays.map(() => '?').join(',')})`,
    ).bind(...matchDays.map((m) => m.id)).all<{ id: string; match_day_id: string; home_team_id: string; away_team_id: string; date: string | null; time: string | null; source: string | null }>()).results
    : []
  let createdMatchDays = 0, createdGames = 0, updatedGames = 0
  const touched: string[] = []
  for (const j of input.journees) {
    let md = matchDays.find((m) => m.number === j.number)
    if (!md) {
      md = { id: newId('md'), number: j.number }
      matchDays.push(md)
      createdMatchDays++
      stmts.push(db.prepare('INSERT INTO match_days (id, group_id, number, date) VALUES (?, ?, ?, ?)')
        .bind(md.id, groupId, j.number, j.matches.map((m) => m.date).sort()[0] ?? null))
    }
    touched.push(md.id)
    for (const m of j.matches) {
      const home = teamIdOf.get(`${m.home.club}|${m.home.number}`)!
      const away = teamIdOf.get(`${m.away.club}|${m.away.number}`)!
      const existing = games.find((g) => g.match_day_id === md!.id
        && ((g.home_team_id === home && g.away_team_id === away) || (g.home_team_id === away && g.away_team_id === home)))
      if (existing) {
        if ((existing.date !== m.date || (m.time && existing.time !== m.time)) && existing.source !== 'manual') {
          updatedGames++
          // A mirrored fixture (#649) is a guess at who receives, too: the
          // published calendar settles it.
          const swap = existing.source === 'mirror' && existing.home_team_id !== home
          stmts.push(db.prepare(
            // The result's points follow their teams (#793) — SQLite reads every
            // right-hand side before writing, so this swaps them.
            `UPDATE games SET date = ?, time = coalesce(?, time), source = 'document'${swap ? ', home_team_id = ?, away_team_id = ?, home_score = away_score, away_score = home_score, forfeit = CASE forfeit WHEN \'home\' THEN \'away\' WHEN \'away\' THEN \'home\' END' : ''} WHERE id = ?`,
          ).bind(m.date, m.time || null, ...(swap ? [home, away] : []), existing.id))
        }
        continue
      }
      createdGames++
      stmts.push(db.prepare(
        "INSERT OR IGNORE INTO games (id, match_day_id, home_team_id, away_team_id, time, date, source) VALUES (?, ?, ?, ?, ?, ?, 'document')",
      ).bind(gameIdFor(md.id, home, away), md.id, home, away, m.time || null, m.date))
    }
  }
  stmts.push(...touched.map((id) => matchDayDateRecomputeStmt(db, id)))

  try {
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50))
  } catch (err) {
    console.error('federation-schedules/import failed', err)
    await reportServerError(c, err)
    return c.json({ error: 'import_failed' }, 500)
  }
  // Their fixtures in the poule they left go with them (#422) — after the
  // batch, so this poule's are written before anything is cleaned up.
  let movedGames = 0
  for (const t of leaving) {
    movedGames += (await clearTeamGamesOutsideGroup(db, t.id, t.groupId, groupId)).deletedGames.length
  }
  // A return leg is prepared as soon as both phases exist (#649) — here when
  // phase 2 already does, otherwise when it is created.
  let returnLeg: MirrorResult | null = null
  if (input.secondPhase === 'return_leg') {
    returnLeg = await mirrorReturnLeg(db, groupId).catch((err) => {
      console.error('return leg after import failed', err)
      return null
    })
  }
  // The clubs of this calendar with nowhere to play yet, and nobody of their
  // own to say: their federation publishes a hall the web can fill in (#857).
  const calendarClubs = [...new Set(clubIdOf.values())]
  const bare = await db.prepare(
    `SELECT c.id, c.display_name, c.affiliation_number, f.affiliation_number AS number, f.name, f.organization_id
       FROM clubs c LEFT JOIN club_federations f ON f.club_id = c.id AND f.federation_id = ?
      WHERE c.id IN (${calendarClubs.map(() => '?').join(',')})
        AND NOT EXISTS (SELECT 1 FROM club_addresses a WHERE a.club_id = c.id)
        AND (c.id = ? OR NOT EXISTS (SELECT 1 FROM users u WHERE u.club_id = c.id AND u.role = 'club_admin'))`,
  ).bind(input.federationId, ...calendarClubs, viewer.clubId ?? '')
    .all<{ id: string; display_name: string; affiliation_number: string | null; number: string | null; name: string | null; organization_id: string | null }>()
  return c.json({
    ...(returnLeg?.ok ? { returnLeg: returnLeg.created } : {}),
    ok: true, divisionId, groupId,
    clubsWithoutHall: bare.results.map((r) => ({
      id: r.id, displayName: r.display_name, affiliationNumber: r.affiliation_number ?? '', isArchived: false, addresses: [], channels: [],
      affiliations: [{
        federationId: input.federationId, affiliationNumber: r.number ?? '',
        ...(r.name ? { name: r.name } : {}), ...(r.organization_id ? { organizationId: r.organization_id } : {}),
      }],
    })),
    created: { division: !existingDivision, group: !group, clubs: createdClubs.length, teams: createdTeams, matchDays: createdMatchDays, games: createdGames },
    updatedGames,
    moved: { teams: leaving.length, games: movedGames },
    folded,
  })
})

// ── Reading a PDF for the app (#681) ─────────────────────────────────────────
//
// The web reads a PDF in the browser (pdfScheduleText.ts). The mobile app
// cannot: Hermes runs no pdf.js — it has no ReadableStream —, so the phone
// sends the file here and gets its text lines back, rebuilt by the code the
// browser uses (`pdfTextLines`). Nothing is stored: the bytes are read and
// dropped, and the app runs the same parser and review on the lines.
//
// pdf.js is imported on the first call only, and in-process: a Worker has no
// web workers, so its "fake worker" is handed the worker module directly.
// Administrators only — it is an import step, and reading a PDF is the most
// CPU this API spends on one request.
const PDF_MAX_BYTES = 4 * 1024 * 1024

let pdfjsForWorker: Promise<import('../../src/lib/pdfLines').PdfjsLike> | null = null
function loadPdfjsForWorker() {
  pdfjsForWorker ??= (async () => {
    // pdf.js builds a few drawing objects when it loads; reading text never
    // draws, so inert stand-ins for the browser classes a Worker lacks do.
    const g = globalThis as Record<string, unknown>
    class Inert {
      a = 1; b = 0; c = 0; d = 1; e = 0; f = 0
      multiplySelf() { return this }
      preMultiplySelf() { return this }
      translate() { return this }
      scale() { return this }
      invertSelf() { return this }
    }
    for (const name of ['DOMMatrix', 'Path2D', 'ImageData']) g[name] ??= Inert
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs')
    ;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.min.mjs')
    return pdfjs as unknown as import('../../src/lib/pdfLines').PdfjsLike
  })()
  return pdfjsForWorker
}

app.post('/pdf/lines', async (c) => {
  const viewer = managingViewer(c)
  if (viewer.role !== 'general_admin' && viewer.role !== 'club_admin') return c.json(notAllowed, 403)
  // The raw bytes, or a multipart `file` — what React Native's fetch uploads
  // a picked document as.
  let data: Uint8Array
  if ((c.req.header('Content-Type') ?? '').startsWith('multipart/form-data')) {
    const file = (await c.req.parseBody())['file']
    if (!(file instanceof File)) return c.json({ error: 'empty' }, 400)
    data = new Uint8Array(await file.arrayBuffer())
  } else {
    data = new Uint8Array(await c.req.arrayBuffer())
  }
  if (data.byteLength === 0) return c.json({ error: 'empty' }, 400)
  if (data.byteLength > PDF_MAX_BYTES) return c.json({ error: 'too_large', message: 'Ce fichier dépasse 4 Mo.' }, 413)
  // « %PDF- » within the first bytes: anything else is not ours to parse.
  if (!new TextDecoder().decode(data.slice(0, 1024)).includes('%PDF-')) {
    return c.json({ error: 'not_pdf', message: 'Ce fichier n’est pas un PDF.' }, 400)
  }
  try {
    const lines = await pdfTextLines(await loadPdfjsForWorker(), data)
    return c.json({ lines })
  } catch (err) {
    console.error('pdf/lines failed', err)
    return c.json({ error: 'unreadable', message: 'Impossible de lire ce fichier.' }, 422)
  }
})

// ── Phase retour (#649) ─────────────────────────────────────────────────────
//
// An AGR division plays its phase 2 one of two ways: the same poules again,
// home and away swapped (« phase retour »), or new poules drawn from phase 1's
// standings. The division says which (`second_phase`), set when its phase-1
// calendar is imported.
//
// For a return leg everything about phase 2 is known but the dates: the same
// teams, the same pairings, reversed. Waiting for the AGR's PDF would leave a
// captain with nothing to plan in December, so the poule is MIRRORED into the
// next phase as soon as that phase exists: division, poule, teams (captain,
// roster, slot carried over) and one journée per phase-1 journée, numbered on
// from the last as the AGR numbers them (8 to 14).
//
// The fixtures carry `source = 'mirror'` and NO date: nobody announced one.
// Each journée gets a provisional date — its phase-1 counterpart shifted by
// phase 1's length plus three weeks, which lands on the real AGR calendar's
// first return journée — so the screens can place it in a week and say it is
// to be confirmed (`gameSchedule`). When the phase-2 PDF arrives, its import
// finds these journées by number and these fixtures by their two teams and
// writes the real dates over them.
//
// IDEMPOTENT, like the import: run twice, it creates nothing the second time;
// a journée still holding only undated mirrored fixtures gets its provisional
// date recomputed, so a phase-1 calendar moved since is followed.

/** Phase 1's length plus three weeks — the AGR's winter break, measured on its 2026/2027 calendars. */
function returnLegShiftDays(phase1Dates: string[]): number {
  const sorted = phase1Dates.filter(Boolean).sort()
  if (!sorted.length) return 0
  const span = Math.round((Date.parse(`${sorted[sorted.length - 1]}T12:00:00Z`) - Date.parse(`${sorted[0]}T12:00:00Z`)) / 86_400_000)
  return span + 21
}

function shiftIsoDate(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * The phase that follows this one in its season and its federation — the
 * AGR's « Phase 2 » after its « Phase 1 », never the FFTT's (#645).
 */
async function nextPhaseOf(db: D1Database, phaseId: string): Promise<{ id: string } | null> {
  const phase = await db.prepare("SELECT id, season_id, name, COALESCE(federation_id, 'fftt') AS federation_id FROM phases WHERE id = ?")
    .bind(phaseId).first<{ id: string; season_id: string; name: string; federation_id: string }>()
  const n = phase ? Number(/(\d+)/.exec(phase.name)?.[1]) : NaN
  if (!phase || !Number.isInteger(n)) return null
  const siblings = await db.prepare("SELECT id, name FROM phases WHERE season_id = ? AND COALESCE(federation_id, 'fftt') = ?")
    .bind(phase.season_id, phase.federation_id).all<{ id: string; name: string }>()
  return siblings.results.find((p) => Number(/(\d+)/.exec(p.name)?.[1]) === n + 1) ?? null
}

type MirrorResult =
  | { ok: true; groupId: string; created: { division: boolean; group: boolean; teams: number; matchDays: number; games: number } }
  | { ok: false; error: 'not_found' | 'not_return_leg' | 'imported_federation' | 'no_next_phase' }

async function mirrorReturnLeg(db: D1Database, groupId: string): Promise<MirrorResult> {
  const group = await db.prepare('SELECT id, division_id, number, team_ids, note FROM groups WHERE id = ?')
    .bind(groupId).first<{ id: string; division_id: string; number: number; team_ids: string; note: string | null }>()
  if (!group) return { ok: false, error: 'not_found' }
  const division = await db.prepare(
    `SELECT d.id, d.phase_id, d.display_name, d.rank, d.players_per_game, d.competition_id, d.categories, d.second_phase, d.organization_id, d.sector, d.score_total, f.is_imported
       FROM divisions d JOIN phases p ON p.id = d.phase_id
       JOIN federations f ON f.id = COALESCE(p.federation_id, 'fftt') WHERE d.id = ?`,
  ).bind(group.division_id).first<{
    id: string; phase_id: string; display_name: string; rank: number; players_per_game: number
    competition_id: string | null; categories: string | null; second_phase: string | null; organization_id: string | null
    sector: string | null; score_total: number | null; is_imported: number
  }>()
  if (!division) return { ok: false, error: 'not_found' }
  if (division.is_imported) return { ok: false, error: 'imported_federation' }
  if (division.second_phase !== 'return_leg') return { ok: false, error: 'not_return_leg' }
  const next = await nextPhaseOf(db, division.phase_id)
  if (!next) return { ok: false, error: 'no_next_phase' }

  const stmts: D1PreparedStatement[] = []
  // Division by (phase, name, organisation, sector) — what the phase-2
  // calendar will say too.
  const divisions = await db.prepare('SELECT id, display_name, rank, organization_id, sector FROM divisions WHERE phase_id = ?')
    .bind(next.id).all<PlacedDivisionRow>()
  const existingDivision = placedDivision(division.display_name, division.organization_id, division.sector, divisions.results)
  const divisionId = existingDivision?.id ?? newId('div')
  if (!existingDivision) {
    const rank = divisions.results.some((d) => d.rank === division.rank)
      ? Math.max(0, ...divisions.results.map((d) => d.rank)) + 1
      : division.rank
    stmts.push(db.prepare(
      'INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, parent_id, competition_id, categories, organization_id, sector, score_total) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?)',
    ).bind(divisionId, next.id, division.display_name, rank, division.players_per_game, division.competition_id, division.categories,
      division.organization_id, division.sector, division.score_total))
  }
  const existingGroup = existingDivision
    ? await db.prepare('SELECT id, team_ids FROM groups WHERE division_id = ? AND number = ?')
      .bind(divisionId, group.number).first<{ id: string; team_ids: string }>()
    : null
  const group2Id = existingGroup?.id ?? newId('group')

  // Teams by (club, phase, number), carrying what a captain set up in phase 1.
  const sourceTeamIds = jsonParseIds(group.team_ids)
  const sourceTeams = sourceTeamIds.length
    ? (await db.prepare(
      `SELECT id, club_id, number, game_location_id, default_day, default_time, captain_id, player_ids, color, whatsapp_link
         FROM teams WHERE id IN (${sourceTeamIds.map(() => '?').join(',')})`,
    ).bind(...sourceTeamIds).all<{
      id: string; club_id: string; number: number; game_location_id: string; default_day: string; default_time: string
      captain_id: string; player_ids: string; color: string | null; whatsapp_link: string | null
    }>()).results
    : []
  // Within the division's competition: a club numbers its teams per
  // championship (#855).
  const phase2Teams = await db.prepare(
    `SELECT t.id, t.club_id, t.number, t.group_id AS groupId, d.competition_id AS competitionId
       FROM teams t LEFT JOIN groups g ON g.id = t.group_id LEFT JOIN divisions d ON d.id = g.division_id
      WHERE t.phase_id = ?`,
  ).bind(next.id).all<{ id: string; club_id: string; number: number; groupId: string; competitionId: string | null }>()
  const phase2Ids = new Set(phase2Teams.results.map((t) => t.id))
  const teamOf = new Map<string, string>()
  const team2Ids = new Set(existingGroup ? jsonParseIds(existingGroup.team_ids) : [])
  let createdTeams = 0
  for (const t of sourceTeams) {
    const existing = pickTeamOfPoule(
      phase2Teams.results.filter((p) => p.club_id === t.club_id && p.number === t.number),
      division.competition_id, existingGroup?.id,
    )
    const id = existing?.id
      ?? freeTeamId((taken) => phase2Ids.has(taken), t.club_id, next.id, t.number, division.competition_id)
    phase2Ids.add(id)
    teamOf.set(t.id, id)
    team2Ids.add(id)
    if (existing) continue
    createdTeams++
    stmts.push(db.prepare(
      `INSERT OR IGNORE INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, color, whatsapp_link, is_archived)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    ).bind(id, t.club_id, next.id, t.number, group2Id, t.game_location_id, t.default_day, t.default_time,
      t.captain_id, t.player_ids, t.color, t.whatsapp_link))
  }
  stmts.push(existingGroup
    ? db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?').bind(jsonStr([...team2Ids]), group2Id)
    : db.prepare('INSERT INTO groups (id, division_id, number, team_ids, is_archived, note) VALUES (?, ?, ?, ?, 0, ?)')
      .bind(group2Id, divisionId, group.number, jsonStr([...team2Ids]), group.note))

  // Journées: n + the last phase-1 number, on a provisional date.
  const matchDays = (await db.prepare('SELECT id, number, date FROM match_days WHERE group_id = ? ORDER BY number')
    .bind(group.id).all<{ id: string; number: number; date: string | null }>()).results
  const games = matchDays.length
    ? (await db.prepare(
      `SELECT match_day_id, home_team_id, away_team_id FROM games WHERE match_day_id IN (${matchDays.map(() => '?').join(',')})`,
    ).bind(...matchDays.map((m) => m.id)).all<{ match_day_id: string; home_team_id: string; away_team_id: string }>()).results
    : []
  const last = Math.max(0, ...matchDays.map((m) => m.number))
  const shift = returnLegShiftDays(matchDays.map((m) => m.date ?? ''))
  const matchDays2 = existingGroup
    ? (await db.prepare('SELECT id, number FROM match_days WHERE group_id = ?').bind(group2Id).all<{ id: string; number: number }>()).results
    : []
  const games2 = matchDays2.length
    ? (await db.prepare(
      `SELECT match_day_id, home_team_id, away_team_id, date, source FROM games WHERE match_day_id IN (${matchDays2.map(() => '?').join(',')})`,
    ).bind(...matchDays2.map((m) => m.id)).all<{ match_day_id: string; home_team_id: string; away_team_id: string; date: string | null; source: string | null }>()).results
    : []
  let createdMatchDays = 0, createdGames = 0
  for (const md of matchDays) {
    const provisional = md.date ? shiftIsoDate(md.date, shift) : null
    let md2 = matchDays2.find((m) => m.number === md.number + last)
    if (!md2) {
      md2 = { id: newId('md'), number: md.number + last }
      createdMatchDays++
      stmts.push(db.prepare('INSERT INTO match_days (id, group_id, number, date) VALUES (?, ?, ?, ?)')
        .bind(md2.id, group2Id, md2.number, provisional))
    } else {
      const own = games2.filter((g) => g.match_day_id === md2!.id)
      if (own.length && own.every((g) => g.source === 'mirror' && !g.date)) {
        stmts.push(db.prepare('UPDATE match_days SET date = ? WHERE id = ?').bind(provisional, md2.id))
      }
    }
    for (const g of games.filter((x) => x.match_day_id === md.id)) {
      // Reversed: phase 1's visitor receives.
      const home = teamOf.get(g.away_team_id), away = teamOf.get(g.home_team_id)
      if (!home || !away) continue
      const found = games2.some((x) => x.match_day_id === md2!.id
        && ((x.home_team_id === home && x.away_team_id === away) || (x.home_team_id === away && x.away_team_id === home)))
      if (found) continue
      createdGames++
      stmts.push(db.prepare(
        "INSERT OR IGNORE INTO games (id, match_day_id, home_team_id, away_team_id, time, date, source) VALUES (?, ?, ?, ?, NULL, NULL, 'mirror')",
      ).bind(gameIdFor(md2.id, home, away), md2.id, home, away))
    }
  }

  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50))
  return {
    ok: true, groupId: group2Id,
    created: { division: !existingDivision, group: !existingGroup, teams: createdTeams, matchDays: createdMatchDays, games: createdGames },
  }
}

/** Mirror every return-leg poule of `phaseId`'s previous phase — when its phase 2 is created. */
async function mirrorReturnLegsInto(db: D1Database, phaseId: string): Promise<void> {
  const phase = await db.prepare('SELECT season_id, name FROM phases WHERE id = ?')
    .bind(phaseId).first<{ season_id: string; name: string }>()
  const n = phase ? Number(/(\d+)/.exec(phase.name)?.[1]) : NaN
  if (!phase || !Number.isInteger(n) || n < 2) return
  const groups = await db.prepare(
    `SELECT g.id, d.phase_id FROM groups g JOIN divisions d ON d.id = g.division_id JOIN phases p ON p.id = d.phase_id
      WHERE p.season_id = ? AND d.second_phase = 'return_leg' AND g.is_archived = 0`,
  ).bind(phase.season_id).all<{ id: string; phase_id: string }>()
  for (const g of groups.results) {
    if ((await nextPhaseOf(db, g.phase_id))?.id !== phaseId) continue
    await mirrorReturnLeg(db, g.id)
  }
}

// POST /groups/:id/return-leg — prepare a poule's return leg on demand: the
// general admin, or the admin of a club that plays in it (#577's rule).
app.post('/groups/:id/return-leg', async (c) => {
  const db = c.env.DB
  const id = c.req.param('id')
  const clubs = await db.prepare(
    `SELECT DISTINCT t.club_id FROM teams t JOIN groups g ON g.id = ? WHERE t.id IN (SELECT value FROM json_each(g.team_ids))`,
  ).bind(id).all<{ club_id: string }>()
  const viewer = await judgedFor(db, managingViewer(c), 'groups', [id])
  if (!administersAny(viewer, clubs.results.map((r) => r.club_id))) return c.json(notAllowed, 403)
  const result = await mirrorReturnLeg(db, id)
  if (!result.ok) {
    const messages: Record<string, string> = {
      not_found: 'Poule introuvable.',
      not_return_leg: 'Cette division ne joue pas sa phase 2 en phase retour.',
      imported_federation: 'Cette fédération s’importe depuis son API.',
      no_next_phase: 'La phase suivante n’existe pas encore : l’administrateur général la crée d’abord.',
    }
    return c.json({ error: result.error, message: messages[result.error] }, result.error === 'not_found' ? 404 : 409)
  }
  return c.json(result)
})

app.delete('/seasons/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  const phases = 'SELECT id FROM phases WHERE season_id = ?'
  const divisions = `SELECT id FROM divisions WHERE phase_id IN (${phases})`
  const groups = `SELECT id FROM groups WHERE division_id IN (${divisions})`
  const teams = `SELECT id FROM teams WHERE phase_id IN (${phases})`
  await db.batch([
    ...clearGroupsAndTeams(db, groups, teams, id),
    db.prepare(`DELETE FROM groups WHERE division_id IN (${divisions})`).bind(id),
    db.prepare(`DELETE FROM divisions WHERE phase_id IN (${phases})`).bind(id),
    db.prepare('DELETE FROM phases WHERE season_id = ?').bind(id),
    db.prepare('DELETE FROM seasons WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

// --- Phases ---

// The active (season · phase) combination must stay coherent (#227): activating
// a phase demotes every other active phase of its federation (#221, #645 —
// archived when older, 'upcoming' when newer) AND activates the phase's
// season, the one every federation shares. Once the phase is written, the
// other federations' active phases follow that season
// (`alignActivePhasesToSeason`).
async function activatePhaseCascade(
  db: Env['Bindings']['DB'], phaseId: string, seasonId: string, phaseName: string, federationId: string,
) {
  await demoteActivePhases(db, phaseId, phaseOrderKey(seasonId, phaseName), federationId)
  await demoteActiveSeasons(db, seasonId)
  await db.prepare("UPDATE seasons SET status = 'active' WHERE id = ?").bind(seasonId).run()
}

app.post('/phases', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const d = await c.req.json()
  // A phase is one federation's (#645); none named is the FFTT, as before.
  const federationId = typeof d.federationId === 'string' && d.federationId ? d.federationId : 'fftt'
  const federation = await c.env.DB.prepare('SELECT id FROM federations WHERE id = ?').bind(federationId).first()
  if (!federation) return c.json({ error: 'unknown_federation' }, 400)
  const existing = await c.env.DB.prepare(
    "SELECT id FROM phases WHERE season_id = ? AND name = ? AND COALESCE(federation_id, 'fftt') = ?",
  ).bind(d.seasonId, d.name, federationId).first()
  if (existing) return c.json({ error: 'already_exists' }, 409)
  // The id derives from (federation, season, phase) for a known phase name:
  // two federations play a Phase 1 in the same season (`phaseIdFor`).
  const n = ffttPhaseIdForName(d.name)
  const id = n ? phaseIdFor(federationId, d.seasonId, n) : d.id
  const status = SEASON_STATUSES.includes(d.status) ? d.status : 'upcoming'
  if (status === 'active') await activatePhaseCascade(c.env.DB, id, d.seasonId, d.name, federationId)
  await c.env.DB.prepare(
    'INSERT INTO phases (id, season_id, name, display_name, status, federation_id) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(id, d.seasonId, d.name, d.displayName, status, federationId).run()
  if (status === 'active') await alignActivePhasesToSeason(c.env.DB, d.seasonId)
  // Phase 2 of a federation without an API: its return-leg poules are known
  // already (#649). Never fails the creation — the Équipes page offers it again.
  await mirrorReturnLegsInto(c.env.DB, id).catch((err) => console.error('return legs on phase creation failed', err))
  return c.json({ ok: true })
})

app.patch('/phases/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  const p = await c.req.json()
  const s: string[] = [], v: unknown[] = []
  if ('seasonId' in p) { s.push('season_id = ?'); v.push(p.seasonId) }
  if ('name' in p) { s.push('name = ?'); v.push(p.name) }
  if ('displayName' in p) { s.push('display_name = ?'); v.push(p.displayName) }
  if ('status' in p) {
    if (!SEASON_STATUSES.includes(p.status)) return c.json({ error: 'invalid_status' }, 400)
    s.push('status = ?'); v.push(p.status)
  }
  if (s.length) {
    // Activating a phase cascades to its season (#227).
    const row = p.status === 'active'
      ? await c.env.DB.prepare("SELECT season_id, name, COALESCE(federation_id, 'fftt') AS federation_id FROM phases WHERE id = ?")
        .bind(id).first<{ season_id: string; name: string; federation_id: string }>()
      : null
    if (row) await activatePhaseCascade(c.env.DB, id, row.season_id, row.name, row.federation_id)
    v.push(id)
    await c.env.DB.prepare(`UPDATE phases SET ${s.join(', ')} WHERE id = ?`).bind(...v).run()
    if (row) await alignActivePhasesToSeason(c.env.DB, row.season_id)
  }
  return c.json({ ok: true })
})

// Delete phase (archived only) — cascades: divisions → groups → teams, match days → games → availabilities → selections
app.delete('/phases/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  const divisions = 'SELECT id FROM divisions WHERE phase_id = ?'
  const groups = `SELECT id FROM groups WHERE division_id IN (${divisions})`
  const teams = 'SELECT id FROM teams WHERE phase_id = ?'
  await db.batch([
    ...clearGroupsAndTeams(db, groups, teams, id),
    db.prepare(`DELETE FROM groups WHERE division_id IN (${divisions})`).bind(id),
    db.prepare('DELETE FROM divisions WHERE phase_id = ?').bind(id),
    // Points hang off the phase, not off a team (#384), so they outlive the
    // teams cleared just above and have to go with the phase itself.
    db.prepare('DELETE FROM player_phase_points WHERE phase_id = ?').bind(id),
    db.prepare('DELETE FROM phases WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

// --- Divisions ---
/**
 * Why a division cannot sit in this phase with this competition, or null:
 * both are one federation's (#645), and an AGR championship filed in the
 * FFTT's phase is a division no AGR page would list. No competition is the
 * FFTT's (#643). An unknown phase is left to the insert to refuse.
 */
async function divisionFederationRefusal(
  db: Env['Bindings']['DB'], phaseId: string, competitionId: string | null,
): Promise<string | null> {
  const phase = await db.prepare("SELECT COALESCE(federation_id, 'fftt') AS f FROM phases WHERE id = ?")
    .bind(phaseId).first<{ f: string }>()
  if (!phase) return null
  const competition = competitionId
    ? await db.prepare("SELECT COALESCE(federation_id, 'fftt') AS f FROM competitions WHERE id = ?")
      .bind(competitionId).first<{ f: string }>()
    : null
  const competitionFederation = competition?.f ?? 'fftt'
  return phase.f === competitionFederation
    ? null
    : 'Cette compétition n’est pas de la fédération de cette phase.'
}

/** Why this organisation cannot run a division of this phase, or null — it must be the phase's federation's (#692). */
async function organizationRefusal(
  db: Env['Bindings']['DB'], phaseId: string, organizationId: string | null,
): Promise<string | null> {
  if (!organizationId) return null
  const row = await db.prepare(
    `SELECT 1 FROM organizations o JOIN phases p ON p.id = ?
      WHERE o.id = ? AND o.federation_id = COALESCE(p.federation_id, 'fftt')`,
  ).bind(phaseId, organizationId).first()
  return row ? null : 'Cette organisation n’est pas de la fédération de cette phase.'
}

app.post('/divisions', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const d = await c.req.json()
  const refusal = await divisionFederationRefusal(c.env.DB, d.phaseId, d.competitionId || null)
    ?? await organizationRefusal(c.env.DB, d.phaseId, d.organizationId || null)
  if (refusal) return c.json({ error: 'federation_mismatch', message: refusal }, 400)
  await c.env.DB.prepare(
    'INSERT INTO divisions (id, phase_id, display_name, rank, players_per_game, is_archived, parent_id, identifier, competition_id, categories, organization_id, sector, score_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(d.id, d.phaseId, d.displayName, d.rank, d.playersPerGame, d.isArchived ? 1 : 0, d.parentId ?? null, d.identifier ?? null, d.competitionId || null, Array.isArray(d.categories) ? categoriesJson(d.categories) : null, d.organizationId || null,
    d.sector || null, d.scoreTotal || null).run()
  return c.json({ ok: true })
})

app.patch('/divisions/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  const p = await c.req.json()
  if ('phaseId' in p || 'competitionId' in p || 'organizationId' in p) {
    const row = await c.env.DB.prepare('SELECT phase_id, competition_id, organization_id FROM divisions WHERE id = ?')
      .bind(id).first<{ phase_id: string; competition_id: string | null; organization_id: string | null }>()
    if (row) {
      const phaseId = 'phaseId' in p ? p.phaseId : row.phase_id
      const refusal = await divisionFederationRefusal(
        c.env.DB, phaseId, 'competitionId' in p ? (p.competitionId || null) : row.competition_id,
      ) ?? await organizationRefusal(
        c.env.DB, phaseId, 'organizationId' in p ? (p.organizationId || null) : row.organization_id,
      )
      if (refusal) return c.json({ error: 'federation_mismatch', message: refusal }, 400)
    }
  }
  const s: string[] = [], v: unknown[] = []
  if ('phaseId' in p) { s.push('phase_id = ?'); v.push(p.phaseId) }
  if ('displayName' in p) { s.push('display_name = ?'); v.push(p.displayName) }
  if ('rank' in p) { s.push('rank = ?'); v.push(p.rank) }
  if ('playersPerGame' in p) { s.push('players_per_game = ?'); v.push(p.playersPerGame) }
  if ('isArchived' in p) { s.push('is_archived = ?'); v.push(p.isArchived ? 1 : 0) }
  // '' is « no parent », as the form says it (#694); never itself.
  if ('parentId' in p) {
    if (p.parentId === id) return c.json({ error: 'invalid_parent' }, 400)
    s.push('parent_id = ?'); v.push(p.parentId || null)
  }
  if ('identifier' in p) { s.push('identifier = ?'); v.push(p.identifier ?? null) }
  // '' is how the form says "belongs to no competition" (#482).
  if ('competitionId' in p) { s.push('competition_id = ?'); v.push(p.competitionId || null) }
  // null is how it says "inherit the competition's categories"; an array — even
  // an empty one, meaning every category — is a statement of its own.
  if ('categories' in p) {
    s.push('categories = ?')
    v.push(Array.isArray(p.categories) ? categoriesJson(p.categories) : null)
  }
  // '' is « no organisation », as for the competition (#692).
  if ('organizationId' in p) { s.push('organization_id = ?'); v.push(p.organizationId || null) }
  // The AGR's sector and an unusual total (#858); '' and 0 are « not said ».
  if ('sector' in p) { s.push('sector = ?'); v.push(p.sector || null) }
  if ('scoreTotal' in p) { s.push('score_total = ?'); v.push(p.scoreTotal || null) }
  // What its phase 2 is (#649); anything else — '' from the form — is « not known ».
  if ('secondPhase' in p) {
    s.push('second_phase = ?')
    v.push(p.secondPhase === 'return_leg' || p.secondPhase === 'new_groups' ? p.secondPhase : null)
  }
  if (s.length) { v.push(id); await c.env.DB.prepare(`UPDATE divisions SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  return c.json({ ok: true })
})

// Delete division (archived only) — cascades: groups → teams → match days → games → availabilities → selections
app.delete('/divisions/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  const groups = 'SELECT id FROM groups WHERE division_id = ?'
  const teams = `SELECT id FROM teams WHERE group_id IN (${groups})`
  await db.batch([
    ...clearGroupsAndTeams(db, groups, teams, id),
    db.prepare('DELETE FROM groups WHERE division_id = ?').bind(id),
    // Its children move up to its own parent — or to none — rather than
    // pointing at nothing (#694); `withoutDivision` is the same rule on screen.
    db.prepare('UPDATE divisions SET parent_id = (SELECT parent_id FROM divisions WHERE id = ?) WHERE parent_id = ?').bind(id, id),
    db.prepare('DELETE FROM divisions WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

app.post('/divisions/:id/move', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  const { otherId, myNewRank, otherNewRank } = await c.req.json()
  const db = c.env.DB
  await db.batch([
    db.prepare('UPDATE divisions SET rank = ? WHERE id = ?').bind(myNewRank, id),
    db.prepare('UPDATE divisions SET rank = ? WHERE id = ?').bind(otherNewRank, otherId),
  ])
  return c.json({ ok: true })
})

// --- Competitions (#482) ---
//
// A competition is a general admin's decision, so these three routes refuse
// anybody else. Eligibility overrides, further down, are the club's half of the
// same feature and are scoped to the club they name.

/** Only category codes we know reach the column; anything else is dropped. */
const categoriesJson = (v: unknown): string => {
  const list = Array.isArray(v) ? v : []
  return JSON.stringify(list.filter((x): x is PlayerCategory =>
    typeof x === 'string' && (PLAYER_CATEGORIES as readonly string[]).includes(x)))
}

/** Whether a federation id names one that exists (#643). */
const federationExists = async (db: D1Database, id: unknown): Promise<boolean> =>
  typeof id === 'string' &&
  !!(await db.prepare('SELECT id FROM federations WHERE id = ?').bind(id).first<{ id: string }>())

app.post('/competitions', async (c) => {
  if (!isGeneralAdmin(c)) return c.json({ error: 'not_allowed' }, 403)
  const d = await c.req.json()
  // Absent is the FFTT, as it was for every competition before #643.
  const federationId = d.federationId ?? 'fftt'
  if (!(await federationExists(c.env.DB, federationId))) return c.json({ error: 'bad_request' }, 400)
  await c.env.DB.prepare(
    `INSERT INTO competitions (id, display_name, categories, sort_order, is_archived, federation_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(
    d.id, d.displayName, categoriesJson(d.categories), d.sortOrder ?? 0, d.isArchived ? 1 : 0, federationId,
  ).run()
  return c.json({ ok: true })
})

app.patch('/competitions/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json({ error: 'not_allowed' }, 403)
  const id = c.req.param('id')
  const p = await c.req.json()
  const s: string[] = [], v: unknown[] = []
  if ('displayName' in p) { s.push('display_name = ?'); v.push(p.displayName) }
  if ('categories' in p) { s.push('categories = ?'); v.push(categoriesJson(p.categories)) }
  if ('sortOrder' in p) { s.push('sort_order = ?'); v.push(p.sortOrder) }
  if ('isArchived' in p) { s.push('is_archived = ?'); v.push(p.isArchived ? 1 : 0) }
  if ('federationId' in p) {
    // A competition changes federation only while nothing is filed under it
    // (#643): its divisions would move with it, and with them every team,
    // poule and match — a mistake made on creation is what this is for.
    if (!(await federationExists(c.env.DB, p.federationId))) return c.json({ error: 'bad_request' }, 400)
    const filed = await c.env.DB
      .prepare('SELECT id FROM divisions WHERE competition_id = ? LIMIT 1')
      .bind(id)
      .first<{ id: string }>()
    if (filed) return c.json({ error: 'competition_has_divisions' }, 409)
    s.push('federation_id = ?'); v.push(p.federationId)
  }
  if (s.length) {
    v.push(id)
    await c.env.DB.prepare(`UPDATE competitions SET ${s.join(', ')} WHERE id = ?`).bind(...v).run()
  }
  return c.json({ ok: true })
})

/**
 * Deleting a competition detaches its divisions rather than taking them with
 * it: a division outlives the championship it was filed under, and a phase's
 * calendar must not vanish because someone tidied a list. The clubs' group
 * links go, though — they name a competition that no longer exists (#604).
 */
app.delete('/competitions/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json({ error: 'not_allowed' }, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  await db.batch([
    db.prepare('UPDATE divisions SET competition_id = NULL WHERE competition_id = ?').bind(id),
    db.prepare('DELETE FROM club_competition_groups WHERE competition_id = ?').bind(id),
    db.prepare('DELETE FROM competitions WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

/**
 * The per-licensee amendments of #482 — gone in #604.
 *
 * Nothing current calls this: the app never wrote an amendment, and the web now
 * sets a group instead. Only a web bundle cached from before could, and it
 * shows its own "La modification n'a pas pu être enregistrée". 410 rather than
 * letting the route 404, so a log says the caller is out of date rather than
 * lost.
 */
app.put('/clubs/:clubId/competitions/:competitionId/eligibility', (c) =>
  c.json({ error: 'gone', message: 'Remplacé par le groupe du club (#604).' }, 410))

/**
 * Restrict one competition to one of the club's groups, or lift the
 * restriction with `groupId: null` (#604).
 *
 * The club's own decision, so `administers` (#558), and the group must be the
 * club's: a club cannot restrict its competition to another club's people.
 * The competition's categories still apply on top — this can only narrow.
 */
app.put('/clubs/:clubId/competitions/:competitionId/group', async (c) => {
  const db = c.env.DB
  const clubId = c.req.param('clubId')
  const competitionId = c.req.param('competitionId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const { groupId } = await c.req.json<{ groupId?: string | null }>()
  if (groupId !== null && typeof groupId !== 'string') return c.json({ error: 'bad_request' }, 400)

  const competition = await db
    .prepare('SELECT id, federation_id FROM competitions WHERE id = ?')
    .bind(competitionId)
    .first<{ id: string; federation_id: string | null }>()
  if (!competition) return c.json(notFound, 404)
  if (!coversFederation(managingViewer(c), competition.federation_id ?? 'fftt')) return c.json(notAllowed, 403)

  if (groupId === null) {
    await db
      .prepare('DELETE FROM club_competition_groups WHERE club_id = ? AND competition_id = ?')
      .bind(clubId, competitionId)
      .run()
    return c.json({ ok: true })
  }

  if (!(await groupOfClub(db, clubId, groupId))) return c.json(notFound, 404)
  await db.prepare(
    `INSERT INTO club_competition_groups (club_id, competition_id, group_id) VALUES (?, ?, ?)
     ON CONFLICT (club_id, competition_id) DO UPDATE SET group_id = excluded.group_id`,
  ).bind(clubId, competitionId, groupId).run()
  return c.json({ ok: true })
})

// --- Clubs ---
app.post('/clubs', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const d = await c.req.json()
  await c.env.DB.prepare(
    'INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES (?, ?, ?, ?)'
  ).bind(d.id, d.affiliationNumber, d.displayName, d.isArchived ? 1 : 0).run()
  // Its federations other than the FFTT (#643) — Landser ASL is created as an
  // AGR club, with no FFTT number at all.
  const affiliations = (Array.isArray(d.affiliations) ? d.affiliations : []).filter(
    (a: Record<string, unknown>) => typeof a.federationId === 'string' && a.federationId !== 'fftt',
  )
  if (affiliations.length) {
    await c.env.DB.batch(affiliations.map((a: Record<string, unknown>) =>
      c.env.DB.prepare(
        `INSERT INTO club_federations (club_id, federation_id, affiliation_number, name)
         SELECT ?, id, ?, ? FROM federations WHERE id = ?`,
      ).bind(d.id, String(a.affiliationNumber ?? '').trim(), cleanName(a.name), a.federationId)))
  }
  // Insert addresses
  if (d.addresses?.length) {
    const stmts = d.addresses.map((a: Record<string, unknown>) =>
      c.env.DB.prepare(
        'INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(a.id, d.id, a.label, a.street, a.postalCode, a.city, a.isDefault ? 1 : 0)
    )
    await c.env.DB.batch(stmts)
  }
  // Insert channels
  if (d.channels?.length) {
    const stmts = d.channels.map((ch: Record<string, unknown>, i: number) =>
      c.env.DB.prepare(
        'INSERT INTO club_channels (id, club_id, type, link, display_name, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(ch.id, d.id, ch.type, ch.link, ch.displayName ?? null, (ch.sortOrder as number | undefined) ?? i)
    )
    await c.env.DB.batch(stmts)
  }
  return c.json({ ok: true })
})

/**
 * Whether the viewer may write the club's place in this federation (#877): one
 * they run, or one the club is only now declared in — which is then theirs,
 * as they are the one who declares it. `null`: they may not. `add`: the write
 * that makes it theirs, to go with the declaration itself.
 */
async function affiliationWrite(
  c: { get: (k: 'user') => UserRow | undefined; env: { DB: D1Database } }, clubId: string, federationId: string,
): Promise<{ add: D1PreparedStatement[] } | null> {
  const viewer = managingViewer(c)
  if (coversFederation(viewer, federationId)) return { add: [] }
  if ((await federationsOfClub(c.env.DB, clubId)).includes(federationId)) return null
  return {
    add: [c.env.DB.prepare('UPDATE users SET admin_federations = ? WHERE id = ?')
      .bind(jsonStr([...viewer.adminFederations ?? [], federationId]), c.get('user')?.id ?? '')],
  }
}

app.patch('/clubs/:id', async (c) => {
  if (!administers(managingViewer(c), c.req.param('id'))) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  const p = await c.req.json()
  const scoped = managingViewer(c).adminFederations
  if (scoped && 'isArchived' in p && !(await federationsOfClub(c.env.DB, id)).every((f) => scoped.includes(f))) {
    return c.json(notAllowed, 403)
  }
  if (scoped && 'affiliationNumber' in p) {
    const held = await c.env.DB.prepare('SELECT affiliation_number FROM clubs WHERE id = ?').bind(id).first<{ affiliation_number: string | null }>()
    // The form sends every field: only a number that changes is judged.
    if ((held?.affiliation_number ?? '') !== (p.affiliationNumber ?? '')) {
      const allowed = await affiliationWrite(c, id, 'fftt')
      if (!allowed) return c.json(notAllowed, 403)
      if (allowed.add.length) await c.env.DB.batch(allowed.add)
    }
  }
  const s: string[] = [], v: unknown[] = []
  if ('affiliationNumber' in p) { s.push('affiliation_number = ?'); v.push(p.affiliationNumber) }
  if ('displayName' in p) { s.push('display_name = ?'); v.push(p.displayName) }
  if ('isArchived' in p) { s.push('is_archived = ?'); v.push(p.isArchived ? 1 : 0) }
  if (s.length) { v.push(id); await c.env.DB.prepare(`UPDATE clubs SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  return c.json({ ok: true })
})

/**
 * Mark one of a club's first steps by hand (#852): its details checked, the app
 * shared, or the whole list put away. The rest is read off the data. Nothing
 * for a club without a row: it did not come in by an invitation.
 */
app.post('/clubs/:id/first-steps', async (c) => {
  if (!administers(managingViewer(c), c.req.param('id'))) return c.json(notAllowed, 403)
  const { mark } = await c.req.json<{ mark?: unknown }>().catch(() => ({ mark: undefined }))
  if (!isFirstStepMark(mark)) return c.json({ error: 'bad_request' }, 400)
  const viewer = managingViewer(c)
  // Put away by somebody who runs one side: the other side's stay (#877).
  if (mark === 'done' && viewer.adminFederations) {
    await c.env.DB.prepare(
      `UPDATE club_first_steps SET done_federations = (
         SELECT json_group_array(value) FROM (
           SELECT value FROM json_each(COALESCE(done_federations, '[]')) UNION SELECT value FROM json_each(?)))
       WHERE club_id = ?`,
    ).bind(jsonStr(viewer.adminFederations), c.req.param('id')).run()
    return c.json({ ok: true })
  }
  const column = { checked: 'checked_at', shared: 'shared_at', done: 'done_at' }[mark]
  await c.env.DB.prepare(`UPDATE club_first_steps SET ${column} = COALESCE(${column}, ?) WHERE club_id = ?`)
    .bind(Date.now(), c.req.param('id')).run()
  return c.json({ ok: true })
})

/** A federation's name for a club: trimmed, and null when it says nothing (#643). */
const cleanName = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null

/**
 * Declare — or correct — a club's affiliation to a federation other than the
 * FFTT (#643): its number there, and the name that federation prints for it.
 *
 * The club's own decision, so `administers` (#558). The FFTT is refused: its
 * number is `clubs.affiliation_number`, written through PATCH /clubs/:id, and a
 * row here would be a second copy of it (see 0061).
 */
app.put('/clubs/:clubId/affiliations/:federationId', async (c) => {
  const db = c.env.DB
  const clubId = c.req.param('clubId')
  const federationId = c.req.param('federationId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  if (federationId === 'fftt') return c.json({ error: 'bad_request' }, 400)
  const allowed = await affiliationWrite(c, clubId, federationId)
  if (!allowed) return c.json(notAllowed, 403)
  const d = await c.req.json<{ affiliationNumber?: unknown; name?: unknown; organizationId?: unknown }>()
  if (!(await federationExists(db, federationId))) return c.json(notFound, 404)
  const club = await db.prepare('SELECT id FROM clubs WHERE id = ?').bind(clubId).first<{ id: string }>()
  if (!club) return c.json(notFound, 404)
  // The club's organisation in that federation (#692): one of its own.
  const organizationId = typeof d.organizationId === 'string' && d.organizationId ? d.organizationId : null
  if (organizationId) {
    const known = await db.prepare('SELECT 1 FROM organizations WHERE id = ? AND federation_id = ?')
      .bind(organizationId, federationId).first()
    if (!known) return c.json({ error: 'unknown_organization' }, 400)
  }
  await db.prepare(
    `INSERT INTO club_federations (club_id, federation_id, affiliation_number, name, organization_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (club_id, federation_id) DO UPDATE
       SET affiliation_number = excluded.affiliation_number, name = excluded.name, organization_id = excluded.organization_id`,
  ).bind(clubId, federationId, String(d.affiliationNumber ?? '').trim(), cleanName(d.name), organizationId).run()
  if (allowed.add.length) await db.batch(allowed.add)
  return c.json({ ok: true })
})

/**
 * Leave a federation (#643). What the club plays there is not touched: teams
 * belong to poules, not to the affiliation, and a club that leaves by mistake
 * gets its row back without losing anything.
 */
app.delete('/clubs/:clubId/affiliations/:federationId', async (c) => {
  const clubId = c.req.param('clubId')
  if (!administers(viewerIn(managingViewer(c), c.req.param('federationId')), clubId)) return c.json(notAllowed, 403)
  await c.env.DB
    .prepare('DELETE FROM club_federations WHERE club_id = ? AND federation_id = ?')
    .bind(clubId, c.req.param('federationId'))
    .run()
  return c.json({ ok: true })
})

// Only ever called on a club the admin has confirmed has no teams/players
// left (checked client-side, #247 follow-up) — no cascade needed here.
app.delete('/clubs/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  await db.batch([
    db.prepare('DELETE FROM club_addresses WHERE club_id = ?').bind(id),
    db.prepare('DELETE FROM club_channels WHERE club_id = ?').bind(id),
    db.prepare('DELETE FROM club_federations WHERE club_id = ?').bind(id),
    db.prepare('DELETE FROM club_logos WHERE club_id = ?').bind(id),
    db.prepare('DELETE FROM club_first_steps WHERE club_id = ?').bind(id),
    // The invitation finds the club by its numbers again, or creates it (#852).
    db.prepare('UPDATE club_invitations SET club_id = NULL WHERE club_id = ?').bind(id),
    db.prepare(
      'DELETE FROM member_group_members WHERE group_id IN (SELECT id FROM member_groups WHERE club_id = ?)',
    ).bind(id),
    db.prepare('DELETE FROM club_competition_groups WHERE club_id = ?').bind(id),
    db.prepare('DELETE FROM member_groups WHERE club_id = ?').bind(id),
    ...trainingDeletes(db, 'SELECT id FROM trainings WHERE club_id = ?', id),
    db.prepare('DELETE FROM clubs WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

/**
 * Fold one club into another (#730): the AGR calendar import created bare
 * clubs beside ones that already existed, one holding the members and the
 * other the teams. Everything the removed row owns moves onto the kept one,
 * then the removed row goes — in one batch, since half a merge is teams
 * pointing at a club that no longer exists.
 *
 * The general admin's alone: two clubs are nobody's property (#570). Which
 * row stays is not the caller's to choose freely — the one whose id the
 * imports look up must survive (`clubMergeKeeper`) — and every case that
 * needs a decision first is refused with its reason (`clubMergeRefusal`),
 * the same rule the dialog applied before sending.
 */
app.post('/clubs/:id/merge-into', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const removeId = c.req.param('id')
  const d = await c.req.json<{ targetId?: unknown }>().catch(() => ({} as Record<string, unknown>))
  if (typeof d.targetId !== 'string' || !d.targetId) return c.json({ error: 'bad_request' }, 400)
  const keepId = d.targetId

  const [clubRows, fedRows, teamRows, groupRows, reservedRows, profileRows] = await Promise.all([
    db.prepare('SELECT id, display_name, affiliation_number FROM clubs WHERE id IN (?, ?)').bind(removeId, keepId).all(),
    db.prepare('SELECT club_id, federation_id, affiliation_number FROM club_federations WHERE club_id IN (?, ?)').bind(removeId, keepId).all(),
    db.prepare('SELECT club_id, phase_id, number FROM teams WHERE club_id IN (?, ?)').bind(removeId, keepId).all(),
    db.prepare('SELECT club_id, display_name FROM member_groups WHERE club_id IN (?, ?)').bind(removeId, keepId).all(),
    db.prepare('SELECT club_id, competition_id FROM club_competition_groups WHERE club_id IN (?, ?)').bind(removeId, keepId).all(),
    db.prepare('SELECT club_id, person_id, first_name, last_name FROM profiles WHERE club_id IN (?, ?)').bind(removeId, keepId).all(),
  ])
  const feds = fedRows.results as Array<{ club_id: string; federation_id: string; affiliation_number: string | null }>
  const clubOf = (id: string) => {
    const r = (clubRows.results as Array<{ id: string; display_name: string; affiliation_number: string | null }>)
      .find((x) => x.id === id)
    return r && {
      id: r.id, displayName: r.display_name, affiliationNumber: r.affiliation_number ?? '',
      affiliations: feds.filter((f) => f.club_id === id)
        .map((f) => ({ federationId: f.federation_id, affiliationNumber: f.affiliation_number ?? '' })),
    }
  }
  const remove = clubOf(removeId)
  const keep = clubOf(keepId)
  if (!remove || !keep) return c.json(notFound, 404)
  if (clubMergeKeeper(remove, keep).keep.id !== keep.id) {
    return c.json({ error: 'keep_other', message: `C’est « ${remove.displayName} » qui doit être gardé.` }, 409)
  }
  const refusal = clubMergeRefusal(keep, remove, {
    teams: (teamRows.results as Array<{ club_id: string; phase_id: string; number: number }>)
      .map((t) => ({ clubId: t.club_id, phaseId: t.phase_id, number: t.number })),
    memberGroups: (groupRows.results as Array<{ club_id: string; display_name: string }>)
      .map((g) => ({ clubId: g.club_id, displayName: g.display_name })),
    competitionGroups: (reservedRows.results as Array<{ club_id: string; competition_id: string }>)
      .map((g) => ({ clubId: g.club_id, competitionId: g.competition_id })),
    profiles: (profileRows.results as Array<{ club_id: string; person_id: string | null; first_name: string | null; last_name: string | null }>)
      .map((p) => ({ clubId: p.club_id, personId: p.person_id ?? undefined, firstName: p.first_name ?? undefined, lastName: p.last_name ?? undefined })),
  })
  if (refusal) return c.json({ error: refusal.reason, message: refusal.message }, 409)

  const fromRemoved = (col: string) =>
    `(SELECT NULLIF(r.${col}, '') FROM club_federations r WHERE r.club_id = ? AND r.federation_id = club_federations.federation_id)`
  const move = (table: string) => db.prepare(`UPDATE ${table} SET club_id = ? WHERE club_id = ?`).bind(keepId, removeId)
  // Whoever ran one of the two runs what it had, not what the other brings (#877).
  const union = new Set([...clubFederationIds(keep), ...clubFederationIds(remove)])
  const pinned = [keep, remove].flatMap((x) => {
    const had = clubFederationIds(x)
    return had.length > 0 && had.length < union.size ? [pinAdminsTo(db, x.id, had)] : []
  })
  await db.batch([
    ...pinned,
    // The kept club keeps its default address; the incoming ones arrive as others.
    db.prepare(
      `UPDATE club_addresses SET is_default = 0
         WHERE club_id = ? AND EXISTS (SELECT 1 FROM club_addresses k WHERE k.club_id = ? AND k.is_default = 1)`,
    ).bind(removeId, keepId),
    move('club_addresses'),
    move('club_channels'),
    // club_id is the logo's key: it moves only onto a club that has none,
    // and a second logo goes with the deleted row.
    db.prepare(
      'UPDATE club_logos SET club_id = ? WHERE club_id = ? AND NOT EXISTS (SELECT 1 FROM club_logos k WHERE k.club_id = ?)',
    ).bind(keepId, removeId, keepId),
    // An affiliation both hold keeps the kept club's values, its blanks filled
    // — « LANDSER ASL », the name the next calendar is matched against, and
    // the organisation. One only the removed club holds moves over whole.
    db.prepare(
      `UPDATE club_federations SET
         affiliation_number = COALESCE(NULLIF(affiliation_number, ''), ${fromRemoved('affiliation_number')}, ''),
         name = COALESCE(NULLIF(name, ''), ${fromRemoved('name')}),
         organization_id = COALESCE(NULLIF(organization_id, ''), ${fromRemoved('organization_id')})
       WHERE club_id = ?`,
    ).bind(removeId, removeId, removeId, keepId),
    db.prepare(
      `INSERT OR IGNORE INTO club_federations (club_id, federation_id, affiliation_number, name, organization_id)
         SELECT ?, federation_id, affiliation_number, name, organization_id FROM club_federations WHERE club_id = ?`,
    ).bind(keepId, removeId),
    db.prepare(
      `UPDATE clubs SET affiliation_number = (SELECT affiliation_number FROM clubs WHERE id = ?)
         WHERE id = ? AND COALESCE(affiliation_number, '') = ''`,
    ).bind(removeId, keepId),
    // Team ids were derived at creation and are never recomputed (#282):
    // a team changes club without changing id, and its games follow it.
    move('teams'),
    move('users'),
    move('member_groups'),
    move('club_competition_groups'),
    move('trainings'),
    move('club_admin_requests'),
    move('club_invitations'),
    // One row per club: the kept club's own, if it has one (#852).
    db.prepare('UPDATE OR IGNORE club_first_steps SET club_id = ? WHERE club_id = ?').bind(keepId, removeId),
    db.prepare('DELETE FROM fftt_club_teams_cache WHERE club_id = ?').bind(removeId),
    db.prepare('DELETE FROM clubs WHERE id = ?').bind(removeId),
  ])
  return c.json({ ok: true })
})

// --- Club Addresses ---
app.post('/clubs/:clubId/addresses', async (c) => {
  if (!administers(managingViewer(c), c.req.param('clubId'))) return c.json(notAllowed, 403)
  const clubId = c.req.param('clubId')
  const d = await c.req.json()
  if (d.isDefault) {
    await c.env.DB.prepare('UPDATE club_addresses SET is_default = 0 WHERE club_id = ?').bind(clubId).run()
  }
  await c.env.DB.prepare(
    'INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(d.id, clubId, d.label, d.street, d.postalCode, d.city, d.isDefault ? 1 : 0).run()
  return c.json({ ok: true })
})

/**
 * A club's hall as FFTT publishes it, for a club that has no address at all
 * (#613). The imports create an opponent's club with a number and a name and
 * nothing else, so an away match had nowhere to show (#611); FFTT blocks
 * Cloudflare's egress, so it is the browser that reads the federation and
 * hands the hall over here — the same trust as the club names an import
 * already creates.
 *
 * It only ever fills a blank: a club with any address is refused (409), so
 * nothing anyone wrote is overwritten and a second import or backfill is a
 * no-op. The insert itself carries the condition, so two runs racing cannot
 * both land.
 *
 * Who: a general admin, or an admin of a club that shares a poule with this
 * one — the people whose import created it — and only while it has no
 * administrator of its own. A club on the app keeps its own address, and its
 * own administrator may fill it: that is how a club just come in by an
 * invitation gets its hall (#852).
 */
app.post('/clubs/:clubId/fftt-venue', async (c) => {
  const clubId = c.req.param('clubId')
  const db = c.env.DB
  const viewer = managingViewer(c)
  if (!administers(viewer, clubId)) {
    const ownAdmin = await db
      .prepare("SELECT id FROM profiles WHERE role = 'club_admin' AND club_id = ? LIMIT 1")
      .bind(clubId).first()
    // A hall is the club's, whichever federation the poule is of.
    if (ownAdmin || !(await clubsSharingAPoule(db, clubId)).some((id) => administers(viewer, id))) {
      return c.json(notAllowed, 403)
    }
  }

  const d = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
  const field = (k: string) => (typeof d[k] === 'string' ? (d[k] as string).trim().slice(0, 200) : '')
  const venue = {
    label: field('label') || UNNAMED_HALL,
    street: field('street'), postalCode: field('postalCode'), city: field('city'),
  }
  if (!venue.street && !venue.postalCode && !venue.city) return c.json({ error: 'invalid_params' }, 400)

  if (!(await db.prepare('SELECT id FROM clubs WHERE id = ?').bind(clubId).first())) {
    return c.json(notFound, 404)
  }
  const id = `addr-fftt-${clubId}`
  const res = await db.prepare(
    `INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default)
     SELECT ?, ?, ?, ?, ?, ?, 1
      WHERE NOT EXISTS (SELECT 1 FROM club_addresses WHERE club_id = ?)`,
  ).bind(id, clubId, venue.label, venue.street, venue.postalCode, venue.city, clubId).run()
  if (!res.meta?.changes) return c.json({ error: 'has_address' }, 409)
  const address: Address = { id, ...venue, isDefault: true }
  return c.json({ address })
})

app.patch('/clubs/:clubId/addresses/:addressId', async (c) => {
  if (!administers(managingViewer(c), c.req.param('clubId'))) return c.json(notAllowed, 403)
  const clubId = c.req.param('clubId')
  const addressId = c.req.param('addressId')
  const p = await c.req.json()
  if (p.isDefault) {
    await c.env.DB.prepare('UPDATE club_addresses SET is_default = 0 WHERE club_id = ?').bind(clubId).run()
  }
  const s: string[] = [], v: unknown[] = []
  if ('label' in p) { s.push('label = ?'); v.push(p.label) }
  if ('street' in p) { s.push('street = ?'); v.push(p.street) }
  if ('postalCode' in p) { s.push('postal_code = ?'); v.push(p.postalCode) }
  if ('city' in p) { s.push('city = ?'); v.push(p.city) }
  if ('isDefault' in p) { s.push('is_default = ?'); v.push(p.isDefault ? 1 : 0) }
  if (s.length) { v.push(addressId); await c.env.DB.prepare(`UPDATE club_addresses SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  return c.json({ ok: true })
})

app.delete('/clubs/:clubId/addresses/:addressId', async (c) => {
  if (!administers(managingViewer(c), c.req.param('clubId'))) return c.json(notAllowed, 403)
  const clubId = c.req.param('clubId')
  const addressId = c.req.param('addressId')
  const row = await c.env.DB.prepare('SELECT is_default FROM club_addresses WHERE id = ?').bind(addressId).first()
  await c.env.DB.prepare('DELETE FROM club_addresses WHERE id = ?').bind(addressId).run()
  if (row && bool(row.is_default)) {
    await c.env.DB.prepare(
      'UPDATE club_addresses SET is_default = 1 WHERE club_id = ? AND id != ? LIMIT 1'
    ).bind(clubId, addressId).run()
  }
  return c.json({ ok: true })
})

// --- Club Communication Channels (#135) ---
app.post('/clubs/:clubId/channels', async (c) => {
  if (!administers(managingViewer(c), c.req.param('clubId'))) return c.json(notAllowed, 403)
  const clubId = c.req.param('clubId')
  const d = await c.req.json()
  // New channels go to the end of the list.
  const row = await c.env.DB
    .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM club_channels WHERE club_id = ?')
    .bind(clubId).first() as { m: number } | null
  const sortOrder = (row?.m ?? -1) + 1
  await c.env.DB.prepare(
    'INSERT INTO club_channels (id, club_id, type, link, display_name, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(d.id, clubId, d.type, d.link, d.displayName ?? null, sortOrder).run()
  return c.json({ ok: true, sortOrder })
})

app.patch('/clubs/:clubId/channels/:channelId', async (c) => {
  if (!administers(managingViewer(c), c.req.param('clubId'))) return c.json(notAllowed, 403)
  const channelId = c.req.param('channelId')
  const p = await c.req.json()
  const s: string[] = [], v: unknown[] = []
  if ('type' in p) { s.push('type = ?'); v.push(p.type) }
  if ('link' in p) { s.push('link = ?'); v.push(p.link) }
  if ('displayName' in p) { s.push('display_name = ?'); v.push(p.displayName || null) }
  if ('sortOrder' in p) { s.push('sort_order = ?'); v.push(p.sortOrder) }
  if (s.length) { v.push(channelId); await c.env.DB.prepare(`UPDATE club_channels SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  return c.json({ ok: true })
})

app.delete('/clubs/:clubId/channels/:channelId', async (c) => {
  if (!administers(managingViewer(c), c.req.param('clubId'))) return c.json(notAllowed, 403)
  const channelId = c.req.param('channelId')
  await c.env.DB.prepare('DELETE FROM club_channels WHERE id = ?').bind(channelId).run()
  return c.json({ ok: true })
})

// Reorder: body { ids: string[] } — sort_order becomes each id's index.
app.put('/clubs/:clubId/channels/reorder', async (c) => {
  if (!administers(managingViewer(c), c.req.param('clubId'))) return c.json(notAllowed, 403)
  const clubId = c.req.param('clubId')
  const { ids } = await c.req.json() as { ids?: string[] }
  if (ids?.length) {
    const stmts = ids.map((id, i) =>
      c.env.DB.prepare('UPDATE club_channels SET sort_order = ? WHERE id = ? AND club_id = ?').bind(i, id, clubId)
    )
    await c.env.DB.batch(stmts)
  }
  return c.json({ ok: true })
})

// --- Member groups (#602) ---
//
// A club's own groups — « Bureau », « Jeunes » — and who is in them. Everything
// here is one club's, so everything asks `administers` (#558), with the club
// read off the URL. Every statement is then pinned to that club as well: a
// group id from another club, or a member of another club, is simply not found
// rather than written through a URL that names somebody else's club.

/** The club's groups, as `groupNameTaken` reads them. */
async function clubGroupNames(db: D1Database, clubId: string) {
  const r = await db
    .prepare('SELECT id, club_id, display_name FROM member_groups WHERE club_id = ?')
    .bind(clubId)
    .all<MemberGroupRow>()
  return r.results.map((g) => ({ id: g.id, clubId: g.club_id, displayName: g.display_name, memberIds: [] }))
}

/** Whether this group exists and is this club's. */
const groupOfClub = async (db: D1Database, clubId: string, groupId: string) =>
  !!(await db
    .prepare('SELECT id FROM member_groups WHERE id = ? AND club_id = ?')
    .bind(groupId, clubId)
    .first<{ id: string }>())

/** The unique index answers a race the check above lost. */
const isNameClash = (e: unknown) => /UNIQUE/i.test(e instanceof Error ? e.message : String(e))

app.post('/clubs/:clubId/member-groups', async (c) => {
  const clubId = c.req.param('clubId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const d = await c.req.json<{ id?: string; displayName?: string }>()
  const displayName = normalizeGroupName(d.displayName ?? '')
  if (!displayName) return c.json({ error: 'bad_request' }, 400)
  if (groupNameTaken(await clubGroupNames(db, clubId), clubId, displayName)) {
    return c.json({ error: 'name_taken' }, 409)
  }
  const id = d.id || newId('mgroup')
  try {
    await db
      .prepare('INSERT INTO member_groups (id, club_id, display_name) VALUES (?, ?, ?)')
      .bind(id, clubId, displayName)
      .run()
  } catch (e) {
    if (isNameClash(e)) return c.json({ error: 'name_taken' }, 409)
    throw e
  }
  return c.json({ ok: true, group: { id, clubId, displayName, memberIds: [] } })
})

app.patch('/clubs/:clubId/member-groups/:groupId', async (c) => {
  const clubId = c.req.param('clubId')
  const groupId = c.req.param('groupId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const d = await c.req.json<{ displayName?: string }>()
  const displayName = normalizeGroupName(d.displayName ?? '')
  if (!displayName) return c.json({ error: 'bad_request' }, 400)
  const groups = await clubGroupNames(db, clubId)
  if (!groups.some((g) => g.id === groupId)) return c.json(notFound, 404)
  if (groupNameTaken(groups, clubId, displayName, groupId)) return c.json({ error: 'name_taken' }, 409)
  try {
    await db
      .prepare('UPDATE member_groups SET display_name = ? WHERE id = ? AND club_id = ?')
      .bind(displayName, groupId, clubId)
      .run()
  } catch (e) {
    if (isNameClash(e)) return c.json({ error: 'name_taken' }, 409)
    throw e
  }
  return c.json({ ok: true })
})

// Deleting a group removes nobody from the club: only the grouping goes.
app.delete('/clubs/:clubId/member-groups/:groupId', async (c) => {
  const clubId = c.req.param('clubId')
  const groupId = c.req.param('groupId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  if (!(await groupOfClub(db, clubId, groupId))) return c.json({ ok: true })
  await db.batch([
    db.prepare('DELETE FROM member_group_members WHERE group_id = ?').bind(groupId),
    // A competition restricted to it opens back up to its whole category (#604).
    db.prepare('DELETE FROM club_competition_groups WHERE group_id = ?').bind(groupId),
    db.prepare('DELETE FROM member_groups WHERE id = ? AND club_id = ?').bind(groupId, clubId),
  ])
  return c.json({ ok: true })
})

/**
 * Replace who is in one group — the group's own screen, a checklist of the
 * club. A replacement and not a toggle, so two admins ticking boxes at once
 * end on one of their lists rather than on a mix of both.
 *
 * Only the club's own members are kept: the body names people, and one club
 * must not file another's licensees (the same care as #488's licence set).
 */
app.put('/clubs/:clubId/member-groups/:groupId/members', async (c) => {
  const clubId = c.req.param('clubId')
  const groupId = c.req.param('groupId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const { memberIds } = await c.req.json<{ memberIds?: string[] }>()
  if (!Array.isArray(memberIds)) return c.json({ error: 'bad_request' }, 400)
  if (!(await groupOfClub(db, clubId, groupId))) return c.json(notFound, 404)

  const members = await db
    .prepare('SELECT id FROM profiles WHERE club_id = ?')
    .bind(clubId)
    .all<{ id: string }>()
  const ours = new Set(members.results.map((r) => r.id))
  const keep = [...new Set(memberIds)].filter((id) => ours.has(id))

  await db.batch([
    db.prepare('DELETE FROM member_group_members WHERE group_id = ?').bind(groupId),
    ...keep.map((userId) => db.prepare(
      'INSERT OR IGNORE INTO member_group_members (group_id, user_id) VALUES (?, ?)',
    ).bind(groupId, userId)),
  ])
  return c.json({ ok: true, memberIds: keep })
})

/**
 * Replace which of the club's groups one member is in — the member's own
 * fiche. Only this club's groups are touched: the member leaves the club's
 * groups not listed and joins the ones listed, and nothing else moves.
 */
app.put('/clubs/:clubId/members/:userId/member-groups', async (c) => {
  const clubId = c.req.param('clubId')
  const userId = c.req.param('userId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const { groupIds } = await c.req.json<{ groupIds?: string[] }>()
  if (!Array.isArray(groupIds)) return c.json({ error: 'bad_request' }, 400)
  const member = await db
    .prepare('SELECT id FROM profiles WHERE id = ? AND club_id = ?')
    .bind(userId, clubId)
    .first<{ id: string }>()
  if (!member) return c.json(notFound, 404)

  const ours = new Set((await clubGroupNames(db, clubId)).map((g) => g.id))
  const keep = [...new Set(groupIds)].filter((id) => ours.has(id))

  await db.batch([
    db.prepare(
      `DELETE FROM member_group_members
       WHERE user_id = ? AND group_id IN (SELECT id FROM member_groups WHERE club_id = ?)`,
    ).bind(userId, clubId),
    ...keep.map((groupId) => db.prepare(
      'INSERT OR IGNORE INTO member_group_members (group_id, user_id) VALUES (?, ?)',
    ).bind(groupId, userId)),
  ])
  return c.json({ ok: true, groupIds: keep })
})

// --- Trainings (#608) ---
//
// A club's collective trainings: the series (`trainings`), the dated rows that
// either ARE a guided session or are an exception to a regular slot
// (`training_sessions`), and the answers to guided ones. Writing a club's
// calendar is its administrators' — `administers`, the club read off the URL
// and every statement pinned to it, exactly as the member groups above.
// Answering follows the member, not the club: see `/training-availabilities`.

/**
 * Everything hanging off the trainings `select` names — their answers, their
 * dated rows, then the series. Spelled out rather than left to ON DELETE
 * CASCADE, as the member groups are: D1 is not asked to enforce foreign keys.
 */
const trainingDeletes = (db: D1Database, select: string, ...binds: unknown[]) => [
  db.prepare(`DELETE FROM training_availabilities WHERE training_id IN (${select})`).bind(...binds),
  db.prepare(`DELETE FROM training_sessions WHERE training_id IN (${select})`).bind(...binds),
  db.prepare(`DELETE FROM trainings WHERE id IN (${select})`).bind(...binds),
]

const trimmed = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/**
 * The columns a training body sets, checked — or the reason it is refused.
 *
 * `existing` is the row being edited: a PATCH names only what changes, so the
 * rules that span fields (a regular slot needs a weekday) are judged on the
 * result. The kind never changes after creation: a guided series' dates are
 * its rows, a regular one's rows are exceptions, and swapping would silently
 * turn one into the other.
 *
 * An address must be one of the club's, and the groups are kept to the club's
 * own — the body names things, and one club must not reach another's.
 */
async function trainingColumns(
  db: D1Database,
  clubId: string,
  d: Record<string, unknown>,
  existing?: TrainingRow,
): Promise<{ ok: true; cols: Omit<TrainingRow, 'id' | 'club_id' | 'calendar_token'> } | { ok: false; error: string }> {
  const has = (k: string) => existing === undefined || k in d
  const kind = existing ? existing.kind : d.kind
  if (kind !== 'guided' && kind !== 'regular') return { ok: false, error: 'bad_kind' }

  const displayName = has('displayName') ? trimmed(d.displayName) : existing!.display_name
  if (!displayName) return { ok: false, error: 'bad_name' }

  const startTime = has('startTime') ? d.startTime : existing!.start_time
  if (!isTime(startTime)) return { ok: false, error: 'bad_time' }
  const endTime = has('endTime') ? (d.endTime || null) : existing!.end_time
  if (endTime !== null && (!isTime(endTime) || endTime <= startTime)) return { ok: false, error: 'bad_time' }

  let weekday: number | null = null
  let validFrom: string | null = null
  let validUntil: string | null = null
  if (kind === 'regular') {
    weekday = has('weekday') ? Number(d.weekday) : existing!.weekday
    if (!weekday || !Number.isInteger(weekday) || weekday < 1 || weekday > 7) return { ok: false, error: 'bad_weekday' }
    validFrom = has('validFrom') ? (d.validFrom || null) as string | null : existing!.valid_from
    validUntil = has('validUntil') ? (d.validUntil || null) as string | null : existing!.valid_until
    if ((validFrom && !isIsoDate(validFrom)) || (validUntil && !isIsoDate(validUntil))) return { ok: false, error: 'bad_period' }
    if (validFrom && validUntil && validUntil < validFrom) return { ok: false, error: 'bad_period' }
  }

  let addressId = has('addressId') ? (d.addressId || null) as string | null : existing!.address_id
  if (addressId) {
    const own = await db.prepare('SELECT id FROM club_addresses WHERE id = ? AND club_id = ?')
      .bind(addressId, clubId).first<{ id: string }>()
    if (!own) addressId = null
  }

  let groupIds = existing ? jsonParseIds(existing.member_group_ids) : []
  if ('memberGroupIds' in d) {
    if (!Array.isArray(d.memberGroupIds)) return { ok: false, error: 'bad_groups' }
    const ours = new Set((await clubGroupNames(db, clubId)).map((g) => g.id))
    groupIds = [...new Set(d.memberGroupIds as unknown[])].filter((id): id is string => typeof id === 'string' && ours.has(id))
  }

  const notes = has('notes') ? trimmed(d.notes) || null : existing!.notes

  // Who runs a guided series' schedule: the club's own members only. A
  // regular slot has no schedule to run, so it names nobody.
  let managerIds = existing ? jsonParseIds(existing.manager_ids) : []
  if ('managerIds' in d) {
    if (!Array.isArray(d.managerIds)) return { ok: false, error: 'bad_managers' }
    const members = await db.prepare('SELECT id FROM profiles WHERE club_id = ?').bind(clubId).all<{ id: string }>()
    const ours = new Set(members.results.map((r) => r.id))
    managerIds = [...new Set(d.managerIds as unknown[])].filter((id): id is string => typeof id === 'string' && ours.has(id))
  }
  if (kind === 'regular') managerIds = []

  return {
    ok: true,
    cols: {
      kind, display_name: displayName, weekday, start_time: startTime, end_time: endTime,
      address_id: addressId, member_group_ids: jsonStr(groupIds),
      valid_from: validFrom, valid_until: validUntil, notes, manager_ids: jsonStr(managerIds),
    },
  }
}

/** The training, if it exists and is this club's. */
const trainingOfClub = (db: D1Database, clubId: string, trainingId: string) =>
  db.prepare('SELECT * FROM trainings WHERE id = ? AND club_id = ?').bind(trainingId, clubId).first<TrainingRow>()

/**
 * Whether the caller runs this series' schedule (#608): the club's admins, or
 * a manager the guided series names. Asked before "does it exist?" answers
 * 404, so a stranger learns nothing about another club's trainings — for them
 * a missing series and a refused one both read 403. A missing viewer is the
 * local hatch (#138).
 */
function runsSchedule(
  c: { get: (k: 'user') => UserRow | undefined },
  clubId: string,
  training: TrainingRow | null,
): boolean {
  if (administers(managingViewer(c), clubId)) return true
  const u = c.get('user')
  return !!u && !!training && training.kind === 'guided' && jsonParseIds(training.manager_ids).includes(u.id)
}

app.post('/clubs/:clubId/trainings', async (c) => {
  const clubId = c.req.param('clubId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const d = await c.req.json<Record<string, unknown>>()
  const checked = await trainingColumns(db, clubId, d)
  if (!checked.ok) return c.json({ error: checked.error }, 400)
  const id = typeof d.id === 'string' && d.id ? d.id : newId('training')
  const t = checked.cols
  // The calendar link's key (#608) — minted here, never taken from the body.
  const token = crypto.randomUUID().replace(/-/g, '')
  await db.prepare(
    `INSERT INTO trainings (id, club_id, kind, display_name, weekday, start_time, end_time,
       address_id, member_group_ids, valid_from, valid_until, notes, manager_ids, calendar_token)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, clubId, t.kind, t.display_name, t.weekday, t.start_time, t.end_time,
    t.address_id, t.member_group_ids, t.valid_from, t.valid_until, t.notes, t.manager_ids, token).run()
  return c.json({ ok: true, training: trainingFromRow({ id, club_id: clubId, ...t, calendar_token: token }) })
})

app.patch('/clubs/:clubId/trainings/:trainingId', async (c) => {
  const clubId = c.req.param('clubId')
  const trainingId = c.req.param('trainingId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const existing = await trainingOfClub(db, clubId, trainingId)
  if (!existing) return c.json(notFound, 404)
  const checked = await trainingColumns(db, clubId, await c.req.json<Record<string, unknown>>(), existing)
  if (!checked.ok) return c.json({ error: checked.error }, 400)
  const t = checked.cols
  await db.prepare(
    `UPDATE trainings SET display_name = ?, weekday = ?, start_time = ?, end_time = ?, address_id = ?,
       member_group_ids = ?, valid_from = ?, valid_until = ?, notes = ?, manager_ids = ?
     WHERE id = ? AND club_id = ?`,
  ).bind(t.display_name, t.weekday, t.start_time, t.end_time, t.address_id,
    t.member_group_ids, t.valid_from, t.valid_until, t.notes, t.manager_ids, trainingId, clubId).run()
  return c.json({
    ok: true,
    training: trainingFromRow({ id: trainingId, club_id: clubId, ...t, calendar_token: existing.calendar_token }),
  })
})

app.delete('/clubs/:clubId/trainings/:trainingId', async (c) => {
  const clubId = c.req.param('clubId')
  const trainingId = c.req.param('trainingId')
  if (!administers(managingViewer(c), clubId)) return c.json(notAllowed, 403)
  const db = c.env.DB
  if (!(await trainingOfClub(db, clubId, trainingId))) return c.json({ ok: true })
  await db.batch(trainingDeletes(db, 'SELECT id FROM trainings WHERE id = ? AND club_id = ?', trainingId, clubId))
  return c.json({ ok: true })
})

/**
 * Add dates to a guided training — a coach's schedule, entered in one go.
 * Existing dates are left as they are, cancelled or not: adding is not
 * restoring.
 */
app.post('/clubs/:clubId/trainings/:trainingId/sessions', async (c) => {
  const clubId = c.req.param('clubId')
  const trainingId = c.req.param('trainingId')
  const db = c.env.DB
  const training = await trainingOfClub(db, clubId, trainingId)
  if (!runsSchedule(c, clubId, training)) return c.json(notAllowed, 403)
  if (!training) return c.json(notFound, 404)
  if (training.kind !== 'guided') return c.json({ error: 'not_guided' }, 400)
  const { dates } = await c.req.json<{ dates?: unknown }>()
  if (!Array.isArray(dates) || !dates.length || !dates.every(isIsoDate)) return c.json({ error: 'bad_dates' }, 400)
  const unique = [...new Set(dates as string[])]
  for (let i = 0; i < unique.length; i += 50) {
    await db.batch(unique.slice(i, i + 50).map((date) => db.prepare(
      'INSERT OR IGNORE INTO training_sessions (training_id, date, cancelled, note) VALUES (?, ?, 0, NULL)',
    ).bind(trainingId, date)))
  }
  return c.json({ ok: true, dates: unique })
})

/**
 * Say something about one date: call it off, restore it, or leave a note.
 *
 * On a regular slot this is an exception, and an exception that says nothing
 * any more — restored, no note — is deleted rather than kept as an empty row.
 * On a guided series the row is the session itself, so it must already exist:
 * this never creates a guided date by the back door.
 */
app.put('/clubs/:clubId/trainings/:trainingId/sessions/:date', async (c) => {
  const clubId = c.req.param('clubId')
  const trainingId = c.req.param('trainingId')
  const date = c.req.param('date')
  if (!isIsoDate(date)) return c.json({ error: 'bad_dates' }, 400)
  const db = c.env.DB
  const training = await trainingOfClub(db, clubId, trainingId)
  if (!runsSchedule(c, clubId, training)) return c.json(notAllowed, 403)
  if (!training) return c.json(notFound, 404)
  const d = await c.req.json<{ cancelled?: unknown; note?: unknown }>()
  const cancelled = d.cancelled === true
  const note = trimmed(d.note) || null

  if (training.kind === 'guided') {
    const r = await db.prepare(
      'UPDATE training_sessions SET cancelled = ?, note = ? WHERE training_id = ? AND date = ?',
    ).bind(cancelled ? 1 : 0, note, trainingId, date).run()
    if (!r.meta.changes) return c.json(notFound, 404)
    return c.json({ ok: true })
  }
  if (!cancelled && !note) {
    await db.prepare('DELETE FROM training_sessions WHERE training_id = ? AND date = ?').bind(trainingId, date).run()
    return c.json({ ok: true })
  }
  await db.prepare(
    `INSERT INTO training_sessions (training_id, date, cancelled, note) VALUES (?, ?, ?, ?)
     ON CONFLICT(training_id, date) DO UPDATE SET cancelled = excluded.cancelled, note = excluded.note`,
  ).bind(trainingId, date, cancelled ? 1 : 0, note).run()
  return c.json({ ok: true })
})

/** Remove a date — a guided session entered by mistake, with its answers. */
app.delete('/clubs/:clubId/trainings/:trainingId/sessions/:date', async (c) => {
  const clubId = c.req.param('clubId')
  const trainingId = c.req.param('trainingId')
  const date = c.req.param('date')
  const db = c.env.DB
  const training = await trainingOfClub(db, clubId, trainingId)
  if (!runsSchedule(c, clubId, training)) return c.json(notAllowed, 403)
  if (!training) return c.json({ ok: true })
  await db.batch([
    db.prepare('DELETE FROM training_availabilities WHERE training_id = ? AND date = ?').bind(trainingId, date),
    db.prepare('DELETE FROM training_sessions WHERE training_id = ? AND date = ?').bind(trainingId, date),
  ])
  return c.json({ ok: true })
})

/**
 * Whether the caller may answer for `playerId` on this club's trainings: the
 * member themselves, or whoever administers the club — the coach's side, for
 * the licensee who told them at the door. Both must be the training's club: a
 * member's answer about another club's session is not an answer anyone asked
 * for. A missing viewer is the local hatch (#138).
 */
async function mayAnswerTraining(
  c: { get: (k: 'user') => UserRow | undefined; env: Env['Bindings'] },
  trainingId: string,
  date: string,
  playerId: string,
): Promise<{ ok: true } | { ok: false; status: 400 | 403 | 404; body: object }> {
  const db = c.env.DB
  const training = await db.prepare('SELECT * FROM trainings WHERE id = ?').bind(trainingId).first<TrainingRow>()
  const player = await authorityPlayer(db, playerId)
  if (!training || !player) return { ok: false, status: 404, body: notFound }
  if (training.kind !== 'guided') return { ok: false, status: 400, body: { error: 'not_guided' } }
  const session = await db.prepare('SELECT cancelled FROM training_sessions WHERE training_id = ? AND date = ?')
    .bind(trainingId, date).first<{ cancelled: number }>()
  if (!session) return { ok: false, status: 404, body: notFound }
  const u = c.get('user')
  if (!u) return { ok: true }
  if (player.clubId !== training.club_id) return { ok: false, status: 403, body: notAllowed }
  const self = u.id === playerId
  if (!self && !runsSchedule(c, training.club_id, training)) return { ok: false, status: 403, body: notAllowed }
  return { ok: true }
}

/**
 * A guided series as one .ics (#608) — « Toute la série ». Public: the phone's
 * browser that opens it carries no session, so the link carries the series'
 * own key and nothing else is answered. A wrong key and a missing series look
 * the same, 404, so the route says nothing about which trainings exist.
 */
app.get('/trainings/:trainingId/calendar.ics', async (c) => {
  const trainingId = c.req.param('trainingId')
  const token = c.req.query('token') ?? ''
  const db = c.env.DB
  const row = await db.prepare('SELECT * FROM trainings WHERE id = ?').bind(trainingId).first<TrainingRow>()
  if (!row || row.kind !== 'guided' || !row.calendar_token || !timingSafeEqualText(token, row.calendar_token)) {
    return c.json(notFound, 404)
  }
  const training = trainingFromRow(row)
  const sessions = await db.prepare('SELECT * FROM training_sessions WHERE training_id = ?')
    .bind(trainingId).all<TrainingSessionRow>()
  const address = row.address_id
    ? await db.prepare('SELECT * FROM club_addresses WHERE id = ?').bind(row.address_id).first<ClubAddressRow>()
    : await db.prepare('SELECT * FROM club_addresses WHERE club_id = ? ORDER BY is_default DESC LIMIT 1')
      .bind(row.club_id).first<ClubAddressRow>()
  const place = address
    ? { id: address.id, label: address.label, street: address.street, postalCode: address.postal_code, city: address.city, isDefault: bool(address.is_default) }
    : undefined
  const today = new Date().toISOString().slice(0, 10)
  const dates = seriesCalendarDates(
    sessions.results.map((r) => ({ trainingId: r.training_id, date: r.date, cancelled: bool(r.cancelled) })),
    trainingId,
    today,
  )
  const ics = toIcsMany(dates.map((date) => ({
    event: buildTrainingEvent({ training, date }, place),
    uid: trainingEventUid(trainingId, date),
  })))
  return new Response(ics, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `inline; filename="club-ping-${trainingId}.ics"`,
      'Cache-Control': 'no-store',
    },
  })
})

/** Constant-time compare, so a key cannot be found one character at a time. */
function timingSafeEqualText(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

app.post('/training-availabilities/set', async (c) => {
  const d = await c.req.json<{ trainingId?: string; date?: string; playerId?: string; status?: string }>()
  if (!d.trainingId || !isIsoDate(d.date) || !d.playerId) return c.json({ error: 'bad_request' }, 400)
  if (d.status !== 'available' && d.status !== 'maybe' && d.status !== 'unavailable') {
    return c.json({ error: 'bad_request' }, 400)
  }
  const may = await mayAnswerTraining(c, d.trainingId, d.date, d.playerId)
  if (!may.ok) return c.json(may.body, may.status)
  await c.env.DB.prepare(
    `INSERT INTO training_availabilities (training_id, date, player_id, status) VALUES (?, ?, ?, ?)
     ON CONFLICT(training_id, date, player_id) DO UPDATE SET status = excluded.status`,
  ).bind(d.trainingId, d.date, d.playerId, d.status).run()
  return c.json({ ok: true })
})

app.post('/training-availabilities/clear', async (c) => {
  const d = await c.req.json<{ trainingId?: string; date?: string; playerId?: string }>()
  if (!d.trainingId || !isIsoDate(d.date) || !d.playerId) return c.json({ error: 'bad_request' }, 400)
  const may = await mayAnswerTraining(c, d.trainingId, d.date, d.playerId)
  if (!may.ok) return c.json(may.body, may.status)
  await c.env.DB.prepare(
    'DELETE FROM training_availabilities WHERE training_id = ? AND date = ? AND player_id = ?',
  ).bind(d.trainingId, d.date, d.playerId).run()
  return c.json({ ok: true })
})

// --- Club logos (#135) ---
// Mirrors player avatars: stored base64 in D1, served here so the bulk /api/data
// payload stays light (it only carries logoUpdatedAt for cache-busting).
app.get('/clubs/:id/logo', async (c) => {
  const id = c.req.param('id')
  const row = await c.env.DB
    .prepare('SELECT data, content_type, updated_at FROM club_logos WHERE club_id = ?')
    .bind(id)
    .first() as { data: string; content_type: string; updated_at: string } | null
  if (!row) return c.json({ error: 'not_found' }, 404)
  const bytes = Uint8Array.from(atob(row.data), (ch) => ch.charCodeAt(0))
  return new Response(bytes, {
    headers: {
      'Content-Type': row.content_type,
      // The client appends ?v=<updatedAt>, so each version has a unique URL.
      'Cache-Control': 'private, max-age=31536000, immutable',
      ETag: `"${row.updated_at}"`,
    },
  })
})

app.put('/clubs/:id/logo', async (c) => {
  if (!administers(managingViewer(c), c.req.param('id'))) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  const body = await c.req.json() as { data?: string; contentType?: string }
  if (!body.data) return c.json({ error: 'missing data' }, 400)
  const updatedAt = new Date().toISOString()
  await c.env.DB.prepare(
    `INSERT INTO club_logos (club_id, data, content_type, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(club_id) DO UPDATE SET
       data = excluded.data, content_type = excluded.content_type, updated_at = excluded.updated_at`
  ).bind(id, body.data, body.contentType ?? 'image/png', updatedAt).run()
  return c.json({ ok: true, logoUpdatedAt: updatedAt })
})

app.delete('/clubs/:id/logo', async (c) => {
  if (!administers(managingViewer(c), c.req.param('id'))) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  await c.env.DB.prepare('DELETE FROM club_logos WHERE club_id = ?').bind(id).run()
  return c.json({ ok: true })
})

// --- Groups ---
app.post('/groups', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const d = await c.req.json()
  await c.env.DB.prepare(
    'INSERT INTO groups (id, division_id, number, team_ids, is_archived, group_id) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(d.id, d.divisionId, d.number, jsonStr(d.teamIds ?? []), d.isArchived ? 1 : 0, d.groupId ?? null).run()
  return c.json({ ok: true })
})

app.patch('/groups/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const id = c.req.param('id')
  const p = await c.req.json()
  const s: string[] = [], v: unknown[] = []

  if ('number' in p) { s.push('number = ?'); v.push(p.number) }
  if ('teamIds' in p) { s.push('team_ids = ?'); v.push(jsonStr(p.teamIds)) }
  if ('isArchived' in p) { s.push('is_archived = ?'); v.push(p.isArchived ? 1 : 0) }
  if ('groupId' in p) { s.push('group_id = ?'); v.push(p.groupId ?? null) }
  if (s.length) { v.push(id); await c.env.DB.prepare(`UPDATE groups SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  return c.json({ ok: true })
})

// Delete group (archived only) — cascades: teams, match days → games → availabilities → selections
app.delete('/groups/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  // Delete teams in this group (and their game cascades)
  const teamsR = await db.prepare('SELECT id FROM teams WHERE group_id = ?').bind(id).all()
  for (const t of teamsR.results) {
    const tid = t.id as string
    await db.batch(clearGamesOfTeam(db, tid))
  }
  await db.batch([
    db.prepare('DELETE FROM teams WHERE group_id = ?').bind(id),
    ...clearGamesUnderMatchDays(db, 'SELECT id FROM match_days WHERE group_id = ?', id),
    db.prepare('DELETE FROM groups WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

// Reset (#270): delete every journée/match of a group — and their
// availabilities/selections — without touching the group or its teams.
// Mirrors the match-day cascade from the group delete above, minus the
// group/team removal.
app.delete('/groups/:id/games', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  await db.batch(clearGamesUnderMatchDays(db, 'SELECT id FROM match_days WHERE group_id = ?', id))
  return c.json({ ok: true })
})

// Cascading deletes, set-based (#290).
//
// These used to loop: for each match day, select its games, then two DELETEs
// per game. A pool journée has four games, so clearing one group's calendar
// issued ~70 sequential D1 calls — past the Workers subrequest ceiling. The
// request died partway, silently: the early journées lost their games, the
// last ones kept theirs, and the final `DELETE FROM match_days` never ran.
// The client had already dropped everything from local state, so the UI
// looked right until a reload. Reported on Rixheim PPA 2 and 4, whose resets
// left J6-J7 and J5-J7 behind.
//
// Everything below is a fixed number of set-based statements in one batch,
// whatever the number of games — no loop, no per-row round trip, and the
// batch is atomic so a cascade can never again half-apply.

/**
 * Every deletion implied by removing a set of groups and a set of teams,
 * ordered so each subquery still resolves when its statement runs: leaves
 * first, and the tables the scoping subqueries read are dropped last.
 *
 * `groupIdsSql` and `teamIdsSql` each take exactly one bound parameter, which
 * `bind` supplies — the id of whatever is being deleted.
 */
function clearGroupsAndTeams(
  db: Env['Bindings']['DB'], groupIdsSql: string, teamIdsSql: string, bind: string,
) {
  const mdIds = `SELECT id FROM match_days WHERE group_id IN (${groupIdsSql})`
  const mdGameIds = `SELECT id FROM games WHERE match_day_id IN (${mdIds})`
  const teamGameIds =
    `SELECT id FROM games WHERE home_team_id IN (${teamIdsSql}) OR away_team_id IN (${teamIdsSql})`
  // The scope's id, once per placeholder. `teamIdsSql` appears twice in some
  // of these, and D1 refuses a statement bound with fewer values than it has
  // `?` — binding it once made every cascading delete answer 500 since #291,
  // while the screens, deleting optimistically, showed it gone until a reload.
  const each = (sql: string) => db.prepare(sql).bind(...Array.from({ length: sql.split('?').length - 1 }, () => bind))
  return [
    each(`DELETE FROM game_availabilities WHERE game_id IN (${mdGameIds})`),
    each(`DELETE FROM game_selections WHERE game_id IN (${mdGameIds})`),
    // A team of this scope can also appear in a game hanging off a match day
    // outside it; clear those before the teams disappear.
    each(`DELETE FROM game_availabilities WHERE game_id IN (${teamGameIds})`),
    each(`DELETE FROM game_selections WHERE game_id IN (${teamGameIds})`),
    each(`DELETE FROM games WHERE match_day_id IN (${mdIds})`),
    each(`DELETE FROM games WHERE home_team_id IN (${teamIdsSql}) OR away_team_id IN (${teamIdsSql})`),
    each(`DELETE FROM match_days WHERE group_id IN (${groupIdsSql})`),
    each(`DELETE FROM teams WHERE id IN (${teamIdsSql})`),
  ]
}

/**
 * Statements clearing every game — with its availabilities and selections —
 * under the match days selected by `mdIdsSql`, then those match days.
 * `mdIdsSql` must take exactly one bound parameter, which `bind` supplies.
 */
function clearGamesUnderMatchDays(db: Env['Bindings']['DB'], mdIdsSql: string, bind: string) {
  const gameIds = `SELECT id FROM games WHERE match_day_id IN (${mdIdsSql})`
  return [
    db.prepare(`DELETE FROM game_availabilities WHERE game_id IN (${gameIds})`).bind(bind),
    db.prepare(`DELETE FROM game_selections WHERE game_id IN (${gameIds})`).bind(bind),
    db.prepare(`DELETE FROM games WHERE match_day_id IN (${mdIdsSql})`).bind(bind),
    db.prepare(`DELETE FROM match_days WHERE id IN (${mdIdsSql})`).bind(bind),
  ]
}

/**
 * Statements removing a known list of games, with their availabilities and
 * selections (#422) — the imports' "this fixture is no longer played" path.
 *
 * Chunked at 90 ids: unlike the subquery-scoped helpers above, this binds one
 * parameter per id, and a whole poule's calendar is more than SQLite's
 * variable ceiling. Still a fixed number of set-based statements per chunk,
 * no per-game round trip (#290).
 */
function clearGamesByIds(db: Env['Bindings']['DB'], gameIds: string[]) {
  const stmts = []
  for (let i = 0; i < gameIds.length; i += 90) {
    const chunk = gameIds.slice(i, i + 90)
    const holes = chunk.map(() => '?').join(',')
    stmts.push(
      db.prepare(`DELETE FROM game_availabilities WHERE game_id IN (${holes})`).bind(...chunk),
      db.prepare(`DELETE FROM game_selections WHERE game_id IN (${holes})`).bind(...chunk),
      db.prepare(`DELETE FROM games WHERE id IN (${holes})`).bind(...chunk),
    )
  }
  return stmts
}

/** Statements deleting match days by id — for journées their last game just
 *  left (#422); their games must already be gone. */
function deleteMatchDaysByIds(db: Env['Bindings']['DB'], matchDayIds: string[]) {
  const stmts = []
  for (let i = 0; i < matchDayIds.length; i += 90) {
    const chunk = matchDayIds.slice(i, i + 90)
    stmts.push(
      db.prepare(`DELETE FROM match_days WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk),
    )
  }
  return stmts
}

/** Statements removing every game a team plays, with its availabilities and
 *  selections — used when the team itself goes away. */
function clearGamesOfTeam(db: Env['Bindings']['DB'], teamId: string) {
  const games = 'SELECT id FROM games WHERE home_team_id = ?1 OR away_team_id = ?1'
  return [
    db.prepare(`DELETE FROM game_availabilities WHERE game_id IN (${games})`).bind(teamId),
    db.prepare(`DELETE FROM game_selections WHERE game_id IN (${games})`).bind(teamId),
    db.prepare('DELETE FROM games WHERE home_team_id = ?1 OR away_team_id = ?1').bind(teamId),
  ]
}

// --- Players ---
// Players are users with is_player = 1 (see #105). These routes manage that row.

/**
 * A member with no address on file must land on NULL, never on '' (#315): an
 * empty address would still count as one for lookups — and, since several
 * members may share an address (#640), every member left with '' would be
 * one family to the profile switcher.
 */
const emailOrNull = (email: unknown): string | null =>
  typeof email === 'string' && email.trim() !== '' ? email.trim() : null

/** The club a licensee belongs to, or `undefined` for an id the table has never
 *  heard of (#558). */
const clubOfPlayer = async (db: D1Database, id: string) =>
  (await db.prepare('SELECT club_id FROM profiles WHERE id = ?').bind(id).first<{ club_id: string | null }>())
    ?.club_id ?? undefined

/**
 * Whether the table knows `id` to be somebody `viewer` does not administer —
 * the question the per-player writers ask, rather than "is this one mine?".
 *
 * An id nobody knows is not an id belonging to somebody else, and here the
 * difference is load-bearing: the web's `DataContext` fires its writes without
 * awaiting them, so an import's batch of points can reach the API before the
 * `POST /players` creating the licensee it is about. Demanding a known member
 * would drop the points of exactly the people the import just added, and the
 * row it writes instead is one nothing can read until that creation lands.
 *
 * `PATCH /players/:id` asks the stricter question, because it can afford to: an
 * unknown id there updates nothing anyway, so refusing it costs no caller
 * anything.
 */
const isForeignPlayer = async (db: D1Database, viewer: ManagingViewer, id: string) => {
  if (viewer.role === 'general_admin') return false
  const club = await clubOfPlayer(db, id)
  return club !== undefined && !(administers(viewer, club) && (!viewer.adminFederations || coversMember(viewer, await licencesHeld(db, id))))
}

/** Every licence a member holds, as `licencesOf` reads them. */
async function licencesHeld(db: D1Database, id: string): Promise<{ licenseNumber: string; licences: FederationLicence[] }> {
  const [user, others] = await Promise.all([
    db.prepare('SELECT license_number FROM users WHERE id = ?').bind(id).first<{ license_number: string | null }>(),
    db.prepare('SELECT federation_id, number FROM federation_licences WHERE user_id = ?').bind(id)
      .all<{ federation_id: string; number: string }>(),
  ])
  return {
    licenseNumber: user?.license_number ?? '',
    licences: others.results.map((r) => ({ federationId: r.federation_id, number: r.number })),
  }
}

/**
 * The federations a request would change this licence set in (#877), an absent
 * field changing nothing: the forms send every licence, and only the ones that
 * move are judged.
 */
function licencesChanged(
  held: { licenseNumber: string; licences: FederationLicence[] }, p: { licenseNumber?: unknown; licences?: unknown },
): string[] {
  const wanted = Array.isArray(p.licences) ? wantedLicences(p.licences) : null
  const other = wanted
    ? [...new Set([...wanted.keys(), ...held.licences.map((l) => l.federationId)])]
      .filter((id) => (wanted.get(id) ?? '') !== (held.licences.find((l) => l.federationId === id)?.number ?? ''))
    : []
  const fftt = 'licenseNumber' in p && String(p.licenseNumber ?? '').trim() !== held.licenseNumber.trim()
  return [...(fftt ? ['fftt'] : []), ...other]
}

/**
 * The guard the three per-player writers share (#558): an administrator, and
 * not one line naming another club's licensee.
 *
 * All or nothing, unlike the licence set of #488, which drops a stray id: that
 * body is scoped to one club by its URL and answers a question about that club,
 * while these name their players one by one. A legitimate import never names an
 * outsider, so the refusal is nothing a club ever meets — and a batch written
 * halfway is the worse answer to one that does.
 */
async function mayWritePlayers(
  db: D1Database,
  viewer: ManagingViewer,
  playerIds: string[],
): Promise<boolean> {
  if (viewer.role !== 'general_admin' && viewer.role !== 'club_admin') return false
  const unique = [...new Set(playerIds)]
  const foreign = await Promise.all(unique.map((id) => isForeignPlayer(db, viewer, id)))
  return !foreign.some(Boolean)
}

// --- People (#655) ---
//
// A `users` row is a CLUB PROFILE; the person behind it — name, address,
// phone, birth — is a `people` row (0063). Gilles is one person with two
// profiles, Rixheim and Landser. The API reads a profile through the
// `profiles` view (0066), which takes those fields from the person, and writes
// them to `people` alone: the copies on `users` are no longer kept, and go in a
// later deploy (#410).

/** The person a new club profile gets: one of its own, keyed on it. */
const personIdFor = (userId: string) => `person-${userId}`

/**
 * The person ANOTHER than `exceptPersonId` who already signs in with this
 * address (#655, 4 bis), or null. One address opens one person: a second one
 * on it is refused here rather than settled later under « Adresses
 * partagées ». Case and surrounding space aside, as at sign-in.
 */
async function addressOwnerIn(db: D1Database, email: string | null, exceptPersonId: string | null) {
  if (!email?.trim()) return null
  return db.prepare(
    `SELECT id, first_name, last_name FROM people
      WHERE lower(trim(email)) = lower(trim(?)) AND id != ? LIMIT 1`,
  ).bind(email, exceptPersonId ?? '').first<{ id: string; first_name: string | null; last_name: string | null }>()
}

/**
 * The refusal, naming the owner only to someone who may read their address
 * anyway (#870): typed at random, an address would otherwise say whose it is
 * in any club.
 */
async function addressTaken(
  c: { get: (k: 'user') => UserRow | undefined; env: { DB: D1Database } },
  owner: { id: string; first_name: string | null; last_name: string | null },
) {
  const known = await sharesClubWith(c, [owner.id])
  return {
    error: 'address_taken',
    message: addressTakenMessage(known(owner.id) ? { firstName: owner.first_name, lastName: owner.last_name } : null),
  } as const
}

/** Of these people, those whose personal data the caller may read (#870). */
async function sharesClubWith(
  c: { get: (k: 'user') => UserRow | undefined; env: { DB: D1Database } },
  personIds: string[],
): Promise<(personId: string) => boolean> {
  const viewer = c.get('user')
  if (!viewer || viewer.role === 'general_admin') return () => true
  const visible = new Set(viewer.person_id ? [viewer.person_id] : [])
  if (viewer.club_id && personIds.length) {
    const theirs = `person_id IN (${personIds.map(() => '?').join(',')})`
    const [rows, licences] = await Promise.all([
      c.env.DB.prepare(`SELECT id, role, club_id, person_id, is_player, license_number FROM users WHERE ${theirs}`)
        .bind(...personIds).all<UserRow>(),
      c.env.DB.prepare(`SELECT user_id FROM federation_licences WHERE user_id IN (SELECT id FROM users WHERE ${theirs})`)
        .bind(...personIds).all<{ user_id: string }>(),
    ])
    const licensed = new Set(licences.results.map((l) => l.user_id))
    const withheld = contactWithheld(rows.results, (id) => licensed.has(id))
    for (const row of rows.results) {
      if (row.person_id && row.club_id === viewer.club_id && !withheld.has(row.id)) visible.add(row.person_id)
    }
  }
  return (personId) => visible.has(personId)
}

interface PersonFields {
  firstName: unknown
  lastName: unknown
  email: string | null
  phone: unknown
  birthDate: unknown
  birthPlace: unknown
}

/**
 * Write a new person — before the profile that names it, so a profile never
 * points at nobody. `OR IGNORE`: a retried request finds it already there.
 */
async function insertPerson(db: D1Database, personId: string, f: PersonFields): Promise<void> {
  await db.prepare(
    `INSERT OR IGNORE INTO people (id, first_name, last_name, email, phone, birth_date, birth_place)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(personId, f.firstName ?? null, f.lastName ?? null, f.email, f.phone ?? '', f.birthDate ?? null, f.birthPlace ?? null).run()
}

/** The fields a person holds, by their payload name, and their `people` column. */
const PERSON_COLUMNS = {
  firstName: 'first_name',
  lastName: 'last_name',
  email: 'email',
  phone: 'phone',
  birthDate: 'birth_date',
  birthPlace: 'birth_place',
} as const
type PersonKey = keyof typeof PERSON_COLUMNS
const isPersonKey = (k: string): k is PersonKey => k in PERSON_COLUMNS

app.post('/players', async (c) => {
  const d = await c.req.json()
  // The club is named by the body, so there is nothing to look up: a club admin
  // fills their own roster, a general admin anyone's (#558).
  const viewer = managingViewer(c)
  if (!administers(viewer, d.clubId)) return c.json(notAllowed, 403)
  if (!licencesChanged(NO_LICENCE, d).every((f) => coversFederation(viewer, f))) return c.json(notAllowed, 403)
  // A new licensee is a new person (#655); a second club for someone who
  // already exists goes through POST /players/:id/profiles instead. And a new
  // person cannot take another's address (4 bis).
  const owner = await addressOwnerIn(c.env.DB, emailOrNull(d.email), null)
  if (owner) return c.json(await addressTaken(c, owner), 409)
  const personId = personIdFor(d.id)
  await insertPerson(c.env.DB, personId, {
    firstName: d.firstName, lastName: d.lastName, email: emailOrNull(d.email),
    phone: d.phone, birthDate: d.birthDate, birthPlace: d.birthPlace,
  })
  await c.env.DB.prepare(
    `INSERT INTO users (id, role, is_player, license_number, status, club_id, person_id)
     VALUES (?, 'player', 1, ?, ?, ?, ?)`
  ).bind(d.id, d.licenseNumber, d.status, d.clubId, personId).run()
  // A Landser licensee is created with their AGR licence and no FFTT one (#644).
  if ('licences' in d) await replaceLicences(c.env.DB, d.id, d.licences)
  return c.json({ ok: true })
})

const NO_LICENCE = { licenseNumber: '', licences: [] }

/** A payload's licences outside the FFTT, by federation. */
function wantedLicences(licences: unknown): Map<string, string> {
  const list = (Array.isArray(licences) ? licences : []) as Array<Record<string, unknown>>
  const wanted = new Map<string, string>()
  for (const l of list) {
    const federationId = typeof l.federationId === 'string' ? l.federationId : ''
    const number = typeof l.number === 'string' ? l.number.trim() : ''
    if (federationId && federationId !== 'fftt' && number) wanted.set(federationId, number)
  }
  return wanted
}

/**
 * Replace a member's licences outside the FFTT with `licences` (#644): a
 * replacement, like the groups of a member (#602), so two admins saving at once
 * end on one list rather than a mixture. An FFTT entry, an unknown federation
 * or a blank number is dropped — the FFTT licence is `users.license_number`,
 * written as it always was (see 0062).
 */
async function replaceLicences(db: D1Database, userId: string, licences: unknown): Promise<void> {
  const wanted = wantedLicences(licences)
  await db.batch([
    db.prepare('DELETE FROM federation_licences WHERE user_id = ?').bind(userId),
    // The SELECT drops a federation that does not exist, without a lookup first.
    ...[...wanted].map(([federationId, number]) => db.prepare(
      `INSERT INTO federation_licences (user_id, federation_id, number)
       SELECT ?, id, ? FROM federations WHERE id = ?`,
    ).bind(userId, number, federationId)),
  ])
}

/**
 * What a member may change about themselves from "Mon compte" (#558).
 *
 * Their coordinates, and nothing that decides where they play: a licensee who
 * could PATCH their own `clubId` would walk into any club, and one who could
 * PATCH their own `status` would leave the archive on their own say-so.
 */
const OWN_PROFILE_FIELDS = ['email', 'phone', 'birthDate', 'birthPlace'] as const

app.patch('/players/:id', async (c) => {
  const id = c.req.param('id')
  const p = await c.req.json()

  // Two ways in, and the narrow one is not a lesser form of the other: an
  // administrator of the member's club edits the licensee, and the member edits
  // their own four contact fields (#558). A `clubId` in the patch is judged
  // twice over — moving somebody writes on the club they leave and on the one
  // they join, so both have to be the caller's.
  const db = c.env.DB
  const viewer = managingViewer(c)
  // An administrator of one of the club's federations (#877): their own
  // licensees, the licences of their federation, and the profile as a whole
  // only when it is theirs alone.
  const held = viewer.adminFederations ? await licencesHeld(db, id) : null
  // One the other federation alone knows becomes theirs with the licence this
  // very patch gives: the FFTT's list naming who the AGR's brought in.
  const joining = licencesChanged(NO_LICENCE, p).some((f) => coversFederation(viewer, f))
  const inScope = !held || ((joining || coversMember(viewer, held))
    && licencesChanged(held, p).every((f) => coversFederation(viewer, f))
    && (!('status' in p || 'clubId' in p) || coversWholeMember(viewer, held)))
  const manages = inScope &&
    (viewer.role === 'general_admin' || administers(viewer, await clubOfPlayer(db, id))) &&
    (!('clubId' in p) || administers(viewer, p.clubId))

  // What describes the PERSON — name, address, phone, birth — is shared by
  // every club profile they have (#655). An administrator of one club does not
  // decide it for the other: on a person playing in two clubs, only the person
  // and a general admin may. A person in one club only is the club admin's to
  // correct, exactly as before (#600).
  const personValue = (k: PersonKey): unknown =>
    k === 'email' ? emailOrNull(p.email)
      : k === 'birthDate' || k === 'birthPlace' ? p[k] ?? null
        : p[k]
  const askedPersonKeys = Object.keys(p).filter(isPersonKey)
  const target = askedPersonKeys.length
    ? await db.prepare('SELECT * FROM profiles WHERE id = ?').bind(id).first<UserRow>()
    : null
  // Only what CHANGES is judged: the forms send every field, and a club admin
  // correcting a licence must not be refused over an address left as it was.
  const personKeys = askedPersonKeys.filter((k) =>
    !target || (personValue(k) ?? null) !== (target[PERSON_COLUMNS[k]] ?? null))
  const personId = target?.person_id ?? null
  const personClubs = personId
    ? (await db.prepare('SELECT DISTINCT club_id FROM profiles WHERE person_id = ?').bind(personId)
      .all<{ club_id: string | null }>()).results.map((r) => r.club_id)
    : []
  const clubsOfPerson = personClubs.length ? personClubs : [target?.club_id ?? null]
  const sessionUser = c.get('user')
  const self = !!sessionUser && (sessionUser.id === id || (!!personId && sessionUser.person_id === personId))
  const mayWritePerson = (key: PersonKey) =>
    viewer.role === 'general_admin'
    || (manages && clubsOfPerson.every((club) => administers(viewer, club ?? undefined)))
    || (self && (OWN_PROFILE_FIELDS as readonly string[]).includes(key))

  const profileKeys = Object.keys(p).filter((k) => !isPersonKey(k))
  if (profileKeys.length && !manages) return c.json(notAllowed, 403)
  if (!personKeys.every(mayWritePerson)) return c.json(notAllowed, 403)
  // A changed address must not be another person's (4 bis). Judged only when
  // it changes: a form sent back unchanged is not taking anything.
  if (personKeys.includes('email')) {
    const owner = await addressOwnerIn(db, emailOrNull(p.email), personId)
    if (owner) return c.json(await addressTaken(c, owner), 409)
  }

  const ps: string[] = [], pv: unknown[] = []
  for (const k of personKeys) { ps.push(`${PERSON_COLUMNS[k]} = ?`); pv.push(personValue(k)) }

  const s: string[] = [], v: unknown[] = []
  if ('licenseNumber' in p) { s.push('license_number = ?'); v.push(p.licenseNumber) }
  if ('status' in p) { s.push('status = ?'); v.push(p.status) }
  if ('clubId' in p) { s.push('club_id = ?'); v.push(p.clubId) }
  if (s.length) { v.push(id); await db.prepare(`UPDATE users SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  // The person, which every profile of theirs reads through `profiles` (0066).
  if (personId && ps.length) await db.prepare(`UPDATE people SET ${ps.join(', ')} WHERE id = ?`).bind(...pv, personId).run()
  // Not one of OWN_PROFILE_FIELDS, so only an administrator gets here with it:
  // a licence decides where somebody may play (#644).
  if ('licences' in p) await replaceLicences(c.env.DB, id, p.licences)
  // A member who changes club leaves the old club's groups (#602): those are
  // how the club they left sorts its own people, and it no longer lists them.
  if ('clubId' in p) {
    await c.env.DB.prepare(
      `DELETE FROM member_group_members
       WHERE user_id = ? AND group_id IN (SELECT id FROM member_groups WHERE club_id IS NOT ?)`,
    ).bind(id, p.clubId ?? null).run()
  }
  return c.json({ ok: true })
})

/**
 * Give a licensee a profile in another club (#644) — Gilles, at Rixheim for the
 * FFTT, joins Landser for the AGR.
 *
 * A session is one member in one club (#640), so playing for a second club is
 * a second profile, linked to the first by the e-mail address alone. Retyping
 * it by hand is how the link breaks: one typo and the switcher never offers the
 * other profile. So the server copies what describes the person — name,
 * address, phone, birth — from the source row, and the caller says only what
 * belongs to the new club: which one, and the licences played there.
 *
 * Writing on the club that receives the profile, so `administers` of it
 * (#558); nothing is written on the source's club, but for `transfer` below.
 * The answer carries the person's contact details, which the caller could not
 * read in the other club (#870), once they hold a licence here: without one
 * they are added all the same, and those stay with the other club
 * (`contactWithheld`). The number is believed, as an import's list is — the
 * FFTT blocks Cloudflare, so the browser is who checked it.
 *
 * `transfer` names a federation (#852): its list, imported here, gives this
 * club a licence the source still carries over there. One licence is one club,
 * so both ends are written at once — the profile here, taken up again if the
 * person had one, and what `transferEffect` says of the one they leave. It is
 * the only write a club makes on another's member, so it is held to what the
 * two rows say: the very licence, and a federation this club is in. The other
 * club can always undo it.
 */
const PROFILE_REFUSALS = {
  same_club: 'Ce licencié est déjà dans ce club.',
  already_in_club: 'Ce licencié a déjà un profil dans ce club.',
  not_held: 'Cette licence n’est plus celle de ce licencié dans son autre club.',
} as const

/** The federations a club is in, as `clubFederationIds` reads them off the payload. */
async function federationsOfClub(db: D1Database, clubId: string): Promise<string[]> {
  const club = await db.prepare('SELECT affiliation_number FROM clubs WHERE id = ?').bind(clubId).first<{ affiliation_number: string | null }>()
  const others = await db.prepare('SELECT federation_id FROM club_federations WHERE club_id = ?').bind(clubId).all<{ federation_id: string }>()
  return [...(club?.affiliation_number?.trim() ? ['fftt'] : []), ...others.results.map((r) => r.federation_id)]
}

app.post('/players/:id/profiles', async (c) => {
  const db = c.env.DB
  const sourceId = c.req.param('id')
  const d = await c.req.json<{ id?: unknown; clubId?: unknown; licenseNumber?: unknown; licences?: unknown; transfer?: unknown }>()
  const clubId = typeof d.clubId === 'string' ? d.clubId : ''
  const viewer = managingViewer(c)
  if (!clubId || !administers(viewer, clubId)) return c.json(notAllowed, 403)
  if (![...licencesChanged(NO_LICENCE, d), ...(typeof d.transfer === 'string' && d.transfer ? [d.transfer] : [])]
    .every((f) => coversFederation(viewer, f))) return c.json(notAllowed, 403)

  const source = await db.prepare('SELECT * FROM profiles WHERE id = ?').bind(sourceId).first<UserRow>()
  if (!source || !bool(source.is_player)) return c.json(notFound, 404)
  const club = await db.prepare('SELECT id FROM clubs WHERE id = ?').bind(clubId).first<{ id: string }>()
  if (!club) return c.json(notFound, 404)
  const refuseProfile = (reason: keyof typeof PROFILE_REFUSALS, existingId?: string) =>
    c.json({ error: reason, message: PROFILE_REFUSALS[reason], ...(existingId ? { id: existingId } : {}) }, 409)
  if (source.club_id === clubId) return refuseProfile('same_club')

  // The person's profile there already (#655) — a second click, say. A
  // transfer takes it up again: they are back, or played another federation here.
  const transfer = typeof d.transfer === 'string' ? d.transfer : ''
  const own = source.person_id
    ? await db.prepare('SELECT id FROM profiles WHERE club_id = ? AND person_id = ? ORDER BY status').bind(clubId, source.person_id).first<{ id: string }>()
    : null
  if (own && !transfer) return refuseProfile('already_in_club', own.id)
  // Or the licence it would carry is already somebody's there (#733): « Ajouter
  // à un autre club » from Landser made a second Rixheim profile under the
  // FFTT number the first one held. Named, so the screen can open it.
  const fftt = typeof d.licenseNumber === 'string' ? d.licenseNumber.trim() : ''
  const others = Array.isArray(d.licences)
    ? (d.licences as Array<{ federationId?: unknown; number?: unknown }>)
      .filter((l) => typeof l?.federationId === 'string' && typeof l?.number === 'string' && l.number.trim())
      .map((l) => ({ federationId: l.federationId as string, number: (l.number as string).trim() }))
    : []
  const holder = (fftt && await db.prepare(
    // The holder's name is the person's, through `profiles` (#655, step 4).
    `SELECT id, first_name, last_name FROM profiles WHERE club_id = ? AND status != 'archived' AND license_number = ?`,
  ).bind(clubId, fftt).first<{ id: string; first_name: string | null; last_name: string | null }>())
    || (others.length && await db.prepare(
      `SELECT u.id, u.first_name, u.last_name FROM profiles u JOIN federation_licences f ON f.user_id = u.id
         WHERE u.club_id = ? AND u.status != 'archived' AND f.federation_id = ? AND f.number = ?`,
    ).bind(clubId, others[0].federationId, others[0].number).first<{ id: string; first_name: string | null; last_name: string | null }>())
  if (holder && holder.id !== own?.id) {
    const name = [holder.first_name, holder.last_name].filter(Boolean).join(' ')
    return c.json({
      error: 'licence_taken', id: holder.id,
      message: `Cette licence est déjà celle de ${name || 'un licencié'} dans ce club : réunissez plutôt les deux personnes.`,
    }, 409)
  }
  // Or a profile somebody made by hand with the same address: same name and
  // same address in that club is this person already (#640).
  if (source.email && !own) {
    const existing = await db.prepare(
      `SELECT id FROM profiles WHERE club_id = ? AND email = ? COLLATE NOCASE
         AND first_name = ? COLLATE NOCASE AND last_name = ? COLLATE NOCASE`,
    ).bind(clubId, source.email, source.first_name ?? '', source.last_name ?? '').first<{ id: string }>()
    if (existing) return refuseProfile('already_in_club', existing.id)
  }

  // The caller may name the id, as POST /players lets it (#731): an import
  // files the classement under it in the same pass. Taken, it is refused
  // rather than overwritten.
  const wanted = typeof d.id === 'string' && /^[\w-]{1,80}$/.test(d.id) ? d.id : null
  if (wanted && wanted !== own?.id && await db.prepare('SELECT 1 FROM users WHERE id = ?').bind(wanted).first()) {
    return c.json({ error: 'id_taken' }, 409)
  }
  const id = own?.id ?? wanted ?? newId('player')
  // What the transfer rests on, read again rather than believed.
  const held = transfer ? (await db.prepare('SELECT federation_id, number FROM federation_licences WHERE user_id = ?')
    .bind(source.id).all<{ federation_id: string; number: string }>()).results.map((r) => ({ federationId: r.federation_id, number: r.number })) : []
  const moving = transfer === 'fftt' ? fftt : others.find((l) => l.federationId === transfer)?.number ?? ''
  if (transfer) {
    const carried = licenceOf({ licenseNumber: source.license_number ?? '', licences: held }, transfer)
    if (!moving || carried !== moving) return refuseProfile('not_held')
    if (!(await federationsOfClub(db, clubId)).includes(transfer)) return c.json({ error: 'unknown_federation' }, 400)
  }
  const licenseNumber = typeof d.licenseNumber === 'string' ? d.licenseNumber.trim() : ''
  // The new profile belongs to the same PERSON (#655): that is the link, and
  // nothing is copied — the name and address are the person's. A source with
  // no person yet gets one here, and both profiles share it.
  let personId = source.person_id ?? null
  if (!personId) {
    personId = personIdFor(source.id)
    await insertPerson(db, personId, {
      firstName: source.first_name, lastName: source.last_name, email: source.email,
      phone: source.phone, birthDate: source.birth_date, birthPlace: source.birth_place,
    })
    await db.prepare('UPDATE users SET person_id = ? WHERE id = ?').bind(personId, source.id).run()
  }
  const contact = viewer.role !== 'general_admin' && !fftt && others.length === 0 ? {} : { contact: {
    phone: source.phone ?? '',
    ...(source.email ? { email: source.email } : {}),
    ...(source.birth_date ? { birthDate: source.birth_date } : {}),
    ...(source.birth_place ? { birthPlace: source.birth_place } : {}),
  } }
  if (transfer) {
    const dropLicence = (userId: string) => (transfer === 'fftt'
      ? db.prepare("UPDATE users SET license_number = '' WHERE id = ?").bind(userId)
      : db.prepare('DELETE FROM federation_licences WHERE user_id = ? AND federation_id = ?').bind(userId, transfer))
    const effect = source.status === 'archived' ? null
      : transferEffect({ role: source.role, licenseNumber: source.license_number ?? '', licences: held },
        await federationsOfClub(db, source.club_id ?? ''), transfer)
    await db.batch([
      own
        ? db.prepare("UPDATE users SET is_player = 1, status = 'active' WHERE id = ?").bind(id)
        : db.prepare(
          `INSERT INTO users (id, role, is_player, license_number, status, club_id, person_id)
           VALUES (?, 'player', 1, '', 'active', ?, ?)`,
        ).bind(id, clubId, personId),
      dropLicence(id),
      transfer === 'fftt'
        ? db.prepare('UPDATE users SET license_number = ? WHERE id = ?').bind(moving, id)
        : db.prepare('INSERT INTO federation_licences (user_id, federation_id, number) VALUES (?, ?, ?)').bind(id, transfer, moving),
      ...(effect === 'archived' ? [db.prepare("UPDATE users SET status = 'archived' WHERE id = ?").bind(source.id)]
        : effect === 'licence' ? [dropLicence(source.id)] : []),
    ])
    return c.json({ ok: true, id, ...contact })
  }
  await db.prepare(
    `INSERT INTO users (id, role, is_player, license_number, status, club_id, person_id)
     VALUES (?, 'player', 1, ?, 'active', ?, ?)`,
  ).bind(id, licenseNumber, clubId, personId).run()
  await replaceLicences(db, id, d.licences)
  return c.json({ ok: true, id, ...contact })
})

/**
 * Delete a profile nobody ever used (#733) — a duplicate made by mistake,
 * like the third Vincent that « Ajouter à un autre club » left at Rixheim.
 * The general admin's alone, and only for a profile with no history at all:
 * never signed in, in no roster, line-up or availability, leading no
 * training. Anything else is somebody's past, and is archived instead.
 * The person goes with it when it was their only profile.
 */
app.delete('/players/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  const row = await db.prepare('SELECT id, role, person_id, last_seen_at, first_login_at FROM users WHERE id = ?')
    .bind(id).first<{ id: string; role: string; person_id: string | null; last_seen_at: number | null; first_login_at: string | null }>()
  if (!row) return c.json(notFound, 404)
  const used = row.role !== 'player' || row.last_seen_at != null || row.first_login_at != null
    || await db.prepare(
      `SELECT 1 WHERE
         EXISTS (SELECT 1 FROM game_availabilities WHERE player_id = ? OR overridden_by = ?)
         OR EXISTS (SELECT 1 FROM game_selections, json_each(game_selections.player_ids) j WHERE j.value = ?)
         OR EXISTS (SELECT 1 FROM teams WHERE captain_id = ?)
         OR EXISTS (SELECT 1 FROM teams, json_each(teams.player_ids) j WHERE j.value = ?)
         OR EXISTS (SELECT 1 FROM trainings, json_each(trainings.manager_ids) j WHERE j.value = ?)
         OR EXISTS (SELECT 1 FROM training_availabilities WHERE player_id = ?)
         OR EXISTS (SELECT 1 FROM sessions WHERE user_id = ? OR origin_user_id = ?)
         OR EXISTS (SELECT 1 FROM auth_identities WHERE user_id = ?)`,
    ).bind(...Array<string>(10).fill(id)).first()
  if (used) {
    return c.json({
      error: 'in_use',
      message: 'Ce profil a déjà servi — connexion, effectif, composition ou disponibilité : archivez-le plutôt.',
    }, 409)
  }
  await db.batch([
    db.prepare('DELETE FROM player_phase_points WHERE player_id = ?').bind(id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(id),
    // The person, when nothing else is theirs.
    db.prepare(
      `DELETE FROM people WHERE id = ? AND NOT EXISTS (SELECT 1 FROM users WHERE person_id = people.id)`,
    ).bind(row.person_id ?? ''),
  ])
  return c.json({ ok: true })
})

// --- Delegation (#655) ---
//
// Benjamin manages Sacha: `person_delegates` (0064). What it opens is decided
// in reach.ts, the one place the switcher, `/auth/switch` and the push fan-out
// all read; these routes only say who may create and withdraw one.
//
// The person, the general admin — and the administrator of the person's club,
// when they administer EVERY club of the person (4 bis): with one address per
// person, a child has none, cannot sign in to name their parent, and would
// otherwise wait on the general admin. Someone who also plays elsewhere is not
// one club's to decide, the rule that guards a person's name and address. A
// delegate may also step down — withdrawing what was given to them takes
// nothing from anybody.

interface DelegationPerson { id: string; firstName?: string; lastName?: string; email?: string }

const serializePerson = (r: { id: string; first_name: string | null; last_name: string | null; email: string | null }): DelegationPerson => ({
  id: r.id,
  ...(r.first_name ? { firstName: r.first_name } : {}),
  ...(r.last_name ? { lastName: r.last_name } : {}),
  ...(r.email ? { email: r.email } : {}),
})

const DELEGATION_REFUSALS = {
  no_account: "Aucun compte n'utilise cette adresse.",
  ambiguous: "Plusieurs personnes partagent cette adresse : l'administrateur général peut désigner la bonne.",
  self: 'On ne se délègue pas à soi-même.',
} as const

/** The session's person, or null — a profile written in the deploy window has none. */
const sessionPersonId = (c: { get: (k: 'user') => UserRow | undefined }): string | null =>
  c.get('user')?.person_id ?? null

/** Whether the caller administers every club the person has a profile in — and they have one. */
type DelegationContext = { get: (k: 'user') => UserRow | undefined; env: { DB: D1Database } }

async function administersPerson(c: DelegationContext, personId: string): Promise<boolean> {
  const viewer = managingViewer(c)
  const profiles = (await c.env.DB.prepare('SELECT id, club_id FROM profiles WHERE person_id = ?')
    .bind(personId).all<{ id: string; club_id: string | null }>()).results
  if (!profiles.length || !profiles.every((r) => !!r.club_id && administers(viewer, r.club_id))) return false
  if (!viewer.adminFederations) return true
  const held = await Promise.all(profiles.map((r) => licencesHeld(c.env.DB, r.id)))
  return held.some((m) => coversMember(viewer, m))
}

/** Who may see and change a person's delegations: themselves, the general admin, or their club's admin. */
const managesDelegations = async (c: DelegationContext, personId: string) =>
  isGeneralAdmin(c) || sessionPersonId(c) === personId || await administersPerson(c, personId)

/**
 * How the other side of a delegation reads (#870). On their own list a person
 * keeps the address: they typed it, or gave theirs. A club's administrator
 * reads it only for a member of their club — a parent may play elsewhere.
 */
async function delegationPerson(c: DelegationContext, personId: string, others: string[]) {
  const visible = sessionPersonId(c) === personId ? () => true : await sharesClubWith(c, others)
  return (p: Parameters<typeof serializePerson>[0]) =>
    serializePerson(visible(p.id) ? p : { ...p, email: null })
}

app.get('/people/:personId/delegations', async (c) => {
  const db = c.env.DB
  const personId = c.req.param('personId')
  if (!(await managesDelegations(c, personId))) return c.json(notAllowed, 403)
  const [delegates, represents] = await Promise.all([
    db.prepare(
      `SELECT p.id, p.first_name, p.last_name, p.email FROM person_delegates d
         JOIN people p ON p.id = d.delegate_id WHERE d.person_id = ? ORDER BY p.last_name, p.first_name`,
    ).bind(personId).all<{ id: string; first_name: string | null; last_name: string | null; email: string | null }>(),
    db.prepare(
      `SELECT p.id, p.first_name, p.last_name, p.email FROM person_delegates d
         JOIN people p ON p.id = d.person_id WHERE d.delegate_id = ? ORDER BY p.last_name, p.first_name`,
    ).bind(personId).all<{ id: string; first_name: string | null; last_name: string | null; email: string | null }>(),
  ])
  const shown = await delegationPerson(c, personId, [...delegates.results, ...represents.results].map((p) => p.id))
  return c.json({ delegates: delegates.results.map(shown), represents: represents.results.map(shown) })
})

/**
 * Name a delegate: by person id (the general admin, picking a member), or by
 * address (the person, from « Mon compte », typing their parent's).
 */
app.post('/people/:personId/delegates', async (c) => {
  const db = c.env.DB
  const personId = c.req.param('personId')
  if (!(await managesDelegations(c, personId))) return c.json(notAllowed, 403)
  const person = await db.prepare('SELECT id FROM people WHERE id = ?').bind(personId).first<{ id: string }>()
  if (!person) return c.json(notFound, 404)
  const refuseDelegation = (reason: keyof typeof DELEGATION_REFUSALS, status: 400 | 404 | 409) =>
    c.json({ error: reason, message: DELEGATION_REFUSALS[reason] }, status)

  const d = await c.req.json<{ delegateId?: unknown; email?: unknown }>().catch(() => ({} as Record<string, unknown>))
  let delegateId: string | null = null
  if (typeof d.delegateId === 'string' && d.delegateId) {
    // A member's id is accepted as well as a person's: the screens list members.
    const found = await db.prepare(
      `SELECT id FROM people WHERE id = ?
       UNION SELECT person_id AS id FROM profiles WHERE id = ? AND person_id IS NOT NULL`,
    ).bind(d.delegateId, d.delegateId).all<{ id: string }>()
    delegateId = found.results[0]?.id ?? null
    if (!delegateId) return c.json(notFound, 404)
  } else if (typeof d.email === 'string' && d.email.trim()) {
    const found = await db.prepare(
      'SELECT id FROM people WHERE lower(trim(email)) = lower(trim(?)) AND id != ?',
    ).bind(d.email, personId).all<{ id: string }>()
    if (found.results.length === 0) return refuseDelegation('no_account', 404)
    if (found.results.length > 1) return refuseDelegation('ambiguous', 409)
    delegateId = found.results[0].id
  } else {
    return c.json({ error: 'bad_request' }, 400)
  }
  if (delegateId === personId) return refuseDelegation('self', 400)

  await db.prepare(
    'INSERT OR IGNORE INTO person_delegates (person_id, delegate_id, created_at) VALUES (?, ?, ?)',
  ).bind(personId, delegateId, Date.now()).run()
  const delegate = await db.prepare('SELECT id, first_name, last_name, email FROM people WHERE id = ?')
    .bind(delegateId).first<{ id: string; first_name: string | null; last_name: string | null; email: string | null }>()
  const shown = await delegationPerson(c, personId, [delegateId])
  return c.json({ ok: true, delegate: delegate ? shown(delegate) : { id: delegateId } })
})

app.delete('/people/:personId/delegates/:delegateId', async (c) => {
  const personId = c.req.param('personId')
  const delegateId = c.req.param('delegateId')
  const mine = sessionPersonId(c)
  if (mine !== delegateId && !(await managesDelegations(c, personId))) return c.json(notAllowed, 403)
  await c.env.DB.prepare('DELETE FROM person_delegates WHERE person_id = ? AND delegate_id = ?')
    .bind(personId, delegateId).run()
  return c.json({ ok: true })
})

/**
 * Settle an address two people share (#655, step 3): the delegate keeps it,
 * and becomes the delegate of the person whose address is emptied — Sacha
 * shares Benjamin's, so Benjamin manages Sacha. 0063 could not decide this:
 * one address and two names is a parent and a child, or two spouses.
 *
 * The general admin's alone, as is naming a delegate for someone who cannot
 * sign in. The address is re-read here rather than trusted from the screen:
 * a list loaded an hour ago must not empty an address the person has since
 * changed. Emptying and delegating land in one batch, so the profiles are
 * never out of the delegate's reach between the two.
 */
app.post('/people/:personId/address-to-delegate', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const personId = c.req.param('personId')
  const d = await c.req.json<{ delegateId?: unknown }>().catch(() => ({} as Record<string, unknown>))
  if (typeof d.delegateId !== 'string' || !d.delegateId) return c.json({ error: 'bad_request' }, 400)
  const delegateId = d.delegateId
  if (delegateId === personId) return c.json({ error: 'self', message: DELEGATION_REFUSALS.self }, 400)

  const found = await db.prepare('SELECT id, email FROM people WHERE id IN (?, ?)')
    .bind(personId, delegateId).all<{ id: string; email: string | null }>()
  const person = found.results.find((r) => r.id === personId)
  const delegate = found.results.find((r) => r.id === delegateId)
  if (!person || !delegate) return c.json(notFound, 404)
  const address = (r: { email: string | null }) => r.email?.trim().toLowerCase() ?? ''
  if (!address(person) || address(person) !== address(delegate)) {
    return c.json({ error: 'not_shared', message: "Ces deux personnes ne partagent plus d'adresse." }, 409)
  }

  await db.batch([
    db.prepare('UPDATE people SET email = NULL WHERE id = ?').bind(personId),
    db.prepare('INSERT OR IGNORE INTO person_delegates (person_id, delegate_id, created_at) VALUES (?, ?, ?)')
      .bind(personId, delegateId, Date.now()),
  ])
  return c.json({ ok: true })
})

/**
 * Two people who are one (#655): the same human created twice — most often a
 * general admin's profile, written without a name, beside the profiles they
 * play under, which 0063 could not fold for want of the same name. `personId`
 * joins `targetId`: its profiles, its delegations, and whatever it knew that
 * the target left blank. The target's own fields win — it is the one chosen to
 * stay.
 *
 * The general admin's alone. First offered for two people sharing an address;
 * since #731 also for namesakes in two clubs, which nothing else ties — the
 * AGR gives no address. What still stops it (`personMergeRefusal`): two
 * different addresses, an address on the side that would be deleted, or a
 * profile in one club on both sides. Everything lands in one batch: half a
 * merge is a profile pointing at a person who no longer exists.
 */
app.post('/people/:personId/merge-into', async (c) => {
  if (!isGeneralAdmin(c)) return c.json(notAllowed, 403)
  const db = c.env.DB
  const personId = c.req.param('personId')
  const d = await c.req.json<{ targetId?: unknown }>().catch(() => ({} as Record<string, unknown>))
  if (typeof d.targetId !== 'string' || !d.targetId) return c.json({ error: 'bad_request' }, 400)
  const targetId = d.targetId
  if (targetId === personId) return c.json({ error: 'self' }, 400)

  const [found, profiles] = await Promise.all([
    db.prepare('SELECT id, email FROM people WHERE id IN (?, ?)')
      .bind(personId, targetId).all<{ id: string; email: string | null }>(),
    db.prepare('SELECT id, club_id, person_id FROM users WHERE person_id IN (?, ?)')
      .bind(personId, targetId).all<{ id: string; club_id: string | null; person_id: string }>(),
  ])
  const mergeable = (id: string) => {
    const r = found.results.find((x) => x.id === id)
    return r && {
      personId: r.id, email: r.email ?? undefined,
      profiles: profiles.results.filter((u) => u.person_id === id)
        .map((u) => ({ userId: u.id, clubId: u.club_id ?? undefined })),
    }
  }
  const person = mergeable(personId)
  const target = mergeable(targetId)
  if (!person || !target) return c.json(notFound, 404)
  // Re-read, like the hand-over above: an address added since the screen
  // loaded, or a profile in a common club, is a reason to stop (#731).
  const refusal = personMergeRefusal(target, person)
  if (refusal) return c.json({ error: refusal.reason, message: refusal.message }, 409)

  const fill = (col: string) => `${col} = COALESCE(NULLIF(${col}, ''), (SELECT NULLIF(${col}, '') FROM people WHERE id = ?))`
  // A « Ne plus demander » on either side holds on the person kept (#781).
  const reviewPrompt = await foldReviewPrompt(db, personId, targetId)
  await db.batch([
    ...(reviewPrompt ? [reviewPrompt] : []),
    db.prepare(
      `UPDATE people SET ${['first_name', 'last_name', 'birth_date', 'birth_place'].map(fill).join(', ')},
         phone = COALESCE(NULLIF(phone, ''), (SELECT phone FROM people WHERE id = ?), '')
       WHERE id = ?`,
    ).bind(personId, personId, personId, personId, personId, targetId),
    // Delegations follow the person, never onto themselves.
    db.prepare(
      `INSERT OR IGNORE INTO person_delegates (person_id, delegate_id, created_at)
         SELECT ?, delegate_id, created_at FROM person_delegates WHERE person_id = ? AND delegate_id != ?`,
    ).bind(targetId, personId, targetId),
    db.prepare(
      `INSERT OR IGNORE INTO person_delegates (person_id, delegate_id, created_at)
         SELECT person_id, ?, created_at FROM person_delegates WHERE delegate_id = ? AND person_id != ?`,
    ).bind(targetId, personId, targetId),
    db.prepare('DELETE FROM person_delegates WHERE person_id = ? OR delegate_id = ?').bind(personId, personId),
    // The profiles read the person's fields through `profiles` (0066): moving them is all it takes.
    // One photo per person (#741): the kept person's wins; the other's stays
    // only if the kept one had none. Before the profiles move, while they can
    // still be told apart.
    db.prepare(
      `DELETE FROM user_avatars
        WHERE user_id IN (SELECT id FROM users WHERE person_id = ?)
          AND EXISTS (SELECT 1 FROM user_avatars a JOIN users u ON u.id = a.user_id WHERE u.person_id = ?)`,
    ).bind(personId, targetId),
    db.prepare('UPDATE users SET person_id = ? WHERE person_id = ?').bind(targetId, personId),
    db.prepare('DELETE FROM people WHERE id = ?').bind(personId),
  ])
  return c.json({ ok: true })
})

// --- Club admins (#474) ---
// A club admin is `users.role = 'club_admin'` + `users.club_id`, not a row of
// its own — so these two routes are the whole feature. The rules they enforce
// (at most 5, never zero, who may appoint whom) live in src/lib/clubAdmins.ts
// and are shared verbatim with both club screens: the browser disables the
// button, and this decides.

/** Members shaped for the rules: role, club and status are all they read. */
async function clubAdminCandidates(db: D1Database) {
  const r = await db
    .prepare('SELECT id, role, club_id, status, admin_federations FROM profiles')
    .all<Pick<UserRow, 'id' | 'role' | 'club_id' | 'status' | 'admin_federations'>>()
  return r.results.map((u) => ({
    id: u.id,
    role: u.role,
    clubId: u.club_id ?? undefined,
    status: u.status,
    ...adminScopeField(u),
  }))
}

/**
 * The federations an appointment is about (#877): the one named, which must be
 * the club's, else the caller's own — the whole club, for whoever runs it all,
 * which is what every app before 1.13 means by naming none.
 */
function appointedFederations(
  viewer: ManagingViewer, asked: unknown, clubFederations: readonly string[],
): string[] | undefined | null {
  if (typeof asked !== 'string' || !asked) return viewer.adminFederations
  return clubFederations.includes(asked) ? [asked] : null
}

/**
 * A refusal, as an HTTP answer. `not_allowed` is the only 403: everything else
 * is a conflict with the club's current state, which the caller can act on.
 */
const refuse = (reason: AddRefusal | RemoveRefusal) =>
  ({ error: reason, message: refusalMessage(reason) }) as const

app.post('/clubs/:clubId/admins', async (c) => {
  const clubId = c.req.param('clubId')
  const db = c.env.DB
  const viewer = managingViewer(c)
  const body = await c.req.json<{
    userId?: string
    firstName?: string
    lastName?: string
    email?: string
    phone?: string
    federationId?: string
  }>()

  const club = await db.prepare('SELECT id FROM clubs WHERE id = ?').bind(clubId).first()
  if (!club) return c.json({ error: 'club_not_found' }, 404)

  const users = await clubAdminCandidates(db)
  const clubFederations = await federationsOfClub(db, clubId)
  const federations = appointedFederations(viewer, body.federationId, clubFederations)
  if (federations === null) return c.json({ error: 'unknown_federation' }, 400)
  const scopeFor = (candidate: { role: string; adminFederations?: string[] }) => {
    const scope = scopeOverClub(scopeAfterAdding(candidate, federations), clubFederations)
    return scope ? jsonStr(scope) : null
  }

  // Path 1: promote a member who already exists — a player of the club, or
  // someone invited earlier and stood down since.
  if (body.userId) {
    const candidate = users.find((u) => u.id === body.userId)
    if (!candidate) return c.json({ error: 'user_not_found' }, 404)
    const decision = canAddClubAdmin(users, clubId, candidate, viewer, federations)
    if (!decision.ok) return c.json(refuse(decision.reason), decision.reason === 'not_allowed' ? 403 : 409)
    await db
      .prepare("UPDATE users SET role = 'club_admin', club_id = ?, admin_federations = ? WHERE id = ?")
      .bind(clubId, scopeFor(candidate), body.userId)
      .run()
    return c.json({ ok: true, userId: body.userId })
  }

  // Path 2: invite someone who is not in the app at all — the secretary or
  // president with no licence. They are created as a member of the club who
  // does not play (is_player = 0), which is what makes them invisible to every
  // roster, availability and selection screen while still able to sign in.
  const email = emailOrNull(body.email)
  const firstName = (body.firstName ?? '').trim()
  const lastName = (body.lastName ?? '').trim()
  if (!email || !firstName || !lastName) return c.json({ error: 'invalid_request' }, 400)

  // The rules are asked about the person we are about to create, so both paths
  // meet the same cap and the same permission check.
  const fresh = { id: newId('user'), role: 'player', clubId: undefined, status: 'active' }
  const decision = canAddClubAdmin(users, clubId, fresh, viewer, federations)
  if (!decision.ok) return c.json(refuse(decision.reason), decision.reason === 'not_allowed' ? 403 : 409)

  // One address, one person (#655, 4 bis). Someone the address already names
  // under the same name IS that person — to be designated, not invited again;
  // under another name, the address is theirs and not this invitee's (#640
  // let a parent and a child share one; that is over).
  const owner = await addressOwnerIn(db, email, null)
  if (owner) {
    const same = (owner.first_name ?? '').trim().toLowerCase() === firstName.toLowerCase()
      && (owner.last_name ?? '').trim().toLowerCase() === lastName.toLowerCase()
    return c.json(same ? refuse('email_taken') : await addressTaken(c, owner), 409)
  }

  const personId = personIdFor(fresh.id)
  await insertPerson(db, personId, {
    firstName, lastName, email, phone: (body.phone ?? '').trim(), birthDate: null, birthPlace: null,
  })
  await db
    .prepare(
      `INSERT INTO users (id, role, is_player, license_number, status, club_id, person_id, admin_federations)
       VALUES (?, 'club_admin', 0, '', 'active', ?, ?, ?)`,
    )
    .bind(fresh.id, clubId, personId, scopeFor(fresh))
    .run()
  return c.json({ ok: true, userId: fresh.id })
})

app.delete('/clubs/:clubId/admins/:userId', async (c) => {
  const clubId = c.req.param('clubId')
  const userId = c.req.param('userId')
  const db = c.env.DB
  const users = await clubAdminCandidates(db)

  const viewer = managingViewer(c)
  const clubFederations = await federationsOfClub(db, clubId)
  const federations = appointedFederations(viewer, c.req.query('federation'), clubFederations)
  if (federations === null) return c.json({ error: 'unknown_federation' }, 400)

  const decision = canRemoveClubAdmin(users, clubId, userId, viewer, federations, clubFederations)
  if (!decision.ok) {
    const status = decision.reason === 'not_allowed' ? 403 : decision.reason === 'not_an_admin' ? 404 : 409
    return c.json(refuse(decision.reason), status)
  }

  // Back to 'player', which is the table's default and means "no special
  // authority" — is_player, club_id and status are untouched, so a promoted
  // player lands exactly where they started, with their licence, their roster
  // place and their availabilities intact.
  //
  // An invited non-licensee (is_player = 0) keeps their row too. Deleting a
  // person because their role changed is a larger action than "Retirer"
  // promises, and it is what makes re-appointing them later possible; they can
  // do nothing in the app until then.
  const left = scopeAfterRemoving(users.find((u) => u.id === userId) ?? {}, federations, clubFederations)
  await (left
    ? db.prepare('UPDATE users SET admin_federations = ? WHERE id = ?').bind(jsonStr(left), userId)
    : db.prepare("UPDATE users SET role = 'player', admin_federations = NULL WHERE id = ?").bind(userId)).run()
  return c.json({ ok: true })
})

// --- Club admin requests (#474) ---
// The way in for a club the app has never heard of. POST is public — see
// authGuard.ts — because sign-in is passwordless and only mails a code to an
// address that already exists, so a correspondent discovering the app has no
// account to ask from and no way to obtain one. Reading and deciding are for
// general admins only.

interface ClubAdminRequestRow {
  id: string
  affiliation_number: string
  club_id: string | null
  email: string
  first_name: string
  last_name: string
  phone: string
  message: string
  fftt_snapshot: string
  license_number: string
  correspondent_email: string
  club_token_hash: string | null
  club_token_expires_at: number | null
  club_confirmed_at: number | null
  status: ClubAdminRequestStatus
  created_at: number
  decided_at: number | null
  decided_by: string | null
  decision_note: string | null
}

/** The snapshot as stored, tolerating a row written before a field existed. */
function parseSnapshot(json: string): ClubAdminRequestSnapshot {
  try {
    const v = JSON.parse(json) as Partial<ClubAdminRequestSnapshot>
    return {
      displayName: v.displayName ?? '',
      venue: v.venue ?? '',
      correspondentName: v.correspondentName ?? '',
      correspondentEmail: v.correspondentEmail ?? '',
      correspondentPhone: v.correspondentPhone ?? '',
    }
  } catch {
    return { displayName: '', venue: '', correspondentName: '', correspondentEmail: '', correspondentPhone: '' }
  }
}

const requestFromRow = (r: ClubAdminRequestRow): ClubAdminRequest => ({
  id: r.id,
  affiliationNumber: r.affiliation_number,
  ...(r.club_id ? { clubId: r.club_id } : {}),
  email: r.email,
  firstName: r.first_name,
  lastName: r.last_name,
  phone: r.phone,
  message: r.message,
  licenseNumber: r.license_number ?? '',
  correspondentEmail: r.correspondent_email ?? '',
  ...(r.club_confirmed_at ? { clubConfirmedAt: new Date(r.club_confirmed_at).toISOString() } : {}),
  snapshot: parseSnapshot(r.fftt_snapshot),
  status: r.status,
  createdAt: new Date(r.created_at).toISOString(),
  ...(r.decided_at ? { decidedAt: new Date(r.decided_at).toISOString() } : {}),
  ...(r.decided_by ? { decidedBy: r.decided_by } : {}),
  ...(r.decision_note ? { decisionNote: r.decision_note } : {}),
})

/** A week: long enough for a club secretary who reads mail on Sundays. */
const CLUB_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Hashed like sessions (0041) and OTPs: the table never holds a usable link. */
async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function randomToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The deployment's own origin, for links inside e-mails. */
const originOf = (c: { req: { url: string } }) => new URL(c.req.url).origin

const summaryOf = (r: ClubAdminRequestRow): RequestSummary => ({
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  phone: r.phone,
  message: r.message,
  licenseNumber: r.license_number ?? '',
  affiliationNumber: r.affiliation_number,
  clubName: parseSnapshot(r.fftt_snapshot).displayName || r.affiliation_number,
})

/** Every general admin who can actually receive a message. */
async function generalAdminEmails(db: D1Database): Promise<string[]> {
  const r = await db
    .prepare("SELECT email FROM profiles WHERE role = 'general_admin' AND email IS NOT NULL AND email != ''")
    .all<{ email: string }>()
  return r.results.map((u) => u.email)
}

/**
 * Move a request to the general admins' queue and tell them.
 *
 * Called when the club confirms, and directly at submission when FFTT
 * publishes no correspondent to ask — a club with no listed address must not
 * be a club nobody can ever join.
 */
async function handOverToAdmins(
  c: { env: { DB: D1Database } & Record<string, unknown>; req: { url: string } },
  row: ClubAdminRequestRow,
  confirmedBy: string,
) {
  const env = c.env as Parameters<typeof sendEmails>[0]
  const queueUrl = `${originOf(c)}/demandes`
  const admins = await generalAdminEmails(c.env.DB)
  await sendEmails(
    env,
    admins.map((to) => newRequestForAdminEmail(to, summaryOf(row), confirmedBy, queueUrl)),
  )
}

// The public endpoint. Everything it accepts is untrusted, including the FFTT
// snapshot — the browser read that, not us.
app.post('/onboarding/requests', async (c) => {
  const db = c.env.DB
  const b = await c.req.json<{
    affiliationNumber?: string
    email?: string
    firstName?: string
    lastName?: string
    phone?: string
    message?: string
    licenseNumber?: string
    snapshot?: Partial<ClubAdminRequestSnapshot>
  }>()

  const affiliationNumber = (b.affiliationNumber ?? '').trim()
  const email = (b.email ?? '').trim()
  const firstName = (b.firstName ?? '').trim()
  const lastName = (b.lastName ?? '').trim()

  const refuseRequest = (reason: keyof typeof REQUEST_REFUSAL_MESSAGES, status: 400 | 409 = 400) =>
    c.json({ error: reason, message: REQUEST_REFUSAL_MESSAGES[reason] }, status)

  if (!isValidAffiliationNumber(affiliationNumber)) return refuseRequest('invalid_affiliation')
  if (!firstName || !lastName) return refuseRequest('missing_name')
  if (!isPlausibleEmail(email)) return refuseRequest('invalid_email')
  const licenseNumber = (b.licenseNumber ?? '').trim().toUpperCase()
  if (!isPlausibleLicenceNumber(licenseNumber)) return refuseRequest('invalid_licence')

  const clubId = clubIdFromAffiliation(affiliationNumber)

  // Asking for what one already has is a refusal worth naming: it tells the
  // requester to go and sign in rather than wait for a decision.
  if (clubId) {
    const existing = await db
      .prepare("SELECT id FROM profiles WHERE lower(email) = lower(?) AND role = 'club_admin' AND club_id = ?")
      .bind(email, clubId)
      .first()
    if (existing) return refuseRequest('already_admin', 409)
  }

  const pending = await db
    .prepare("SELECT id FROM club_admin_requests WHERE lower(email) = lower(?) AND affiliation_number = ? AND status IN ('pending_club', 'pending_admin')")
    .bind(email, affiliationNumber)
    .first()
  if (pending) return refuseRequest('already_pending', 409)

  // Free text from an anonymous form: bounded so a request cannot be used to
  // push a wall of content into an admin's screen.
  const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const snapshot: ClubAdminRequestSnapshot = {
    displayName: clip(b.snapshot?.displayName, 120),
    venue: clip(b.snapshot?.venue, 240),
    correspondentName: clip(b.snapshot?.correspondentName, 120),
    correspondentEmail: clip(b.snapshot?.correspondentEmail, 160),
    correspondentPhone: clip(b.snapshot?.correspondentPhone, 40),
  }

  const id = newId('req')
  // A club we already know is linked straight away, so the review screen can
  // show what it would be joining rather than only a number.
  const knownClub = clubId
    ? await db.prepare('SELECT id FROM clubs WHERE id = ?').bind(clubId).first()
    : null

  // Where the club confirmation goes. Claimant-supplied — the server cannot
  // read the FFTT listing itself — so this is recorded, not trusted: the review
  // screen compares it against what FFTT publishes at decision time, which is
  // what catches a requester who put their own address in as the club's.
  const correspondentEmail = isPlausibleEmail(snapshot.correspondentEmail)
    ? snapshot.correspondentEmail
    : ''
  // A club FFTT lists no address for cannot confirm, and must not therefore be
  // a club nobody can ever join: it goes straight to the admins, labelled.
  const status: ClubAdminRequestStatus = correspondentEmail ? 'pending_club' : 'pending_admin'
  const token = correspondentEmail ? randomToken() : null

  const row: ClubAdminRequestRow = {
    id, affiliation_number: affiliationNumber, club_id: knownClub ? clubId : null,
    email, first_name: clip(firstName, 80), last_name: clip(lastName, 80),
    phone: clip(b.phone, 40), message: clip(b.message, 500),
    fftt_snapshot: JSON.stringify(snapshot), license_number: licenseNumber,
    correspondent_email: correspondentEmail, club_token_hash: null,
    club_token_expires_at: null, club_confirmed_at: null,
    status, created_at: Date.now(), decided_at: null, decided_by: null, decision_note: null,
  }

  await db
    .prepare(
      `INSERT INTO club_admin_requests
         (id, affiliation_number, club_id, email, first_name, last_name, phone, message,
          fftt_snapshot, license_number, correspondent_email, club_token_hash,
          club_token_expires_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id, row.affiliation_number, row.club_id, row.email, row.first_name, row.last_name,
      row.phone, row.message, row.fftt_snapshot, row.license_number, row.correspondent_email,
      token ? await hashToken(token) : null,
      token ? Date.now() + CLUB_TOKEN_TTL_MS : null,
      row.status, row.created_at,
    )
    .run()

  if (token) {
    const confirmUrl = `${originOf(c)}/confirmer-demande?token=${token}`
    await sendEmails(c.env, [clubConfirmationEmail(correspondentEmail, summaryOf(row), confirmUrl)])
  } else {
    await handOverToAdmins(c, row, '')
  }

  // Deliberately says nothing about the club or the queue: this answer reaches
  // anyone who can type an affiliation number. `clubNotified` is the one thing
  // the requester needs — whether to expect their club to be asked — and it
  // reveals nothing they did not just submit themselves.
  return c.json({ ok: true, clubNotified: Boolean(token) })
})

/**
 * The club's step, and the only thing a correspondent ever touches. Public and
 * addressed by token — they have no account, and giving them one to click a
 * link would defeat the point.
 *
 * GET reads the request behind a token so the page can show what is being
 * confirmed; POST confirms it. A token that has been used, has expired, or
 * never existed is one answer — "ce lien n'est plus valable" — because
 * distinguishing them tells a guesser which of their guesses was close.
 */
async function requestByToken(db: D1Database, token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null
  const row = await db
    .prepare("SELECT * FROM club_admin_requests WHERE club_token_hash = ? AND status = 'pending_club'")
    .bind(await hashToken(token))
    .first<ClubAdminRequestRow>()
  if (!row) return null
  if (row.club_token_expires_at && row.club_token_expires_at < Date.now()) return null
  return row
}

app.get('/onboarding/confirm', async (c) => {
  const row = await requestByToken(c.env.DB, c.req.query('token') ?? '')
  if (!row) return c.json({ error: 'invalid_token' }, 404)
  const snapshot = parseSnapshot(row.fftt_snapshot)
  // Only what the correspondent needs to recognise the person asking. Not the
  // queue, not other requests, not who else administers the club.
  return c.json({
    clubName: snapshot.displayName || row.affiliation_number,
    affiliationNumber: row.affiliation_number,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    licenseNumber: row.license_number ?? '',
    message: row.message,
  })
})

app.post('/onboarding/confirm', async (c) => {
  const { token } = await c.req.json<{ token?: string }>()
  const row = await requestByToken(c.env.DB, token ?? '')
  if (!row) return c.json({ error: 'invalid_token' }, 404)

  const now = Date.now()
  await c.env.DB
    .prepare(
      `UPDATE club_admin_requests
       SET status = 'pending_admin', club_confirmed_at = ?, club_token_hash = NULL
       WHERE id = ?`,
    )
    .bind(now, row.id)
    .run()

  // The token is spent, not merely expired: a confirmation link that still
  // works after it has been used is a link worth stealing.
  await handOverToAdmins(c, { ...row, club_confirmed_at: now }, row.correspondent_email)
  return c.json({ ok: true })
})

app.get('/onboarding/requests', async (c) => {
  if (!isGeneralAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const r = await c.env.DB
    .prepare('SELECT * FROM club_admin_requests ORDER BY created_at DESC')
    .all<ClubAdminRequestRow>()
  return c.json({ requests: r.results.map(requestFromRow) })
})

/**
 * Decide a request. Approving creates the club when it does not exist yet,
 * taking its name and venue from what the general admin confirmed, then makes
 * the requester an admin of it — reusing the same cap and permission rules the
 * club screens obey, so a club already holding 5 admins refuses here too.
 */
app.patch('/onboarding/requests/:id', async (c) => {
  if (!isGeneralAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const db = c.env.DB
  const id = c.req.param('id')
  const b = await c.req.json<{
    status?: 'approved' | 'rejected'
    note?: string
    /** The club as the admin confirmed it against FFTT; used only on creation. */
    club?: { displayName?: string; venueLabel?: string; street?: string; postalCode?: string; city?: string }
  }>()

  if (b.status !== 'approved' && b.status !== 'rejected') return c.json({ error: 'invalid_status' }, 400)

  const row = await db
    .prepare('SELECT * FROM club_admin_requests WHERE id = ?')
    .bind(id)
    .first<ClubAdminRequestRow>()
  if (!row) return c.json({ error: 'not_found' }, 404)
  if (row.status === 'pending_club') return c.json({ error: 'awaiting_club' }, 409)
  if (row.status !== 'pending_admin') return c.json({ error: 'already_decided' }, 409)

  const decidedBy = c.get('user')?.id ?? null
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : null

  // Both parties hear the outcome (#474): the person who asked, and the club
  // address the confirmation went to. Deduplicated, because on a small club
  // they are often the same person, who should not get it twice.
  const loginUrl = `${originOf(c)}/login`
  const notify = (decision: 'approved' | 'rejected') => {
    // Compared case-insensitively: addresses are, and on a small club the
    // correspondent and the requester are frequently the same person writing
    // their own address two different ways.
    const seen = new Set<string>()
    const recipients = [row.email, row.correspondent_email].filter((a) => {
      const key = (a ?? '').trim().toLowerCase()
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
    return sendEmails(
      c.env,
      recipients.map((to) => decisionEmail(to, summaryOf(row), decision, note ?? '', loginUrl)),
    )
  }

  if (b.status === 'rejected') {
    await db
      .prepare("UPDATE club_admin_requests SET status = 'rejected', decided_at = ?, decided_by = ?, decision_note = ? WHERE id = ?")
      .bind(Date.now(), decidedBy, note, id)
      .run()
    await notify('rejected')
    return c.json({ ok: true })
  }

  const clubId = clubIdFromAffiliation(row.affiliation_number)
  if (!clubId) return c.json({ error: 'invalid_affiliation' }, 400)

  const club = await db.prepare('SELECT id FROM clubs WHERE id = ?').bind(clubId).first()
  let createdClub = false
  if (!club) {
    const snapshot = parseSnapshot(row.fftt_snapshot)
    const displayName = (b.club?.displayName ?? snapshot.displayName ?? '').trim() || row.affiliation_number
    await db
      .prepare('INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES (?, ?, ?, 0)')
      .bind(clubId, row.affiliation_number, displayName)
      .run()
    createdClub = true
    // The venue comes from the FFTT record the admin just confirmed, not from
    // anything the requester typed into the form.
    const street = (b.club?.street ?? '').trim()
    const postalCode = (b.club?.postalCode ?? '').trim()
    const city = (b.club?.city ?? '').trim()
    if (street || postalCode || city) {
      await db
        .prepare('INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default) VALUES (?, ?, ?, ?, ?, ?, 1)')
        .bind(newId('addr'), clubId, (b.club?.venueLabel ?? '').trim() || UNNAMED_HALL, street, postalCode, city)
        .run()
    }
  }

  // Promote an existing member, or create the requester as one who does not
  // play — the same two paths POST /clubs/:id/admins takes, held to the same
  // rules so the cap cannot be walked around through this door.
  const users = await clubAdminCandidates(db)
  const licence = (row.license_number ?? '').trim()

  // Licence before address: it is the identity FFTT and the app agree on, and
  // the one case where the two differ is exactly the one worth catching — a
  // licensee asking from an address the club has never recorded for them.
  const existing =
    (licence
      ? await db
          .prepare("SELECT id, role, club_id, status FROM profiles WHERE license_number = ? AND license_number != ''")
          .bind(licence)
          .first<Pick<UserRow, 'id' | 'role' | 'club_id' | 'status'>>()
      : null) ??
    // By address AND name since #640: an address may sign in as a whole
    // family, and the requester is the one of them who wrote the request.
    // Nobody of that name is somebody new, under an address they share.
    (await db
      .prepare(
        `SELECT id, role, club_id, status FROM profiles WHERE lower(email) = lower(?)
            AND lower(trim(first_name)) = lower(trim(?)) AND lower(trim(last_name)) = lower(trim(?))`,
      )
      .bind(row.email, row.first_name, row.last_name)
      .first<Pick<UserRow, 'id' | 'role' | 'club_id' | 'status'>>())

  const candidate = existing
    ? { id: existing.id, role: existing.role, clubId: existing.club_id ?? undefined, status: existing.status }
    : { id: newId('user'), role: 'player', clubId: undefined, status: 'active' }

  const decision = canAddClubAdmin(users, clubId, candidate, { role: 'general_admin' })
  if (!decision.ok) {
    // The club may have just been created for a request that cannot complete;
    // say so plainly rather than leaving a half-done approval looking like a
    // success.
    return c.json({ ...refuse(decision.reason), createdClub }, 409)
  }

  if (existing) {
    // Only ever fills a blank: an existing licence is the club's record and is
    // not overwritten by something typed into a public form.
    await db
      .prepare(
        `UPDATE users
         SET role = 'club_admin', club_id = ?,
             license_number = CASE WHEN license_number = '' THEN ? ELSE license_number END,
             is_player = CASE WHEN license_number = '' AND ? != '' THEN 1 ELSE is_player END
         WHERE id = ?`,
      )
      .bind(clubId, licence, licence, existing.id)
      .run()
  } else {
    // A licence makes them a player from the outset — which is the whole point
    // of asking for it. Created as a non-player, a licensee is invisible to the
    // FFTT player import, which matches on licence: it would find nothing and
    // insert the same person a second time (#474). Given the licence here, the
    // import finds them and fills in the rest.
    const personId = personIdFor(candidate.id)
    await insertPerson(db, personId, {
      firstName: row.first_name, lastName: row.last_name, email: row.email,
      phone: row.phone, birthDate: null, birthPlace: null,
    })
    await db
      .prepare(
        `INSERT INTO users (id, role, is_player, license_number, status, club_id, person_id)
         VALUES (?, 'club_admin', ?, ?, 'active', ?, ?)`,
      )
      .bind(candidate.id, licence ? 1 : 0, licence, clubId, personId)
      .run()
  }

  // The FFTT's record is what the request was checked against: in a club that
  // is in the AGR too, that is the side it opens (#877).
  if (existing?.role !== 'club_admin' && (await federationsOfClub(db, clubId)).some((f) => f !== 'fftt')) {
    await db.prepare('UPDATE users SET admin_federations = ? WHERE id = ?').bind(jsonStr(['fftt']), candidate.id).run()
  }

  await db
    .prepare("UPDATE club_admin_requests SET status = 'approved', club_id = ?, decided_at = ?, decided_by = ?, decision_note = ? WHERE id = ?")
    .bind(clubId, Date.now(), decidedBy, note, id)
    .run()

  await notify('approved')
  return c.json({ ok: true, clubId, userId: candidate.id, createdClub })
})

/**
 * Who may set or remove a profile's photo: the person it shows, from any of
 * their profiles (#571, #741) — and nobody else, not even an administrator.
 * A delegate acting as the person holds a session of one of the person's
 * profiles, so is the person here, as everywhere.
 */
async function mayChangePhoto(c: { get: (k: 'user') => UserRow | undefined; env: { DB: D1Database } }, id: string) {
  if (isSelf(c, id)) return true
  const viewer = c.get('user')
  if (!viewer?.person_id) return false
  const row = await c.env.DB.prepare('SELECT 1 AS ok FROM users WHERE id = ? AND person_id = ?')
    .bind(id, viewer.person_id).first<{ ok: number }>()
  return !!row
}

// --- Player avatars (#124) ---
// Images are stored base64 in D1 and served here so the bulk /api/data payload
// stays light (it only carries avatarUpdatedAt for cache-busting).
app.get('/users/:id/avatar', async (c) => {
  const id = c.req.param('id')
  // The person's photo (#741), whichever of their profiles it was set from.
  const row = await c.env.DB
    .prepare(
      `SELECT a.data, a.content_type, a.updated_at
         FROM users u JOIN users o ON ${samePerson('u', 'o')} JOIN user_avatars a ON a.user_id = o.id
        WHERE u.id = ? ORDER BY a.updated_at DESC LIMIT 1`,
    )
    .bind(id)
    .first() as { data: string; content_type: string; updated_at: string } | null
  if (!row) return c.json({ error: 'not_found' }, 404)
  const bytes = Uint8Array.from(atob(row.data), (ch) => ch.charCodeAt(0))
  return new Response(bytes, {
    headers: {
      'Content-Type': row.content_type,
      // The client appends ?v=<updatedAt>, so each version has a unique URL and
      // can be cached aggressively.
      'Cache-Control': 'private, max-age=31536000, immutable',
      ETag: `"${row.updated_at}"`,
    },
  })
})

app.put('/users/:id/avatar', async (c) => {
  const id = c.req.param('id')
  // The GET beside this one is public on purpose — an <img> carries no
  // Authorization header (`authGuard.ts`) — and the writes "still require a
  // session", which was true and not enough: a session, yes, but anybody's
  // (#571).
  if (!(await mayChangePhoto(c, id))) return c.json(notAllowed, 403)
  const body = await c.req.json() as { data?: string; contentType?: string }
  if (!body.data) return c.json({ error: 'missing data' }, 400)
  const updatedAt = new Date().toISOString()
  // One photo per person (#741): it is stored on this profile, and whatever
  // the person's other profiles held goes — in one batch, so the person never
  // shows two.
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO user_avatars (user_id, data, content_type, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         data = excluded.data, content_type = excluded.content_type, updated_at = excluded.updated_at`
    ).bind(id, body.data, body.contentType ?? 'image/jpeg', updatedAt),
    c.env.DB.prepare(
      `DELETE FROM user_avatars WHERE user_id != ? AND user_id IN (
         SELECT o.id FROM users u JOIN users o ON ${samePerson('u', 'o')} WHERE u.id = ?)`,
    ).bind(id, id),
  ])
  return c.json({ ok: true, avatarUpdatedAt: updatedAt })
})

app.delete('/users/:id/avatar', async (c) => {
  const id = c.req.param('id')
  if (!(await mayChangePhoto(c, id))) return c.json(notAllowed, 403)
  // Removed for the person (#741): from every one of their profiles.
  await c.env.DB.prepare(
    `DELETE FROM user_avatars WHERE user_id IN (
       SELECT o.id FROM users u JOIN users o ON ${samePerson('u', 'o')} WHERE u.id = ?)`,
  ).bind(id).run()
  return c.json({ ok: true })
})

// --- Teams ---
app.post('/teams', async (c) => {
  const d = await c.req.json()
  // The club is named by the body, so there is nothing to look up (#577),
  // exactly as for `POST /players` in #558.
  if (!administers(await judgedFor(c.env.DB, managingViewer(c), 'phases', [d.phaseId]), d.clubId)) return c.json(notAllowed, 403)
  await c.env.DB.prepare(
    `INSERT INTO teams (id, club_id, phase_id, number, group_id, game_location_id, default_day, default_time, captain_id, player_ids, color, whatsapp_link, is_archived, team_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    d.id, d.clubId, d.phaseId, d.number, d.groupId,
    d.gameLocationId, d.defaultDay, d.defaultTime, d.captainId ?? '',
    jsonStr(d.playerIds ?? []),
    d.color ?? null, d.whatsappLink ?? null, d.isArchived ? 1 : 0, d.teamId ?? null,
  ).run()
  return c.json({ ok: true })
})

/**
 * Keep `groups.team_ids` in step when a team changes pool (#422). That list is
 * what the app reads as a poule's composition — a move that only rewrote
 * `teams.group_id` would leave the team listed in the poule it left and
 * missing from the one it joined.
 */
async function syncGroupMembership(db: Env['Bindings']['DB'], teamId: string, groupId: string) {
  const rows = await db.prepare('SELECT id, team_ids FROM groups').all()
  const stmts = []
  for (const g of rows.results) {
    const teamIds = jsonParseIds(g.team_ids)
    const shouldHold = g.id === groupId
    if (shouldHold === teamIds.includes(teamId)) continue
    const next = shouldHold ? [...teamIds, teamId] : teamIds.filter((t) => t !== teamId)
    stmts.push(db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?').bind(jsonStr(next), g.id))
  }
  return stmts
}

/**
 * The fixtures a team leaves behind when it changes pool (#422) — the
 * repêchage case, where it keeps its roster, its captain and its history but
 * plays somewhere else.
 *
 * They are matches it will not play, and their availabilities and
 * compositions answer a question that no longer exists, so they go. Journées
 * of the old pool left with no game at all go too, and the others are dated
 * again by the fixtures they keep (#763). Everything else — the old pool's
 * other fixtures, the team row itself — is untouched.
 */
async function clearTeamGamesOutsideGroup(
  db: Env['Bindings']['DB'], teamId: string, previousGroupId: string, groupId: string,
) {
  const doomed = await db.prepare(
    `SELECT id, match_day_id FROM games WHERE (home_team_id = ?1 OR away_team_id = ?1)
     AND match_day_id IN (SELECT id FROM match_days WHERE group_id <> ?2)`,
  ).bind(teamId, groupId).all<{ id: string; match_day_id: string }>()
  const deletedGames = doomed.results.map((g) => g.id)
  if (deletedGames.length) await db.batch(clearGamesByIds(db, deletedGames))
  const emptied = await db.prepare(
    `SELECT id FROM match_days WHERE group_id = ?
     AND NOT EXISTS (SELECT 1 FROM games WHERE games.match_day_id = match_days.id)`,
  ).bind(previousGroupId).all()
  const deletedMatchDays = emptied.results.map((m) => m.id as string)
  if (deletedMatchDays.length) await db.batch(deleteMatchDaysByIds(db, deletedMatchDays))
  // A journée dated by a fixture that left is dated again by what remains
  // (#763): an import into the wrong poule had set them to its own dates.
  const shrunk = [...new Set(doomed.results.map((g) => g.match_day_id))].filter((id) => !deletedMatchDays.includes(id))
  if (shrunk.length) await db.batch(shrunk.map((id) => matchDayDateRecomputeStmt(db, id)))
  return { deletedGames, deletedMatchDays }
}

/**
 * Where a team sits in the competition, as opposed to how it is run (#569).
 *
 * A captain runs their team — its roster, its captaincy, its WhatsApp link —
 * but does not decide which club, phase, poule or number it plays under. Those
 * belong to an administrator, and `clubId` is judged on both ends for #558's
 * reason: moving a team writes on the club it leaves and on the one it joins.
 */
const TEAM_STRUCTURAL_FIELDS = ['clubId', 'phaseId', 'number', 'groupId', 'isArchived'] as const

app.patch('/teams/:id', async (c) => {
  const id = c.req.param('id')
  const p = await c.req.json()
  const db = c.env.DB
  const asking = authorityViewer(c)
  if (asking) {
    const team = await authorityTeam(db, id)
    if (!team) return c.json(notFound, 404)
    const viewer = await judgedFor(db, asking, 'teams', [id])
    if (!mayManageTeam(viewer, team)) return c.json(notAllowed, 403)
    const structural = TEAM_STRUCTURAL_FIELDS.some((f) => f in p)
    if (structural && !administers(viewer, team.clubId)) return c.json(notAllowed, 403)
    if ('clubId' in p && !administers(viewer, p.clubId)) return c.json(notAllowed, 403)
    // Nor into the other federation's calendar.
    if (structural && ((await judgedFor(db, asking, 'groups', [p.groupId])).role !== asking.role
      || (await judgedFor(db, asking, 'phases', [p.phaseId])).role !== asking.role)) return c.json(notAllowed, 403)
  }
  // A pool change is a move, not a field edit (#422) — read the pool the team
  // is in before the update, so the work below only runs when it differs.
  const movingTo = typeof p.groupId === 'string' && p.groupId ? p.groupId : null
  const previousGroupId = movingTo
    ? (await db.prepare('SELECT group_id FROM teams WHERE id = ?').bind(id)
        .first<{ group_id: string }>())?.group_id ?? null
    : null
  const s: string[] = [], v: unknown[] = []
  if ('clubId' in p) { s.push('club_id = ?'); v.push(p.clubId) }
  if ('phaseId' in p) { s.push('phase_id = ?'); v.push(p.phaseId) }
  if ('number' in p) { s.push('number = ?'); v.push(p.number) }
  // No divisionId: the column was dropped in migration 0031 and the division
  // is derived from the group (#282). Writing it here was a hard failure.
  if ('groupId' in p) { s.push('group_id = ?'); v.push(p.groupId) }
  if ('gameLocationId' in p) { s.push('game_location_id = ?'); v.push(p.gameLocationId) }
  if ('defaultDay' in p) { s.push('default_day = ?'); v.push(p.defaultDay) }
  if ('defaultTime' in p) { s.push('default_time = ?'); v.push(p.defaultTime) }
  if ('captainId' in p) { s.push('captain_id = ?'); v.push(p.captainId) }
  if ('playerIds' in p) { s.push('player_ids = ?'); v.push(jsonStr(p.playerIds)) }
  if ('color' in p) { s.push('color = ?'); v.push(p.color ?? null) }
  if ('whatsappLink' in p) { s.push('whatsapp_link = ?'); v.push(p.whatsappLink ?? null) }
  if ('isArchived' in p) { s.push('is_archived = ?'); v.push(p.isArchived ? 1 : 0) }
  if (s.length) { v.push(id); await db.prepare(`UPDATE teams SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  if (movingTo && previousGroupId && previousGroupId !== movingTo) {
    const membership = await syncGroupMembership(db, id, movingTo)
    if (membership.length) await db.batch(membership)
    return c.json({ ok: true, ...(await clearTeamGamesOutsideGroup(db, id, previousGroupId, movingTo)) })
  }
  return c.json({ ok: true })
})

// Delete team (archived only) — removes from group teamIds, cascades availabilities/selections
app.delete('/teams/:id', async (c) => {
  const db = c.env.DB
  const id = c.req.param('id')
  const viewer = await judgedFor(db, managingViewer(c), 'teams', [id])
  const owner = await authorityTeam(db, id)
  if (!owner) return c.json(notFound, 404)
  if (!administers(viewer, owner.clubId)) return c.json(notAllowed, 403)
  // Remove team from group's team_ids
  const groupsR = await db.prepare('SELECT id, team_ids FROM groups').all()
  for (const g of groupsR.results) {
    const teamIds = jsonParseIds(g.team_ids)
    if (teamIds.includes(id)) {
      await db.prepare('UPDATE groups SET team_ids = ? WHERE id = ?')
        .bind(jsonStr(teamIds.filter(t => t !== id)), g.id).run()
    }
  }
  await db.batch([
    ...clearGamesOfTeam(db, id),
    db.prepare('DELETE FROM teams WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

// Batch update teams (used for player conflict resolution)
app.post('/teams/batch', async (c) => {
  const { updates } = await c.req.json() as { updates?: Array<{ id: string; playerIds: string[] }> }
  if (!updates?.length) return c.json({ ok: true })
  // All or nothing, like #558's batches: a legitimate caller never names a team
  // of another club, so the refusal is nothing a club meets — and half a batch
  // of rosters is the worse answer to one that does.
  const viewer = await judgedFor(c.env.DB, managingViewer(c), 'teams', updates.map((u) => u.id))
  const owners = await clubsOfTeams(c.env.DB, updates.map((u) => u.id))
  if (!owners.every((clubId) => administers(viewer, clubId))) return c.json(notAllowed, 403)
  const stmts = updates.map((u: { id: string; playerIds: string[] }) =>
    c.env.DB.prepare('UPDATE teams SET player_ids = ? WHERE id = ?')
      .bind(jsonStr(u.playerIds), u.id)
  )
  await c.env.DB.batch(stmts)
  return c.json({ ok: true })
})

// --- Player phase points (#384) ---
// Points belong to (phase, player), not to a team, and the FFTT import is
// their only writer — hence a batch upsert rather than per-field PATCHes: one
// import writes the whole club at once.
app.post('/player-phase-points/batch', async (c) => {
  const { updates } = await c.req.json() as {
    updates?: Array<{ phaseId: string; playerId: string; points: string }>
  }
  if (!updates?.length) return c.json({ ok: true })
  const viewer = managingViewer(c)
  const judged = await judgedFor(c.env.DB, viewer, 'phases', updates.map((u) => u.phaseId))
  // The phase says whose points they are, so the member's licences are not asked
  // (#877): an import's points may land before the licence that comes with them.
  if (judged.role !== viewer.role || !(await mayWritePlayers(c.env.DB, judged, updates.map((u) => u.playerId)))) {
    return c.json(notAllowed, 403)
  }
  await c.env.DB.batch(updates.map((u) =>
    c.env.DB.prepare(
      `INSERT INTO player_phase_points (phase_id, player_id, points) VALUES (?, ?, ?)
       ON CONFLICT(phase_id, player_id) DO UPDATE SET points = excluded.points`
    ).bind(u.phaseId, u.playerId, u.points)
  ))
  return c.json({ ok: true })
})

/**
 * Replace what the federation listed for one club and season (#488).
 *
 * A replacement, not an upsert: the set is the answer to "who did the last
 * import list?", so a licensee who has since dropped off it must drop off here
 * too. Scoped to the club's own members — the body names players, and one club
 * must not decide another's.
 */
app.put('/clubs/:clubId/seasons/:seasonId/licences', async (c) => {
  const db = c.env.DB
  const clubId = c.req.param('clubId')
  const seasonId = c.req.param('seasonId')
  // The FFTT's list, whatever else the club plays.
  if (!administers(viewerIn(managingViewer(c), 'fftt'), clubId)) return c.json(notAllowed, 403)
  const { playerIds } = await c.req.json<{ playerIds?: string[] }>()
  if (!Array.isArray(playerIds)) return c.json({ error: 'bad_request' }, 400)

  const members = await db
    .prepare('SELECT id FROM profiles WHERE club_id = ?')
    .bind(clubId)
    .all<{ id: string }>()
  const ours = new Set(members.results.map((r) => r.id))
  const keep = playerIds.filter((id) => ours.has(id))

  const statements = [
    db.prepare(
      `DELETE FROM player_season_licences
       WHERE season_id = ? AND player_id IN (SELECT id FROM profiles WHERE club_id = ?)`,
    ).bind(seasonId, clubId),
    ...keep.map((playerId) => db.prepare(
      'INSERT OR IGNORE INTO player_season_licences (season_id, player_id) VALUES (?, ?)',
    ).bind(seasonId, playerId)),
  ]
  await db.batch(statements)
  return c.json({ ok: true, count: keep.length })
})

app.post('/player-season-categories/batch', async (c) => {
  const { updates } = await c.req.json() as {
    updates?: Array<{ seasonId: string; playerId: string; category: string }>
  }
  if (!updates?.length) return c.json({ ok: true })
  // The category is the FFTT's code, stated by its list: judged as the points
  // are, for whoever runs that side.
  const viewer = managingViewer(c)
  const judged = coversFederation(viewer, 'fftt') ? viewerIn(viewer, 'fftt') : viewer
  if (!(await mayWritePlayers(c.env.DB, judged, updates.map((u) => u.playerId)))) {
    return c.json(notAllowed, 403)
  }
  await c.env.DB.batch(updates.map((u) =>
    c.env.DB.prepare(
      `INSERT INTO player_season_categories (season_id, player_id, category) VALUES (?, ?, ?)
       ON CONFLICT(season_id, player_id) DO UPDATE SET category = excluded.category`
    ).bind(u.seasonId, u.playerId, u.category)
  ))
  return c.json({ ok: true })
})

// A form clearing the field means "we do not know", which is the absence of a
// row rather than an empty string — same three-state care as a derogation.
app.delete('/player-season-categories/:seasonId/:playerId', async (c) => {
  const playerId = c.req.param('playerId')
  if (!(await mayWritePlayers(c.env.DB, managingViewer(c), [playerId]))) {
    return c.json(notAllowed, 403)
  }
  await c.env.DB.prepare(
    'DELETE FROM player_season_categories WHERE season_id = ? AND player_id = ?',
  ).bind(c.req.param('seasonId'), playerId).run()
  return c.json({ ok: true })
})

// --- Match Days ---
/**
 * A journée and a fixture belong to more than one club (#577).
 *
 * The rule is **either side**: an administrator of any club playing that poule,
 * or a general admin. A negotiated slot (#294) concerns both teams, and the
 * screens have always let either of them set it — `gameEditOpponentOptions`
 * assumes as much. Naming the home club alone would have been defensible and is
 * not what the app does.
 *
 * A poule no club has entered yet admits nobody but a general admin, which is
 * where an import of a brand-new division starts.
 */
app.post('/match-days', async (c) => {
  const d = await c.req.json()
  if (!administersAny(await judgedFor(c.env.DB, managingViewer(c), 'groups', [d.groupId]), await clubsInGroups(c.env.DB, [d.groupId]))) {
    return c.json(notAllowed, 403)
  }
  await c.env.DB.prepare(
    'INSERT INTO match_days (id, group_id, number, date) VALUES (?, ?, ?, ?)'
  ).bind(d.id, d.groupId, d.number, d.date).run()
  return c.json({ ok: true })
})

app.patch('/match-days/:id', async (c) => {
  const id = c.req.param('id')
  const p = await c.req.json()
  // Moving a journée between poules is judged at both ends, for #558's reason.
  const from = await groupOfMatchDay(c.env.DB, id)
  if (!from) return c.json(notFound, 404)
  const groups = 'groupId' in p && p.groupId ? [from, p.groupId] : [from]
  const viewer = await judgedFor(c.env.DB, managingViewer(c), 'groups', groups)
  for (const groupId of groups) {
    if (!administersAny(viewer, await clubsInGroups(c.env.DB, [groupId]))) {
      return c.json(notAllowed, 403)
    }
  }
  const s: string[] = [], v: unknown[] = []
  if ('groupId' in p) { s.push('group_id = ?'); v.push(p.groupId) }
  if ('number' in p) { s.push('number = ?'); v.push(p.number) }
  if ('date' in p) { s.push('date = ?'); v.push(p.date) }
  if (s.length) { v.push(id); await c.env.DB.prepare(`UPDATE match_days SET ${s.join(', ')} WHERE id = ?`).bind(...v).run() }
  return c.json({ ok: true })
})

// --- Games ---
app.post('/games', async (c) => {
  const d = await c.req.json()
  const db = c.env.DB
  // Either of the two teams named (#577), which is also what an import does
  // when it creates a club's fixture against a visitor it does not administer.
  const viewer = await judgedFor(db, managingViewer(c), 'teams', [d.homeTeamId, d.awayTeamId])
  if (!administersAny(viewer, await clubsOfTeams(db, [d.homeTeamId, d.awayTeamId]))) {
    return c.json(notAllowed, 403)
  }
  await db.prepare(
    'INSERT INTO games (id, match_day_id, home_team_id, away_team_id, time, date, game_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(d.id, d.matchDayId, d.homeTeamId, d.awayTeamId, d.time ?? null, d.date ?? null, d.gameId ?? null).run()
  await recomputeMatchDayDate(db, d.matchDayId)
  return c.json({ ok: true })
})

app.patch('/games/:id', async (c) => {
  const id = c.req.param('id')
  const p = await c.req.json()
  const db = c.env.DB
  const playing = await clubsOfGame(db, id)
  if (!playing.length) return c.json(notFound, 404)
  const viewer = await judgedFor(db, managingViewer(c), 'games', [id])
  if (!administersAny(viewer, playing)) return c.json(notAllowed, 403)
  // Re-pointing a fixture at another team is judged at both ends: the sides it
  // leaves and the sides it joins (#558's rule, applied to a fixture).
  const repointed = [p.homeTeamId, p.awayTeamId].filter((t): t is string => typeof t === 'string' && !!t)
  if (repointed.length && !administersAny(viewer, await clubsOfTeams(db, repointed))) {
    return c.json(notAllowed, 403)
  }
  const s: string[] = [], v: unknown[] = []
  if ('matchDayId' in p) { s.push('match_day_id = ?'); v.push(p.matchDayId) }
  if ('homeTeamId' in p) { s.push('home_team_id = ?'); v.push(p.homeTeamId) }
  if ('awayTeamId' in p) { s.push('away_team_id = ?'); v.push(p.awayTeamId) }
  // The two sides swapped: the result's points follow their teams (#793), and
  // its forfeit (#858). Decided in the write itself, so a request sent twice swaps them once.
  if (typeof p.homeTeamId === 'string' && typeof p.awayTeamId === 'string') {
    const swapped = 'CASE WHEN home_team_id = ? AND away_team_id = ? THEN'
    s.push(`home_score = ${swapped} away_score ELSE home_score END`)
    v.push(p.awayTeamId, p.homeTeamId)
    s.push(`away_score = ${swapped} home_score ELSE away_score END`)
    v.push(p.awayTeamId, p.homeTeamId)
    s.push(`forfeit = ${swapped} CASE forfeit WHEN 'home' THEN 'away' WHEN 'away' THEN 'home' END ELSE forfeit END`)
    v.push(p.awayTeamId, p.homeTeamId)
  }
  if ('time' in p) { s.push('time = ?'); v.push(p.time ?? null) }
  if ('date' in p) { s.push('date = ?'); v.push(p.date ?? null) }
  // Changing a slot by hand is a decision, not an import (#294): mark it so no
  // later import overwrites it, and so the UI can show it was negotiated.
  if ('time' in p || 'date' in p) { s.push("source = 'manual'") }
  if (!s.length) return c.json({ ok: true })
  // A date (or a match-day move) can shift the derived date of whichever
  // match_day(s) this game belongs to before/after — capture the prior one
  // so both are recomputed, not just the new one.
  let oldMatchDayId: string | null = null
  if ('date' in p || 'matchDayId' in p) {
    const row = await db.prepare('SELECT match_day_id FROM games WHERE id = ?').bind(id).first<{ match_day_id: string }>()
    oldMatchDayId = row?.match_day_id ?? null
  }
  v.push(id)
  await db.prepare(`UPDATE games SET ${s.join(', ')} WHERE id = ?`).bind(...v).run()
  if (oldMatchDayId) {
    await recomputeMatchDayDate(db, oldMatchDayId)
    if (typeof p.matchDayId === 'string' && p.matchDayId !== oldMatchDayId) await recomputeMatchDayDate(db, p.matchDayId)
  }
  return c.json({ ok: true })
})

// --- Game results (#793) ---

/**
 * Enter or clear a match's result: `{ homeScore, awayScore }`, or both `null`
 * to clear it; `forfeit` names the side that did not play it (#858), whose
 * score is 0, and `penalty` that it lost by penalty instead. An app that does not send it says a result that was played. A
 * captain or club admin of either side may (`mayEnterScore`), which is not the rule of PATCH /games/:id — moving a fixture is the club's
 * business, but the captain is the one at the table when the score is known.
 * Where a poule's results are published — every FFTT poule, the AGR's
 * (#831, #858) — so may whoever runs another team of it (#806): its
 * standings are computed from every fixture's score, imported by a captain of
 * the poule (`mayEnterPoolScore`, `publishesPoolResults`).
 *
 * `onlyIfEmpty` is a match sheet's score, saved as the sheet is opened (#865):
 * nobody was asked, so it only fills a blank. A result entered since that
 * screen loaded stays, and comes back with a 409 for the screen to show.
 *
 * `imported` says the score is the federation's (#866), kept only where the
 * poule's results are published; a match sheet's always is. From then on a
 * score typed by hand, or a clearing, is refused with a 409 carrying the one
 * held — only another import replaces it.
 */
app.post('/games/:id/score', async (c) => {
  const id = c.req.param('id')
  const b = await c.req.json<{ homeScore?: unknown; awayScore?: unknown; forfeit?: unknown; penalty?: unknown; onlyIfEmpty?: unknown; imported?: unknown }>().catch(() => null)
  const clearing = b?.homeScore === null && b?.awayScore === null
  if (!b || (!clearing && !(isScoreValue(b.homeScore) && isScoreValue(b.awayScore)))) {
    return c.json({ error: 'invalid_params' }, 400)
  }
  const forfeit = clearing ? null : forfeitOf(b.forfeit, { home: b.homeScore as number, away: b.awayScore as number })
  if (forfeit === undefined) return c.json({ error: 'invalid_params' }, 400)
  const penalty = forfeit && b.penalty === true ? 1 : 0
  const fixture = await c.env.DB.prepare(
    `SELECT m.group_id AS group_id, d.players_per_game AS players_per_game, d.score_total AS score_total,
            coalesce(co.federation_id, 'fftt') AS federation_id, d.organization_id AS organization_id,
            g.home_score AS home_score, g.away_score AS away_score, g.forfeit AS forfeit, g.penalty AS penalty, g.score_imported AS score_imported
       FROM games g
       JOIN match_days m ON m.id = g.match_day_id
       LEFT JOIN groups gr ON gr.id = m.group_id
       LEFT JOIN divisions d ON d.id = gr.division_id
       LEFT JOIN competitions co ON co.id = d.competition_id
      WHERE g.id = ?`,
  ).bind(id).first<{
    group_id: string; players_per_game: number | null; score_total: number | null; federation_id: string; organization_id: string | null
    home_score: number | null; away_score: number | null; forfeit: string | null; penalty: number; score_imported: number
  }>()
  if (!fixture) return c.json(notFound, 404)
  const published = publishesPoolResults(fixture.federation_id, fixture.organization_id)
  const asking = authorityViewer(c)
  if (asking) {
    const viewer = await judgedFor(c.env.DB, asking, 'games', [id])
    const teams = await fixtureTeams(c.env.DB, id)
    if (!teams.length) return c.json(notFound, 404)
    // The poule's teams, read only when the fixture's own sides do not
    // already admit the viewer — the common case costs no second query.
    const poolTeams = published && !mayEnterPoolScore(viewer, teams, { teams: [], published })
      ? (await c.env.DB.prepare(
          'SELECT id, club_id, captain_id FROM teams WHERE group_id = ?',
        ).bind(fixture.group_id).all<{ id: string; club_id: string; captain_id: string | null }>())
          .results.map((t) => ({ id: t.id, clubId: t.club_id, captainId: t.captain_id ?? '' }))
      : []
    if (!mayEnterPoolScore(viewer, teams, { teams: poolTeams, published })) return c.json(notAllowed, 403)
  }
  // A result adds up to the games its division plays (#801): 3 of 14 and 11
  // of 14, never 3 and 10. The screens deduce the other half and refuse a
  // wrong total; this is the net. A division of a format we do not know is
  // checked by nothing, as on the screens — nor is a result its federation
  // published: a 6–3 of ten parties is official.
  const imported = published && !clearing && (b.imported === true || b.onlyIfEmpty === true) ? 1 : 0
  if (!clearing && !imported) {
    const total = scoreTotalFor(fixture.players_per_game, fixture.score_total)
    if (!scoreFitsTotal({ home: b.homeScore as number, away: b.awayScore as number }, total)) {
      return c.json({ error: 'score_total', total }, 400)
    }
  }
  if (b.onlyIfEmpty === true && !clearing) {
    // The condition is in the UPDATE, so two of them cannot both land.
    await c.env.DB.prepare(
      'UPDATE games SET home_score = ?, away_score = ?, forfeit = ?, penalty = ?, score_imported = ? WHERE id = ? AND home_score IS NULL AND away_score IS NULL',
    ).bind(b.homeScore, b.awayScore, forfeit, penalty, imported, id).run()
    const held = await c.env.DB.prepare('SELECT home_score, away_score, forfeit, penalty, score_imported FROM games WHERE id = ?')
      .bind(id).first<{ home_score: number | null; away_score: number | null; forfeit: string | null; penalty: number; score_imported: number }>()
    if (held && (held.home_score !== b.homeScore || held.away_score !== b.awayScore)) {
      return c.json({
        error: 'has_score', homeScore: held.home_score, awayScore: held.away_score,
        ...faultFields(held), scoreImported: !!held.score_imported,
      }, 409)
    }
    return c.json({ ok: true })
  }
  if (fixture.score_imported && !imported) {
    // The same result, its forfeit apart: an older app sends the score alone.
    const same = fixture.home_score === b.homeScore && fixture.away_score === b.awayScore && (!forfeit || forfeit === fixture.forfeit)
    if (same) return c.json({ ok: true })
    return c.json({
      error: 'score_imported', homeScore: fixture.home_score, awayScore: fixture.away_score,
      ...faultFields(fixture), scoreImported: true,
    }, 409)
  }
  // The lock is in the UPDATE too: an import may land between the two.
  await c.env.DB.prepare(
    'UPDATE games SET home_score = ?, away_score = ?, forfeit = ?, penalty = ?, score_imported = ? WHERE id = ? AND (score_imported = 0 OR ? = 1)',
  ).bind(clearing ? null : b.homeScore, clearing ? null : b.awayScore, forfeit, penalty, imported, id, imported).run()
  return c.json({ ok: true })
})

/**
 * Create the played rencontres a results import found missing (#840): a
 * poule's calendar imported for one team (#287) holds none of its other
 * fixtures, and its standings (#806) then count one rencontre per opponent.
 *
 * Under the rule of the results import (`mayImportPoolResults`), not that of
 * `POST /games` — which wants an administrator of one of the two clubs: here
 * neither is the viewer's, and it is the captain of another team of the poule
 * who imports. So: a poule whose results are published, and the viewer runs
 * one of its teams. Both sides must be teams of the poule (its composition or
 * `teams.group_id`); a rencontre we hold on that journée, either way round, is
 * left alone; a journée is created only with a date. A score is written as the
 * federation published it, the division's total (#801) not asked. All or
 * nothing, one batch.
 *
 * `{ games: [{ round, homeTeamId, awayTeamId, date, sourceGameId, score }] }`
 * → the journées and games created.
 */
app.post('/groups/:groupId/published-games', async (c) => {
  const groupId = c.req.param('groupId')
  const b = await c.req.json<{ games?: unknown }>().catch(() => null)
  type Item = {
    round: number; homeTeamId: string; awayTeamId: string
    date: string | null; sourceGameId: string | null; score: GameScore | null
  }
  const isItem = (v: unknown): v is Item => {
    if (!v || typeof v !== 'object') return false
    const o = v as Record<string, unknown>
    const score = o.score as Record<string, unknown> | null | undefined
    return Number.isInteger(o.round) && (o.round as number) >= 1 && (o.round as number) <= 99
      && typeof o.homeTeamId === 'string' && typeof o.awayTeamId === 'string' && o.homeTeamId !== o.awayTeamId
      && (o.date === null || isIsoDate(o.date))
      && (o.sourceGameId === null || (typeof o.sourceGameId === 'string' && /^[\w-]{1,32}$/.test(o.sourceGameId)))
      && (score === null || (!!score && typeof score === 'object' && isScoreValue(score.home) && isScoreValue(score.away)
        && forfeitOf(score.forfeit, { home: score.home, away: score.away }) !== undefined))
  }
  const items = Array.isArray(b?.games) && b.games.length > 0 && b.games.length <= 200 && b.games.every(isItem)
    ? b.games as Item[] : null
  if (!items) return c.json({ error: 'invalid_params' }, 400)

  const db = c.env.DB
  const pool = await db.prepare(
    `SELECT gr.team_ids AS team_ids, coalesce(co.federation_id, 'fftt') AS federation_id, d.organization_id AS organization_id,
            p.season_id AS season_id
       FROM groups gr
       LEFT JOIN divisions d ON d.id = gr.division_id
       LEFT JOIN phases p ON p.id = d.phase_id
       LEFT JOIN competitions co ON co.id = d.competition_id
      WHERE gr.id = ?`,
  ).bind(groupId).first<{ team_ids: string | null; federation_id: string; organization_id: string | null; season_id: string | null }>()
  if (!pool) return c.json(notFound, 404)
  if (!publishesPoolResults(pool.federation_id, pool.organization_id)) return c.json(notAllowed, 403)

  const composition = jsonParseIds(pool.team_ids)
  const teamRows = (await db.prepare(
    `SELECT id, club_id, captain_id, group_id, is_archived, default_day FROM teams
      WHERE group_id = ? OR id IN (SELECT value FROM json_each(?))`,
  ).bind(groupId, JSON.stringify(composition)).all<{
    id: string; club_id: string; captain_id: string | null; group_id: string | null; is_archived: number; default_day: string | null
  }>()).results
  const asking = authorityViewer(c)
  if (asking) {
    const viewer = await judgedFor(db, asking, 'groups', [groupId])
    const running = teamRows
      .filter((t) => t.group_id === groupId && !t.is_archived)
      .map((t) => ({ id: t.id, clubId: t.club_id, captainId: t.captain_id ?? '' }))
    if (!mayEnterScore(viewer, running)) return c.json(notAllowed, 403)
  }
  const poolTeams = new Map(teamRows.map((t) => [t.id, t]))
  if (items.some((i) => !poolTeams.has(i.homeTeamId) || !poolTeams.has(i.awayTeamId))) {
    return c.json({ error: 'not_in_pool' }, 400)
  }

  const matchDays = (await db.prepare('SELECT id, group_id, number, date FROM match_days WHERE group_id = ?')
    .bind(groupId).all<{ id: string; group_id: string; number: number; date: string }>()).results
    .map((m) => ({ id: m.id, groupId: m.group_id, number: m.number, date: m.date }))
  const games = (await db.prepare(
    `SELECT g.match_day_id, g.home_team_id, g.away_team_id, g.game_id FROM games g
       JOIN match_days m ON m.id = g.match_day_id WHERE m.group_id = ?`,
  ).bind(groupId).all<{ match_day_id: string; home_team_id: string; away_team_id: string; game_id: string | null }>()).results
    .map((g) => ({ matchDayId: g.match_day_id, homeTeamId: g.home_team_id, awayTeamId: g.away_team_id, gameId: g.game_id }))

  const createdMatchDays: { id: string; groupId: string; number: number; date: string }[] = []
  const createdGames: {
    id: string; matchDayId: string; homeTeamId: string; awayTeamId: string; date: string | null
    gameId: string | null; source: string | null; score: Item['score']
  }[] = []
  for (const item of items) {
    const missing = { ...item, groupId }
    if (holdsPublishedGame(missing, { matchDays, games })) continue
    const place = placeMissingGame(missing, matchDays)
    // A played rencontre's date, moved back to its home team's day as every
    // FFTT import does (#287), in the year of the season.
    const date = item.date ? homeGameDate(dateInSeason(item.date, pool.season_id), poolTeams.get(item.homeTeamId)?.default_day ?? undefined) : null
    if (place.createsMatchDay) {
      if (!date) return c.json({ error: 'invalid_params' }, 400)
      const md = { id: place.matchDayId, groupId, number: item.round, date }
      matchDays.push(md)
      createdMatchDays.push(md)
    }
    games.push({ matchDayId: place.matchDayId, homeTeamId: item.homeTeamId, awayTeamId: item.awayTeamId, gameId: item.sourceGameId })
    createdGames.push({
      id: place.gameId, matchDayId: place.matchDayId, homeTeamId: item.homeTeamId, awayTeamId: item.awayTeamId,
      date, gameId: item.sourceGameId, source: item.sourceGameId ? 'fftt' : null, score: item.score,
    })
  }
  const touched = [...new Set(createdGames.map((g) => g.matchDayId))]
  if (createdGames.length) {
    await db.batch([
      ...createdMatchDays.map((m) => db.prepare('INSERT OR IGNORE INTO match_days (id, group_id, number, date) VALUES (?, ?, ?, ?)')
        .bind(m.id, m.groupId, m.number, m.date)),
      ...createdGames.map((g) => db.prepare(
        `INSERT OR IGNORE INTO games (id, match_day_id, home_team_id, away_team_id, time, date, game_id, source, home_score, away_score, forfeit, penalty, score_imported)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(g.id, g.matchDayId, g.homeTeamId, g.awayTeamId, g.date, g.gameId, g.source,
        g.score?.home ?? null, g.score?.away ?? null, g.score?.forfeit ?? null, g.score?.forfeit && g.score.penalty === true ? 1 : 0, g.score ? 1 : 0)),
      ...touched.map((id) => matchDayDateRecomputeStmt(db, id)),
    ])
  }
  const freshMatchDays = touched.length
    ? (await db.prepare(`SELECT id, group_id, number, date FROM match_days WHERE id IN (${touched.map(() => '?').join(',')})`)
        .bind(...touched).all<{ id: string; group_id: string; number: number; date: string }>()).results
        .map((m) => ({ id: m.id, groupId: m.group_id, number: m.number, date: m.date }))
    : []
  return c.json({
    matchDays: freshMatchDays,
    createdMatchDayIds: createdMatchDays.map((m) => m.id),
    games: createdGames.map((g) => ({
      id: g.id, matchDayId: g.matchDayId, homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId,
      ...(g.date ? { date: g.date } : {}), ...(g.gameId ? { gameId: g.gameId } : {}),
      ...(g.source ? { source: g.source } : {}),
      ...(g.score ? { homeScore: g.score.home, awayScore: g.score.away, ...faultFields(g.score), scoreImported: true } : {}),
    })),
  })
})

/**
 * Relay a page of the AGR's results (#831): the menu for
 * `{ pool: null }`, a poule's page for its form. The site sends no CORS
 * header, so a browser cannot read it; the app reads it directly. Only that
 * address on the AGR's two sites (`site`; the Haut-Rhin's for a page loaded
 * before #858), only a form `isAgrPoolRef` admits — digits, capitals, a
 * letter: this is not a proxy to anywhere else, nor for anything else. Any
 * session will do, as for reading the FFTT from a browser: the page is
 * public, and nothing is written here — scores go through
 * `POST /games/:id/score` and its rules.
 */
app.post('/agr-results', async (c) => {
  const b = await c.req.json<{ pool?: unknown; site?: unknown }>().catch(() => null)
  if (!b || !(b.pool === null || isAgrPoolRef(b.pool))) return c.json({ error: 'invalid_params' }, 400)
  const site = b.site ?? '68'
  if (!isAgrSite(site)) return c.json({ error: 'invalid_params' }, 400)
  const html = await fetchAgrPageDirect(b.pool, site)
  if (html === null) return c.json({ error: 'unreachable' }, 502)
  return c.json({ html })
})

/**
 * Relay the AGR's consultation menu (`{ rencontre: null }`) or a
 * rencontre's match sheet (#846), for the web — the app reads them directly.
 * Only a selection `isAgrSheetRef` admits leaves here; the sheet's second
 * step posts back the hidden form the AGR's first answer carried, read here
 * from that answer (`fetchAgrSheetDirect`) — never one from the browser,
 * which would hand a PHP-serialised row of our choosing to their server. The
 * page is public and nothing is written: any session will do, as for
 * `/agr-results`.
 */
app.post('/agr-sheet', async (c) => {
  const b = await c.req.json<{ rencontre?: unknown; site?: unknown }>().catch(() => null)
  if (!b || !(b.rencontre === null || isAgrSheetRef(b.rencontre))) return c.json({ error: 'invalid_params' }, 400)
  const site = b.site ?? '68'
  if (!isAgrSite(site)) return c.json({ error: 'invalid_params' }, 400)
  const html = await fetchAgrSheetDirect(b.rencontre, site)
  if (html === null) return c.json({ error: 'unreachable' }, 502)
  return c.json({ html })
})

/**
 * Relay a page of the AGR's directory or calendars (#857), for the
 * web — the app reads them directly. Only what `isAgrDirectoryRef` admits: a
 * page's name, with numbers and short names. The pages that take two posts are
 * run here, the second posting back the AGR's own form (`/agr-sheet`'s rule).
 * Administrators only: these are the pages an import reads.
 */
app.post('/agr-directory', async (c) => {
  const viewer = managingViewer(c)
  if (viewer.role !== 'general_admin' && viewer.role !== 'club_admin') return c.json(notAllowed, 403)
  const body = await c.req.json<unknown>().catch(() => null)
  const { site = '68', ...ref } = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  if (!isAgrSite(site) || !isAgrDirectoryRef(ref)) return c.json({ error: 'invalid_params' }, 400)
  const html = await fetchAgrDirectoryDirect(ref, site)
  if (html === null) return c.json({ error: 'unreachable' }, 502)
  return c.json({ html })
})

// --- Game Availabilities ---
app.post('/game-availabilities/set', async (c) => {
  const d = await c.req.json()
  // Who may answer, and as whom (#569). `overriddenBy` is not read from the
  // body: it is an assertion the caller makes about themselves, and it is what
  // makes a screen say "répondu par le capitaine". The request's value is only
  // honoured under AUTH_GUARD_DISABLED, where there is nobody to derive it
  // from.
  const asking = authorityViewer(c)
  let overriddenBy: AvailabilityOverriddenBy | null = d.overriddenBy ?? null
  if (asking) {
    const [teams, player, viewer] = await Promise.all([
      fixtureTeams(c.env.DB, d.gameId),
      authorityPlayer(c.env.DB, d.playerId),
      judgedFor(c.env.DB, asking, 'games', [d.gameId]),
    ])
    if (!teams.length || !player) return c.json(notFound, 404)
    if (!mayAnswerOnFixture(viewer, teams, player)) return c.json(notAllowed, 403)
    overriddenBy = fixtureOverride(viewer, teams, player) ?? null
  }
  // The previous answer, read before the upsert overwrites it. This is the one
  // place in the app that can see both values — web and mobile both write
  // here — and the captain's notification turns entirely on the difference:
  // a first answer is the expected reply to the daily reminder, a change to an
  // answer already given is the late withdrawal they need to hear about (#495).
  const previous = await c.env.DB
    .prepare('SELECT status FROM game_availabilities WHERE game_id = ? AND player_id = ?')
    .bind(d.gameId, d.playerId).first<{ status: AvailabilityStatus }>()
  await c.env.DB.prepare(
    `INSERT INTO game_availabilities (game_id, player_id, status, overridden_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(game_id, player_id) DO UPDATE SET status = excluded.status, overridden_by = excluded.overridden_by`
  ).bind(d.gameId, d.playerId, d.status, overriddenBy).run()
  if (previous && previous.status !== d.status) {
    // Awaited rather than backgrounded: a Worker stops at the response, and
    // waitUntil is not reachable from a Hono handler here. The send is one
    // fetch and never throws (see notifyAvailabilityChange).
    await notifyAvailabilityChange(c.env, {
      gameId: d.gameId,
      playerId: d.playerId,
      from: previous.status,
      to: d.status,
      actorId: c.get('user')?.id ?? null,
      today: new Date().toISOString().slice(0, 10),
    })
  }
  return c.json({ ok: true })
})

app.post('/game-availabilities/clear', async (c) => {
  const { gameId, playerId } = await c.req.json()
  // Withdrawing an answer is answering (#569): same rule as setting one.
  const asking = authorityViewer(c)
  if (asking) {
    const [teams, player, viewer] = await Promise.all([
      fixtureTeams(c.env.DB, gameId),
      authorityPlayer(c.env.DB, playerId),
      judgedFor(c.env.DB, asking, 'games', [gameId]),
    ])
    if (!teams.length || !player) return c.json(notFound, 404)
    if (!mayAnswerOnFixture(viewer, teams, player)) return c.json(notAllowed, 403)
  }
  await c.env.DB.prepare(
    'DELETE FROM game_availabilities WHERE game_id = ? AND player_id = ?'
  ).bind(gameId, playerId).run()
  return c.json({ ok: true })
})

// --- Game Selections ---

/**
 * Whether `viewer` may write the line-ups these updates name (#569) —
 * `mayManageTeam` on every team, all or nothing, the way #558's batches judge
 * the licensees they name.
 *
 * `null` is the AUTH_GUARD_DISABLED escape hatch and passes without a query.
 */
async function mayWriteLineUps(
  db: D1Database,
  asking: ReturnType<typeof authorityViewer>,
  teamIds: string[],
): Promise<boolean> {
  if (!asking) return true
  const unique = [...new Set(teamIds)]
  // Judged on each team: a captain's own line-up is theirs in either federation.
  const viewer = await judgedFor(db, asking, 'teams', unique)
  const teams = await Promise.all(unique.map((id) => authorityTeam(db, id)))
  return teams.every((team) => team !== null && mayManageTeam(viewer, team))
}

interface LineUpWrite { gameId: string; teamId: string; playerIds?: string[]; sheetSide?: unknown }

/** One line-up written, in the sheet's order, or removed when empty. */
async function writeLineUp(db: D1Database, d: LineUpWrite, imported: 0 | 1) {
  if (!d.playerIds?.length) {
    await db.prepare('DELETE FROM game_selections WHERE game_id = ? AND team_id = ? AND imported = 0')
      .bind(d.gameId, d.teamId).run()
    return
  }
  // (game_id, team_id) is the primary key since 0033 (#282), so the old
  // select-then-update-or-insert dance collapses into one upsert. An imported
  // line-up only gives way to another import (#866). A write that names no
  // letters — a line-up composed again — keeps the ones chosen (#869).
  await db.prepare(
    `INSERT INTO game_selections (game_id, team_id, player_ids, imported, sheet_side) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(game_id, team_id) DO UPDATE SET player_ids = excluded.player_ids, imported = excluded.imported,
       sheet_side = coalesce(excluded.sheet_side, game_selections.sheet_side)
      WHERE game_selections.imported = 0 OR excluded.imported = 1`
  ).bind(d.gameId, d.teamId, jsonStr(d.playerIds), imported, isSheetSide(d.sheetSide) ? d.sheetSide : null).run()
}

/**
 * The imported line-up `d` would change by hand (#866), or null — its order
 * and its letters included, which are the official sheet's (#869).
 */
async function lockedLineUp(
  db: D1Database, d: LineUpWrite,
): Promise<{ playerIds: string[]; sheetSide?: SheetSide } | null> {
  const held = await db.prepare('SELECT player_ids, imported, sheet_side FROM game_selections WHERE game_id = ? AND team_id = ?')
    .bind(d.gameId, d.teamId).first<{ player_ids: string; imported: number; sheet_side: string | null }>()
  if (!held?.imported) return null
  const playerIds = jsonParseIds(held.player_ids)
  const sheetSide = isSheetSide(held.sheet_side) ? held.sheet_side : undefined
  const sameLetters = !isSheetSide(d.sheetSide) || d.sheetSide === sheetSide
  return sameLetters && sameOrder(playerIds, d.playerIds ?? []) ? null : { playerIds, ...(sheetSide ? { sheetSide } : {}) }
}

/** Whether a game is of a poule whose results — hence sheets — are published. */
async function isPublishedGame(db: D1Database, gameId: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT coalesce(co.federation_id, 'fftt') AS federation_id, d.organization_id AS organization_id
       FROM games g
       JOIN match_days m ON m.id = g.match_day_id
       LEFT JOIN groups gr ON gr.id = m.group_id
       LEFT JOIN divisions d ON d.id = gr.division_id
       LEFT JOIN competitions co ON co.id = d.competition_id
      WHERE g.id = ?`,
  ).bind(gameId).first<{ federation_id: string; organization_id: string | null }>()
  return !!row && publishesPoolResults(row.federation_id, row.organization_id)
}

/**
 * Write a line-up. `imported` says it is the published match sheet's, every
 * name known (#866): from then on a change by hand is refused, with a 409
 * carrying the line-up held.
 */
app.post('/game-selections/set', async (c) => {
  const d = await c.req.json<LineUpWrite & { imported?: unknown }>()
  if (!(await mayWriteLineUps(c.env.DB, authorityViewer(c), [d.teamId]))) {
    return c.json(notAllowed, 403)
  }
  const imported = d.imported === true && !!d.playerIds?.length && await isPublishedGame(c.env.DB, d.gameId)
  if (!imported) {
    const held = await lockedLineUp(c.env.DB, d)
    if (held) return c.json({ error: 'lineup_imported', ...held }, 409)
  }
  await writeLineUp(c.env.DB, d, imported ? 1 : 0)
  return c.json({ ok: true })
})

/** Line-ups composed by hand, all or nothing: one that is imported refuses them all (#866). */
app.post('/game-selections/batch', async (c) => {
  const { updates } = await c.req.json() as { updates: Array<{ gameId: string; teamId: string; playerIds: string[] }> }
  const teamIds = updates.map((u) => u.teamId)
  if (!(await mayWriteLineUps(c.env.DB, authorityViewer(c), teamIds))) {
    return c.json(notAllowed, 403)
  }
  for (const d of updates) {
    if (await lockedLineUp(c.env.DB, d)) return c.json({ error: 'lineup_imported' }, 409)
  }
  for (const d of updates) await writeLineUp(c.env.DB, d, 0)
  return c.json({ ok: true })
})

export const onRequest = handle(app)
