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
  awaitsSomeone, EMPTY_DRAFT, federationNames, INVITATION_STATUS_LABELS, isDeletableInvitation, linksOf,
  type ClubInvitation, type InvitationLink, type InvitationStatus,
} from '@/lib/clubInvitations'
import { personLabel } from '@/lib/invitedPeople'
import { deleteInvitation, fetchInvitations, renewInvitation, revokeInvitation } from '@/lib/invitationsApi'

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

const renewLabel = (i: ClubInvitation) =>
  (i.people.filter((p) => !p.acceptedAt).length > 1 ? 'Refaire les liens' : 'Refaire le lien')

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
  const [renewed, setRenewed] = useState<InvitationLink[] | null>(null)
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
    const several = i.people.filter((p) => !p.acceptedAt).length > 1
    if (awaitsSomeone(i, Date.now()) && !(await confirm({
      title: `${renewLabel(i)} de ${i.clubName} ?`,
      message: several
        ? 'Les liens déjà donnés ne fonctionneront plus. Les nouveaux sont valables 60 jours.'
        : 'Le lien déjà donné ne fonctionnera plus. Le nouveau est valable 60 jours.',
      confirmLabel: renewLabel(i),
    }))) return
    try {
      const { links } = await renewInvitation(i.id, headers)
      setRenewed(linksOf(window.location.origin, i.id, { ...EMPTY_DRAFT, ...i }, links))
    } catch (e) {
      setError((e as Error).message)
      return
    }
    await load()
  }
  const revoke = async (i: ClubInvitation) => {
    if (!(await confirm({
      title: `Révoquer l’invitation de ${i.clubName} ?`,
      message: i.status === 'accepted'
        ? 'Ce qui a été accepté le reste. Les liens sans réponse ne fonctionneront plus.'
        : i.people.length > 1 ? 'Les liens déjà donnés ne fonctionneront plus.' : 'Le lien déjà donné ne fonctionnera plus.',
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
  const remove = async (i: ClubInvitation) => {
    if (!(await confirm({
      title: `Supprimer l’invitation de ${i.clubName} ?`,
      message: 'Elle disparaît de la liste, avec les noms et les adresses qu’elle porte. Le club peut être invité de nouveau.',
      confirmLabel: 'Supprimer',
    }))) return
    try {
      await deleteInvitation(i.id, headers)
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
        Un lien par personne, envoyé par e-mail depuis ici ou joint à votre propre message. Chacune confirme son adresse et
        devient administratrice du club ; le club est créé s’il n’existe pas encore.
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
                  <>
                    <ul className="text-slate-500">
                      {i.people.map((p) => (
                        <li key={p.email} className="break-words">
                          {[
                            personLabel(p), p.email, p.federations && `pour ${federationNames(p.federations)}`,
                            p.acceptedAt ? `acceptée le ${day(p.acceptedAt)}`
                              : p.emailedAt && awaitsSomeone(i, Date.now()) && `envoyée par e-mail le ${day(p.emailedAt)}`,
                          ].filter(Boolean).join(' · ')}
                        </li>
                      ))}
                    </ul>
                    {awaitsSomeone(i, Date.now()) ? <p className="text-slate-500">Jusqu’au {day(i.expiresAt)}</p>
                      : i.status !== 'accepted' && <p className="text-slate-500">Créée le {day(i.createdAt)}</p>}
                  </>
                )}
              </div>
              {i.status !== 'declined' && i.people.some((p) => !p.acceptedAt) && (
                <RowActions
                  menuOnly
                  label={`Actions — ${i.clubName}`}
                  actions={[
                    { label: renewLabel(i), onClick: () => void renew(i) },
                    awaitsSomeone(i, Date.now()) && { label: 'Révoquer', tone: 'danger', onClick: () => void revoke(i) },
                    isDeletableInvitation(i.status) && { label: 'Supprimer', tone: 'danger', onClick: () => void remove(i) },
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
            <h2 id="renewed-title" className="mb-3 font-display text-lg font-semibold text-slate-800">{renewed.length > 1 ? 'Nouveaux liens' : 'Nouveau lien'}</h2>
            <InvitationLinks links={renewed} onSent={() => void load()} onClose={() => setRenewed(null)} />
          </div>
        </ModalShell>
      )}
    </section>
  )
}
