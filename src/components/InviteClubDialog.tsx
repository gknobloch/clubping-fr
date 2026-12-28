import { useEffect, useRef, useState, type FormEvent } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { ClubSearch } from '@/components/ClubSearch'
import { InvitationLinks } from '@/components/InvitationLinks'
import { ModalShell } from '@/components/ModalShell'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import {
  administeredFederations, agrOrganizationId, draftRefusal, invitedFederations, EMPTY_DRAFT, INVITATION_REFUSAL_MESSAGES, linksOf, possibleClub,
  type InvitationDraft, type InvitationLink,
} from '@/lib/clubInvitations'
import { clubAdminsOf, MAX_CLUB_ADMINS } from '@/lib/clubAdmins'
import type { FoundClub } from '@/lib/clubSearch'
import { agrSiteOf } from '@/lib/agrSites'
import { isValidAffiliationNumber } from '@/lib/clubAdminRequests'
import { AGR_FEDERATION_ID, clubAffiliations, FFTT_FEDERATION_ID } from '@/lib/federations'
import {
  fetchClubDetailXmlFromBrowser, fetchClubSearchXmlFromBrowser, parseClubDetailXml, type FfttClubDetail,
} from '@/lib/ffttClub'
import {
  nameFromEmail, NO_ONE, parseEmails, personLabel, reachablePeople, splitAddresses, type InvitedPerson,
} from '@/lib/invitedPeople'
import { createInvitations, type InvitationError } from '@/lib/invitationsApi'
import {
  federationsNaming, holderOf, leftOut, namedByBoth, organizationOf, peopleOfBoth, readOtherFederation, recordOfAgr, recordOfFftt,
  type PublishedRecord, type PublishedSource,
} from '@/lib/otherFederation'
import type { Club } from '@/types'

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
 *
 * The club's record in the other federation is looked up beside it. The same
 * correspondent there makes one invitation for both; another one keeps them
 * apart, unless invited here too (`otherFederation.ts`). A club that has both
 * numbers is known to be one: both records are read, and both correspondents
 * proposed.
 *
 * Each administers the side of the club their federation names them for (#877),
 * and both when both do; the boxes under their name say so, and are the admin's
 * to change.
 */
export function InviteClubDialog({ club, onClose, onCreated }: { club?: Club; onClose: () => void; onCreated?: () => void }) {
  const { token } = useAuth()
  const { clubs, users = [], fetchAgrDirectory } = useAppData()
  const agr = club && clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID)
  const [form, setForm] = useState({
    clubName: club?.displayName ?? '', ffttNumber: club?.affiliationNumber ?? '',
    agrNumber: agr?.affiliationNumber ?? '',
  })
  const [people, setPeople] = useState<InvitedPerson[]>([NO_ONE])
  const [picked, setPicked] = useState<FoundClub | null>(null)
  /** What was read of it, the FFTT's first: one record, or two for a club with both numbers. */
  const [read, setRead] = useState<PublishedRecord[]>([])
  /** The federations being read, and those that did not answer: the note above the addresses names them. */
  const [reading, setReading] = useState<PublishedSource[]>([])
  const [unread, setUnread] = useState<PublishedSource[]>([])
  /** Those its federation filled in, untouched while they are the very same list. */
  const [filled, setFilled] = useState<InvitedPerson[] | null>(null)
  /** The numbers last read: a slower answer for another club is dropped. */
  const wanted = useRef('')
  const lookedUp = useRef('')
  /** The club in its other federation, and the number it was looked up for. */
  const [other, setOther] = useState<{ of: string; record: PublishedRecord } | null>(null)
  const [both, setBoth] = useState(true)
  const [attach, setAttach] = useState<boolean | null>(null)
  const [override, setOverride] = useState<'no' | 'asked' | 'yes'>('no')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<InvitationLink[] | null>(null)

  const readRecord = async (c: { ffttNumber: string; agrNumber: string; organizationId: string }, known?: FfttClubDetail) => {
    const agrSite = c.agrNumber ? agrSiteOf(c.organizationId) : null
    const asked: PublishedSource[] = [...(c.ffttNumber ? ['FFTT' as const] : []), ...(agrSite ? ['AGR' as const] : [])]
    const numbers = `${c.ffttNumber}/${agrSite ? c.agrNumber : ''}`
    wanted.current = numbers
    setRead([])
    setUnread([])
    setPeople((p) => (p === filled ? [NO_ONE] : p))
    setFilled(null)
    setReading(asked)
    const readFftt = async () => {
      if (known || !c.ffttNumber) return recordOfFftt(known ?? null)
      const xml = await fetchClubDetailXmlFromBrowser(c.ffttNumber)
      return xml ? recordOfFftt(parseClubDetailXml(xml)) : null
    }
    const readAgr = async () => {
      const page = agrSite && await fetchAgrDirectory({ page: 'club', club: c.agrNumber }, agrSite)
      return page ? recordOfAgr(page) : null
    }
    const found = (await Promise.all([readFftt(), readAgr()])).filter((x): x is PublishedRecord => !!x)
    if (wanted.current !== numbers) return
    setReading([])
    setRead(found)
    setUnread(asked.filter((a) => !found.some((x) => x.source === a)))
    const theirs = peopleOfBoth(found).slice(0, MAX_CLUB_ADMINS)
    if (theirs.length === 0) return
    setFilled(theirs)
    setPeople((p) => (p.some((x) => x.email.trim()) ? p : theirs))
  }
  const readOther = async (c: Pick<FoundClub, 'clubName' | 'ffttNumber' | 'agrNumber' | 'agrName' | 'organizationId'>) => {
    const of = c.ffttNumber || c.agrNumber
    lookedUp.current = of
    setOther(null)
    setBoth(true)
    const found = await readOtherFederation(c, {
      agr: fetchAgrDirectory, ffttSearch: fetchClubSearchXmlFromBrowser, ffttClub: fetchClubDetailXmlFromBrowser,
    })
    if (found && lookedUp.current === of) setOther({ of, record: found })
  }
  // The club it was opened on: its address is one read away.
  useEffect(() => {
    if (club) {
      const known = {
        clubName: club.displayName, ffttNumber: club.affiliationNumber, agrNumber: agr?.affiliationNumber ?? '',
        agrName: agr?.name ?? '', organizationId: agr?.organizationId || agrOrganizationId('', agr?.affiliationNumber ?? ''),
      }
      void readRecord(known)
      void readOther(known)
    }
    return () => { wanted.current = ''; lookedUp.current = '' }
    // Opened once, for one club.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pick = (c: FoundClub | null, { detail, offered }: { detail?: FfttClubDetail; offered: boolean }) => {
    setPicked(c)
    setError('')
    setOverride('no')
    setForm({ clubName: c?.clubName ?? '', ffttNumber: c?.ffttNumber ?? '', agrNumber: c?.agrNumber ?? '' })
    setAttach(null)
    const known = { ...(c ?? NO_CLUB), organizationId: c?.organizationId || (c?.agrNumber ? agrOrganizationId('', c.agrNumber) : '') }
    void readRecord(known, detail)
    // Its other federation's line was in the list: ticked or not, that was the answer.
    if (c && !offered) return void readOther(known)
    lookedUp.current = ''
    setOther(null)
  }
  const edit = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    // A detail corrected by hand may make it another club than the one picked.
    if (picked && picked[key]) setPicked(null)
    // The second number typed beside the first: the same club, so both are read.
    const [fftt, agrN] = [key === 'ffttNumber' ? value : form.ffttNumber, key === 'agrNumber' ? value : form.agrNumber].map((n) => n.trim())
    if (key !== 'clubName' && isValidAffiliationNumber(fftt) && /^\d{6}$/.test(agrN)) {
      void readRecord({ ffttNumber: fftt, agrNumber: agrN, organizationId: agrOrganizationId('', agrN) })
    }
  }
  const invite = (more: InvitedPerson[]) => setPeople((list) =>
    [...list.filter((p) => p !== NO_ONE && (p.email.trim() || personLabel(p))), ...more].slice(0, MAX_CLUB_ADMINS))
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

  const invited = reachablePeople(people)
  const typed = { ffttNumber: form.ffttNumber.trim(), agrNumber: form.agrNumber.trim() }
  // Only while they are still the club on screen.
  const records = read.filter((x) => x.number === (x.source === 'AGR' ? typed.agrNumber : typed.ffttNumber))
  const forgotten = leftOut(invited, records)
  // Only while it is still the club on screen, with no second number typed.
  const beside = other && other.of === (typed.ffttNumber || typed.agrNumber) && !(typed.ffttNumber && typed.agrNumber)
    ? other.record : null
  const besideHolder = beside && holderOf(beside, clubs)
  /** Both are records of ours: one has to be merged into the other first (#730). */
  const twoRecords = !!besideHolder && !!(club ?? picked?.clubId)
  /** Whom this federation names, whatever address was typed over theirs. */
  const listed = records.length > 0 ? personLabel(records[0].contact) : ''
  const shared = beside ? namedByBoth([...(listed ? [{ email: '', ...records[0].contact }] : []), ...invited], beside) : []
  const covered = beside && !twoRecords && shared.length > 0 && both ? beside : null

  const ffttNumber = typed.ffttNumber || (covered?.source === 'FFTT' ? covered.number : '')
  const agrNumber = typed.agrNumber || (covered?.source === 'AGR' ? covered.number : '')
  // Known by its AGR name until the FFTT's record of it is read: that one prevails.
  const ffttName = [...records, ...(covered ? [covered] : [])].find((x) => x.source === 'FFTT')?.name
  const clubName = (picked && !picked.clubId && !picked.ffttNumber && form.clubName === picked.clubName && ffttName) || form.clubName
  const naming = [...records, ...(covered ? [covered] : [])]
  /** What was ticked for them, or what the federations say of them. */
  const runs = (p: InvitedPerson) =>
    administeredFederations({ federations: p.federations ?? federationsNaming(p, naming) }, { ffttNumber, agrNumber })
  const sides = invitedFederations({ ffttNumber, agrNumber })
  const venue = records.find((x) => x.venue && (x.venue.street || x.venue.city))?.venue
  const draft: InvitationDraft = {
    ...EMPTY_DRAFT, clubName: clubName.trim(), ffttNumber, agrNumber,
    agrName: agr?.name || picked?.agrName || [...records, ...(covered ? [covered] : [])].find((x) => x.source === 'AGR')?.name || '',
    organizationId: (agr?.organizationId ?? picked?.organizationId)
      || (covered?.source === 'AGR' ? organizationOf(covered) : agrNumber ? agrOrganizationId('', agrNumber) : ''),
    people: invited.map(({ federations: _ticked, ...p }) => {
      const theirs = runs({ ...p, ...(_ticked ? { federations: _ticked } : {}) })
      return theirs.length < sides.length ? { ...p, federations: theirs } : p
    }),
    ...(venue ? { venue } : {}),
  }
  // The same club under a name the numbers do not reach: asked, not assumed.
  const known = clubs.some((c) => (draft.ffttNumber && c.affiliationNumber === draft.ffttNumber)
    || (agrNumber && clubAffiliations(c).some((a) => a.federationId === AGR_FEDERATION_ID && a.affiliationNumber === agrNumber)))
  const possible = !club && !picked?.clubId && !known && draft.clubName ? possibleClub(draft, clubs) : undefined
  // The other federation's own record of it is the question above, not this one.
  const maybe = possible && possible.id !== besideHolder?.id ? possible : undefined
  // Somebody else runs it already: that is another club until told otherwise.
  const runners = maybe ? clubAdminsOf(users, maybe.id) : []
  const attached = attach ?? (runners.length === 0
    || namedByBoth(invited, { people: runners.map((u) => ({ email: u.email ?? '', firstName: u.firstName ?? '', lastName: u.lastName ?? '' })), contact: NO_ONE }).length > 0)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const invalid = draftRefusal(draft)
    const wrong = people.find((p) => p.email.trim() && parseEmails(p.email).length === 0)
    if (wrong && !invalid) return setError(`« ${wrong.email.trim()} » n’est pas une adresse e-mail.`)
    if (invalid) return setError(INVITATION_REFUSAL_MESSAGES[invalid])
    setBusy(true)
    setError('')
    try {
      const clubId = club?.id ?? picked?.clubId ?? (attached ? maybe?.id : undefined)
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

  const addressNote = readingNote(reading, unread, records, people === filled)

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
            {field('clubName', 'Nom du club', { value: clubName })}
            <div className="grid gap-4 sm:grid-cols-2">
              {field('ffttNumber', 'N° FFTT', { inputMode: 'numeric', placeholder: '8 chiffres' })}
              {field('agrNumber', 'N° AGR', { inputMode: 'numeric', placeholder: '6 chiffres' })}
            </div>
            <fieldset>
              <legend className="text-sm font-medium text-slate-700">Personnes invitées</legend>
              <p className="text-xs text-slate-500">
                Chacune reçoit son propre lien et devient administratrice du club
                {sides.length > 1 && ', pour les fédérations cochées sous son nom'}. Seul le
                propriétaire de l’adresse peut accepter.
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
                      {sides.length > 1 && (
                        <div role="group" aria-label={`Administre${n}`} className="flex flex-wrap items-center gap-x-4 text-sm text-slate-700">
                          Administre :
                          {sides.map((f) => {
                            const theirs = runs(p)
                            const on = theirs.includes(f)
                            return (
                              <label key={f} className="flex min-h-11 items-center gap-2 md:min-h-0">
                                {/* The last one stays: a link that gives nothing is no invitation. */}
                                <input
                                  type="checkbox" checked={on} disabled={on && theirs.length === 1} className="h-5 w-5 md:h-4 md:w-4"
                                  onChange={() => editPerson(i, { federations: on ? theirs.filter((x) => x !== f) : [...theirs, f] })}
                                />
                                {f === FFTT_FEDERATION_ID ? 'FFTT' : 'AGR'}
                              </label>
                            )
                          })}
                        </div>
                      )}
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
            {beside && (
              <OtherFederation
                record={beside} holder={twoRecords ? besideHolder?.displayName : undefined} shared={shared} listed={!!listed} both={both} onBoth={setBoth}
                canAdd={invited.length < MAX_CLUB_ADMINS} onAdd={() => invite(beside.people)}
              />
            )}
            {forgotten && (
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                <p>
                  {personLabel(forgotten.contact) ? `Correspondant ${AT[forgotten.source]} : ${personLabel(forgotten.contact)}` : `Adresse publiée par ${THE[forgotten.source]} : ${forgotten.people[0].email}`}
                  {forgotten.people.length > 0 ? ', sans invitation pour l’instant.' : ', sans adresse publiée : ajoutez-la pour l’inviter aussi.'}
                </p>
                {forgotten.people.length > 0 && invited.length < MAX_CLUB_ADMINS && (
                  <button type="button" onClick={() => invite(forgotten.people)} className={`mt-1 text-left font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
                    L’inviter aussi
                  </button>
                )}
              </div>
            )}
            {maybe && (
              <label className="flex min-h-11 items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={attached} onChange={(e) => setAttach(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 md:h-4 md:w-4" />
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
              <button type="submit" disabled={busy || reading.length > 0 || override === 'asked'} className={`${PRIMARY_BUTTON_CLASS} disabled:opacity-50`}>
                {busy ? 'Création…' : draft.people.length > 1 ? `Créer les ${draft.people.length} liens` : 'Créer le lien'}
              </button>
            </div>
          </form>
        )}
      </div>
    </ModalShell>
  )
}

const THE = { FFTT: 'la FFTT', AGR: 'l’AGR' } as const
const AT = { FFTT: 'à la FFTT', AGR: 'à l’AGR' } as const

const NO_CLUB: FoundClub = { clubName: '', ffttNumber: '', agrNumber: '', agrName: '', organizationId: '' }

/** Where the addresses proposed come from, or why there is none. */
function readingNote(reading: PublishedSource[], unread: PublishedSource[], records: PublishedRecord[], proposed: boolean): string {
  if (reading.length > 0) return `Lecture ${reading.length > 1 ? 'des fiches' : 'de la fiche'} ${reading.join(' et ')}…`
  const failed = unread.length === 0 ? ''
    : `${unread.length > 1 ? 'Les fiches' : 'La fiche'} ${unread.join(' et ')} n’${unread.length > 1 ? 'ont pas pu être lues' : 'a pas pu être lue'} : ${
      records.length > 0 ? 'ajoutez son correspondant.' : 'saisissez l’adresse.'}`
  const mute = records.filter((r) => r.people.length === 0)
  const named = records.filter((r) => personLabel(r.contact))
  const one = named.length > 0 && named.every((r) => namedByBoth([named[0].contact], r).length > 0)
  const theirs = peopleOfBoth(records)
  const addresses = theirs.length
  return [
    proposed && addresses > 0 && `${addresses > 1 ? 'Adresses publiées' : 'Adresse publiée'} par ${
      records.filter((r) => r.people.some((p) => theirs.includes(p))).map((r) => THE[r.source]).join(' et ')}.`,
    proposed && addresses > 0 && named.length > 0 && (one ? `Correspondant : ${personLabel(named[0].contact)}.`
      : `Correspondants : ${named.map((r) => `${personLabel(r.contact)} (${r.source})`).join(', ')}.`),
    ...mute.map((r) => `${THE[r.source].charAt(0).toUpperCase()}${THE[r.source].slice(1)} ne publie pas d’adresse pour ce club.`),
    failed,
  ].filter(Boolean).join(' ')
}

/**
 * The club in its other federation. The same person there is the same club.
 * Without one, the match is a name or a town — Colmar's three clubs of the FFTT
 * all find the AGR's one — so it is a question, and the two stay apart.
 */
function OtherFederation({ record, holder, shared, listed, both, onBoth, canAdd, onAdd }: {
  record: PublishedRecord
  /** Our second record of the club, when each federation has its own. */
  holder?: string
  shared: InvitedPerson[]
  /** Whether this federation names a correspondent, for theirs to be another one. */
  listed: boolean
  both: boolean
  onBoth: (both: boolean) => void
  canAdd: boolean
  onAdd: () => void
}) {
  const [there, here] = record.source === 'AGR' ? ['à l’AGR', 'la FFTT'] : ['à la FFTT', 'l’AGR']
  if (shared.length > 0) {
    const club = `Le club est aussi ${there}, n° ${record.number}, avec ${personLabel(shared[0]) || shared[0].email}`
    if (holder) {
      return (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          {club}, mais dans une autre fiche : « {holder} ». Cette invitation ne couvre que {here}. Pour les réunir, fusionnez d’abord les deux fiches.
        </p>
      )
    }
    return (
      <label className="flex min-h-11 items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={both} onChange={(e) => onBoth(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 md:h-4 md:w-4" />
        <span>{club} : l’invitation couvre les deux fédérations</span>
      </label>
    )
  }
  if (holder) return null
  const contact = personLabel(record.contact)
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
      <p>
        Le même club {there} ? « {record.name} », n° {record.number}
        {contact && `, ${listed ? 'avec un autre correspondant' : 'correspondant'} : ${contact}`}. Cette invitation ne couvre que {here}.
      </p>
      {canAdd && record.people.length > 0 && (
        <button type="button" onClick={onAdd} className={`mt-1 text-left font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
          C’est le même club : l’inviter aussi, pour l{record.source === 'AGR' ? '’AGR' : 'a FFTT'}
        </button>
      )}
    </div>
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
