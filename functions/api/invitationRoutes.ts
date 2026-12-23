import { Hono } from 'hono'
import type { Context } from 'hono'
import { genOtp, hashOtp, randomToken, sha256Hex, signInAs, type Env } from './auth'
import { sendEmail, sendEmails } from './email'
import {
  invitationAcceptedEmail, invitationCodeEmail, invitationDeclinedEmail, invitationEmail, welcomeEmail,
} from './invitationEmails'
import { UNNAMED_HALL } from '../../src/lib/address'
import { canAddClubAdmin } from '../../src/lib/clubAdmins'
import { isPlausibleEmail, isPlausibleLicenceNumber } from '../../src/lib/clubAdminRequests'
import {
  DECLINE_REASON_MAX, draftRefusal, findInvitedClub, INVITATION_REFUSAL_MESSAGES, INVITATION_TTL_MS,
  invitationStatus, invitationUrl, invitedFederations, invitedLicenceFederation, isOpenInvitation, parseEmails,
  planInvitedPerson, sameInvitedClub,
  type ClubInvitation, type InvitationRefusal, type InvitationStoredStatus, type InvitationVenue, type InvitedClub,
} from '../../src/lib/clubInvitations'
import { AGR_FEDERATION_ID, FFTT_FEDERATION_ID } from '../../src/lib/federations'
import { clubNameFromFederation, isShouting } from '../../src/lib/ffttNames'
import { firstStepOrder, firstStepTitles } from '../../src/lib/firstSteps'
import { INVITATION_MESSAGE_MAX } from '../../src/lib/invitationMessage'
import type { Club, PlayerStatus, Role } from '../../src/types'

/**
 * Inviting a club by a link (#852).
 *
 * Two doors. `/club-invitations` is the general admin's: create, list, send,
 * renew, revoke. `/invitations` is whoever holds a link: no session, the token in the
 * body, and nothing reachable but that one invitation. The rules both share —
 * which club it is, who the person is — are src/lib/clubInvitations.ts.
 */

const CODE_TTL_MS = 10 * 60 * 1000
/** Once the code is right, the time to type a name. */
const PROVED_TTL_MS = 30 * 60 * 1000
const CODE_MAX_ATTEMPTS = 5
const MAX_CODES = 10
const MAX_WRONG_ADDRESSES = 10
const MAX_PER_REQUEST = 200

interface InvitationRow {
  id: string
  token_hash: string
  club_id: string | null
  club_name: string
  fftt_number: string
  agr_number: string
  agr_name: string
  organization_id: string
  emails: string
  venue: string
  status: InvitationStoredStatus
  created_at: number
  expires_at: number
  emailed_at: number | null
  opened_at: number | null
  decided_at: number | null
  declined_email: string | null
  decline_reason: string | null
  address_attempts: number
  codes_sent: number
  code_hash: string | null
  code_expires_at: number | null
  code_attempts: number
}

const REFUSAL_STATUS: Partial<Record<InvitationRefusal, 400 | 401 | 403 | 404 | 410 | 429 | 502>> = {
  invalid_token: 404, expired: 410, revoked: 410, not_invited: 403, invalid_code: 401,
  locked: 429, email_failed: 502, send_failed: 502, missing_name: 400, invalid_licence: 400,
}
const refuse = (c: Context<Env>, reason: InvitationRefusal) =>
  c.json({ error: reason, message: INVITATION_REFUSAL_MESSAGES[reason] }, REFUSAL_STATUS[reason] ?? 409)

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const json = async (c: Context<Env>) =>
  ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>

function emailsOf(row: InvitationRow): string[] {
  try {
    const v: unknown = JSON.parse(row.emails)
    return Array.isArray(v) ? v.filter((e): e is string => typeof e === 'string') : []
  } catch {
    return []
  }
}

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

const invitationFromRow = (r: InvitationRow, now: number): ClubInvitation => ({
  id: r.id, ...invitedClubOf(r), emails: emailsOf(r),
  status: invitationStatus(r.status, r.expires_at, now),
  createdAt: iso(r.created_at), expiresAt: iso(r.expires_at),
  ...(r.emailed_at ? { emailedAt: iso(r.emailed_at) } : {}),
  ...(r.opened_at ? { openedAt: iso(r.opened_at) } : {}),
  ...(r.decided_at ? { decidedAt: iso(r.decided_at) } : {}),
  ...(r.declined_email ? { declinedEmail: r.declined_email } : {}),
  ...(r.decline_reason ? { declineReason: r.decline_reason } : {}),
})

const allInvitations = async (db: D1Database) =>
  (await db.prepare('SELECT * FROM club_invitations ORDER BY created_at DESC, club_name').all<InvitationRow>()).results

clubInvitationsApp.get('/', async (c) => {
  const now = Date.now()
  return c.json({ invitations: (await allInvitations(c.env.DB)).map((r) => invitationFromRow(r, now)) })
})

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
  const results: Array<{ ok: true; id: string; token: string } | { ok: false; reason: InvitationRefusal; message: string }> = []

  for (const line of lines) {
    const no = (reason: InvitationRefusal) =>
      results.push({ ok: false, reason, message: INVITATION_REFUSAL_MESSAGES[reason] })
    const d = line ?? {}
    const invited: InvitedClub = {
      clubName: text(d.clubName, 120), ffttNumber: text(d.ffttNumber, 20), agrNumber: text(d.agrNumber, 20),
      agrName: text(d.agrName, 120), organizationId: text(d.organizationId, 40),
      ...(typeof d.clubId === 'string' && clubs.some((k) => k.id === d.clubId) ? { clubId: d.clubId } : {}),
    }
    const emails = parseEmails(Array.isArray(d.emails) ? d.emails.join(' ') : '').slice(0, 10)
    const invalid = draftRefusal({ ...invited, emails })
    if (invalid) { no(invalid); continue }
    const match = findInvitedClub(invited, clubs)
    if (match.kind === 'duplicates') { no('duplicate_clubs'); continue }
    if (match.kind === 'conflict') { no('number_conflict'); continue }
    if (match.kind === 'found') invited.clubId = match.clubId
    const same = earlier.filter((e) => sameInvitedClub(e, invited))
    if (same.some((e) => isOpenInvitation(e.status))) { no('already_invited'); continue }
    if (same.some((e) => e.status === 'declined') && d.override !== true) { no('do_not_contact'); continue }

    const id = `inv-${crypto.randomUUID()}`
    const token = randomToken()
    inserts.push(db.prepare(
      `INSERT INTO club_invitations (id, token_hash, club_id, club_name, fftt_number, agr_number, agr_name,
         organization_id, emails, venue, status, created_at, created_by, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)`,
    ).bind(
      id, await sha256Hex(token), invited.clubId ?? null, invited.clubName, invited.ffttNumber, invited.agrNumber,
      invited.agrName, invited.organizationId, JSON.stringify(emails), JSON.stringify(venueOf(d.venue)),
      now, c.get('user')?.id ?? null, now + INVITATION_TTL_MS,
    ))
    // Two lines for one club in the same file: the second finds the first.
    earlier.push({ ...invited, status: 'sent' })
    results.push({ ok: true, id, token })
  }
  if (inserts.length > 0) await db.batch(inserts)
  return c.json({ results })
})

/**
 * E-mail an invitation to the addresses it names, and to no other. The browser
 * hands the link back — the table only has its digest — inside the message the
 * admin has just read, and the message must hold that very link. One club per
 * call: what one mail server refuses costs no other club its invitation.
 */
clubInvitationsApp.post('/:id/send', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const row = await openInvitation(db, b.token)
  if (typeof row === 'string') return refuse(c, row)
  const message = typeof b.message === 'string' ? b.message.trim() : ''
  if (row.id !== c.req.param('id') || message.length > INVITATION_MESSAGE_MAX
    || !message.includes(invitationUrl('', b.token as string))) {
    return c.json({ error: 'invalid_params', message: 'Le message ne contient pas le lien du club.' }, 400)
  }
  const viewer = c.get('user')
  const replyTo = viewer
    ? (await db.prepare('SELECT email FROM profiles WHERE id = ?').bind(viewer.id).first<{ email: string | null }>())?.email
    : null
  const emails = emailsOf(row)
  const delivered = await sendEmails(c.env, emails.map((to) => invitationEmail(to, {
    clubName: clubNameFromFederation(row.club_name), message, ...(replyTo ? { replyTo } : {}),
  })))
  if (delivered.length === 0) return refuse(c, 'send_failed')
  await db.prepare('UPDATE club_invitations SET emailed_at = ? WHERE id = ?').bind(Date.now(), row.id).run()
  return c.json({ ok: true, sent: delivered.length, failed: emails.length - delivered.length })
})

/**
 * A new link for the same invitation, sixty more days, and its counters back
 * to zero. The previous link stops working: the table holds one digest.
 */
clubInvitationsApp.post('/:id/renew', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM club_invitations WHERE id = ?').bind(c.req.param('id')).first<InvitationRow>()
  if (!row) return c.json({ error: 'not_found' }, 404)
  // A refusal is answered by a new invitation, which asks to be confirmed.
  if (row.status === 'accepted' || row.status === 'declined') return refuse(c, row.status)
  const token = randomToken()
  const now = Date.now()
  await c.env.DB.prepare(
    `UPDATE club_invitations SET token_hash = ?, status = 'sent', expires_at = ?, opened_at = NULL, decided_at = NULL, emailed_at = NULL,
       address_attempts = 0, codes_sent = 0, code_hash = NULL, code_expires_at = NULL, code_attempts = 0
     WHERE id = ? AND status NOT IN ('accepted', 'declined')`,
  ).bind(await sha256Hex(token), now + INVITATION_TTL_MS, row.id).run()
  return c.json({ ok: true, token })
})

clubInvitationsApp.post('/:id/revoke', async (c) => {
  await c.env.DB.prepare(
    "UPDATE club_invitations SET status = 'revoked', decided_at = ?, code_hash = NULL WHERE id = ? AND status IN ('sent', 'opened')",
  ).bind(Date.now(), c.req.param('id')).run()
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Whoever holds a link
// ---------------------------------------------------------------------------

export const invitationsApp = new Hono<Env>()

async function rowByToken(db: D1Database, token: unknown): Promise<InvitationRow | null> {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null
  return db.prepare('SELECT * FROM club_invitations WHERE token_hash = ?').bind(await sha256Hex(token)).first<InvitationRow>()
}

/** The invitation behind a token if it can still be answered, or why not. */
async function openInvitation(db: D1Database, token: unknown): Promise<InvitationRow | InvitationRefusal> {
  const row = await rowByToken(db, token)
  if (!row) return 'invalid_token'
  const status = invitationStatus(row.status, row.expires_at, Date.now())
  return status === 'sent' || status === 'opened' ? row : status
}

/** The page's first question: what is this link, and can it be answered? */
invitationsApp.post('/open', async (c) => {
  const db = c.env.DB
  const row = await rowByToken(db, (await json(c)).token)
  if (!row) return refuse(c, 'invalid_token')
  const status = invitationStatus(row.status, row.expires_at, Date.now())
  if (status === 'sent') {
    await db.prepare("UPDATE club_invitations SET status = 'opened', opened_at = ? WHERE id = ? AND status = 'sent'")
      .bind(Date.now(), row.id).run()
  }
  const invited = invitedClubOf(row)
  const clubs = await knownClubs(db)
  const match = findInvitedClub(invited, clubs)
  const club = match.kind === 'found' ? clubs.find((k) => k.id === match.clubId) : undefined
  const admin = club
    ? await db.prepare("SELECT 1 AS ok FROM users WHERE role = 'club_admin' AND club_id = ? LIMIT 1").bind(club.id).first()
    : null
  return c.json({
    status: status === 'sent' ? 'opened' : status,
    clubName: club?.displayName ?? clubNameFromFederation(row.club_name),
    federations: invitedFederations(invited).map((id) => ({
      id, number: id === FFTT_FEDERATION_ID ? row.fftt_number : row.agr_number,
    })),
    hasAdmin: !!admin,
    ...(match.kind === 'duplicates' ? { blocked: 'duplicate_clubs' } : match.kind === 'conflict' ? { blocked: 'number_conflict' } : {}),
  })
})

const isInvited = (row: InvitationRow, email: string) =>
  emailsOf(row).some((e) => e.trim().toLowerCase() === email.toLowerCase())

/** Send a code to an invited address, and to no other. */
invitationsApp.post('/code', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const row = await openInvitation(db, b.token)
  if (typeof row === 'string') return refuse(c, row)
  if (row.address_attempts >= MAX_WRONG_ADDRESSES || row.codes_sent >= MAX_CODES) return refuse(c, 'locked')
  const email = text(b.email, 160)
  if (!isInvited(row, email)) {
    await db.prepare('UPDATE club_invitations SET address_attempts = address_attempts + 1 WHERE id = ?').bind(row.id).run()
    return refuse(c, 'not_invited')
  }
  const code = genOtp()
  await db.prepare(
    'UPDATE club_invitations SET code_hash = ?, code_expires_at = ?, code_attempts = 0, codes_sent = codes_sent + 1 WHERE id = ?',
  ).bind(await hashOtp(email, code), Date.now() + CODE_TTL_MS, row.id).run()
  try {
    await sendEmail(c.env, invitationCodeEmail(email, clubNameFromFederation(row.club_name), code))
  } catch {
    return refuse(c, 'email_failed')
  }
  // Local dev has no mail provider: the code comes back, as at sign-in.
  return c.json(c.env.RESEND_API_KEY ? { ok: true } : { ok: true, devCode: code })
})

/** Whether `code` is the one last sent to `email` for this invitation. */
async function codeProves(db: D1Database, row: InvitationRow, email: string, code: string): Promise<boolean> {
  if (!row.code_hash || (row.code_expires_at ?? 0) <= Date.now() || row.code_attempts >= CODE_MAX_ATTEMPTS) return false
  // `hashOtp` binds the code to the address it went to.
  if (isInvited(row, email) && (await hashOtp(email, code)) === row.code_hash) return true
  await db.prepare('UPDATE club_invitations SET code_attempts = code_attempts + 1 WHERE id = ?').bind(row.id).run()
  return false
}

const personByEmail = (db: D1Database, email: string) =>
  db.prepare('SELECT id, first_name, last_name FROM people WHERE lower(trim(email)) = lower(?)')
    .bind(email).first<{ id: string; first_name: string | null; last_name: string | null }>()

/** The code is right: who the address already is, so the name comes filled in. */
invitationsApp.post('/verify', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const row = await openInvitation(db, b.token)
  if (typeof row === 'string') return refuse(c, row)
  const email = text(b.email, 160)
  if (!(await codeProves(db, row, email, text(b.code, 10)))) return refuse(c, 'invalid_code')
  await db.prepare('UPDATE club_invitations SET code_expires_at = ? WHERE id = ?').bind(Date.now() + PROVED_TTL_MS, row.id).run()
  const person = await personByEmail(db, email)
  return c.json({ ok: true, firstName: person?.first_name ?? '', lastName: person?.last_name ?? '' })
})

interface MemberRow {
  id: string
  role: Role
  status: PlayerStatus
  person_id: string | null
  first_name: string | null
  last_name: string | null
  email: string | null
}

/**
 * « Je confirme vouloir administrer ce club » — the club, its affiliations, its
 * hall, the person and the invitation itself, in one batch: whatever stops one
 * stops them all, and a second click finds the invitation answered.
 */
invitationsApp.post('/accept', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const row = await openInvitation(db, b.token)
  if (typeof row === 'string') return refuse(c, row)
  const email = text(b.email, 160)
  const firstName = text(b.firstName, 80)
  const lastName = text(b.lastName, 80)
  const licence = text(b.licence, 20)
  if (!firstName || !lastName) return refuse(c, 'missing_name')
  if (!isPlausibleLicenceNumber(licence)) return refuse(c, 'invalid_licence')
  if (!(await codeProves(db, row, email, text(b.code, 10)))) return refuse(c, 'invalid_code')

  const invited = invitedClubOf(row)
  const clubs = await knownClubs(db)
  const match = findInvitedClub(invited, clubs)
  if (match.kind === 'duplicates') return refuse(c, 'duplicate_clubs')
  if (match.kind === 'conflict') return refuse(c, 'number_conflict')
  const club = match.kind === 'found' ? clubs.find((k) => k.id === match.clubId) : undefined
  const clubId = match.clubId || `club-${row.id}`
  const licenceFederation = invitedLicenceFederation(invited)

  // Who is it, and may they?
  const here = club
    ? (await db.prepare('SELECT id, role, status, person_id, first_name, last_name, email FROM profiles WHERE club_id = ?')
      .bind(clubId).all<MemberRow>()).results
    : []
  const person = await personByEmail(db, email)
  const holderId = licence && club
    ? (await db.prepare(
      licenceFederation === FFTT_FEDERATION_ID
        ? 'SELECT id FROM users WHERE club_id = ? AND license_number = ? LIMIT 1'
        : `SELECT u.id FROM users u JOIN federation_licences f ON f.user_id = u.id AND f.federation_id = '${AGR_FEDERATION_ID}'
             WHERE u.club_id = ? AND f.number = ? LIMIT 1`,
    ).bind(clubId, licence).first<{ id: string }>())?.id
    : undefined
  const holder = here.find((m) => m.id === holderId)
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

  // Fixed by the invitation: a request replayed writes the same row or none.
  const userId = plan.kind === 'promote' ? plan.userId : `user-${row.id}`
  const members = here.map((m) => ({ id: m.id, role: m.role, clubId, status: m.status }))
  const decision = canAddClubAdmin(
    members, clubId, members.find((m) => m.id === userId) ?? { id: userId, role: 'player', status: 'active' },
    { role: 'general_admin' },
  )
  // Already an administrator here: nothing to change, and nothing wrong.
  if (!decision.ok && decision.reason !== 'already_admin') return refuse(c, decision.reason === 'full' ? 'full' : 'archived')

  const now = Date.now()
  const clubName = club && !isShouting(club.displayName) ? club.displayName : clubNameFromFederation(row.club_name)
  const venue = venueOf(JSON.parse(row.venue || '{}'))
  const stmts: D1PreparedStatement[] = [
    // NULL into a NOT NULL column when it is no longer open: the batch aborts.
    db.prepare(
      `UPDATE club_invitations SET
         status = CASE WHEN status IN ('sent', 'opened') AND token_hash = ? THEN 'accepted' END,
         decided_at = ?, club_id = ?, accepted_user_id = ?, code_hash = NULL
       WHERE id = ?`,
    ).bind(row.token_hash, now, clubId, userId, row.id),
    club
      // Blanks only — and back from the archives, where nobody could enter it.
      ? db.prepare(
        `UPDATE clubs SET display_name = ?, is_archived = 0,
           affiliation_number = CASE WHEN COALESCE(affiliation_number, '') = '' THEN ? ELSE affiliation_number END
         WHERE id = ?`,
      ).bind(clubName, invited.ffttNumber, clubId)
      : db.prepare('INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES (?, ?, ?, 0)')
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
  // A club somebody already runs is past its first steps.
  if (!here.some((m) => m.role === 'club_admin')) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO club_first_steps (club_id, started_at) VALUES (?, ?)').bind(clubId, now))
  }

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
  const ffttLicence = licenceFederation === FFTT_FEDERATION_ID ? licence : ''
  if (plan.kind === 'promote') {
    stmts.push(db.prepare(
      `UPDATE users SET role = 'club_admin',
         license_number = CASE WHEN COALESCE(license_number, '') = '' THEN ? ELSE license_number END,
         is_player = CASE WHEN ? != '' THEN 1 ELSE is_player END
       WHERE id = ?`,
    ).bind(ffttLicence, licence, userId))
  } else {
    // A licence makes them a player, so the import finds them by it (#474).
    stmts.push(db.prepare(
      `INSERT INTO users (id, role, is_player, license_number, status, club_id, person_id)
       VALUES (?, 'club_admin', ?, ?, 'active', ?, ?)`,
    ).bind(userId, licence ? 1 : 0, ffttLicence, clubId, personId))
  }
  if (licence && !ffttLicence) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO federation_licences (user_id, federation_id, number) VALUES (?, ?, ?)')
      .bind(userId, licenceFederation, licence))
  }

  try {
    await db.batch(stmts)
  } catch (e) {
    const after = await openInvitation(db, b.token)
    if (typeof after === 'string') return refuse(c, after)
    throw e
  }

  const origin = new URL(c.req.url).origin
  const federationIds = invitedFederations(invited)
  const titles = firstStepTitles(federationIds)
  const admins = await generalAdminEmails(db)
  await sendEmails(c.env, [
    welcomeEmail(email, { firstName, clubName, origin, steps: firstStepOrder(federationIds).map((id) => titles[id].title) }),
    ...admins.map((to) => invitationAcceptedEmail(to, {
      name: `${firstName} ${lastName}`, email, clubName, clubUrl: `${origin}/clubs/${encodeURIComponent(clubId)}`,
    })),
  ])
  return signInAs(c, userId)
})

/**
 * « Ne plus me contacter ». No code: a refusal opens nothing. The club, the
 * date and the reason stay; the addresses it was sent to do not.
 */
invitationsApp.post('/decline', async (c) => {
  const db = c.env.DB
  const b = await json(c)
  const row = await rowByToken(db, b.token)
  if (!row) return refuse(c, 'invalid_token')
  if (row.status === 'declined') return c.json({ ok: true })
  // Past its date a no is still a no; accepted or withdrawn, it has no object.
  if (row.status === 'accepted' || row.status === 'revoked') return refuse(c, row.status)
  const typed = text(b.email, 160)
  const email = isPlausibleEmail(typed) ? typed : ''
  const reason = text(b.reason, DECLINE_REASON_MAX)
  await db.prepare(
    `UPDATE club_invitations SET status = 'declined', decided_at = ?, declined_email = ?, decline_reason = ?,
       emails = '[]', code_hash = NULL
     WHERE id = ? AND status IN ('sent', 'opened')`,
  ).bind(Date.now(), email || null, reason || null, row.id).run()
  const listUrl = `${new URL(c.req.url).origin}/demandes`
  await sendEmails(c.env, (await generalAdminEmails(db)).map((to) =>
    invitationDeclinedEmail(to, { clubName: clubNameFromFederation(row.club_name), email, reason, listUrl })))
  return c.json({ ok: true })
})
