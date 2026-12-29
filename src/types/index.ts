import type { PlayerCategory } from '../lib/playerCategories'
import type { NotificationPreferencesPatch } from '../lib/notificationPreferences'

// Captaincy is per-team (see Team.captainId), so it is NOT a role — it's derived.
export type Role = 'general_admin' | 'club_admin' | 'player'

export type PlayerStatus = 'active' | 'archived'

export interface Address {
  id: string
  label: string
  street: string
  postalCode: string
  city: string
  isDefault: boolean
}

export type ClubChannelType = 'website' | 'whatsapp' | 'facebook' | 'other'

export interface ClubChannel {
  id: string
  type: ClubChannelType
  link: string
  /** Optional label; when blank, the channel's type label is shown instead. */
  displayName?: string
  /** Admin-defined ordering within the club's channel list. */
  sortOrder: number
}

/**
 * A federation that runs championships (#643): the FFTT, and the AGR (Section
 * du Haut-Rhin). Federation → competition → division → poule.
 */
export interface Federation {
  /** 'fftt' | 'agr' — seeded by migration 0061. */
  id: string
  displayName: string
  /** What the screens print beside a club or a competition: "FFTT", "AGR". */
  shortName: string
  /**
   * Whether its data comes from an import (the FFTT's API). False means typed
   * in by hand or read off its documents — which is what lets a club admin
   * build its competitions (#647).
   */
  isImported: boolean
  sortOrder: number
}

/**
 * A club's affiliation to a federation other than the FFTT (#643) — the FFTT
 * number stays `Club.affiliationNumber`. Read both together through
 * `clubAffiliations` (src/lib/federations.ts), never one or the other.
 */
export interface ClubAffiliation {
  federationId: string
  /** That federation's number for the club ("680036"); may be blank. */
  affiliationNumber: string
  /** The club's organisation in that federation (#692): Landser is AGR Haut-Rhin. */
  organizationId?: string
  /**
   * The club's name in that federation's documents ("KEMBS ASL TT"), what its
   * calendars are matched against. Absent when it is the club's own name.
   */
  name?: string
}

/**
 * A member's licence in a federation other than the FFTT (#644) — the FFTT
 * licence stays `User.licenseNumber`. Read both through `licencesOf`
 * (src/lib/licences.ts), never one or the other.
 */
export interface FederationLicence {
  federationId: string
  number: string
}

export interface Club {
  id: string
  /** The FFTT affiliation number; blank for a club outside the FFTT (#643). */
  affiliationNumber: string
  /**
   * Affiliations to every federation but the FFTT (#643). The payload always
   * fills it; absent — an older cache, a fixture — means none, which is what
   * every club was until a second federation existed.
   */
  affiliations?: ClubAffiliation[]
  displayName: string
  isArchived: boolean
  addresses: Address[]
  channels: ClubChannel[]
  /** ISO timestamp of the last logo change; used to cache-bust the logo URL. Absent when no logo. */
  logoUpdatedAt?: string
}

/**
 * FFTT organization (federation, zone, league or committee), cached locally
 * for the divisions import (#219). `id` is the FFTT numeric id as text.
 */
export interface Organization {
  id: string
  /** FFTT @type: 'Federation' | 'Zone' | 'League' | 'Committee'. */
  type: string
  /** FFTT short code, e.g. "L06" (league) or "D68" (committee); the AGR's department number. */
  identifier: string
  name: string
  /** Whose organisation it is (#692): the FFTT's cached list, or the AGR's Haut-Rhin and Bas-Rhin. */
  federationId?: string
}

/** Shared 3-state lifecycle used by seasons and phases (#227). */
export type LifecycleStatus = 'active' | 'upcoming' | 'archived'
export type SeasonStatus = LifecycleStatus

export interface Season {
  /** Numeric id as text: endYear − 2000 (e.g. "26" for 2025/2026). Shared by every federation (#645). */
  id: string
  displayName: string
  /** At most one season is 'active' at a time — for every federation (#645). */
  status: SeasonStatus
}

export interface Phase {
  /**
   * "phase-{seasonId}-{n}", e.g. "phase-27-1" (2026/2027 Phase 1); another
   * federation's carries its prefix, "phase-agr-27-1" (`phaseIdFor`, #645).
   */
  id: string
  seasonId: string
  name: string
  displayName: string
  /** At most one phase is 'active' at a time in each federation, across its seasons (#645). */
  status: LifecycleStatus
  /** The federation whose calendar this phase is (#645); absent means the FFTT. */
  federationId?: string
}

export interface Division {
  id: string
  phaseId: string
  displayName: string
  rank: number
  playersPerGame: number
  isArchived: boolean
  /** FFTT identifier, e.g. "GE3P1" (#275); absent for divisions created by hand. */
  identifier?: string
  /** FFTT id of the division directly above this one (#236); absent for a top-level division. */
  parentId?: string
  /**
   * The competition this division belongs to (#482); absent for a division
   * that belongs to none — which restricts nobody, and is what every division
   * is until a general admin says otherwise.
   */
  competitionId?: string
  /**
   * Categories this division admits, narrowing its competition's (#482).
   * **Absent means inherit**; an empty array means every category. More
   * specific wins, so where this is set the competition's list is not read.
   *
   * Only has an effect inside a competition: a division belonging to none
   * restricts nobody, since there is no place for a club's derogations to hang.
   */
  categories?: PlayerCategory[]
  /**
   * What phase 2 of this (phase-1) division is (#649): the same poules
   * mirrored, home and away swapped — or new poules, known after phase 1.
   * Absent: not known yet, and nothing is prepared.
   */
  secondPhase?: 'return_leg' | 'new_groups'
  /**
   * The organisation that runs it (#692) — an FFTT league or committee, the
   * AGR's Haut-Rhin or Bas-Rhin. A division's and not a competition's: one FFTT
   * championship spans a league's divisions and a committee's.
   */
  organizationId?: string
  /**
   * The AGR's sector, by its site's code (#858, `agrSectorOf`): the Bas-Rhin
   * plays a « Division 1 » in each of four. Absent: not known, or none.
   */
  sector?: string
  /**
   * The parties a match is played in, where `playersPerGame` does not say it
   * (#858) — `scoreTotalFor`. Absent: what the players give (#801).
   */
  scoreTotal?: number
}

/**
 * A competition — a championship a division belongs to (#482).
 *
 * The rattachement runs division → competition rather than team → competition
 * on purpose: a team already declares a division, a division already declares
 * its level, and a championship is what a set of divisions IS. Asking a club
 * to restate it per team would be a third place for the same fact to be wrong.
 */
export interface Competition {
  id: string
  displayName: string
  /**
   * The federation that runs it (#643). Always in the payload; absent — a
   * cache or fixture predating it — means the FFTT, which every competition
   * was. Read through `federationOfCompetition`.
   */
  federationId?: string
  /**
   * The categories admitted by default. **Empty means every category** — the
   * senior championship does not enumerate seventeen codes to say "anyone".
   */
  categories: PlayerCategory[]
  sortOrder: number
  isArchived: boolean
  /**
   * The FFTT contest this competition is, when it came from the divisions
   * import — "1" is the men's team championship. Absent for a competition
   * created by hand.
   *
   * The contest's *identifier*, never its id: FFTT issues a fresh id per
   * (organisation, season), so the id would make this a different competition
   * every August. Set by the import alone; renaming the competition does not
   * change what it is.
   */
  ffttContestIdentifier?: string
  /**
   * FFTT's own name for that contest, kept beside the identifier because the
   * identifier alone does NOT identify one: org 15 lists "TO" twice in a single
   * season ("TOP DE ZONE 06" and "TOP DE QUALIFICATION"), and "TO" in another
   * league is "Tournoi par Equipes". The pair is what is unique and stable.
   *
   * Distinct from `displayName` on purpose: renaming a competition — which the
   * import invites — must not break the match on the next import.
   */
  ffttContestName?: string
}

/**
 * A club's restriction of one competition to one of its member groups (#604).
 *
 * Keyed on (clubId, competitionId): one group per competition per club. The
 * competition's categories still apply on top — a group can only narrow.
 */
export interface CompetitionGroup {
  clubId: string
  competitionId: string
  groupId: string
}

export interface Group {
  /** Opaque generated local id; never carries meaning (#278). */
  id: string
  divisionId: string
  number: number
  teamIds: string[]
  isArchived: boolean
  /**
   * FFTT pool id, when this group came from FFTT (#278). Absent for groups
   * created by hand or read off a PDF calendar. Note the name collision:
   * Team.groupId and MatchDay.groupId point AT Group.id — this one is the
   * FFTT identity of the group itself.
   */
  groupId?: string
  /**
   * What the federation's calendar says about the poule (#647): where a club
   * plays, who the match sheets go to, the deadline for postponements — one
   * line each. Shown on the match screen.
   */
  note?: string
}

/**
 * Player = the "person" projection of a User where isPlayer is true. These
 * fields are guaranteed populated for players, so player-facing UI can rely on
 * them. Derived from `users` by the data contexts.
 */
/**
 * A member seen through the sporting lens.
 *
 * Since migration 0007 there is one `users` table and no `players` table, so
 * this is the same row as `User` (declared further down) and the shared fields
 * are derived rather than restated — they cannot drift apart (#318). Making
 * `email` optional in #315 had to be done twice, which is what prompted this.
 *
 * The difference from `User` is strictness, not shape: a player always has a
 * name, a licence, a phone, a club and a status, where a `User` — a general
 * admin, say — need not.
 */
export type Player = Omit<User, 'role' | 'isPlayer' | 'adminFederations'> &
  Required<Pick<User, 'firstName' | 'lastName' | 'licenseNumber' | 'phone' | 'status' | 'clubId'>>

export interface Team {
  /** Derived at creation from (club, phase, number) (#282); opaque thereafter. */
  id: string
  clubId: string
  phaseId: string
  number: number
  /**
   * Division of this team's group. Derived by the API, not stored: the column
   * was dropped in migration 0031 because the group already holds it (#282).
   */
  divisionId: string
  groupId: string
  gameLocationId: string
  defaultDay: string
  defaultTime: string
  captainId: string
  isArchived: boolean
  /** Roster for this team (phase). Used for availability and game selection. */
  playerIds: string[]
  /** Optional hex color for table/header display (e.g. #374151). */
  color?: string
  whatsappLink?: string
  /** FFTT team id, when this team came from FFTT (#282). */
  teamId?: string
}

/**
 * A player's official points for a phase (#384).
 *
 * Keyed on (phaseId, playerId) — the table's primary key. Points used to hang
 * off the team (`Team.rosterInitialPoints`), which left a licensee with no team
 * nowhere to put them even though the value is the same: it belongs to the
 * phase, not to the squad. The FFTT import is the only writer, so one player
 * has one value per phase by construction.
 */
export interface PlayerPhasePoints {
  phaseId: string
  playerId: string
  /** Points as text, the way FFTT states them ("1731"). */
  points: string
}

/**
 * A player's FFTT age category for a season (#482).
 *
 * Keyed on (seasonId, playerId). It hung off the licensee at first, as one
 * value per person, which reads fine for a week and is wrong by August: a cadet
 * becomes a junior, and the next import would overwrite the value that decided
 * last season's eligibility. A licence is issued for a season, so the category
 * is stated per season — the same reasoning that put points on the phase, one
 * grain up, because nobody changes category at a phase boundary.
 */
export interface PlayerSeasonCategory {
  seasonId: string
  playerId: string
  /** The FFTT code verbatim ("S", "V45", "B2") — normalized on read. */
  category: string
}

/**
 * A licence the FFTT listed for a season (#488).
 *
 * Keyed on (seasonId, playerId), and a row is the whole content: its presence
 * means the federation listed that licence when the club last imported. Its
 * absence means one of two very different things — the licence is not validated
 * for the season, or nobody has ever run the import — which is why nothing
 * reads it without `src/lib/seasonLicences.ts` to say which.
 */
export interface PlayerSeasonLicence {
  seasonId: string
  playerId: string
}

/**
 * One of a club's own groups of members (#602) — « Bureau », « Jeunes »,
 * « Entraîneurs ».
 *
 * Named `MemberGroup` because `Group` is already the poule of a division. A
 * group belongs to one club and to no season: the Bureau of September is still
 * the Bureau in January.
 *
 * `memberIds` is the membership, carried the way a team carries its roster.
 * A member may sit in several groups; `src/lib/memberGroups.ts` answers every
 * question about who is in what.
 */
export interface MemberGroup {
  id: string
  clubId: string
  displayName: string
  memberIds: string[]
}

export type AvailabilityStatus = 'available' | 'maybe' | 'unavailable'

/**
 * The two calendars a club trains on (#608). A *regular* training is a slot —
 * "tous les mardis à 20 h" — that holds all season bar its exceptions; a
 * *guided* one (entraînement dirigé) follows a coach's schedule, one dated
 * session at a time.
 */
export type TrainingKind = 'guided' | 'regular'

/**
 * A training series (#608): its club, time, place and who is expected. Where
 * its dates come from depends on `kind` — see `TrainingSession` — and
 * `src/lib/trainings.ts` is the one place that turns a series into dates.
 */
export interface Training {
  id: string
  clubId: string
  kind: TrainingKind
  displayName: string
  /** Regular only: ISO weekday, 1 = lundi … 7 = dimanche. */
  weekday?: number
  /** "20:00". */
  startTime: string
  endTime?: string
  /** One of the club's addresses; absent = the club's default. */
  addressId?: string
  /**
   * The club's member groups (#602) this training is for. **Empty means the
   * whole club**, as an empty category list means every category (#482).
   */
  memberGroupIds: string[]
  /** Regular only: the period the slot runs; either end may be open. */
  validFrom?: string
  validUntil?: string
  notes?: string
  /**
   * Guided only: members who run this series' schedule besides the club's
   * admins — the coach, typically. They add and remove dates, call a session
   * off, and answer for whoever is expected; the series itself (time, place,
   * audience, who runs it) stays the admins'. Empty for a regular slot.
   */
  managerIds: string[]
  /**
   * The key of the series' calendar link (#608) — a GET that needs no session,
   * since a phone's calendar or browser cannot carry one. Club-scoped like the
   * rest of the training, and it reveals the series' dates and place only.
   */
  calendarToken?: string
}

/**
 * One date of a training somebody said something about, keyed on
 * (trainingId, date).
 *
 * For a guided training a row IS a session — no row, no session. For a regular
 * one a row is an exception to the slot, the Tuesday the gym is closed, and
 * every other Tuesday has none.
 */
export interface TrainingSession {
  trainingId: string
  date: string
  /** Called off, but still shown — members have to see that it is. */
  cancelled: boolean
  note?: string
}

/**
 * A member's answer for one guided session (#608), keyed on
 * (trainingId, date, playerId). Regular sessions ask for none. No row means no
 * answer, as for a match.
 */
export interface TrainingAvailability {
  trainingId: string
  date: string
  playerId: string
  status: AvailabilityStatus
}


export type AvailabilityOverriddenBy = 'captain' | 'club_admin'

export interface GameAvailability {
  /** Keyed on (gameId, playerId) — the table's primary key since 0033 (#282). */
  gameId: string
  playerId: string
  status: AvailabilityStatus
  /** Set when captain or club admin overrides the player's choice */
  overriddenBy?: AvailabilityOverriddenBy
}

export interface MatchDay {
  id: string
  groupId: string
  number: number
  date: string
}

export interface Game {
  /** Derived at creation from (journée, home, away) (#282); opaque thereafter. */
  id: string
  matchDayId: string
  homeTeamId: string
  awayTeamId: string
  /** Optional time (e.g. "20h00"). */
  time?: string
  /** This game's own date (#271); falls back to its match day's (derived) date when unset. */
  date?: string
  /**
   * Where this game's date and time come from (#294): 'fftt' or 'document'
   * for an import, 'manual' once a human set the slot — which no import then
   * overwrites. Absent for games predating the field.
   */
  source?: 'fftt' | 'document' | 'manual' | 'mirror'
  /** FFTT match id, when this game came from FFTT (#282). */
  gameId?: string
  /**
   * The result (#793), as each side's points — home first, like the fixture.
   * Both or neither: absent until a captain or club admin enters it.
   */
  homeScore?: number
  awayScore?: number
  /**
   * The side that forfeited, or lost by penalty (#858): its score is 0 and the
   * other's the whole match, but it takes no standings point. Absent: played.
   */
  forfeit?: 'home' | 'away'
  /** `forfeit`'s side lost by penalty rather than by not playing: « P », not « F ». */
  penalty?: boolean
  /** The result is the federation's, imported: no longer changed by hand (#866). */
  scoreImported?: boolean
}

/** Per game, per team: which players are selected to play (captain/club admin). */
export interface GameSelection {
  /** Keyed on (gameId, teamId) — the table's primary key since 0033 (#282). */
  gameId: string
  teamId: string
  /** In the match sheet's order, first letter first (#869). */
  playerIds: string[]
  /** The published match sheet's, every name known: no longer changed by hand (#866). */
  imported?: boolean
  /**
   * Whose letters the match sheet uses (#869): A… (`home`) or …Z / U… (`away`).
   * Absent, the side the team plays on; at the FFTT the letters are drawn by
   * lot, so the two may differ.
   */
  sheetSide?: 'home' | 'away'
}

/** Where a club invited by a link stands (#852) — see src/lib/firstSteps.ts. */
export interface ClubFirstSteps {
  clubId: string
  /** « Vérifier la fiche du club », marked by hand. */
  checked: boolean
  /** « Partager l'app aux membres », marked by hand. */
  shared: boolean
  /** Finished, or put away by the admin. It does not come back. */
  done: boolean
  /** The federations whose administrators have put theirs away (#877). */
  doneFederations?: string[]
}

/**
 * The whole dataset the app holds — and, byte for byte, the body of
 * GET /api/data.
 *
 * It lives here rather than inside DataContext (#285) so both ends of that
 * request are checked against the same declaration: the API annotates its
 * response with it, the client asserts the response is it. Before, the server
 * built anonymous object literals and the client asserted a shape it could not
 * see, so a field could be renamed or dropped on one side with nothing to
 * notice. Note the limit: a field that is optional here (Game.date, say) can
 * still go missing from the payload without a type error — see #292.
 */
export interface DataState {
  /**
   * Set when this is the reader's part of the data (#889): their clubs, those
   * clubs' teams and all that is in their poules. Absent, it is every club's.
   * A screen that searches beyond the club asks for the rest (`useFullData`).
   */
  isPartial?: boolean
  /** The federations (#643), ordered — reference data, the same for everyone. */
  federations: Federation[]
  /**
   * The organisations that mean something here (#692): another federation's
   * (the AGR's Haut-Rhin and Bas-Rhin) and the FFTT's a division names.
   * Optional: absent from a cache written before it, and from the app's payload.
   */
  organizations?: Organization[]
  divisions: Division[]
  competitions: Competition[]
  /**
   * The viewer's club's competition → group links (#604) — every club's for a
   * general admin, scoped like `memberGroups`, whose ids they point at.
   */
  competitionGroups: CompetitionGroup[]
  clubs: Club[]
  seasons: Season[]
  phases: Phase[]
  groups: Group[]
  teams: Team[]
  players: Player[]
  playerPhasePoints: PlayerPhasePoints[]
  playerSeasonCategories: PlayerSeasonCategory[]
  playerSeasonLicences: PlayerSeasonLicence[]
  /**
   * The viewer's own club's groups (#602) — every club's for a general admin.
   * Unlike most of this payload it is scoped: a club's internal sorting of its
   * people is nobody else's business.
   */
  memberGroups: MemberGroup[]
  /**
   * The first steps of the clubs the viewer administers that came in by an
   * invitation (#852). Optional: absent from a cache written before it.
   */
  clubFirstSteps?: ClubFirstSteps[]
  /**
   * The viewer's own club's trainings (#608), scoped like `memberGroups`: a
   * club's training schedule, and who says they are coming, is its own.
   */
  trainings: Training[]
  trainingSessions: TrainingSession[]
  trainingAvailabilities: TrainingAvailability[]
  matchDays: MatchDay[]
  games: Game[]
  gameAvailabilities: GameAvailability[]
  gameSelections: GameSelection[]
  users: User[]
}

/**
 * A person in the system. Every player is a user (isPlayer = true); some users
 * (admins) are not players. Person fields are populated when isPlayer is true.
 */
export interface User {
  /** The club profile — one per (person, club) since #655. */
  id: string
  /**
   * The person behind this club profile (#655): Gilles is one person with a
   * Rixheim and a Landser profile. Absent on a cache predating it, or on a
   * profile written in the deploy window — each is then its own person.
   */
  personId?: string
  /**
   * Absent when the member has no address on file (#315). E-mail is also the
   * sign-in identifier, so such a member cannot log in — which was already
   * true of the `@ppclub.invalid` placeholders this replaced.
   */
  email?: string
  role: Role
  isPlayer: boolean
  firstName?: string
  lastName?: string
  /** The FFTT licence; blank for a member who holds none (#644). */
  licenseNumber?: string
  /**
   * ISO timestamp of the person's photo (#741: one per person, whichever
   * profile set it), or undefined if none. The image itself is fetched via
   * GET /api/users/:id/avatar; this acts as a cache-busting version. Every
   * member carries it, players or not.
   */
  avatarUpdatedAt?: string
  /**
   * Licences in every federation but the FFTT (#644). The payload always
   * fills it for a player; absent — an older cache, a fixture — means none.
   */
  licences?: FederationLicence[]
  phone?: string
  birthDate?: string
  birthPlace?: string
  status?: PlayerStatus
  /** The person's club (players have one; club_admins administer it). */
  clubId?: string
  /**
   * A club admin's federations (#877), read through `src/lib/adminScope.ts`.
   * Absent = the whole club; never sent for anybody else.
   */
  adminFederations?: string[]
  /**
   * ISO timestamp of the member's last visit — absent when they have never
   * signed in, and absent for every row when the reader is not entitled to it
   * (#406).
   *
   * The distinction matters when reading this field: `GET /api/data` only
   * fills it in for members the caller administers, so `undefined` means
   * "never opened the app" *or* "none of your business", and the two are not
   * distinguishable client-side. Only screens already restricted to admins
   * should read it — everywhere else it is uniformly absent, by design.
   */
  lastSeenAt?: string
  /**
   * Whether this member's devices may be notified (#495).
   *
   * Only ever filled in by the endpoints that answer about the person asking
   * — `/auth/me` and the sign-in response — never by `GET /api/data`, which
   * describes a club and not the preferences of the people in it. Absent
   * therefore means "not asked", not "off"; the mobile switch reads it from
   * the session's own user and nowhere else.
   */
  notificationsEnabled?: boolean
  /**
   * What this member wants pushed, per category (#608) — filled in exactly
   * where `notificationsEnabled` is, and for the same reason. Read it through
   * `resolveNotificationPreferences`, which supplies the defaults.
   */
  notificationPreferences?: NotificationPreferencesPatch
}

/**
 * A user as listed by the preview-only dev-login picker (#313). Anonymisation
 * leaves every member with a pseudonym, so the picker needs the two things that
 * still tell them apart (#345): which club they belong to, and which teams they
 * captain — captaincy is derived from `Team.captainId` and so cannot be read
 * from the user row alone.
 */
export interface DevUser extends User {
  clubName?: string
  /** Numbers of the teams this member captains, ascending. Absent if none. */
  captainOf?: number[]
}

/** A person as a delegation names them (#655). */
export interface DelegationPerson {
  id: string
  firstName?: string
  lastName?: string
  email?: string
}

/**
 * A person's delegations (#655): who may open their profiles, and whose
 * profiles they may open.
 */
export interface Delegations {
  delegates: DelegationPerson[]
  represents: DelegationPerson[]
}

/**
 * One of the members an e-mail address signs in as (#640) — a parent and a
 * child sharing the parent's address are two. The session is always ONE of
 * them; the others are what the profile switcher offers.
 *
 * Only what the switcher draws: the club comes named, because the switcher
 * groups by club before `GET /api/data` has said anything about the profile it
 * would switch to.
 */
export interface Profile {
  id: string
  firstName?: string
  lastName?: string
  role: Role
  clubId?: string
  clubName?: string
  status?: PlayerStatus
  /**
   * Another person's profile, reached because they delegated to whoever
   * signed in (#655, #749) — Chloé's, in Nathan's switcher. Absent for the
   * person's own profiles, and from a server that predates the flag.
   */
  managed?: true
  /** The profile that signed in (#702): where « Revenir à mon profil » leads. */
  signedIn?: true
}
