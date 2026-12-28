// Inviting a club by a link (#852).
//
// Shared domain logic — imported by the web app (@/lib/clubInvitations) and the
// API. Keep this module free of any browser/RN/Node deps.
//
// A club asked in from outside goes through /rejoindre (#474): its FFTT number,
// its correspondent, then the general admin. An invitation is the other way
// round — the general admin writes to the address a federation publishes — so
// the trust is given before the message leaves. What is left to prove is that
// whoever opens the link holds that address, which is what the code is for.
//
// An invitation is for one club and one person or more (invitedPeople.ts), each
// with a link of their own: the link says who it is for, and each of them
// becomes an administrator of the club.
import type { Club, ClubAffiliation } from '../types'
import { isValidAffiliationNumber } from './clubAdminRequests'
import { matchFederationClub } from './federationClubMatch'
import { AGR_FEDERATION_ID, clubAffiliations, clubIdForAffiliation, FFTT_FEDERATION_ID } from './federations'
import { parseEmails, peopleFor, splitPersonName, type InvitedPerson } from './invitedPeople'
import { personNameKey } from './namesakes'

/** Two months: a club committee meets once in that time. */
export const INVITATION_TTL_DAYS = 60
export const INVITATION_TTL_MS = INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000

/** What the table holds. « Expirée » is not stored: the date says it. */
export type InvitationStoredStatus = 'sent' | 'opened' | 'accepted' | 'declined' | 'revoked'
export type InvitationStatus = InvitationStoredStatus | 'expired'

export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  // Whether it was sent is not in the status: it may leave from our own mailbox.
  sent: 'Pas encore ouverte',
  opened: 'Ouverte',
  accepted: 'Acceptée',
  declined: 'Refusée',
  expired: 'Expirée',
  revoked: 'Révoquée',
}

/** Still usable: neither answered, nor withdrawn, nor past its date. */
export const isOpenInvitation = (status: InvitationStatus) => status === 'sent' || status === 'opened'

export function invitationStatus(stored: InvitationStoredStatus, expiresAt: number, now: number): InvitationStatus {
  return (stored === 'sent' || stored === 'opened') && expiresAt <= now ? 'expired' : stored
}

/**
 * Where one person's link stands. The club may have been accepted by somebody
 * else: theirs still opens, until they answer it or its date passes.
 */
export function inviteeStatus(
  stored: InvitationStoredStatus, accepted: boolean, expiresAt: number, now: number,
): InvitationStatus {
  if (accepted) return 'accepted'
  return invitationStatus(stored === 'accepted' ? 'opened' : stored, expiresAt, now)
}

/** Whether somebody can still answer it: what « Refaire le lien » is offered on. */
export const awaitsSomeone = (i: Pick<ClubInvitation, 'status' | 'expiresAt' | 'people'>, now: number) =>
  isOpenInvitation(i.status)
  || (i.status === 'accepted' && Date.parse(i.expiresAt) > now && i.people.some((p) => !p.acceptedAt))

export interface InvitationVenue {
  label: string
  street: string
  postalCode: string
  city: string
}

/** The club an invitation names, as both federations know it. */
export interface InvitedClub {
  /** As the federation's directory prints it. */
  clubName: string
  ffttNumber: string
  agrNumber: string
  /** The AGR's own spelling, when it is not `clubName`. */
  agrName: string
  /** The AGR organisation (#692): `agr-68`, `agr-67`. */
  organizationId: string
  /** The one the admin recognised in review; the numbers find it otherwise. */
  clubId?: string
}

/** One person of an invitation, and where they stand. */
export interface Invitee extends InvitedPerson {
  /** When the app e-mailed them their link, if it did. */
  emailedAt?: string
  acceptedAt?: string
}

/** One invitation, as the general admin's list shows it — never its links. */
export interface ClubInvitation extends InvitedClub {
  id: string
  people: Invitee[]
  /** « Acceptée » once one of them has: the club is in. */
  status: InvitationStatus
  createdAt: string
  expiresAt: string
  openedAt?: string
  decidedAt?: string
  /** Who refused, and why. */
  declinedEmail?: string
  declineReason?: string
}

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

export type InvitationRefusal =
  // Creating one
  | 'missing_name' | 'missing_number' | 'invalid_number' | 'missing_email'
  | 'duplicate_clubs' | 'number_conflict' | 'already_invited' | 'do_not_contact'
  // Answering one
  | 'locked' | 'invalid_code' | 'email_failed' | 'send_failed' | 'invalid_licence'
  | 'address_taken' | 'licence_taken' | 'archived' | 'general_admin' | 'full' | 'already_yours'
  | 'invalid_token' | 'expired' | 'revoked' | 'accepted' | 'declined'

export const INVITATION_REFUSAL_MESSAGES: Record<InvitationRefusal, string> = {
  missing_name: 'Le nom manque.',
  missing_number: 'Aucun numéro FFTT ni AGR : le club ne pourrait pas être retrouvé.',
  invalid_number: 'Un numéro n’est pas valide (8 chiffres à la FFTT, des chiffres seulement à l’AGR).',
  missing_email: 'Aucune adresse e-mail valide.',
  duplicate_clubs: 'Deux fiches existent pour ce club : elles doivent d’abord être fusionnées.',
  number_conflict: 'La fiche trouvée porte un autre numéro FFTT.',
  already_invited: 'Une invitation est déjà en cours pour ce club.',
  do_not_contact: 'Ce club a demandé à ne plus être contacté.',
  locked: 'Trop de tentatives : ce lien est bloqué. Demandez-nous un nouveau lien.',
  invalid_code: 'Ce code n’est pas valable. Vérifiez-le, ou demandez-en un nouveau.',
  email_failed: 'Le code n’a pas pu être envoyé. Réessayez dans un instant.',
  send_failed: 'L’invitation n’a pas pu être envoyée. Réessayez dans un instant.',
  invalid_licence: 'Le numéro de licence ne semble pas valide. Vérifiez-le, ou laissez-le vide.',
  address_taken: 'Cette adresse est déjà celle d’une autre personne sur Club Ping. Confirmez sous le nom de cette personne, ou contactez-nous.',
  licence_taken: 'Cette licence est déjà enregistrée dans ce club, sous un autre nom ou une autre adresse. Laissez-la vide, ou contactez-nous.',
  archived: 'Votre fiche dans ce club est archivée. Contactez-nous pour la réactiver.',
  general_admin: 'Vous êtes administrateur général : vous administrez déjà ce club.',
  full: 'Ce club a déjà le nombre maximum d’administrateurs. L’un d’eux peut vous laisser sa place.',
  already_yours: 'Vous administrez déjà ce club avec votre autre adresse. Connectez-vous avec celle-ci.',
  invalid_token: 'Ce lien n’est pas valable. Vérifiez qu’il est entier.',
  expired: 'Cette invitation a expiré.',
  revoked: 'Cette invitation n’est plus valable.',
  accepted: 'Cette invitation a déjà été acceptée.',
  declined: 'Cette invitation a été refusée : vous ne serez plus contacté.',
}

// ---------------------------------------------------------------------------
// Which club is it?
// ---------------------------------------------------------------------------

type KnownClub = Pick<Club, 'id' | 'displayName' | 'affiliationNumber' | 'affiliations' | 'isArchived'>

export type InvitedClubMatch =
  | { kind: 'found'; clubId: string }
  /** `clubId`: the id the imports will look for it under. */
  | { kind: 'create'; clubId: string }
  /** Two records for one club (#730): merged by hand first, never here. */
  | { kind: 'duplicates'; clubIds: string[] }
  /** The record found holds another FFTT number: it may be another club. */
  | { kind: 'conflict'; clubId: string }

const agrOf = (c: KnownClub): ClubAffiliation | undefined =>
  clubAffiliations(c).find((a) => a.federationId === AGR_FEDERATION_ID)

/**
 * The club an invitation means. By its two numbers, by the ids they give, and
 * by the AGR name of a club a calendar import created without a number (#647)
 * — the exact name the federation prints, which is how the import itself finds
 * it again. Anything looser is `possibleClub`'s, a question for the admin.
 */
export function findInvitedClub(invited: InvitedClub, clubs: readonly KnownClub[]): InvitedClubMatch {
  const fftt = invited.ffttNumber.trim()
  const agr = invited.agrNumber.trim()
  const ids = new Set(
    [invited.clubId, clubIdForAffiliation(FFTT_FEDERATION_ID, fftt), clubIdForAffiliation(AGR_FEDERATION_ID, agr)]
      .filter((id): id is string => !!id),
  )
  const names = new Set([invited.agrName, invited.clubName].map(nameKey).filter(Boolean))
  const found = clubs.filter((c) => {
    if (ids.has(c.id) || (fftt && c.affiliationNumber === fftt)) return true
    const own = agr ? agrOf(c) : undefined
    if (!own) return false
    if (own.affiliationNumber) return own.affiliationNumber === agr
    const elsewhere = own.organizationId && invited.organizationId && own.organizationId !== invited.organizationId
    return !elsewhere && names.has(nameKey(own.name || c.displayName))
  })
  if (found.length > 1) return { kind: 'duplicates', clubIds: found.map((c) => c.id) }
  if (found.length === 1) {
    const [club] = found
    return fftt && club.affiliationNumber && club.affiliationNumber !== fftt
      ? { kind: 'conflict', clubId: club.id }
      : { kind: 'found', clubId: club.id }
  }
  return {
    kind: 'create',
    clubId: clubIdForAffiliation(FFTT_FEDERATION_ID, fftt) ?? clubIdForAffiliation(AGR_FEDERATION_ID, agr) ?? '',
  }
}

const nameKey = (name: string) =>
  name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * A club this one might be, when the numbers found none: the same name, or the
 * only club of that town (#730). Offered in review, never assumed.
 */
export function possibleClub<C extends KnownClub>(invited: InvitedClub, clubs: readonly C[]): C | undefined {
  const free = clubs.filter((c) => {
    // A club the federation already numbers differently is another club.
    if (invited.ffttNumber && c.affiliationNumber && c.affiliationNumber !== invited.ffttNumber) return false
    const own = agrOf(c)?.affiliationNumber
    return !(invited.agrNumber && own && own !== invited.agrNumber)
  })
  return matchFederationClub(
    invited.agrName || invited.clubName, free,
    invited.agrNumber ? AGR_FEDERATION_ID : FFTT_FEDERATION_ID,
    invited.organizationId || undefined,
  )
}

/** Whether two invitations are for one club — either number is enough. */
export function sameInvitedClub(
  a: Pick<InvitedClub, 'ffttNumber' | 'agrNumber' | 'clubId'>,
  b: Pick<InvitedClub, 'ffttNumber' | 'agrNumber' | 'clubId'>,
): boolean {
  return (!!a.ffttNumber && a.ffttNumber === b.ffttNumber)
    || (!!a.agrNumber && a.agrNumber === b.agrNumber)
    || (!!a.clubId && a.clubId === b.clubId)
}

/** The federations the invitation page names, each with its own licence to give. */
export function invitedFederations(invited: Pick<InvitedClub, 'ffttNumber' | 'agrNumber'>): string[] {
  return [
    ...(invited.ffttNumber ? [FFTT_FEDERATION_ID] : []),
    ...(invited.agrNumber ? [AGR_FEDERATION_ID] : []),
  ]
}

/** What this person administers once they accept (#877): what was ticked for them, or all of it. */
export function administeredFederations(
  person: Pick<InvitedPerson, 'federations'>, invited: Pick<InvitedClub, 'ffttNumber' | 'agrNumber'>,
): string[] {
  const all = invitedFederations(invited)
  const theirs = all.filter((f) => person.federations?.includes(f))
  return theirs.length > 0 ? theirs : all
}

/** « Benfeld (AGR) » for whoever administers one side of it only. */
export const clubForInvitee = (clubName: string, person: Pick<InvitedPerson, 'federations'>) =>
  (person.federations?.length ? `${clubName} (${federationNames(person.federations)})` : clubName)

export const federationNames = (ids: readonly string[]) => ids.map((id) => id.toUpperCase()).join(' et ')

// ---------------------------------------------------------------------------
// Who is it?
// ---------------------------------------------------------------------------

interface NamedPerson { personId: string; firstName: string; lastName: string }
interface ProfileHere { userId: string; role: string; status: string }

export interface InvitedPersonFacts {
  firstName: string
  lastName: string
  /** Whose address it already is, and their profile in this club if any. */
  owner: (NamedPerson & { here?: ProfileHere }) | null
  /** Who holds the licence typed, in this club. */
  licenceHolder: (NamedPerson & ProfileHere & { email: string }) | null
}

export type InvitedPersonPlan =
  /** The profile they already have here; `giveAddress` when it had none. */
  | { kind: 'promote'; userId: string; role: string; personId: string; giveAddress: boolean; fillName: boolean }
  /** A person known elsewhere: one more profile, in this club (#640). */
  | { kind: 'new_profile'; personId: string; fillName: boolean }
  | { kind: 'new_person' }
  | { kind: 'refused'; reason: 'address_taken' | 'licence_taken' | 'archived' | 'general_admin' }

/**
 * One address, one person (#655, 4 bis). The address decides who it is; the
 * licence only finds an imported player who has no address yet — the ordinary
 * case of a club whose list came in first — and only under their own name, so
 * a number typed wrong never hands somebody's profile to somebody else.
 */
export function planInvitedPerson(facts: InvitedPersonFacts): InvitedPersonPlan {
  const { owner, licenceHolder } = facts
  const typed = personNameKey(facts.firstName, facts.lastName)
  const refused = (reason: Extract<InvitedPersonPlan, { kind: 'refused' }>['reason']) => ({ kind: 'refused', reason }) as const
  const promote = (p: NamedPerson & ProfileHere, giveAddress: boolean, fillName: boolean): InvitedPersonPlan => {
    if (p.status === 'archived') return refused('archived')
    if (p.role === 'general_admin') return refused('general_admin')
    return { kind: 'promote', userId: p.userId, role: p.role, personId: p.personId, giveAddress, fillName }
  }

  if (owner) {
    // A person written without a name — a general admin's, often — takes this one.
    const known = personNameKey(owner.firstName, owner.lastName)
    if (known && known !== typed) return refused('address_taken')
    if (licenceHolder && licenceHolder.personId !== owner.personId) return refused('licence_taken')
    if (owner.here) return promote({ ...owner, ...owner.here }, false, !known)
    return { kind: 'new_profile', personId: owner.personId, fillName: !known }
  }
  if (licenceHolder) {
    const same = personNameKey(licenceHolder.firstName, licenceHolder.lastName) === typed
    if (!same || licenceHolder.email.trim()) return refused('licence_taken')
    return promote(licenceHolder, true, false)
  }
  return { kind: 'new_person' }
}

// ---------------------------------------------------------------------------
// Refusing
// ---------------------------------------------------------------------------

export const DECLINE_REASONS = ['Nous avons déjà un outil', 'Pas le temps en ce moment'] as const

/** A refusal keeps the club and the reason; a free text stays short. */
export const DECLINE_REASON_MAX = 300

// ---------------------------------------------------------------------------
// The CSV in
// ---------------------------------------------------------------------------

export interface InvitationDraft extends InvitedClub {
  people: InvitedPerson[]
  venue: InvitationVenue
}

export const EMPTY_DRAFT: InvitationDraft = {
  clubName: '', ffttNumber: '', agrNumber: '', agrName: '', organizationId: '',
  people: [],
  venue: { label: '', street: '', postalCode: '', city: '' },
}

/** `agr-68` out of « Haut-Rhin », « 68 » or the number itself (680036). */
export function agrOrganizationId(cell: string, agrNumber: string): string {
  const k = nameKey(cell)
  if (k.includes('hautrhin') || /^(agr)?68$/.test(k)) return 'agr-68'
  if (k.includes('basrhin') || /^(agr)?67$/.test(k)) return 'agr-67'
  const prefix = /^(67|68)\d{4}$/.exec(agrNumber.trim())?.[1]
  return prefix ? `agr-${prefix}` : ''
}

/** Why a draft cannot become an invitation — the API asks it again. */
export function draftRefusal(
  d: Pick<InvitationDraft, 'clubName' | 'ffttNumber' | 'agrNumber' | 'people'>,
): 'missing_name' | 'missing_number' | 'invalid_number' | 'missing_email' | null {
  if (!d.clubName.trim()) return 'missing_name'
  if (!d.ffttNumber && !d.agrNumber) return 'missing_number'
  if (d.ffttNumber && !isValidAffiliationNumber(d.ffttNumber)) return 'invalid_number'
  if (d.agrNumber && !/^\d{1,12}$/.test(d.agrNumber)) return 'invalid_number'
  if (d.people.length === 0) return 'missing_email'
  return null
}

/** Cells of a CSV: quotes, and the separator its first line uses most. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '')
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const sep = [';', '\t', ','].reduce((best, s) =>
    firstLine.split(s).length > firstLine.split(best).length ? s : best)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell.trim())
    if (row.some(Boolean)) rows.push(row)
    row = []
    cell = ''
  }
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (source[i + 1] === '"') { cell += '"'; i++ } else quoted = false
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = '' }
    else if (ch === sep) { row.push(cell.trim()); cell = '' }
    else if (ch === '\n') endRow()
    else if (ch !== '\r') cell += ch
  }
  endRow()
  return rows
}

type Column =
  | 'clubName' | 'ffttNumber' | 'agrNumber' | 'agrName' | 'organization' | 'emails'
  | 'correspondent' | 'label' | 'street' | 'postalCode' | 'city'

/** Header names, without accents, spaces or punctuation (`nameKey`). */
const HEADERS: Record<Column, string[]> = {
  clubName: ['club', 'nom', 'nomduclub'],
  ffttNumber: ['nfftt', 'nofftt', 'numerofftt', 'fftt'],
  agrNumber: ['nagr', 'noagr', 'numeroagr', 'agr'],
  agrName: ['nomagr'],
  organization: ['organisation', 'organisationagr'],
  emails: ['emails', 'email', 'mail', 'mails', 'adresses', 'adressesemail', 'adresseemail'],
  correspondent: ['correspondant', 'correspondants', 'contact'],
  label: ['salle', 'nomdelasalle'],
  street: ['adresse', 'rue', 'adressedelasalle'],
  postalCode: ['codepostal', 'cp'],
  city: ['ville'],
}

export type InvitationCsv =
  | { ok: true; drafts: InvitationDraft[] }
  /** The columns nothing can be done without. */
  | { ok: false; missing: string[] }

export function parseInvitationCsv(text: string): InvitationCsv {
  const [header = [], ...lines] = parseCsv(text)
  const keys = header.map(nameKey)
  const at = Object.fromEntries(
    (Object.keys(HEADERS) as Column[]).map((c) => [c, keys.findIndex((k) => HEADERS[c].includes(k))]),
  ) as Record<Column, number>
  const missing = [
    ...(at.clubName < 0 ? ['Club'] : []),
    ...(at.ffttNumber < 0 && at.agrNumber < 0 ? ['N° FFTT ou N° AGR'] : []),
    ...(at.emails < 0 ? ['Emails'] : []),
  ]
  if (missing.length > 0) return { ok: false, missing }

  return {
    ok: true,
    drafts: lines.map((cells) => {
      const get = (c: Column) => (at[c] < 0 ? '' : (cells[at[c]] ?? ''))
      const digits = (c: Column) => get(c).replace(/\s/g, '')
      // Excel drops the leading zero of 06680011.
      const fftt = digits('ffttNumber')
      const agrNumber = digits('agrNumber')
      return {
        clubName: get('clubName'),
        ffttNumber: /^\d{7}$/.test(fftt) ? `0${fftt}` : fftt,
        agrNumber,
        agrName: get('agrName'),
        organizationId: agrNumber ? agrOrganizationId(get('organization'), agrNumber) : '',
        people: peopleFor(
          parseEmails(get('emails')), get('correspondent').split(/\s*[,;/]\s*|\s+et\s+/).map(splitPersonName), get('clubName'),
        ),
        venue: { label: get('label'), street: get('street'), postalCode: get('postalCode'), city: get('city') },
      }
    }),
  }
}

// ---------------------------------------------------------------------------
// The CSV out
// ---------------------------------------------------------------------------

export const invitationUrl = (origin: string, token: string) => `${origin}/invitation/${token}`

/** One person's link. */
export interface InvitationLink {
  /** The invitation's, which two people of one club share. */
  id: string
  token: string
  draft: InvitationDraft
  person: InvitedPerson
  url: string
  /** The club had asked not to be contacted, and was invited anyway. */
  overridden: boolean
}

/** The links of an invitation just made, each with the person it is for. */
export function linksOf(
  origin: string, id: string, draft: InvitationDraft, tokens: ReadonlyArray<{ email: string; token: string }>, overridden = false,
): InvitationLink[] {
  return tokens.map(({ email, token }) => ({
    id, token, draft, overridden, url: invitationUrl(origin, token),
    person: draft.people.find((p) => p.email === email) ?? { email, firstName: '', lastName: '' },
  }))
}

const csvCell = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** One line per person, for a mail merge. The BOM is what makes Excel read UTF-8. */
export function invitationLinksCsv(links: readonly InvitationLink[]): string {
  const rows = [
    ['club', 'n_fftt', 'n_agr', 'prenom', 'nom', 'email', 'administre', 'lien', 'remarque'],
    ...links.map(({ draft: d, person: p, url, overridden }) => [
      d.clubName, d.ffttNumber, d.agrNumber, p.firstName, p.lastName, p.email, federationNames(administeredFederations(p, d)), url,
      overridden ? 'A demandé à ne plus être contacté' : '',
    ]),
  ]
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`
}
