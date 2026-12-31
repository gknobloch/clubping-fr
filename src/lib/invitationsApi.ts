// The API behind club invitations (#852). Kept out of DataContext, like
// onboardingApi: whoever opens a link has no session, and the general admin's
// list is one screen's.
import type { AuthSession } from './authApi'
import type { ClubInvitation, InvitationDraft, InvitationRefusal, InvitationStatus } from './clubInvitations'
import type { ListedLicence } from './invitedPeople'

export interface InvitationError extends Error {
  status?: number
  reason?: InvitationRefusal
}

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
  if (res.ok) return body as T
  const err: InvitationError = new Error(body.message ?? 'Une erreur est survenue. Réessayez dans un instant.')
  err.status = res.status
  err.reason = body.error as InvitationRefusal | undefined
  throw err
}

const post = <T>(path: string, body: unknown, headers: HeadersInit = {}): Promise<T> =>
  fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(headers as Record<string, string>) },
    body: JSON.stringify(body),
  }).then(parse<T>)

// --- Whoever holds a link ---

export interface OpenedInvitation {
  status: InvitationStatus
  clubName: string
  federations: Array<{ id: string; number: string }>
  /** The federations this person will run, when not the whole club (#877). */
  administers?: string[]
  hasAdmin: boolean
  /** Whether one of them has nobody yet: the first steps come next. */
  setsUp: boolean
  /** Whose link it is, masked: « l•••@example.fr ». */
  email: string
  /** The club cannot be told from another yet: ours to settle first. */
  blocked?: 'duplicate_clubs' | 'number_conflict'
}

export const openInvitation = (token: string) => post<OpenedInvitation>('/invitations/open', { token })
export const requestInvitationCode = (token: string) =>
  post<{ ok: true; devCode?: string }>('/invitations/code', { token })
/** `known`: the name is one we already hold for that address. */
export const verifyInvitationCode = (token: string, code: string) =>
  post<{ ok: true; known: boolean; firstName: string; lastName: string }>('/invitations/verify', { token, code })
/** The club's licensees by federation. `unread`: the AGR did not answer. */
export const fetchInvitationLicences = (token: string, code: string) =>
  post<{ licences: Record<string, ListedLicence[]>; unread?: boolean }>('/invitations/licences', { token, code })
export const acceptInvitation = (d: {
  token: string; code: string; firstName: string; lastName: string
  /** By federation: a club in two of them has two to give (#644). */
  licences: Record<string, string>
}) => post<AuthSession>('/invitations/accept', d)
export const declineInvitation = (d: { token: string; reason: string }) =>
  post<{ ok: true }>('/invitations/decline', d)

// --- The general admin ---

export const fetchInvitations = (headers: HeadersInit) =>
  fetch('/api/club-invitations', { headers }).then(parse<{ invitations: ClubInvitation[] }>)

/** One link per person, by the address it is for. */
export type PersonLink = { email: string; token: string }

export type InvitationResult =
  | { ok: true; id: string; links: PersonLink[] }
  | { ok: false; reason: InvitationRefusal; message: string }

export const createInvitations = (drafts: Array<InvitationDraft & { override?: boolean }>, headers: HeadersInit) =>
  post<{ results: InvitationResult[] }>('/club-invitations', { invitations: drafts }, headers)

/** E-mail one person their link, in the message as it reads on screen. */
export const sendInvitation = (id: string, token: string, message: string, headers: HeadersInit) =>
  post<{ ok: true }>(`/club-invitations/${encodeURIComponent(id)}/send`, { token, message }, headers)

export const renewInvitation = (id: string, headers: HeadersInit) =>
  post<{ ok: true; links: PersonLink[] }>(`/club-invitations/${encodeURIComponent(id)}/renew`, {}, headers)
export const revokeInvitation = (id: string, headers: HeadersInit) =>
  post<{ ok: true }>(`/club-invitations/${encodeURIComponent(id)}/revoke`, {}, headers)
export const deleteInvitation = (id: string, headers: HeadersInit) =>
  fetch(`/api/club-invitations/${encodeURIComponent(id)}`, { method: 'DELETE', headers }).then(parse<{ ok: true }>)
