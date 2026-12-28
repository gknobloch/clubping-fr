import { useMemo, useState } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { useAuth } from '@/contexts/AuthContext'
import { clubForInvitee, invitationLinksCsv, type InvitationLink } from '@/lib/clubInvitations'
import { townFromClubName } from '@/lib/clubTown'
import { downloadFile } from '@/lib/downloadFile'
import { clubNameFromFederation } from '@/lib/ffttNames'
import {
  defaultInvitationMessage, fillInvitationMessage, INVITATION_MESSAGE_MAX, invitationMessageProblem,
} from '@/lib/invitationMessage'
import { personLabel } from '@/lib/invitedPeople'
import { sendInvitation } from '@/lib/invitationsApi'
import { profileSections } from '@/lib/profiles'

const STORAGE_KEY = 'pp-invitation-message'
/** Between two sends: a mail provider takes a few messages a second. */
const PAUSE_MS = 600

const saved = () => {
  try { return window.localStorage.getItem(STORAGE_KEY) } catch { return null }
}
const save = (text: string | null) => {
  try {
    if (text === null) window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, text)
  } catch { /* private browsing: the text proposed comes back next time */ }
}

/**
 * The links just made (#852), one per person, and the message that carries them. This is the
 * only time a link is shown: the table keeps its digest, so what is neither
 * sent, copied nor saved here has to be renewed. The dialog says so and does
 * not close on a stray click.
 *
 * Nothing leaves by itself: making a link is one step and sending it another,
 * because the address may be a real club's.
 */
export function InvitationLinks({ links, refused = [], onSent, onClose }: {
  links: InvitationLink[]
  refused?: Array<{ clubName: string; message: string }>
  onSent?: () => void
  onClose: () => void
}) {
  const { user, token, profiles } = useAuth()
  const proposed = useMemo(() => defaultInvitationMessage({
    name: [user?.firstName, user?.lastName].filter(Boolean).join(' '),
    towns: profileSections(profiles).own.flatMap((p) => {
      const town = p.clubId && p.clubName ? townFromClubName(p.clubName) : undefined
      return town ? [town] : []
    }),
    month: new Date().getMonth() + 1,
  }), [user, profiles])
  // What was rewritten last time, or null while it is the text proposed.
  const [edited, setEdited] = useState<string | null>(saved)
  const template = edited ?? proposed
  const rewrite = (text: string | null) => {
    setEdited(text)
    save(text)
  }
  const messageFor = (l: InvitationLink) => fillInvitationMessage(template, {
    clubName: clubForInvitee(clubNameFromFederation(l.draft.clubName), l.person), firstName: l.person.firstName, url: l.url,
  })

  const [copied, setCopied] = useState('')
  const [failed, setFailed] = useState(false)
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
    } catch {
      setFailed(true)
    }
  }

  const [states, setStates] = useState<Record<string, { sent: boolean; note: string }>>({})
  const [sending, setSending] = useState(false)
  const left = links.filter((l) => !states[l.token]?.sent)
  const send = async () => {
    setSending(true)
    for (const [i, l] of left.entries()) {
      if (i > 0) await new Promise((r) => setTimeout(r, PAUSE_MS))
      try {
        await sendInvitation(l.id, l.token, messageFor(l), token ? { Authorization: `Bearer ${token}` } : {})
        setStates((s) => ({ ...s, [l.token]: { sent: true, note: `Envoyée à ${l.person.email}` } }))
      } catch (e) {
        setStates((s) => ({ ...s, [l.token]: { sent: false, note: (e as Error).message } }))
      }
    }
    setSending(false)
    onSent?.()
  }
  const problem = invitationMessageProblem(template)
  const one = links.length === 1 ? links[0] : null

  return (
    <div>
      {links.length > 0 && (
        <>
          <p className="text-sm text-slate-600">
            {one ? 'Le lien est prêt, rien n’est encore parti.' : `${links.length} liens sont prêts, rien n’est encore parti.`}{' '}
            Envoyez l’invitation d’ici, ou copiez {one ? 'le lien' : 'les liens'} dans votre propre message.{' '}
            {one ? 'Il ne sera plus affiché ensuite — il faudrait en refaire un.' : 'Ils ne seront plus affichés ensuite — il faudrait les refaire.'}
          </p>
          <ul className="mt-4 max-h-[30vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {links.map((l) => (
              <li key={l.url} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-800">{clubForInvitee(l.draft.clubName, l.person)}</span>
                  <span className="block break-words text-xs text-slate-600">
                    {[personLabel(l.person), l.person.email].filter(Boolean).join(' · ')}
                  </span>
                  <span className="block truncate text-xs text-slate-500">{l.url}</span>
                  {states[l.token] && (
                    <span role="status" className={`block break-words text-xs ${states[l.token].sent ? 'text-green-800' : 'text-red-700'}`}>
                      {states[l.token].note}
                    </span>
                  )}
                </span>
                <button
                  type="button" onClick={() => void copy(l.url)}
                  aria-label={`Copier le lien — ${l.draft.clubName}, ${l.person.email}`}
                  className={`shrink-0 text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
                >
                  {copied === l.url ? 'Copié' : 'Copier'}
                </button>
              </li>
            ))}
          </ul>

          <label htmlFor="invitation-message" className="mt-4 block text-sm font-medium text-slate-700">Message de l’invitation</label>
          <textarea
            id="invitation-message" rows={8} value={template} maxLength={INVITATION_MESSAGE_MAX - 500}
            onChange={(e) => rewrite(e.target.value)} aria-describedby="invitation-message-hint"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
          />
          <p id="invitation-message-hint" className="text-xs text-slate-500">
            {'{prénom}, {club} et {lien} sont remplacés pour chaque personne : son lien n’est qu’à elle. Les réponses arrivent à votre adresse.'}
            {edited !== null && (
              <>
                {' '}
                <button type="button" onClick={() => rewrite(null)} className={`font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
                  Revenir au texte proposé
                </button>
              </>
            )}
          </p>
          {problem && <p role="alert" className="mt-2 text-sm text-red-800">{problem}</p>}
        </>
      )}
      {failed && <p role="alert" className="mt-3 text-sm text-red-800">La copie n’a pas abouti. Sélectionnez le texte à la main.</p>}
      {refused.length > 0 && (
        <div role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-medium">Sans invitation :</p>
          <ul className="mt-1 space-y-1">
            {refused.map((r, i) => <li key={i}>{r.clubName || 'Sans nom'} — {r.message}</li>)}
          </ul>
        </div>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {links.length > 0 && (
          <>
            {one && (
              <button type="button" className={NEUTRAL_BUTTON_CLASS} disabled={!!problem} onClick={() => void copy(messageFor(one))}>
                {copied === messageFor(one) ? 'Message copié' : 'Copier le message'}
              </button>
            )}
            {!one && (
              <button
                type="button" className={NEUTRAL_BUTTON_CLASS}
                onClick={() => downloadFile('invitations-club-ping.csv', invitationLinksCsv(links), 'text/csv;charset=utf-8')}
              >
                Télécharger le CSV
              </button>
            )}
            {left.length > 0 && (
              <button
                type="button" disabled={sending || !!problem} onClick={() => void send()}
                className={`${PRIMARY_BUTTON_CLASS} disabled:opacity-50`}
              >
                {sending ? 'Envoi…' : left.length > 1 ? `Envoyer les ${left.length} invitations` : 'Envoyer l’invitation'}
              </button>
            )}
          </>
        )}
        <button type="button" onClick={onClose} className={NEUTRAL_BUTTON_CLASS}>Fermer</button>
      </div>
    </div>
  )
}
