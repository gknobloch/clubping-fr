// The API behind club invitations (#852). Kept out of DataContext, like
// onboardingApi: whoever opens a link has no session, and the general admin's
// list is one screen's.
import type { AuthSession } from './authApi'
import type { ClubInvitation, InvitationDraft, InvitationRefusal, InvitationStatus } from './clubInvitations'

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
  hasAdmin: boolean
  /** The club cannot be told from another yet: ours to settle first. */
  blocked?: 'duplicate_clubs' | 'number_conflict'
}

export const openInvitation = (token: string) => post<OpenedInvitation>('/invitations/open', { token })
export const requestInvitationCode = (token: string, email: string) =>
  post<{ ok: true; devCode?: string }>('/invitations/code', { token, email })
export const verifyInvitationCode = (token: string, email: string, code: string) =>
  post<{ ok: true; firstName: string; lastName: string }>('/invitations/verify', { token, email, code })
export const acceptInvitation = (d: {
  token: string; email: string; code: string; firstName: string; lastName: string; licence: string
}) => post<AuthSession>('/invitations/accept', d)
export const declineInvitation = (d: { token: string; email: string; reason: string }) =>
  post<{ ok: true }>('/invitations/decline', d)

// --- The general admin ---

export const fetchInvitations = (headers: HeadersInit) =>
  fetch('/api/club-invitations', { headers }).then(parse<{ invitations: ClubInvitation[] }>)

export type InvitationResult =
  | { ok: true; id: string; token: string }
  | { ok: false; reason: InvitationRefusal; message: string }

/** The drafts as sent: the correspondent's name stays in the browser. */
export const createInvitations = (drafts: Array<InvitationDraft & { override?: boolean }>, headers: HeadersInit) =>
  post<{ results: InvitationResult[] }>('/club-invitations', {
    invitations: drafts.map((d) => ({ ...d, correspondent: undefined })),
  }, headers)

/** E-mail one invitation, as the message reads on screen. */
export const sendInvitation = (id: string, token: string, message: string, headers: HeadersInit) =>
  post<{ ok: true; sent: number; failed: number }>(`/club-invitations/${encodeURIComponent(id)}/send`, { token, message }, headers)

export const renewInvitation = (id: string, headers: HeadersInit) =>
  post<{ ok: true; token: string }>(`/club-invitations/${encodeURIComponent(id)}/renew`, {}, headers)
export const revokeInvitation = (id: string, headers: HeadersInit) =>
  post<{ ok: true }>(`/club-invitations/${encodeURIComponent(id)}/revoke`, {}, headers)
