import { useState, type FormEvent } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { InvitationLinks } from '@/components/InvitationLinks'
import { ModalShell } from '@/components/ModalShell'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import {
  agrOrganizationId, draftRefusal, EMPTY_DRAFT, INVITATION_REFUSAL_MESSAGES, invitationUrl, parseEmails, possibleClub,
  type InvitationDraft, type InvitationLink,
} from '@/lib/clubInvitations'
import { AGR_FEDERATION_ID, clubAffiliations } from '@/lib/federations'
import { createInvitations, type InvitationError } from '@/lib/invitationsApi'
import type { Club } from '@/types'

/**
 * Invite one club (#852), from `/clubs` or `/demandes`. Given a club, its
 * identity is the one we have and only the address is asked for.
 */
export function InviteClubDialog({ club, onClose, onCreated }: { club?: Club; onClose: () => void; onCreated?: () => void }) {
  const { token } = useAuth()
  const { clubs } = useAppData()
  const agr = club && clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID)
  const [form, setForm] = useState({
    clubName: club?.displayName ?? '', ffttNumber: club?.affiliationNumber ?? '',
    agrNumber: agr?.affiliationNumber ?? '', emails: '',
  })
  const [attach, setAttach] = useState(true)
  const [override, setOverride] = useState<'no' | 'asked' | 'yes'>('no')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<InvitationLink[] | null>(null)

  const agrNumber = form.agrNumber.trim()
  const draft: InvitationDraft = {
    ...EMPTY_DRAFT, clubName: form.clubName.trim(), ffttNumber: form.ffttNumber.trim(), agrNumber,
    agrName: agr?.name ?? '', organizationId: agr?.organizationId ?? (agrNumber ? agrOrganizationId('', agrNumber) : ''),
    emails: parseEmails(form.emails),
  }
  // The same club under a name the numbers do not reach: asked, not assumed.
  const known = clubs.some((c) => (draft.ffttNumber && c.affiliationNumber === draft.ffttNumber)
    || (agrNumber && clubAffiliations(c).some((a) => a.federationId === AGR_FEDERATION_ID && a.affiliationNumber === agrNumber)))
  const maybe = !club && !known && draft.clubName ? possibleClub(draft, clubs) : undefined

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const invalid = draftRefusal(draft)
    if (invalid) return setError(INVITATION_REFUSAL_MESSAGES[invalid])
    setBusy(true)
    setError('')
    try {
      const clubId = club?.id ?? (attach ? maybe?.id : undefined)
      const { results: [r] } = await createInvitations(
        [{ ...draft, ...(clubId ? { clubId } : {}), override: override === 'yes' }],
        token ? { Authorization: `Bearer ${token}` } : {},
      )
      if (r.ok) {
        setLinks([{ draft, url: invitationUrl(window.location.origin, r.token), overridden: override === 'yes' }])
        onCreated?.()
      } else {
        if (r.reason === 'do_not_contact') setOverride('asked')
        setError(r.message)
      }
    } catch (err) {
      setError((err as InvitationError).message)
    } finally {
      setBusy(false)
    }
  }

  const field = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`invite-${key}`} className="block text-sm font-medium text-slate-700">{label}</label>
      <input
        id={`invite-${key}`} value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 md:min-h-0"
        {...props}
      />
    </div>
  )

  return (
    <ModalShell onClose={onClose} labelledBy="invite-club-title">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-lg">
        <h2 id="invite-club-title" className="font-display text-lg font-semibold text-slate-800">
          {club ? `Inviter ${club.displayName}` : 'Inviter un club'}
        </h2>
        {links ? <div className="mt-3"><InvitationLinks links={links} onClose={onClose} /></div> : (
          <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
            {field('clubName', 'Nom du club')}
            <div className="grid gap-4 sm:grid-cols-2">
              {field('ffttNumber', 'N° FFTT', { inputMode: 'numeric', placeholder: '8 chiffres' })}
              {field('agrNumber', 'N° AGR', { inputMode: 'numeric', placeholder: '6 chiffres' })}
            </div>
            {field('emails', 'Adresse e-mail du correspondant', { type: 'text', inputMode: 'email', autoComplete: 'off' })}
            <p className="text-xs text-slate-500">
              Seule cette adresse pourra accepter. Plusieurs adresses : séparez-les par une virgule.
            </p>
            {maybe && (
              <label className="flex min-h-11 items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 md:h-4 md:w-4" />
                <span>C’est « {maybe.displayName} », déjà dans l’application</span>
              </label>
            )}
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            {override !== 'no' && (
              <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={override === 'yes'} onChange={(e) => setOverride(e.target.checked ? 'yes' : 'asked')} className="h-5 w-5 md:h-4 md:w-4" />
                Inviter quand même
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className={NEUTRAL_BUTTON_CLASS}>Annuler</button>
              <button type="submit" disabled={busy || override === 'asked'} className={`${PRIMARY_BUTTON_CLASS} disabled:opacity-50`}>
                {busy ? 'Création…' : 'Créer le lien'}
              </button>
            </div>
          </form>
        )}
      </div>
    </ModalShell>
  )
}
