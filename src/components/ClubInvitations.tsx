import { useCallback, useEffect, useMemo, useState } from 'react'
import { SecondaryButton } from '@/components/Button'
import { ImportInvitationsDialog } from '@/components/ImportInvitationsDialog'
import { InvitationLinks } from '@/components/InvitationLinks'
import { InviteClubDialog } from '@/components/InviteClubDialog'
import { ModalShell } from '@/components/ModalShell'
import { RowActions } from '@/components/RowActions'
import { useConfirm } from '@/components/useConfirm'
import { useAuth } from '@/contexts/AuthContext'
import {
  EMPTY_DRAFT, INVITATION_STATUS_LABELS, invitationUrl, isOpenInvitation,
  type ClubInvitation, type InvitationLink, type InvitationStatus,
} from '@/lib/clubInvitations'
import { fetchInvitations, renewInvitation, revokeInvitation } from '@/lib/invitationsApi'

const BADGE: Record<InvitationStatus, string> = {
  sent: 'bg-slate-100 text-slate-700',
  opened: 'bg-blue-100 text-blue-800',
  accepted: 'bg-green-100 text-green-800',
  declined: 'bg-red-100 text-red-800',
  expired: 'bg-amber-100 text-amber-800',
  revoked: 'bg-slate-100 text-slate-500',
}
const ORDER: InvitationStatus[] = ['opened', 'sent', 'declined', 'accepted', 'expired', 'revoked']

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

/** Where each invited club stands (#852), on `/demandes`: the general admin's. */
export function ClubInvitations() {
  const { token } = useAuth()
  const headers = useMemo((): Record<string, string> => {
    const h: Record<string, string> = {}
    if (token) h.Authorization = `Bearer ${token}`
    return h
  }, [token])
  const [list, setList] = useState<ClubInvitation[] | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<InvitationStatus | ''>('')
  const [dialog, setDialog] = useState<'one' | 'file' | null>(null)
  const [renewed, setRenewed] = useState<InvitationLink | null>(null)
  const [confirm, confirmDialog] = useConfirm()

  const load = useCallback(async () => {
    try {
      setList((await fetchInvitations(headers)).invitations)
      setError('')
    } catch {
      setList((prev) => prev ?? [])
      setError('Les invitations n’ont pas pu être chargées.')
    }
  }, [headers])
  useEffect(() => { void load() }, [load])

  const renew = async (i: ClubInvitation) => {
    if (isOpenInvitation(i.status) && !(await confirm({
      title: `Refaire le lien de ${i.clubName} ?`,
      message: 'Le lien déjà donné ne fonctionnera plus. Le nouveau est valable 60 jours.',
      confirmLabel: 'Refaire le lien',
    }))) return
    try {
      const { token: link } = await renewInvitation(i.id, headers)
      setRenewed({ id: i.id, token: link, draft: { ...EMPTY_DRAFT, ...i }, url: invitationUrl(window.location.origin, link), overridden: false })
    } catch (e) {
      setError((e as Error).message)
      return
    }
    await load()
  }
  const revoke = async (i: ClubInvitation) => {
    if (!(await confirm({
      title: `Révoquer l’invitation de ${i.clubName} ?`,
      message: 'Le lien déjà donné ne fonctionnera plus.',
      confirmLabel: 'Révoquer',
    }))) return
    try {
      await revokeInvitation(i.id, headers)
    } catch (e) {
      setError((e as Error).message)
      return
    }
    await load()
  }

  const all = list ?? []
  const present = ORDER.filter((s) => all.some((i) => i.status === s))
  const active = filter && present.includes(filter) ? filter : ''
  const shown = all.filter((i) => !active || i.status === active)
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.clubName.localeCompare(b.clubName, 'fr'))

  return (
    <section aria-labelledby="invitations-title" className="space-y-3">
      {confirmDialog}
      <h2 id="invitations-title" className="font-display text-lg font-semibold text-slate-800">
        Invitations{all.length > 0 ? ` (${all.length})` : ''}
      </h2>
      <p className="text-sm text-slate-600">
        Un lien par club, envoyé par e-mail depuis ici ou joint à votre propre message. Le club confirme son adresse, et son correspondant
        en devient l’administrateur ; le club est créé s’il n’existe pas encore.
      </p>
      <div className="flex flex-wrap gap-2">
        <SecondaryButton onClick={() => setDialog('one')}>Inviter un club</SecondaryButton>
        <SecondaryButton onClick={() => setDialog('file')}>Inviter depuis un CSV</SecondaryButton>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {present.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer les invitations">
          {(['', ...present] as const).map((s) => (
            <button
              key={s} type="button" aria-pressed={active === s} onClick={() => setFilter(s)}
              className={`min-h-11 rounded-full border px-3 text-sm md:min-h-8 ${
                active === s ? 'border-accent-600 bg-accent-600 text-white' : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              {s ? `${INVITATION_STATUS_LABELS[s]} (${all.filter((i) => i.status === s).length})` : 'Toutes'}
            </button>
          ))}
        </div>
      )}

      {shown.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {shown.map((i) => (
            <li key={i.id} data-testid={`invitation-${i.id}`} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-800">{i.clubName}</span>
                  <span className={`rounded px-2 py-0.5 text-xs font-medium ${BADGE[i.status]}`}>{INVITATION_STATUS_LABELS[i.status]}</span>
                </p>
                <p className="text-slate-500">
                  {[i.ffttNumber && `FFTT ${i.ffttNumber}`, i.agrNumber && `AGR ${i.agrNumber}`].filter(Boolean).join(' · ')}
                </p>
                {i.status === 'declined' ? (
                  <p className="text-slate-600">
                    Ne plus contacter — le {day(i.decidedAt ?? i.createdAt)}
                    {i.declinedEmail && `, par ${i.declinedEmail}`}
                    {i.declineReason && ` : « ${i.declineReason} »`}
                  </p>
                ) : (
                  <p className="break-words text-slate-500">
                    {i.emails.join(', ')} ·{' '}
                    {i.emailedAt && isOpenInvitation(i.status) && `envoyée par e-mail le ${day(i.emailedAt)} · `}
                    {i.status === 'accepted' ? `acceptée le ${day(i.decidedAt ?? i.createdAt)}`
                      : isOpenInvitation(i.status) ? `jusqu’au ${day(i.expiresAt)}`
                      : `créée le ${day(i.createdAt)}`}
                  </p>
                )}
              </div>
              {i.status !== 'accepted' && i.status !== 'declined' && (
                <RowActions
                  menuOnly
                  label={`Actions — ${i.clubName}`}
                  actions={[
                    { label: 'Refaire le lien', onClick: () => void renew(i) },
                    isOpenInvitation(i.status) && { label: 'Révoquer', tone: 'danger', onClick: () => void revoke(i) },
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      {dialog === 'one' && <InviteClubDialog onClose={() => setDialog(null)} onCreated={() => void load()} />}
      {dialog === 'file' && <ImportInvitationsDialog invitations={all} onClose={() => setDialog(null)} onCreated={() => void load()} />}
      {renewed && (
        <ModalShell onClose={() => setRenewed(null)} labelledBy="renewed-title">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-lg">
            <h2 id="renewed-title" className="mb-3 font-display text-lg font-semibold text-slate-800">Nouveau lien</h2>
            <InvitationLinks links={[renewed]} onSent={() => void load()} onClose={() => setRenewed(null)} />
          </div>
        </ModalShell>
      )}
    </section>
  )
}
