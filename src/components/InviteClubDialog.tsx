import { useEffect, useRef, useState, type FormEvent } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { ClubSearch } from '@/components/ClubSearch'
import { InvitationLinks } from '@/components/InvitationLinks'
import { ModalShell } from '@/components/ModalShell'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import {
  agrOrganizationId, draftRefusal, EMPTY_DRAFT, INVITATION_REFUSAL_MESSAGES, invitationUrl, parseEmails, possibleClub,
  type InvitationDraft, type InvitationLink,
} from '@/lib/clubInvitations'
import type { FoundClub } from '@/lib/clubSearch'
import { AGR_FEDERATION_ID, clubAffiliations } from '@/lib/federations'
import { correspondentName, fetchClubDetailXmlFromBrowser, parseClubDetailXml, type FfttClubDetail } from '@/lib/ffttClub'
import { createInvitations, type InvitationError } from '@/lib/invitationsApi'
import type { Club } from '@/types'

/**
 * Invite one club (#852), from `/clubs` or `/demandes`. Given a club, its
 * identity is the one we have and only the address is asked for. Otherwise it
 * is looked up, or typed: the AGR has no directory to look in.
 *
 * Either way the FFTT's record is read for the correspondent's address, which
 * is only ever a proposal — an address typed here is never replaced.
 */
export function InviteClubDialog({ club, onClose, onCreated }: { club?: Club; onClose: () => void; onCreated?: () => void }) {
  const { token } = useAuth()
  const { clubs } = useAppData()
  const agr = club && clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID)
  const [form, setForm] = useState({
    clubName: club?.displayName ?? '', ffttNumber: club?.affiliationNumber ?? '',
    agrNumber: agr?.affiliationNumber ?? '', emails: '',
  })
  const [picked, setPicked] = useState<FoundClub | null>(null)
  const [record, setRecord] = useState<FfttClubDetail | null>(null)
  const [reading, setReading] = useState<'' | 'loading' | 'failed'>('')
  /** The address the FFTT filled in; anything else in the field was typed. */
  const [filled, setFilled] = useState('')
  /** The number last read: a slower answer for another club is dropped. */
  const wanted = useRef('')
  const [attach, setAttach] = useState(true)
  const [override, setOverride] = useState<'no' | 'asked' | 'yes'>('no')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<InvitationLink[] | null>(null)

  const readRecord = async (number: string, known?: FfttClubDetail) => {
    wanted.current = number
    setRecord(null)
    setForm((f) => (f.emails === filled ? { ...f, emails: '' } : f))
    setFilled('')
    setReading(number && !known ? 'loading' : '')
    if (!number) return
    const xml = known ? null : await fetchClubDetailXmlFromBrowser(number)
    if (wanted.current !== number) return
    const detail = known ?? (xml ? parseClubDetailXml(xml) : null)
    setReading(detail ? '' : 'failed')
    if (!detail) return
    setRecord(detail)
    const address = parseEmails(detail.correspondent?.email ?? '').join(', ')
    setFilled(address)
    if (address) setForm((f) => (f.emails.trim() ? f : { ...f, emails: address }))
  }
  // The club it was opened on: its address is one read away.
  useEffect(() => {
    if (club?.affiliationNumber) void readRecord(club.affiliationNumber)
    return () => { wanted.current = '' }
    // Opened once, for one club.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pick = (c: FoundClub, detail?: FfttClubDetail) => {
    setPicked(c)
    setError('')
    setOverride('no')
    setForm((f) => ({ ...f, clubName: c.clubName, ffttNumber: c.ffttNumber, agrNumber: c.agrNumber }))
    void readRecord(c.ffttNumber, detail)
  }
  const edit = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    // A detail corrected by hand may make it another club than the one picked.
    if (picked && key !== 'emails' && picked[key]) setPicked(null)
  }

  const agrNumber = form.agrNumber.trim()
  const draft: InvitationDraft = {
    ...EMPTY_DRAFT, clubName: form.clubName.trim(), ffttNumber: form.ffttNumber.trim(), agrNumber,
    agrName: agr?.name ?? picked?.agrName ?? '',
    organizationId: (agr?.organizationId ?? picked?.organizationId) || (agrNumber ? agrOrganizationId('', agrNumber) : ''),
    emails: parseEmails(form.emails),
    // Only while it is still the club on screen.
    ...(record && record.affiliationNumber === form.ffttNumber.trim()
      ? { venue: { label: record.venueLabel, street: record.street, postalCode: record.postalCode, city: record.city } }
      : {}),
  }
  // The same club under a name the numbers do not reach: asked, not assumed.
  const known = clubs.some((c) => (draft.ffttNumber && c.affiliationNumber === draft.ffttNumber)
    || (agrNumber && clubAffiliations(c).some((a) => a.federationId === AGR_FEDERATION_ID && a.affiliationNumber === agrNumber)))
  const maybe = !club && !picked?.clubId && !known && draft.clubName ? possibleClub(draft, clubs) : undefined

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const invalid = draftRefusal(draft)
    if (invalid) return setError(INVITATION_REFUSAL_MESSAGES[invalid])
    setBusy(true)
    setError('')
    try {
      const clubId = club?.id ?? picked?.clubId ?? (attach ? maybe?.id : undefined)
      const { results: [r] } = await createInvitations(
        [{ ...draft, ...(clubId ? { clubId } : {}), override: override === 'yes' }],
        token ? { Authorization: `Bearer ${token}` } : {},
      )
      if (r.ok) {
        setLinks([{ id: r.id, token: r.token, draft, firstName: record?.correspondent?.firstName, url: invitationUrl(window.location.origin, r.token), overridden: override === 'yes' }])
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

  const contact = correspondentName(record?.correspondent)
  const addressNote = reading === 'loading' ? 'Lecture de la fiche FFTT…'
    : reading === 'failed' ? 'La fiche FFTT n’a pas pu être lue : saisissez l’adresse.'
      : !record || record.affiliationNumber !== form.ffttNumber.trim() ? ''
        : !filled ? 'La FFTT ne publie pas d’adresse pour ce club.'
          : form.emails === filled ? `Adresse publiée par la FFTT${contact && ` : ${contact}`}.` : ''

  const field = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`invite-${key}`} className="block text-sm font-medium text-slate-700">{label}</label>
      <input
        id={`invite-${key}`} value={form[key]} onChange={(e) => edit(key, e.target.value)}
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
        {!links && !club && <ClubSearch clubs={clubs} onPick={pick} />}
        {links ? <div className="mt-3"><InvitationLinks links={links} onSent={onCreated} onClose={onClose} /></div> : (
          <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
            {field('clubName', 'Nom du club')}
            <div className="grid gap-4 sm:grid-cols-2">
              {field('ffttNumber', 'N° FFTT', { inputMode: 'numeric', placeholder: '8 chiffres' })}
              {field('agrNumber', 'N° AGR', { inputMode: 'numeric', placeholder: '6 chiffres' })}
            </div>
            {field('emails', 'Adresse e-mail du correspondant', { type: 'text', inputMode: 'email', autoComplete: 'off' })}
            {addressNote && <p role="status" className="text-sm text-slate-600">{addressNote}</p>}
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
