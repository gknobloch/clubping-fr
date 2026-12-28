// Shapes of the D1 rows this API reads (#285).
//
// Why this exists: `db.prepare(...).all()` returns
// `D1Result<Record<string, unknown>>`, so every column access typechecks and
// yields `unknown`. A typo — `r.display_nam` — compiles happily and ships
// `undefined` into the payload, which is how a field silently goes missing
// (see #292, where games.date never reached the client). Naming the columns
// turns that into a compile error.
//
// What these types are NOT: a validation layer. D1 hands back whatever is in
// the database; nothing here checks it at runtime. They describe what the
// schema declares and what this app writes, so that reading a column the
// schema does not have, or spelling one wrong, fails the build.
//
// Conventions, mirroring the migrations:
//   * NOT NULL columns are required; every other column is `| null`, which is
//     what SQLite actually returns for an absent value.
//   * INTEGER booleans stay `number` — they are 0/1 and go through `bool()`.
//   * JSON-encoded array/object columns stay `string`; they go through
//     `jsonParse()`.
//   * Enum-ish columns use the shared domain unions. seasons.status and
//     phases.status carry a real CHECK constraint; the others (users.role,
//     club_channels.type, game_availabilities.status) are documented by
//     comment in the schema and enforced by the app's writes.

import type {
  AvailabilityOverriddenBy,
  AvailabilityStatus,
  ClubChannelType,
  Game,
  LifecycleStatus,
  PlayerStatus,
  Role,
  Training,
  TrainingKind,
} from '../../src/types'
import { PLAYER_CATEGORIES, type PlayerCategory } from '../../src/lib/playerCategories'

// ---------------------------------------------------------------------------
// Reading JSON-encoded columns
// ---------------------------------------------------------------------------

/** Decode a JSON column; returns the raw value when it does not parse. */
const jsonParse = (v: unknown): unknown => {
  if (typeof v === 'string') { try { return JSON.parse(v) } catch { return v } }
  return v ?? []
}

/**
 * A JSON array column (team_ids, player_ids) as the list of ids it should be.
 *
 * Checks rather than asserts (#285). These used to be read as
 * `jsonParse(x) as string[]`, which promises something nothing verifies —
 * and migration 0034 had to strip a NULL that had leaked into a team_ids
 * array, so a wrong-shaped element is not hypothetical here. Anything that is
 * not a string is dropped: it was never a usable id.
 */
export const jsonParseIds = (v: unknown): string[] => {
  const parsed = jsonParse(v)
  return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
}

/**
 * A competition's `categories` column as the list of codes it should be.
 *
 * Same contract as `jsonParseIds`, and narrowed the same way: anything that is
 * not a category code we know is dropped rather than asserted through. A code
 * the schema never had cannot make a competition admit someone by accident.
 */
export const jsonParseCategories = (v: unknown): PlayerCategory[] => {
  const parsed = jsonParse(v)
  if (!Array.isArray(parsed)) return []
  return parsed.filter((x): x is PlayerCategory =>
    typeof x === 'string' && (PLAYER_CATEGORIES as readonly string[]).includes(x))
}

// ---------------------------------------------------------------------------
// Row shapes
// ---------------------------------------------------------------------------

export interface SeasonRow {
  id: string
  display_name: string
  /** CHECK (status IN ('active', 'upcoming', 'archived')). */
  status: LifecycleStatus
}

export interface PhaseRow {
  id: string
  season_id: string
  name: string
  display_name: string
  /** CHECK (status IN ('active', 'upcoming', 'archived')). */
  status: LifecycleStatus
  /** 0071 (#645): the federation whose calendar this phase is; 'fftt' for every older row. */
  federation_id?: string
}

export interface DivisionRow {
  id: string
  phase_id: string
  display_name: string
  rank: number
  players_per_game: number
  is_archived: number
  /** FFTT id of the division above this one (#236); null at the top level. */
  parent_id: string | null
  /** FFTT identifier, e.g. "GE3P1" (#275); null for hand-made divisions. */
  identifier: string | null
  /** Competition this division belongs to (#482); null = restricts nobody. */
  competition_id: string | null
  /**
   * Categories this division admits, narrowing its competition's (#482).
   * NULL inherits; '[]' admits every category. The three states are why this
   * is read with an explicit null check rather than through jsonParseCategories
   * alone — that would turn "inherit" into "everyone".
   */
  categories: string | null
  /** Phase 2 of a phase-1 division (#649): 'return_leg' | 'new_groups' | NULL (not known). */
  second_phase: string | null
  /** 0073 (#692): the organisation that runs it — an FFTT league or committee, the AGR's Haut-Rhin. */
  organization_id?: string | null
  /** 0083 (#858): the AGR's sector, by its site's code. */
  sector?: string | null
  /** 0083 (#858): the parties of a match, where the players do not say it. */
  score_total?: number | null
}

export interface CompetitionRow {
  id: string
  display_name: string
  /** JSON array of category codes; '[]' admits every category (#482). */
  categories: string
  sort_order: number
  is_archived: number
  /** FFTT contest identifier (#482); NULL for a competition created by hand. */
  fftt_contest_identifier: string | null
  /** FFTT's own name for it — the identifier alone is not unique (0048). */
  fftt_contest_name: string | null
  /** The federation that runs it (0061); 'fftt' for every row predating it. */
  federation_id: string
}

/** A federation (0061, #643) — seeded, never written by the API. */
export interface FederationRow {
  id: string
  display_name: string
  short_name: string
  is_imported: number
  sort_order: number
}

/** A member's licence in a federation other than the FFTT (0062, #644). */
export interface FederationLicenceRow {
  user_id: string
  federation_id: string
  number: string
}

/** A club's affiliation to a federation other than the FFTT (0061, #643). */
export interface ClubFederationRow {
  club_id: string
  federation_id: string
  affiliation_number: string
  name: string | null
  /** 0073 (#692): the club's organisation in that federation — the AGR's Haut-Rhin. */
  organization_id?: string | null
}

export interface OrganizationRow {
  id: string
  type: string
  identifier: string
  name: string
  /** 0073 (#692): 'fftt' for the FFTT's cached list. */
  federation_id: string
}

export interface ClubRow {
  id: string
  display_name: string
  is_archived: number
  /** Nullable since migration 0019 — a club may legitimately have no number. */
  affiliation_number: string | null
}

export interface ClubAddressRow {
  id: string
  club_id: string
  label: string
  street: string
  postal_code: string
  city: string
  is_default: number
}

export interface ClubChannelRow {
  id: string
  club_id: string
  /** website | whatsapp | facebook | other. */
  type: ClubChannelType
  link: string
  /** Blank falls back to the type's label. */
  display_name: string | null
  sort_order: number
}

export interface GroupRow {
  id: string
  division_id: string
  number: number
  /** JSON array of team ids. */
  team_ids: string
  is_archived: number
  /** FFTT pool id (#278); null for groups created by hand or read off a PDF. */
  group_id: string | null
  /** 0069 (#647): the calendar's notes about the poule, NULL when it said none. */
  note?: string | null
}

export interface TeamRow {
  id: string
  club_id: string
  phase_id: string
  number: number
  group_id: string
  game_location_id: string
  default_day: string
  default_time: string
  captain_id: string
  /** JSON array of player ids. */
  player_ids: string
  color: string | null
  whatsapp_link: string | null
  is_archived: number
  /** FFTT team id (#282). */
  team_id: string | null
}

export interface PlayerPhasePointsRow {
  phase_id: string
  player_id: string
  /** Points as text, as FFTT states them ("1731"). */
  points: string
}

/** (season_id, player_id): the FFTT listed this licence for that season (#488). */
export interface PlayerSeasonLicenceRow {
  season_id: string
  player_id: string
}

/** (season_id, player_id) → the FFTT category, verbatim (#482). */
export interface PlayerSeasonCategoryRow {
  season_id: string
  player_id: string
  category: string
}

export interface MatchDayRow {
  id: string
  group_id: string
  number: number
  date: string
}

export interface GameRow {
  id: string
  match_day_id: string
  home_team_id: string
  away_team_id: string
  time: string | null
  /** The game's own date (#271) — distinct from its journée's. */
  date: string | null
  /** FFTT match id (#282). */
  game_id: string | null
  /** Who set the slot (#294); null for games predating the column. */
  source: NonNullable<Game['source']> | null
  /** The result's points (#793); both null until entered. */
  home_score: number | null
  away_score: number | null
  /** 0083 (#858): the side that forfeited; null for a match played. */
  forfeit?: string | null
  /** 0087: 1 when that side lost by penalty. */
  penalty?: number
  /** 1 when the result was imported (#866). */
  score_imported: number
}

export interface GameAvailabilityRow {
  game_id: string
  player_id: string
  status: AvailabilityStatus
  overridden_by: AvailabilityOverriddenBy | null
}

export interface GameSelectionRow {
  game_id: string
  team_id: string
  /** JSON array of player ids. */
  player_ids: string
  /** 1 when the line-up is the published sheet's (#866). */
  imported: number
  /** 'home' | 'away': whose letters its match sheet uses; NULL when nobody said (#869). */
  sheet_side: string | null
}

export interface UserRow {
  id: string
  /** NULL when the member has no address on file (#315). */
  email: string | null
  /** general_admin | club_admin | player. */
  role: Role
  is_player: number
  first_name: string | null
  last_name: string | null
  license_number: string | null
  phone: string
  birth_date: string | null
  birth_place: string | null
  status: PlayerStatus
  club_id: string | null
  /**
   * The person this club profile belongs to (0063, #655). Optional because a
   * row written in the window between that migration and the new worker has
   * none; such a profile is simply its own person until the next backfill.
   */
  person_id?: string | null
  /** Unix epoch ms of the member's first ever sign-in; NULL = never (#406). */
  first_login_at: number | null
  /** Unix epoch ms, refreshed at most hourly while the member uses the app. */
  last_seen_at: number | null
  /** 0 silences every push to this member's devices (#495). Defaults to 1. */
  notifications_enabled: number
  /**
   * The app build this member last used, from `X-Client-Version` (#604).
   * Optional because a database before 0056 has no such column.
   */
  last_client_version?: string | null
  /**
   * JSON, only what the member changed from the defaults (#608); NULL = every
   * default. Read through `parsePreferences`.
   */
  notification_preferences: string | null
  /**
   * A club admin's federations (#877), a JSON array; NULL = the whole club.
   * Optional because a session read before 0086 has no such column.
   */
  admin_federations?: string | null
}

/**
 * `adminFederations` as `src/lib/adminScope.ts` reads it, for a club admin of
 * some federations only. An unreadable value is none of them, never all.
 */
export const adminScopeField = (r: Pick<UserRow, 'role' | 'admin_federations'>): { adminFederations?: string[] } =>
  (r.role === 'club_admin' && r.admin_federations ? { adminFederations: jsonParseIds(r.admin_federations) } : {})

/** A club's own group of members (#602). */
export interface MemberGroupRow {
  id: string
  club_id: string
  display_name: string
}

/** A club's restriction of a competition to one of its groups (#604). */
export interface CompetitionGroupRow {
  club_id: string
  competition_id: string
  group_id: string
}

export interface MemberGroupMemberRow {
  group_id: string
  user_id: string
}

/** A training series (#608). */
export interface TrainingRow {
  id: string
  club_id: string
  kind: TrainingKind
  display_name: string
  weekday: number | null
  start_time: string
  end_time: string | null
  address_id: string | null
  /** JSON array of member_groups ids; [] = the whole club. */
  member_group_ids: string
  valid_from: string | null
  valid_until: string | null
  notes: string | null
  /** JSON array of users ids who run a guided series' schedule (0058). */
  manager_ids: string
  /** The key of the series' calendar link (0058). */
  calendar_token: string | null
}

/** One dated session of a guided training, or an exception to a regular one. */
export interface TrainingSessionRow {
  training_id: string
  date: string
  cancelled: number
  note: string | null
}

export interface TrainingAvailabilityRow {
  training_id: string
  date: string
  player_id: string
  status: AvailabilityStatus
}

/** A training row as the payload and the sweep read it. */
export const trainingFromRow = (r: TrainingRow): Training => ({
  id: r.id, clubId: r.club_id, kind: r.kind, displayName: r.display_name,
  ...(r.weekday ? { weekday: r.weekday } : {}),
  startTime: r.start_time,
  ...(r.end_time ? { endTime: r.end_time } : {}),
  ...(r.address_id ? { addressId: r.address_id } : {}),
  memberGroupIds: jsonParseIds(r.member_group_ids),
  ...(r.valid_from ? { validFrom: r.valid_from } : {}),
  ...(r.valid_until ? { validUntil: r.valid_until } : {}),
  ...(r.notes ? { notes: r.notes } : {}),
  managerIds: jsonParseIds(r.manager_ids),
  ...(r.calendar_token ? { calendarToken: r.calendar_token } : {}),
})
