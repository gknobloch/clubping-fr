import { Hono } from 'hono'
import type { Context } from 'hono'
import { genOtp, hashOtp, randomToken, sha256Hex, signInAs, type Env } from './auth'
import { sendEmail, sendEmails } from './email'
import {
  invitationAcceptedEmail, invitationCodeEmail, invitationDeclinedEmail, invitationEmail, welcomeEmail,
} from './invitationEmails'
import { UNNAMED_HALL } from '../../src/lib/address'
import { pinAdminsTo } from './pinAdmins'
import { scopeOverClub } from '../../src/lib/adminScope'
import { canAddClubAdmin, clubAdminsOf, isClubAdminOf, MAX_CLUB_ADMINS, scopeAfterAdding, type AdminCandidate } from '../../src/lib/clubAdmins'
import { fetchAgrDirectoryDirect, isAgrDirectoryRef, parseAgrPlayersPage } from '../../src/lib/agrDirectory'
import { agrSiteOf } from '../../src/lib/agrSites'
import { isPlausibleLicenceNumber } from '../../src/lib/clubAdminRequests'
import {
  administeredFederations, agrOrganizationId, clubForInvitee, DECLINE_REASON_MAX, draftRefusal, findInvitedClub, INVITATION_REFUSAL_MESSAGES, INVITATION_TTL_MS,
  invitationStatus, invitationUrl, invitedFederations, inviteeStatus, isOpenInvitation,
  planInvitedPerson, sameInvitedClub,
  type ClubInvitation, type InvitationRefusal, type InvitationStoredStatus, type InvitationVenue, type InvitedClub,
} from '../../src/lib/clubInvitations'
import { AGR_FEDERATION_ID, clubFederationIds, FFTT_FEDERATION_ID } from '../../src/lib/federations'
import { clubNameFromFederation, isShouting } from '../../src/lib/ffttNames'
import { firstStepOrder, firstStepTitles } from '../../src/lib/firstSteps'
import { INVITATION_MESSAGE_MAX } from '../../src/lib/invitationMessage'
import { maskEmail, mergeLicences, reachablePeople, type InvitedPerson, type ListedLicence } from '../../src/lib/invitedPeople'
import { personNameKey } from '../../src/lib/namesakes'
import type { Club, PlayerStatus, Role } from '../../src/types'

/**
 * Inviting a club by a link (#852).
 *
 * Two doors. `/club-invitations` is the general admin's: create, list, send,
 * renew, revoke. `/invitations` is whoever holds a link: no session, the token in the
 * body, and nothing reachable but that one person's invitation. The rules both share —
 * which club it is, who the person is — are src/lib/clubInvitations.ts.
 *
 * A link is one person's: it carries no address, and the code goes to theirs
 * whoever opened it. Two people of a club answer apart, and each becomes an
 * administrator.
 */

const CODE_TTL_MS = 10 * 60 * 1000
/** Once the code is right, the time to type a name. */
const PROVED_TTL_MS = 30 * 60 * 1000
const CODE_MAX_ATTEMPTS = 5
const MAX_CODES = 10
const MAX_PER_REQUEST = 200

interface InvitationRow {
  id: string
  club_id: string | null
  club_name: string
  fftt_number: string
  agr_number: string
  agr_name: string
  organization_id: string
  venue: string
  status: InvitationStoredStatus
  created_at: number
  expires_at: number
  opened_at: number | null
  decided_at: number | null
  declined_email: string | null
  decline_reason: string | null
}

interface InviteeRow {
  id: string
  invitation_id: string
  position: number
  email: string
  first_name: string
  last_name: string
  /** JSON; NULL = every federation of the invitation (#877). */
  federations: string | null
  token_hash: string
  emailed_at: number | null
  accepted_at: number | null
  user_id: string | null
  codes_sent: number
  code_hash: string | null
  code_expires_at: number | null
  code_attempts: number
}

const REFUSAL_STATUS: Partial<Record<InvitationRefusal, 400 | 401 | 403 | 404 | 410 | 429 | 502>> = {
  invalid_token: 404, expired: 410, revoked: 410, invalid_code: 401,
  locked: 429, email_failed: 502, send_failed: 502, missing_name: 400, invalid_licence: 400,
}
const refuse = (c: Context<Env>, reason: InvitationRefusal) =>
  c.json({ error: reason, message: INVITATION_REFUSAL_MESSAGES[reason] }, REFUSAL_STATUS[reason] ?? 409)

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const json = async (c: Context<Env>) =>
  ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>

const venueOf = (v: unknown): InvitationVenue => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return { label: text(o.label, 200), street: text(o.street, 200), postalCode: text(o.postalCode, 20), city: text(o.city, 100) }
}

const invitedClubOf = (r: InvitationRow): InvitedClub => ({
  clubName: r.club_name, ffttNumber: r.fftt_number, agrNumber: r.agr_number, agrName: r.agr_name,
  organizationId: r.organization_id, ...(r.club_id ? { clubId: r.club_id } : {}),
})

/** The clubs, as the matching rule reads them. */
async function knownClubs(db: D1Database): Promise<Club[]> {
  const [clubs, federations] = await Promise.all([
    db.prepare('SELECT id, affiliation_number, display_name, is_archived FROM clubs')
      .all<{ id: string; affiliation_number: string | null; display_name: string; is_archived: number }>(),
    db.prepare('SELECT club_id, federation_id, affiliation_number, name, organization_id FROM club_federations')
      .all<{ club_id: string; federation_id: string; affiliation_number: string; name: string | null; organization_id: string | null }>(),
  ])
  return clubs.results.map((c): Club => ({
    id: c.id, displayName: c.display_name, affiliationNumber: c.affiliation_number ?? '',
    isArchived: !!c.is_archived, addresses: [], channels: [],
    affiliations: federations.results.filter((f) => f.club_id === c.id).map((f) => ({
      federationId: f.federation_id, affiliationNumber: f.affiliation_number,
      ...(f.name ? { name: f.name } : {}), ...(f.organization_id ? { organizationId: f.organization_id } : {}),
    })),
  }))
}

async function generalAdminEmails(db: D1Database): Promise<string[]> {
  const r = await db.prepare(
    "SELECT DISTINCT email FROM profiles WHERE role = 'general_admin' AND email IS NOT NULL AND email != ''",
  ).all<{ email: string }>()
  return r.results.map((u) => u.email)
}

// ---------------------------------------------------------------------------
// The general admin's
// ---------------------------------------------------------------------------

export const clubInvitationsApp = new Hono<Env>()

clubInvitationsApp.use('*', async (c, next) => {
  // A missing viewer is the local hatch (#138), as everywhere.
  const viewer = c.get('user')
  if (viewer && viewer.role !== 'general_admin') return c.json({ error: 'forbidden' }, 403)
  return next()
})

const iso = (ms: number) => new Date(ms).toISOString()

const federationsField = (p: Pick<InviteeRow, 'federations'>): { federations?: string[] } =>
  (p.federations ? { federations: JSON.parse(p.federations) as string[] } : {})

const invitationFromRow = (r: InvitationRow, people: readonly InviteeRow[], now: number): ClubInvitation => ({
  id: r.id, ...invitedClubOf(r),
  // A refusal leaves the rows without an address: there is nobody to show.
  people: people.filter((p) => p.invitation_id === r.id && p.email).map((p) => ({
    email: p.email, firstName: p.first_name, lastName: p.last_name, ...federationsField(p),
    ...(p.emailed_at ? { emailedAt: iso(p.emailed_at) } : {}),
    ...(p.accepted_at ? { acceptedAt: iso(p.accepted_at) } : {}),
  })),
  status: invitationStatus(r.status, r.expires_at, now),
  createdAt: iso(r.created_at), expiresAt: iso(r.expires_at),
  ...(r.opened_at ? { openedAt: iso(r.opened_at) } : {}),
  ...(r.decided_at ? { decidedAt: iso(r.decided_at) } : {}),
  ...(r.declined_email ? { declinedEmail: r.declined_email } : {}),
  ...(r.decline_reason ? { declineReason: r.decline_reason } : {}),
})

const allInvitations = async (db: D1Database) =>
  (await db.prepare('SELECT * FROM club_invitations ORDER BY created_at DESC, club_name').all<InvitationRow>()).results

clubInvitationsApp.get('/', async (c) => {
  const now = Date.now()
  const [rows, people] = await Promise.all([
    allInvitations(c.env.DB),
    c.env.DB.prepare('SELECT * FROM club_invitees ORDER BY invitation_id, position').all<InviteeRow>(),
  ])
  return c.json({ invitations: rows.map((r) => invitationFromRow(r, people.results, now)) })
})

const scopeJson = (federations: string[] | undefined) => (federations ? JSON.stringify(federations) : null)

/** The people of a line, as far as they can be written to. */
const peopleOf = (v: unknown): InvitedPerson[] =>
  reachablePeople((Array.isArray(v) ? v : []).slice(0, MAX_CLUB_ADMINS).map((p: Record<string, unknown> | null) => ({
    email: text(p?.email, 160), firstName: text(p?.firstName, 80), lastName: text(p?.lastName, 80),
    ...(Array.isArray(p?.federations) ? { federations: p.federations.filter((f): f is string => typeof f === 'string') } : {}),
  })))

/**
 * Create a batch, and hand back each link — the only time they exist: the
 * table keeps their digest. One answer per line sent, in order, so a line that
 * cannot be invited says why without costing the others.
 */
clubInvitationsApp.post('/', async (c) => {
  const db = c.env.DB
  const body = await json(c)
  const lines = Array.isArray(body.invitations) ? (body.invitations as Array<Record<string, unknown> | null>) : []
  if (lines.length === 0 || lines.length > MAX_PER_REQUEST) return c.json({ error: 'invalid_params' }, 400)

  const now = Date.now()
  const clubs = await knownClubs(db)
  const earlier = (await allInvitations(db)).map((r) => ({
    ...invitedClubOf(r), status: invitationStatus(r.status, r.expires_at, now),
  }))
  const inserts: D1PreparedStatement[] = []
  const results: Array<{ ok: true; id: string; links: Array<{ email: string; token: string }> } | { ok: false; reason: InvitationRefusal; message: string }> = []

  for (const line of lines) {
    const no = (reason: InvitationRefusal) =>
      results.push({ ok: false, reason, message: INVITATION_REFUSAL_MESSAGES[reason] })
    const d = line ?? {}
    const invited: InvitedClub = {
      clubName: text(d.clubName, 120), ffttNumber: text(d.ffttNumber, 20), agrNumber: text(d.agrNumber, 20),
      agrName: text(d.agrName, 120), organizationId: text(d.organizationId, 40),
      ...(typeof d.clubId === 'string' && clubs.some((k) => k.id === d.clubId) ? { clubId: d.clubId } : {}),
    }
    const people = peopleOf(d.people)
    const invalid = draftRefusal({ ...invited, people })
    if (invalid) { no(invalid); continue }
    const match = findInvitedClub(invited, clubs)
    if (match.kind === 'duplicates') { no('duplicate_clubs'); continue }
    if (match.kind === 'conflict') { no('number_conflict'); continue }
    if (match.kind === 'found') invited.clubId = match.clubId
    const same = earlier.filter((e) => sameInvitedClub(e, invited))
    if (same.some((e) => isOpenInvitation(e.status))) { no('already_invited'); continue }
    if (same.some((e) => e.status === 'declined') && d.override !== true) { no('do_not_contact'); continue }

    const id = `inv-${crypto.randomUUID()}`
    inserts.push(db.prepare(
      `INSERT INTO club_invitations (id, club_id, club_name, fftt_number, agr_number, agr_name,
         organization_id, venue, status, created_at, created_by, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)`,
    ).bind(
      id, invited.clubId ?? null, invited.clubName, invited.ffttNumber, invited.agrNumber,
      invited.agrName, invited.organizationId, JSON.stringify(venueOf(d.venue)),
      now, c.get('user')?.id ?? null, now + INVITATION_TTL_MS,
    ))
    const links: Array<{ email: string; token: string }> = []
    for (const [i, p] of people.entries()) {
      const token = randomToken()
      inserts.push(db.prepare(
        `INSERT INTO club_invitees (id, invitation_id, position, email, first_name, last_name, federations, token_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        `${id}-${i + 1}`, id, i, p.email, p.firstName, p.lastName,
        scopeJson(scopeOverClub(administeredFederations(p, invited), invitedFederations(invited))), await sha256Hex(token),
      ))
      links.push({ email: p.email, token })
    }
    // Two lines for one club in the same file: the second finds the first.
    earlier.push({ ...invited, status: 'sent' })
    results.push({ ok: true, id, links })
  }
  if (inserts.length > 0) await db.batch(inserts)
  return c.json({ results })
})

/**
 * E-mail one person their link, at the address it was made for and no other.
 * The browser hands the link back — the table only has its digest — inside the
 * message the admin has just read, and the message must hold that very link.
 * One person per call: what one mail server refuses costs nobody else theirs.
 */
clubInvitationsApp.post('/:id/send', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const found = await openInvitation(db, b.token)
  if (typeof found === 'string') return refuse(c, found)
  const { row, person } = found
  const message = typeof b.message === 'string' ? b.message.trim() : ''
  if (row.id !== c.req.param('id') || message.length > INVITATION_MESSAGE_MAX
    || !message.includes(invitationUrl('', b.token as string))) {
    return c.json({ error: 'invalid_params', message: 'Le message ne contient pas le lien de cette personne.' }, 400)
  }
  const viewer = c.get('user')
  const replyTo = viewer
    ? (await db.prepare('SELECT email FROM profiles WHERE id = ?').bind(viewer.id).first<{ email: string | null }>())?.email
    : null
  const delivered = await sendEmails(c.env, [invitationEmail(person.email, {
    clubName: clubForInvitee(clubNameFromFederation(row.club_name), federationsField(person)), message, ...(replyTo ? { replyTo } : {}),
  })])
  if (delivered.length === 0) return refuse(c, 'send_failed')
  await db.prepare('UPDATE club_invitees SET emailed_at = ? WHERE id = ?').bind(Date.now(), person.id).run()
  return c.json({ ok: true })
})

/**
 * New links for whoever has not answered, sixty more days, and their counters
 * back to zero. The previous ones stop working: a row holds one digest. Those
 * who accepted keep what they have, and the club stays accepted.
 */
clubInvitationsApp.post('/:id/renew', async (c) => {
  const db = c.env.DB
  const row = await db.prepare('SELECT * FROM club_invitations WHERE id = ?').bind(c.req.param('id')).first<InvitationRow>()
  if (!row) return c.json({ error: 'not_found' }, 404)
  // A refusal is answered by a new invitation, which asks to be confirmed.
  if (row.status === 'declined') return refuse(c, 'declined')
  const people = (await db.prepare(
    'SELECT * FROM club_invitees WHERE invitation_id = ? AND accepted_at IS NULL ORDER BY position',
  ).bind(row.id).all<InviteeRow>()).results
  if (people.length === 0) return refuse(c, 'accepted')
  const links = people.map((p) => ({ id: p.id, email: p.email, token: randomToken() }))
  await db.batch([
    db.prepare(
      `UPDATE club_invitations SET expires_at = ?,
         opened_at = CASE WHEN status = 'accepted' THEN opened_at END,
         decided_at = CASE WHEN status = 'accepted' THEN decided_at END,
         status = CASE WHEN status = 'accepted' THEN status ELSE 'sent' END
       WHERE id = ? AND status != 'declined'`,
    ).bind(Date.now() + INVITATION_TTL_MS, row.id),
    ...(await Promise.all(links.map(async (l) => db.prepare(
      `UPDATE club_invitees SET token_hash = ?, emailed_at = NULL, codes_sent = 0, code_hash = NULL, code_expires_at = NULL, code_attempts = 0
       WHERE id = ? AND accepted_at IS NULL`,
    ).bind(await sha256Hex(l.token), l.id)))),
  ])
  return c.json({ ok: true, links: links.map(({ email, token }) => ({ email, token })) })
})

/** Withdraw what is left of it: a club that accepted stays so, and only its other links close. */
clubInvitationsApp.post('/:id/revoke', async (c) => {
  const now = Date.now()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE club_invitations SET expires_at = MIN(expires_at, ?) WHERE id = ? AND status = \'accepted\'')
      .bind(now, c.req.param('id')),
    c.env.DB.prepare("UPDATE club_invitations SET status = 'revoked', decided_at = ? WHERE id = ? AND status IN ('sent', 'opened')")
      .bind(now, c.req.param('id')),
  ])
  return c.json({ ok: true })
})

/**
 * Forget a revoked or expired one, its names and addresses with it (#907).
 * The condition is in the write: an expired link can be renewed, or a screen
 * be behind, and an open invitation is revoked first. A refusal stays — it is
 * what keeps the club from being invited again.
 */
clubInvitationsApp.delete('/:id', async (c) => {
  const id = c.req.param('id')
  await c.env.DB.prepare(
    `DELETE FROM club_invitations WHERE id = ?
       AND (status = 'revoked' OR (status IN ('sent', 'opened') AND expires_at <= ?))`,
  ).bind(id, Date.now()).run()
  const left = await c.env.DB.prepare('SELECT id FROM club_invitations WHERE id = ?').bind(id).first()
  return left
    ? c.json({ error: 'not_deletable', message: 'Seule une invitation révoquée ou expirée se supprime.' }, 409)
    : c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Whoever holds a link
// ---------------------------------------------------------------------------

export const invitationsApp = new Hono<Env>()

interface Found { row: InvitationRow; person: InviteeRow }

async function findByToken(db: D1Database, token: unknown): Promise<Found | null> {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null
  const person = await db.prepare('SELECT * FROM club_invitees WHERE token_hash = ?').bind(await sha256Hex(token)).first<InviteeRow>()
  const row = person
    ? await db.prepare('SELECT * FROM club_invitations WHERE id = ?').bind(person.invitation_id).first<InvitationRow>()
    : null
  return person && row ? { row, person } : null
}

const statusOf = ({ row, person }: Found) => inviteeStatus(row.status, !!person.accepted_at, row.expires_at, Date.now())

/** The invitation behind a token if that person can still answer it, or why not. */
async function openInvitation(db: D1Database, token: unknown): Promise<Found | InvitationRefusal> {
  const found = await findByToken(db, token)
  if (!found) return 'invalid_token'
  const status = statusOf(found)
  return status === 'sent' || status === 'opened' ? found : status
}

/**
 * The club's members with the federations each runs, once the club has those of
 * the invitation: who ran the whole of it ran what it was, not the federation it
 * is about to gain (#877).
 */
function membersOf(rows: ReadonlyArray<Pick<MemberRow, 'id' | 'role' | 'status' | 'admin_federations'>>, club: Club, invited: InvitedClub): AdminCandidate[] {
  const before = pinnedTo(club, invited)
  return rows.map((m) => {
    const scope = m.admin_federations ? JSON.parse(m.admin_federations) as string[] : before
    return { id: m.id, role: m.role, clubId: club.id, status: m.status, ...(m.role === 'club_admin' && scope ? { adminFederations: scope } : {}) }
  })
}

/** What the club was in, when the invitation adds a federation to it. */
function pinnedTo(club: Club, invited: InvitedClub): string[] | undefined {
  const before = clubFederationIds(club)
  return before.length > 0 && invitedFederations(invited).some((f) => !before.includes(f)) ? before : undefined
}

/** What accepting gives this person: `administers` absent = the whole club. */
function scopeOf({ row, person }: Found, club: Club | undefined, members: AdminCandidate[]) {
  const invited = invitedClubOf(row)
  const theirs = administeredFederations(federationsField(person), invited)
  const clubFederations = [...new Set([...(club ? clubFederationIds(club) : []), ...invitedFederations(invited)])]
  const run = (f: string) => !!club && clubAdminsOf(members, club.id, f).length > 0
  return {
    theirs, clubFederations, administers: scopeOverClub(theirs, clubFederations),
    /** Theirs that nobody runs: the first steps are for those. */
    toSetUp: theirs.filter((f) => !run(f)), alreadyRun: clubFederations.filter(run),
  }
}

/**
 * The page's first question: what is this link, and can it be answered? The
 * address comes masked and no name does: a link can be forwarded.
 */
invitationsApp.post('/open', async (c) => {
  const db = c.env.DB
  const found = await findByToken(db, (await json(c)).token)
  if (!found) return refuse(c, 'invalid_token')
  const { row, person } = found
  const status = statusOf(found)
  if (status === 'sent') {
    await db.prepare("UPDATE club_invitations SET status = 'opened', opened_at = ? WHERE id = ? AND status = 'sent'")
      .bind(Date.now(), row.id).run()
  }
  const invited = invitedClubOf(row)
  const clubs = await knownClubs(db)
  const match = findInvitedClub(invited, clubs)
  const club = match.kind === 'found' ? clubs.find((k) => k.id === match.clubId) : undefined
  const members = club ? membersOf((await db.prepare(
    "SELECT id, role, status, admin_federations FROM users WHERE role = 'club_admin' AND club_id = ?",
  ).bind(club.id).all<MemberRow>()).results, club, invited) : []
  const { administers, toSetUp } = scopeOf(found, club, members)
  return c.json({
    status: status === 'sent' ? 'opened' : status,
    clubName: club?.displayName ?? clubNameFromFederation(row.club_name),
    federations: invitedFederations(invited).map((id) => ({
      id, number: id === FFTT_FEDERATION_ID ? row.fftt_number : row.agr_number,
    })),
    ...(administers ? { administers } : {}),
    hasAdmin: members.length > 0,
    setsUp: toSetUp.length > 0,
    email: maskEmail(person.email),
    ...(match.kind === 'duplicates' ? { blocked: 'duplicate_clubs' } : match.kind === 'conflict' ? { blocked: 'number_conflict' } : {}),
  })
})

/** Send a code to the person the link is for, whoever opened it. */
invitationsApp.post('/code', async (c) => {
  const db = c.env.DB
  const found = await openInvitation(db, (await json(c)).token)
  if (typeof found === 'string') return refuse(c, found)
  const { row, person } = found
  if (person.codes_sent >= MAX_CODES) return refuse(c, 'locked')
  const code = genOtp()
  await db.prepare(
    'UPDATE club_invitees SET code_hash = ?, code_expires_at = ?, code_attempts = 0, codes_sent = codes_sent + 1 WHERE id = ?',
  ).bind(await hashOtp(person.email, code), Date.now() + CODE_TTL_MS, person.id).run()
  try {
    await sendEmail(c.env, invitationCodeEmail(person.email, clubNameFromFederation(row.club_name), code))
  } catch {
    return refuse(c, 'email_failed')
  }
  // Local dev has no mail provider: the code comes back, as at sign-in.
  return c.json(c.env.RESEND_API_KEY ? { ok: true } : { ok: true, devCode: code })
})

/** Whether `code` is the one last sent to this person. */
async function codeProves(db: D1Database, person: InviteeRow, code: string): Promise<boolean> {
  if (!person.code_hash || (person.code_expires_at ?? 0) <= Date.now() || person.code_attempts >= CODE_MAX_ATTEMPTS) return false
  if ((await hashOtp(person.email, code)) === person.code_hash) return true
  await db.prepare('UPDATE club_invitees SET code_attempts = code_attempts + 1 WHERE id = ?').bind(person.id).run()
  return false
}

const personByEmail = (db: D1Database, email: string) =>
  db.prepare('SELECT id, first_name, last_name FROM people WHERE lower(trim(email)) = lower(?)')
    .bind(email).first<{ id: string; first_name: string | null; last_name: string | null }>()

/**
 * The code is right: who they are, so nothing we know is asked again. The name
 * on record for that address wins over the invitation's: it is the one
 * accepting is checked against (`planInvitedPerson`).
 */
invitationsApp.post('/verify', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const found = await openInvitation(db, b.token)
  if (typeof found === 'string') return refuse(c, found)
  const { person } = found
  if (!(await codeProves(db, person, text(b.code, 10)))) return refuse(c, 'invalid_code')
  await db.prepare('UPDATE club_invitees SET code_expires_at = ? WHERE id = ?').bind(Date.now() + PROVED_TTL_MS, person.id).run()
  const held = await personByEmail(db, person.email)
  const known = !!(held?.first_name || held?.last_name)
  return c.json({
    ok: true, known,
    firstName: (known ? held?.first_name : person.first_name) ?? '',
    lastName: (known ? held?.last_name : person.last_name) ?? '',
  })
})

/**
 * The club's licensees, one list per federation it is in, for the page to find
 * theirs among them: our own records, then the AGR's list. The FFTT's is read
 * by the page, since the FFTT blocks Cloudflare (#613). Behind the code: nobody
 * reads a club's members with a link alone.
 */
invitationsApp.post('/licences', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const found = await openInvitation(db, b.token)
  if (typeof found === 'string') return refuse(c, found)
  const { row, person } = found
  if (!(await codeProves(db, person, text(b.code, 10)))) return refuse(c, 'invalid_code')
  const invited = invitedClubOf(row)
  const match = findInvitedClub(invited, await knownClubs(db))
  const own = async (federationId: string) => (match.kind === 'found'
    ? (await db.prepare(
      federationId === FFTT_FEDERATION_ID
        ? "SELECT license_number AS number, first_name, last_name FROM profiles WHERE club_id = ? AND COALESCE(license_number, '') != ''"
        : `SELECT f.number AS number, p.first_name, p.last_name FROM profiles p
             JOIN federation_licences f ON f.user_id = p.id AND f.federation_id = '${AGR_FEDERATION_ID}' WHERE p.club_id = ?`,
    ).bind(match.clubId).all<{ number: string; first_name: string | null; last_name: string | null }>()).results
      .map((r): ListedLicence => ({ number: r.number, firstName: r.first_name ?? '', lastName: r.last_name ?? '' }))
    : [])
  const published = invited.agrNumber ? await agrLicences(row) : []
  const licences: Record<string, ListedLicence[]> = {}
  for (const id of invitedFederations(invited)) {
    licences[id] = mergeLicences(await own(id), id === AGR_FEDERATION_ID ? published ?? [] : [])
  }
  return c.json({ licences, ...(published ? {} : { unread: true }) })
})

/** The AGR's own list of the club's players (#857); null when it does not answer. */
async function agrLicences(row: InvitationRow): Promise<ListedLicence[] | null> {
  const site = agrSiteOf(row.organization_id || agrOrganizationId('', row.agr_number))
  const ref = { page: 'players', club: row.agr_number }
  if (!site || !isAgrDirectoryRef(ref)) return []
  const html = await fetchAgrDirectoryDirect(ref, site)
  if (html === null) return null
  const list = parseAgrPlayersPage(html, { value: row.agr_number, number: row.agr_number, name: row.agr_name || row.club_name })
  return 'error' in list ? [] : list.licences.map((l) => ({ number: l.licence, firstName: l.firstName, lastName: l.lastName }))
}

interface MemberRow {
  id: string
  role: Role
  status: PlayerStatus
  person_id: string | null
  first_name: string | null
  last_name: string | null
  email: string | null
  admin_federations: string | null
}

/**
 * « Je confirme vouloir administrer ce club » — the club, its affiliations, its
 * hall, the person and the invitation itself, in one batch: whatever stops one
 * stops them all, and a second click finds the invitation answered.
 */
invitationsApp.post('/accept', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const found = await openInvitation(db, b.token)
  if (typeof found === 'string') return refuse(c, found)
  const { row, person: invitee } = found
  const email = invitee.email
  const firstName = text(b.firstName, 80)
  const lastName = text(b.lastName, 80)
  const invited = invitedClubOf(row)
  // One licence per federation the club is in; any other is nobody's question.
  const typed = (b.licences ?? {}) as Record<string, unknown>
  const licences = new Map(invitedFederations(invited).map((id) => [id, text(typed[id], 20).toUpperCase()]))
  if (!firstName || !lastName) return refuse(c, 'missing_name')
  if (![...licences.values()].every(isPlausibleLicenceNumber)) return refuse(c, 'invalid_licence')
  if (!(await codeProves(db, invitee, text(b.code, 10)))) return refuse(c, 'invalid_code')

  const clubs = await knownClubs(db)
  const match = findInvitedClub(invited, clubs)
  if (match.kind === 'duplicates') return refuse(c, 'duplicate_clubs')
  if (match.kind === 'conflict') return refuse(c, 'number_conflict')
  const club = match.kind === 'found' ? clubs.find((k) => k.id === match.clubId) : undefined
  const clubId = match.clubId || `club-${row.id}`
  const ffttLicence = licences.get(FFTT_FEDERATION_ID) ?? ''
  const agrLicence = licences.get(AGR_FEDERATION_ID) ?? ''

  // Who is it, and may they?
  const here = club
    ? (await db.prepare('SELECT id, role, status, person_id, first_name, last_name, email, admin_federations FROM profiles WHERE club_id = ?')
      .bind(clubId).all<MemberRow>()).results
    : []
  const person = await personByEmail(db, email)
  const holderIds = club
    ? (await db.prepare(
      `SELECT u.id FROM users u LEFT JOIN federation_licences f ON f.user_id = u.id AND f.federation_id = '${AGR_FEDERATION_ID}'
        WHERE u.club_id = ? AND ((? != '' AND u.license_number = ?) OR (? != '' AND f.number = ?))`,
    ).bind(clubId, ffttLicence, ffttLicence, agrLicence, agrLicence).all<{ id: string }>()).results.map((r) => r.id)
    : []
  const holders = here.filter((m) => holderIds.includes(m.id))
  // Two licences held by two people: one of the numbers is not theirs.
  if (new Set(holders.map((m) => m.person_id)).size > 1) return refuse(c, 'licence_taken')
  const holder = holders[0]
  // An archived double is not the profile to open when a live one is there.
  const mine = person
    ? [...here].sort((x, y) => Number(x.status === 'archived') - Number(y.status === 'archived'))
      .find((m) => m.person_id === person.id)
    : undefined
  const plan = planInvitedPerson({
    firstName, lastName,
    owner: person && {
      personId: person.id, firstName: person.first_name ?? '', lastName: person.last_name ?? '',
      ...(mine ? { here: { userId: mine.id, role: mine.role, status: mine.status } } : {}),
    },
    licenceHolder: holder ? {
      userId: holder.id, role: holder.role, status: holder.status, personId: holder.person_id ?? '',
      firstName: holder.first_name ?? '', lastName: holder.last_name ?? '', email: holder.email ?? '',
    } : null,
  })
  if (plan.kind === 'refused') return refuse(c, plan.reason)
  if (plan.kind === 'new_person') {
    // One correspondent, two addresses published: they answered the other already.
    const answered = (await db.prepare('SELECT user_id FROM club_invitees WHERE invitation_id = ? AND user_id IS NOT NULL')
      .bind(row.id).all<{ user_id: string }>()).results.map((r) => r.user_id)
    const name = personNameKey(firstName, lastName)
    if (here.some((m) => answered.includes(m.id) && isClubAdminOf({ id: m.id, role: m.role, clubId }, clubId)
      && personNameKey(m.first_name ?? '', m.last_name ?? '') === name)) return refuse(c, 'already_yours')
  }

  // Fixed by the link: a request replayed writes the same row or none.
  const userId = plan.kind === 'promote' ? plan.userId : `user-${invitee.id}`
  const members = club ? membersOf(here, club, invited) : []
  const { theirs, clubFederations, administers, toSetUp, alreadyRun } = scopeOf(found, club, members)
  const candidate: AdminCandidate = members.find((m) => m.id === userId) ?? { id: userId, role: 'player', status: 'active' }
  const decision = canAddClubAdmin(members, clubId, candidate, { role: 'general_admin' }, theirs)
  // Already an administrator here: nothing to change, and nothing wrong.
  if (!decision.ok && decision.reason !== 'already_admin') return refuse(c, decision.reason === 'full' ? 'full' : 'archived')

  const now = Date.now()
  // A name nobody chose gives way: printed in capitals, or made from the AGR's
  // for a club the FFTT now names too.
  const fromAgr = club && !club.affiliationNumber && !!invited.ffttNumber && (club.affiliations ?? [])
    .some((a) => a.federationId === AGR_FEDERATION_ID && a.name && clubNameFromFederation(a.name) === club.displayName)
  const clubName = club && !isShouting(club.displayName) && !fromAgr ? club.displayName : clubNameFromFederation(row.club_name)
  const venue = venueOf(JSON.parse(row.venue || '{}'))
  const stmts: D1PreparedStatement[] = [
    // NULL into a NOT NULL column when it can no longer be answered, by anyone
    // or by this person: the batch aborts.
    db.prepare(
      `UPDATE club_invitations SET
         status = CASE WHEN status IN ('sent', 'opened', 'accepted') AND expires_at > ? THEN 'accepted' END,
         decided_at = COALESCE(decided_at, ?), club_id = ?
       WHERE id = ?`,
    ).bind(now, now, clubId, row.id),
    db.prepare(
      `UPDATE club_invitees SET
         code_attempts = CASE WHEN accepted_at IS NULL AND token_hash = ? THEN 0 END,
         accepted_at = ?, user_id = ?, code_hash = NULL
       WHERE id = ?`,
    ).bind(invitee.token_hash, now, userId, invitee.id),
    club
      // Blanks only — and back from the archives, where nobody could enter it.
      ? db.prepare(
        `UPDATE clubs SET display_name = ?, is_archived = 0,
           affiliation_number = CASE WHEN COALESCE(affiliation_number, '') = '' THEN ? ELSE affiliation_number END
         WHERE id = ?`,
      ).bind(clubName, invited.ffttNumber, clubId)
      // Two people of the club accepting at the same moment both create it.
      : db.prepare('INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES (?, ?, ?, 0) ON CONFLICT(id) DO NOTHING')
        .bind(clubId, invited.ffttNumber, clubName),
  ]
  if (invited.agrNumber) {
    // The name the AGR prints is what its next calendar is matched against
    // (#647): known for sure only when it was given, or the club is AGR alone.
    const agrName = invited.agrName || (invited.ffttNumber ? null : invited.clubName)
    stmts.push(db.prepare(
      `INSERT INTO club_federations (club_id, federation_id, affiliation_number, name, organization_id) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(club_id, federation_id) DO UPDATE SET
         affiliation_number = COALESCE(NULLIF(club_federations.affiliation_number, ''), excluded.affiliation_number),
         name = COALESCE(NULLIF(club_federations.name, ''), excluded.name),
         organization_id = COALESCE(NULLIF(club_federations.organization_id, ''), excluded.organization_id)`,
    ).bind(clubId, AGR_FEDERATION_ID, invited.agrNumber, agrName, invited.organizationId || null))
  }
  if (venue.street || venue.postalCode || venue.city) {
    stmts.push(db.prepare(
      `INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default)
       SELECT ?, ?, ?, ?, ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM club_addresses WHERE club_id = ?)`,
    ).bind(`addr-${row.id}`, clubId, venue.label || UNNAMED_HALL, venue.street, venue.postalCode, venue.city, clubId))
  }
  // What somebody already runs is past its first steps, and opens again for
  // nobody: only the federations this person is the first to run do.
  if (toSetUp.length > 0) {
    stmts.push(db.prepare(
      `INSERT INTO club_first_steps (club_id, started_at, done_federations) VALUES (?, ?, ?)
       ON CONFLICT(club_id) DO UPDATE SET
         done_federations = CASE WHEN done_at IS NOT NULL THEN excluded.done_federations ELSE done_federations END,
         done_at = NULL`,
    ).bind(clubId, now, alreadyRun.length > 0 ? JSON.stringify(alreadyRun) : null))
  }
  // Whoever ran the whole club keeps what it was.
  const before = club && pinnedTo(club, invited)
  if (before) stmts.push(pinAdminsTo(db, clubId, before))
  const scope = scopeJson(scopeOverClub(scopeAfterAdding(candidate, theirs), clubFederations))

  const personId = plan.kind === 'new_person' ? `person-${userId}` : plan.personId
  if (plan.kind === 'new_person') {
    stmts.push(db.prepare("INSERT INTO people (id, first_name, last_name, email, phone) VALUES (?, ?, ?, ?, '')")
      .bind(personId, firstName, lastName, email))
  } else {
    if (plan.fillName) {
      stmts.push(db.prepare('UPDATE people SET first_name = ?, last_name = ? WHERE id = ?').bind(firstName, lastName, personId))
    }
    if (plan.kind === 'promote' && plan.giveAddress) {
      stmts.push(db.prepare('UPDATE people SET email = ? WHERE id = ?').bind(email, personId))
    }
  }
  const isPlayer = ffttLicence || agrLicence ? 1 : 0
  if (plan.kind === 'promote') {
    stmts.push(db.prepare(
      `UPDATE users SET role = 'club_admin', admin_federations = ?,
         license_number = CASE WHEN COALESCE(license_number, '') = '' THEN ? ELSE license_number END,
         is_player = CASE WHEN ? = 1 THEN 1 ELSE is_player END
       WHERE id = ?`,
    ).bind(scope, ffttLicence, isPlayer, userId))
  } else {
    // A licence makes them a player, so the import finds them by it (#474).
    stmts.push(db.prepare(
      `INSERT INTO users (id, role, is_player, license_number, status, club_id, person_id, admin_federations)
       VALUES (?, 'club_admin', ?, ?, 'active', ?, ?, ?)`,
    ).bind(userId, isPlayer, ffttLicence, clubId, personId, scope))
  }
  if (agrLicence) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO federation_licences (user_id, federation_id, number) VALUES (?, ?, ?)')
      .bind(userId, AGR_FEDERATION_ID, agrLicence))
  }

  try {
    await db.batch(stmts)
  } catch (e) {
    const after = await openInvitation(db, b.token)
    if (typeof after === 'string') return refuse(c, after)
    throw e
  }

  const origin = new URL(c.req.url).origin
  const titles = firstStepTitles(theirs)
  const forClub = clubForInvitee(clubName, { federations: administers })
  const admins = await generalAdminEmails(db)
  await sendEmails(c.env, [
    welcomeEmail(email, { firstName, clubName: forClub, origin, steps: firstStepOrder(theirs).map((id) => titles[id].title) }),
    ...admins.map((to) => invitationAcceptedEmail(to, {
      name: `${firstName} ${lastName}`, email, clubName: forClub, clubUrl: `${origin}/clubs/${encodeURIComponent(clubId)}`,
    })),
  ])
  return signInAs(c, userId)
})

/**
 * « Ne plus me contacter ». No code: a refusal opens nothing. The club, the
 * date, the reason and the address that answered stay, so nobody writes to them
 * again; the names and the other addresses do not. Where the club has accepted
 * by somebody else, only this person goes.
 */
invitationsApp.post('/decline', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const found = await findByToken(db, b.token)
  if (!found) return refuse(c, 'invalid_token')
  const { row, person } = found
  if (row.status === 'declined') return c.json({ ok: true })
  // Past its date a no is still a no; accepted or withdrawn, it has no object.
  if (person.accepted_at) return refuse(c, 'accepted')
  if (row.status === 'revoked') return refuse(c, 'revoked')
  if (row.status === 'accepted') {
    await db.prepare('DELETE FROM club_invitees WHERE id = ? AND accepted_at IS NULL').bind(person.id).run()
    return c.json({ ok: true })
  }
  const reason = text(b.reason, DECLINE_REASON_MAX)
  await db.batch([
    db.prepare(
      `UPDATE club_invitations SET status = 'declined', decided_at = ?, declined_email = ?, decline_reason = ?
       WHERE id = ? AND status IN ('sent', 'opened')`,
    ).bind(Date.now(), person.email, reason || null, row.id),
    db.prepare(
      `UPDATE club_invitees SET email = '', first_name = '', last_name = '', code_hash = NULL
       WHERE invitation_id = ? AND (SELECT status FROM club_invitations WHERE id = ?) = 'declined'`,
    ).bind(row.id, row.id),
  ])
  const listUrl = `${new URL(c.req.url).origin}/demandes`
  await sendEmails(c.env, (await generalAdminEmails(db)).map((to) =>
    invitationDeclinedEmail(to, { clubName: clubNameFromFederation(row.club_name), email: person.email, reason, listUrl })))
  return c.json({ ok: true })
})
