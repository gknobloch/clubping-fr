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
import { parseAgrClub } from '@/lib/agrDirectory'
import type { FoundClub } from '@/lib/clubSearch'
import { AGR_68_ORGANIZATION_ID, AGR_FEDERATION_ID, clubAffiliations } from '@/lib/federations'
import { correspondentName, fetchClubDetailXmlFromBrowser, parseClubDetailXml, type FfttClubDetail } from '@/lib/ffttClub'
import { normalizePersonName } from '@/lib/ffttPlayers'
import { createInvitations, type InvitationError } from '@/lib/invitationsApi'
import type { Club } from '@/types'

/** What a federation publishes of a club, whichever it is. */
interface PublishedRecord {
  number: string
  emails: string[]
  /** « Léa Dubois », and the first name alone for the message. */
  contact: string
  firstName?: string
  venue?: NonNullable<InvitationDraft['venue']>
}

const recordOfFftt = (d: FfttClubDetail | null): PublishedRecord | null => d && {
  number: d.affiliationNumber, emails: parseEmails(d.correspondent?.email ?? ''),
  contact: correspondentName(d.correspondent), firstName: d.correspondent?.firstName,
  venue: { label: d.venueLabel, street: d.street, postalCode: d.postalCode, city: d.city },
}

const recordOfAgr = (html: string): PublishedRecord | null => {
  const c = parseAgrClub(html)
  if (!c) return null
  // « Léa DUBOIS »: the first name is what comes before the capitals.
  const words = c.correspondent.split(' ').filter(Boolean)
  const at = words.findIndex((w) => !/\p{Ll}/u.test(w))
  const firstName = (at < 0 ? words.slice(0, 1) : words.slice(0, at)).join(' ')
  const lastName = normalizePersonName((at < 0 ? words.slice(1) : words.slice(at)).join(' '))
  return {
    number: c.number, emails: parseEmails(c.emails.join(', ')),
    contact: `${firstName} ${lastName}`.trim(), firstName: firstName || undefined,
    ...(c.venue ? { venue: c.venue } : {}),
  }
}

/**
 * Invite one club (#852), from `/clubs` or `/demandes`. Given a club, its
 * identity is the one we have and only the address is asked for. Otherwise it
 * is looked up, or typed.
 *
 * Either way its federation's record is read for the correspondent's address —
 * the FFTT's, or the AGR Haut-Rhin's for a club of its alone (#857) —, which is
 * only ever a proposal: an address typed here is never replaced.
 */
export function InviteClubDialog({ club, onClose, onCreated }: { club?: Club; onClose: () => void; onCreated?: () => void }) {
  const { token } = useAuth()
  const { clubs, fetchAgrDirectory } = useAppData()
  const agr = club && clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID)
  const [form, setForm] = useState({
    clubName: club?.displayName ?? '', ffttNumber: club?.affiliationNumber ?? '',
    agrNumber: agr?.affiliationNumber ?? '', emails: '',
  })
  const [picked, setPicked] = useState<FoundClub | null>(null)
  const [record, setRecord] = useState<PublishedRecord | null>(null)
  /** Which federation is being read, or was: the note under the address names it. */
  const [source, setSource] = useState<'FFTT' | 'AGR'>('FFTT')
  const [reading, setReading] = useState<'' | 'loading' | 'failed'>('')
  /** The address its federation filled in; anything else in the field was typed. */
  const [filled, setFilled] = useState('')
  /** The number last read: a slower answer for another club is dropped. */
  const wanted = useRef('')
  const [attach, setAttach] = useState(true)
  const [override, setOverride] = useState<'no' | 'asked' | 'yes'>('no')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<InvitationLink[] | null>(null)

  const readRecord = async (c: { ffttNumber: string; agrNumber: string; organizationId: string }, known?: FfttClubDetail) => {
    const onAgrSite = !c.ffttNumber && c.organizationId === AGR_68_ORGANIZATION_ID
    const number = c.ffttNumber || (onAgrSite ? c.agrNumber : '')
    wanted.current = number
    setSource(onAgrSite ? 'AGR' : 'FFTT')
    setRecord(null)
    setForm((f) => (f.emails === filled ? { ...f, emails: '' } : f))
    setFilled('')
    setReading(number && !known ? 'loading' : '')
    if (!number) return
    const page = known ? null : onAgrSite
      ? await fetchAgrDirectory({ page: 'club', club: number })
      : await fetchClubDetailXmlFromBrowser(number)
    if (wanted.current !== number) return
    const detail = known ? recordOfFftt(known) : page ? (onAgrSite ? recordOfAgr(page) : recordOfFftt(parseClubDetailXml(page))) : null
    setReading(detail ? '' : 'failed')
    if (!detail) return
    setRecord(detail)
    const address = detail.emails.join(', ')
    setFilled(address)
    if (address) setForm((f) => (f.emails.trim() ? f : { ...f, emails: address }))
  }
  // The club it was opened on: its address is one read away.
  useEffect(() => {
    if (club) {
      void readRecord({
        ffttNumber: club.affiliationNumber, agrNumber: agr?.affiliationNumber ?? '',
        organizationId: agr?.organizationId || agrOrganizationId('', agr?.affiliationNumber ?? ''),
      })
    }
    return () => { wanted.current = '' }
    // Opened once, for one club.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pick = (c: FoundClub, detail?: FfttClubDetail) => {
    setPicked(c)
    setError('')
    setOverride('no')
    setForm((f) => ({ ...f, clubName: c.clubName, ffttNumber: c.ffttNumber, agrNumber: c.agrNumber }))
    void readRecord({ ...c, organizationId: c.organizationId || agrOrganizationId('', c.agrNumber) }, detail)
  }
  const edit = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    // A detail corrected by hand may make it another club than the one picked.
    if (picked && key !== 'emails' && picked[key]) setPicked(null)
  }

  const agrNumber = form.agrNumber.trim()
  const shownNumber = source === 'AGR' ? agrNumber : form.ffttNumber.trim()
  const draft: InvitationDraft = {
    ...EMPTY_DRAFT, clubName: form.clubName.trim(), ffttNumber: form.ffttNumber.trim(), agrNumber,
    agrName: agr?.name ?? picked?.agrName ?? '',
    organizationId: (agr?.organizationId ?? picked?.organizationId) || (agrNumber ? agrOrganizationId('', agrNumber) : ''),
    emails: parseEmails(form.emails),
    // Only while it is still the club on screen.
    ...(record?.venue && record.number === shownNumber ? { venue: record.venue } : {}),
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
        setLinks([{ id: r.id, token: r.token, draft, firstName: record?.firstName, url: invitationUrl(window.location.origin, r.token), overridden: override === 'yes' }])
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

  const contact = record?.contact ?? ''
  const the = source === 'AGR' ? 'l’AGR' : 'la FFTT'
  const addressNote = reading === 'loading' ? `Lecture de la fiche ${source}…`
    : reading === 'failed' ? `La fiche ${source} n’a pas pu être lue : saisissez l’adresse.`
      : !record || record.number !== shownNumber ? ''
        : !filled ? `${the.charAt(0).toUpperCase()}${the.slice(1)} ne publie pas d’adresse pour ce club.`
          : form.emails === filled ? `Adresse publiée par ${the}${contact && ` : ${contact}`}.` : ''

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
