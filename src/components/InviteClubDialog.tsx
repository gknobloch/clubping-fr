import { useEffect, useRef, useState, type FormEvent } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { ClubSearch } from '@/components/ClubSearch'
import { InvitationLinks } from '@/components/InvitationLinks'
import { ModalShell } from '@/components/ModalShell'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import {
  agrOrganizationId, draftRefusal, EMPTY_DRAFT, INVITATION_REFUSAL_MESSAGES, linksOf, possibleClub,
  type InvitationDraft, type InvitationLink,
} from '@/lib/clubInvitations'
import { parseAgrClub } from '@/lib/agrDirectory'
import { MAX_CLUB_ADMINS } from '@/lib/clubAdmins'
import type { FoundClub } from '@/lib/clubSearch'
import { agrSiteOf } from '@/lib/agrSites'
import { AGR_FEDERATION_ID, clubAffiliations } from '@/lib/federations'
import { correspondentName, fetchClubDetailXmlFromBrowser, parseClubDetailXml, type FfttClubDetail } from '@/lib/ffttClub'
import {
  nameFromEmail, NO_ONE, parseEmails, peopleFor, personLabel, reachablePeople, splitAddresses, splitPersonName, type InvitedPerson,
} from '@/lib/invitedPeople'
import { createInvitations, type InvitationError } from '@/lib/invitationsApi'
import type { Club } from '@/types'

/** What a federation publishes of a club, whichever it is. */
interface PublishedRecord {
  number: string
  people: InvitedPerson[]
  /** « Léa Dubois »: the correspondent, whichever address is theirs. */
  contact: string
  venue?: NonNullable<InvitationDraft['venue']>
}

const recordOfFftt = (d: FfttClubDetail | null): PublishedRecord | null => d && {
  number: d.affiliationNumber, contact: correspondentName(d.correspondent),
  people: peopleFor(parseEmails(d.correspondent?.email ?? ''), d.correspondent ? [d.correspondent] : [], d.displayName),
  venue: { label: d.venueLabel, street: d.street, postalCode: d.postalCode, city: d.city },
}

const recordOfAgr = (html: string): PublishedRecord | null => {
  const c = parseAgrClub(html)
  if (!c) return null
  const contact = splitPersonName(c.correspondent)
  return {
    number: c.number, people: peopleFor(parseEmails(c.emails.join(', ')), [contact], c.name), contact: personLabel(contact),
    ...(c.venue ? { venue: c.venue } : {}),
  }
}

/**
 * Invite one club (#852), from `/clubs` or `/demandes`. Given a club, its
 * identity is the one we have and only the address is asked for. Otherwise it
 * is looked up, or typed.
 *
 * Either way its federation's record is read for the correspondent's address —
 * the FFTT's, or the AGR's for a club of its alone (#857) —, which is
 * only ever a proposal: an address typed here is never replaced.
 *
 * Each person invited gets a link of their own and becomes an administrator.
 * Their name goes with it, so they do not have to type it: the federation's
 * correspondent's, or the one their address spells (`peopleFor`).
 */
export function InviteClubDialog({ club, onClose, onCreated }: { club?: Club; onClose: () => void; onCreated?: () => void }) {
  const { token } = useAuth()
  const { clubs, fetchAgrDirectory } = useAppData()
  const agr = club && clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID)
  const [form, setForm] = useState({
    clubName: club?.displayName ?? '', ffttNumber: club?.affiliationNumber ?? '',
    agrNumber: agr?.affiliationNumber ?? '',
  })
  const [people, setPeople] = useState<InvitedPerson[]>([NO_ONE])
  const [picked, setPicked] = useState<FoundClub | null>(null)
  const [record, setRecord] = useState<PublishedRecord | null>(null)
  /** Which federation is being read, or was: the note under the address names it. */
  const [source, setSource] = useState<'FFTT' | 'AGR'>('FFTT')
  const [reading, setReading] = useState<'' | 'loading' | 'failed'>('')
  /** Those its federation filled in, untouched while they are the very same list. */
  const [filled, setFilled] = useState<InvitedPerson[] | null>(null)
  /** The number last read: a slower answer for another club is dropped. */
  const wanted = useRef('')
  const [attach, setAttach] = useState(true)
  const [override, setOverride] = useState<'no' | 'asked' | 'yes'>('no')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<InvitationLink[] | null>(null)

  const readRecord = async (c: { ffttNumber: string; agrNumber: string; organizationId: string }, known?: FfttClubDetail) => {
    const agrSite = c.ffttNumber ? null : agrSiteOf(c.organizationId)
    const number = c.ffttNumber || (agrSite ? c.agrNumber : '')
    wanted.current = number
    setSource(agrSite ? 'AGR' : 'FFTT')
    setRecord(null)
    setPeople((p) => (p === filled ? [NO_ONE] : p))
    setFilled(null)
    setReading(number && !known ? 'loading' : '')
    if (!number) return
    const page = known ? null : agrSite
      ? await fetchAgrDirectory({ page: 'club', club: number }, agrSite)
      : await fetchClubDetailXmlFromBrowser(number)
    if (wanted.current !== number) return
    const detail = known ? recordOfFftt(known) : page ? (agrSite ? recordOfAgr(page) : recordOfFftt(parseClubDetailXml(page))) : null
    setReading(detail ? '' : 'failed')
    if (!detail) return
    setRecord(detail)
    if (detail.people.length === 0) return
    setFilled(detail.people)
    setPeople((p) => (p.some((x) => x.email.trim()) ? p : detail.people))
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
    if (picked && picked[key]) setPicked(null)
  }
  const editPerson = (i: number, patch: Partial<InvitedPerson>) =>
    setPeople((list) => list.map((p, n) => (n === i ? { ...p, ...patch } : p)))
  /** An address just typed: several become as many people, and one may spell a name. */
  const readAddress = (i: number) => setPeople((list) => {
    const typed = list[i]
    const rows = splitAddresses([typed]).map((p) => (p.firstName || p.lastName ? p
      : { ...p, ...nameFromEmail(p.email.trim(), form.clubName) }))
    const same = rows.length === 1 && rows[0].firstName === typed.firstName && rows[0].lastName === typed.lastName
    return same ? list : [...list.slice(0, i), ...rows, ...list.slice(i + 1)].slice(0, MAX_CLUB_ADMINS)
  })

  const agrNumber = form.agrNumber.trim()
  const shownNumber = source === 'AGR' ? agrNumber : form.ffttNumber.trim()
  const draft: InvitationDraft = {
    ...EMPTY_DRAFT, clubName: form.clubName.trim(), ffttNumber: form.ffttNumber.trim(), agrNumber,
    agrName: agr?.name ?? picked?.agrName ?? '',
    organizationId: (agr?.organizationId ?? picked?.organizationId) || (agrNumber ? agrOrganizationId('', agrNumber) : ''),
    people: reachablePeople(people),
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
    const wrong = people.find((p) => p.email.trim() && parseEmails(p.email).length === 0)
    if (wrong && !invalid) return setError(`« ${wrong.email.trim()} » n’est pas une adresse e-mail.`)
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
        setLinks(linksOf(window.location.origin, r.id, draft, r.links, override === 'yes'))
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
          : people === filled ? `${filled.length > 1 ? 'Adresses publiées' : 'Adresse publiée'} par ${the}. ${contact && `Correspondant : ${contact}.`}`.trim() : ''

  const field = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`invite-${key}`} className="block text-sm font-medium text-slate-700">{label}</label>
      <input
        id={`invite-${key}`} value={form[key]} onChange={(e) => edit(key, e.target.value)}
        className={INPUT_CLASS}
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
            <fieldset>
              <legend className="text-sm font-medium text-slate-700">Personnes invitées</legend>
              <p className="text-xs text-slate-500">
                Chacune reçoit son propre lien et devient administratrice du club. Seul le propriétaire de l’adresse peut accepter.
              </p>
              {addressNote && <p role="status" className="mt-2 text-sm text-slate-600">{addressNote}</p>}
              <ul className="mt-2 space-y-3">
                {people.map((p, i) => {
                  const n = people.length > 1 ? ` ${i + 1}` : ''
                  return (
                    <li key={i} className="space-y-2 rounded-lg border border-slate-200 p-3">
                      <PersonField
                        label={`Adresse e-mail${n}`} value={p.email} inputMode="email" autoComplete="off"
                        onChange={(e) => editPerson(i, { email: e.target.value })} onBlur={() => readAddress(i)}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <PersonField label={`Prénom${n}`} value={p.firstName} autoComplete="off" onChange={(e) => editPerson(i, { firstName: e.target.value })} />
                        <PersonField label={`Nom${n}`} value={p.lastName} autoComplete="off" onChange={(e) => editPerson(i, { lastName: e.target.value })} />
                      </div>
                      {people.length > 1 && (
                        <button
                          type="button" onClick={() => setPeople((list) => list.filter((_, k) => k !== i))}
                          aria-label={`Retirer ${p.email || `la personne ${i + 1}`}`}
                          className={`text-sm font-medium text-slate-500 hover:text-slate-700 ${TEXT_TARGET_CLASS}`}
                        >
                          Retirer
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
              {people.length < MAX_CLUB_ADMINS && (
                <button
                  type="button" onClick={() => setPeople((list) => [...list, NO_ONE])}
                  className={`mt-1 text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
                >
                  Ajouter une personne
                </button>
              )}
            </fieldset>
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
                {busy ? 'Création…' : draft.people.length > 1 ? `Créer les ${draft.people.length} liens` : 'Créer le lien'}
              </button>
            </div>
          </form>
        )}
      </div>
    </ModalShell>
  )
}

const INPUT_CLASS =
  'mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 md:min-h-0'

function PersonField({ label, ...input }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm text-slate-700">
      {label}
      <input {...input} className={INPUT_CLASS} />
    </label>
  )
}
