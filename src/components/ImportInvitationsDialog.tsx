import { useMemo, useState } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { InvitationLinks } from '@/components/InvitationLinks'
import { MergeClubDialog } from '@/components/MergeClubDialog'
import { ModalShell } from '@/components/ModalShell'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import {
  administeredFederations, draftRefusal, federationNames, findInvitedClub, INVITATION_REFUSAL_MESSAGES, invitedFederations, isOpenInvitation, linksOf,
  possibleClub, sameInvitedClub,
  type ClubInvitation, type InvitationDraft, type InvitationLink,
} from '@/lib/clubInvitations'
import { parseInvitationCsv } from '@/lib/invitationCsv'
import { personLabel } from '@/lib/invitedPeople'
import { createInvitations } from '@/lib/invitationsApi'
import type { Club } from '@/types'

/** What the review says of a line; `refused` cannot be ticked. */
interface Row {
  draft: InvitationDraft
  refused?: string
  /** Two of our clubs for this one: they are merged from here (#730). */
  twice?: [Club, Club]
  club?: Club
  maybe?: Club
  /** Said no before: invited again only if ticked by hand. */
  declined: boolean
}

/** A spreadsheet on Windows saves in its own encoding; UTF-8 says so if it is not. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** Several people for a club of two federations, and a file that does not say who runs which (#907). */
const allRunBoth = (d: InvitationDraft) =>
  d.people.length > 1 && invitedFederations(d).length > 1 && d.people.every((p) => !p.federations)

/** Invite the clubs of a CSV (#852): the file, a review, the links. */
export function ImportInvitationsDialog({ invitations, onClose, onCreated }: {
  invitations: readonly ClubInvitation[]
  onClose: () => void
  /** The list has changed: links made, invitations sent. */
  onCreated: () => void
}) {
  const { token } = useAuth()
  const { clubs } = useAppData()
  const [drafts, setDrafts] = useState<InvitationDraft[] | null>(null)
  const [chosen, setChosen] = useState<Set<number>>(new Set())
  const [attached, setAttached] = useState<Set<number>>(new Set())
  const [merging, setMerging] = useState<{ row: number; clubs: [Club, Club] } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ links: InvitationLink[]; refused: Array<{ clubName: string; message: string }> } | null>(null)

  const review = useMemo(() => (list: InvitationDraft[]): Row[] => list.map((draft) => {
    const invalid = draftRefusal(draft)
    if (invalid) return { draft, declined: false, refused: INVITATION_REFUSAL_MESSAGES[invalid] }
    const match = findInvitedClub(draft, clubs)
    const same = invitations.filter((i) => sameInvitedClub(i, draft))
    const declined = same.some((i) => i.status === 'declined')
    if (match.kind === 'duplicates') {
      const [a, b] = clubs.filter((c) => match.clubIds.includes(c.id))
      return { draft, declined, refused: INVITATION_REFUSAL_MESSAGES.duplicate_clubs, twice: [a, b] }
    }
    if (match.kind === 'conflict') return { draft, declined, refused: INVITATION_REFUSAL_MESSAGES.number_conflict }
    return {
      draft,
      declined,
      ...(same.some((i) => isOpenInvitation(i.status)) ? { refused: INVITATION_REFUSAL_MESSAGES.already_invited } : {}),
      ...(match.kind === 'found'
        ? { club: clubs.find((c) => c.id === match.clubId) }
        : { maybe: possibleClub(draft, clubs) }),
    }
  }), [clubs, invitations])
  const rows = useMemo(() => review(drafts ?? []), [review, drafts])

  const load = async (file: File | undefined) => {
    if (!file) return
    setError('')
    const parsed = parseInvitationCsv(await readText(file))
    if (!parsed.ok) return setError(`Colonnes introuvables : ${parsed.missing.join(', ')}.`)
    if (parsed.drafts.length === 0) return setError('Ce fichier ne contient aucun club.')
    const reviewed = review(parsed.drafts)
    setDrafts(parsed.drafts)
    setChosen(new Set(reviewed.flatMap((r, i) => (r.refused || r.declined ? [] : [i]))))
    setAttached(new Set(reviewed.flatMap((r, i) => (r.maybe ? [i] : []))))
  }

  const toggle = (set: typeof setChosen, i: number) =>
    set((prev) => {
      const next = new Set(prev)
      if (!next.delete(i)) next.add(i)
      return next
    })

  const create = async () => {
    setBusy(true)
    setError('')
    const sent = rows.flatMap((r, i) => (chosen.has(i) && !r.refused ? [{ ...r, i }] : []))
    try {
      const { results } = await createInvitations(
        sent.map(({ draft, club, maybe, declined, i }) => {
          const clubId = club?.id ?? (attached.has(i) ? maybe?.id : undefined)
          return { ...draft, ...(clubId ? { clubId } : {}), override: declined }
        }),
        token ? { Authorization: `Bearer ${token}` } : {},
      )
      const links: InvitationLink[] = []
      const refused: Array<{ clubName: string; message: string }> = []
      results.forEach((r, n) => {
        const { draft, declined } = sent[n]
        if (r.ok) links.push(...linksOf(window.location.origin, r.id, draft, r.links, declined))
        else refused.push({ clubName: draft.clubName, message: r.message })
      })
      setDone({ links, refused })
      onCreated()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const count = rows.reduce((n, r, i) => n + (chosen.has(i) && !r.refused ? r.draft.people.length : 0), 0)

  return (
    <>
    <ModalShell onClose={onClose} labelledBy="import-invitations-title">
      <div className="w-full max-w-2xl rounded-xl bg-white p-6 shadow-lg">
        <h2 id="import-invitations-title" className="font-display text-lg font-semibold text-slate-800">Inviter des clubs</h2>
        {done ? <div className="mt-3"><InvitationLinks {...done} onSent={onCreated} onClose={onClose} /></div> : (
          <>
            <p className="mt-2 text-sm text-slate-600">
              Un fichier CSV, une ligne par club et un lien par adresse, avec les colonnes <strong>Club</strong>, <strong>N° FFTT</strong> et/ou{' '}
              <strong>N° AGR</strong>, <strong>Emails</strong>. Facultatives : Correspondant, Organisation, Nom AGR, Salle,
              Adresse, Code postal, Ville. Pour un club des deux fédérations, <strong>Emails FFTT</strong> et{' '}
              <strong>Emails AGR</strong> (avec Correspondant FFTT et Correspondant AGR) disent qui administre laquelle.
            </p>
            <label className="mt-3 block text-sm font-medium text-slate-700" htmlFor="invitations-file">Fichier CSV</label>
            <input
              id="invitations-file" type="file" accept=".csv,text/csv" className="mt-1 block min-h-11 w-full text-sm text-slate-600 md:min-h-0"
              onChange={(e) => void load(e.target.files?.[0])}
            />
            {drafts && (
              <ul className="mt-4 max-h-[45vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                {rows.map((r, i) => (
                  <li key={i} className="px-3 py-2">
                    <label className="flex min-h-11 items-center gap-3 md:min-h-0 md:items-start">
                      <input
                        type="checkbox" checked={chosen.has(i) && !r.refused} disabled={!!r.refused}
                        onChange={() => toggle(setChosen, i)} className="h-5 w-5 shrink-0 md:mt-0.5 md:h-4 md:w-4"
                      />
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="font-medium text-slate-800">{r.draft.clubName || 'Sans nom'}</span>{' '}
                        <span className="text-slate-500">
                          {[r.draft.ffttNumber && `FFTT ${r.draft.ffttNumber}`, r.draft.agrNumber && `AGR ${r.draft.agrNumber}`].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </label>
                    <div className="ml-8 space-y-0.5 text-sm md:ml-7">
                      {r.draft.people.length === 0 ? <p className="text-slate-500">Aucune adresse</p> : (
                        <ul className="list-disc pl-4 text-slate-600 marker:text-slate-400">
                          {r.draft.people.map((p) => (
                            <li key={p.email} className="break-words">
                              <span className="font-medium">{federationNames(administeredFederations(p, r.draft))}</span>
                              {' : '}{[personLabel(p), p.email].filter(Boolean).join(' · ')}
                            </li>
                          ))}
                        </ul>
                      )}
                      {!r.refused && allRunBoth(r.draft) && (
                        <p className="text-amber-700">
                          Chaque personne administrera la FFTT et l’AGR : le fichier ne dit pas qui s’occupe de laquelle.
                        </p>
                      )}
                      {r.refused ? <p className="text-red-700">{r.refused}</p>
                        : r.declined ? <p className="text-amber-700">{INVITATION_REFUSAL_MESSAGES.do_not_contact} Cochez pour l’inviter quand même.</p>
                        : r.club ? <p className="text-slate-500">Déjà dans l’application : {r.club.displayName}</p>
                        : !r.maybe && <p className="text-slate-500">Club à créer quand l’invitation sera acceptée</p>}
                      {r.twice && (
                        <button
                          type="button" onClick={() => setMerging({ row: i, clubs: r.twice! })}
                          className={`${TEXT_TARGET_CLASS} text-left font-medium text-accent-600 hover:underline`}
                        >
                          Fusionner « {r.twice[0].displayName} » et « {r.twice[1].displayName} »…
                        </button>
                      )}
                    </div>
                    {!r.refused && r.maybe && (
                      <label className="ml-8 flex min-h-11 items-center gap-2 text-sm text-slate-700 md:min-h-0 md:pt-1">
                        <input type="checkbox" checked={attached.has(i)} onChange={() => toggle(setAttached, i)} className="h-5 w-5 shrink-0 md:h-4 md:w-4" />
                        C’est « {r.maybe.displayName} », déjà dans l’application
                      </label>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={onClose} className={NEUTRAL_BUTTON_CLASS}>Annuler</button>
              <button type="button" onClick={() => void create()} disabled={busy || count === 0} className={`${PRIMARY_BUTTON_CLASS} disabled:opacity-50`}>
                {busy ? 'Création…' : `Créer ${count > 1 ? `${count} liens` : 'le lien'}`}
              </button>
            </div>
          </>
        )}
      </div>
    </ModalShell>
    {merging && (
      <MergeClubDialog
        club={merging.clubs[0]} withId={merging.clubs[1].id} z={40}
        // One record left, so the line can be invited: ticked like the others, unless the club said no.
        onMerged={() => { if (!rows[merging.row].declined) setChosen((prev) => new Set(prev).add(merging.row)) }}
        onClose={() => setMerging(null)}
      />
    )}
    </>
  )
}
