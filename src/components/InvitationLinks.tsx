import { useState } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { invitationLinksCsv, type InvitationLink } from '@/lib/clubInvitations'
import { downloadFile } from '@/lib/downloadFile'

/**
 * The links just made (#852) — the only time they are shown: the table keeps
 * their digest, so what is not copied or saved here has to be renewed. The
 * dialog says so and does not close on a stray click.
 */
export function InvitationLinks({ links, refused = [], onClose }: {
  links: InvitationLink[]
  refused?: Array<{ clubName: string; message: string }>
  onClose: () => void
}) {
  const [copied, setCopied] = useState('')
  const [failed, setFailed] = useState(false)
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(url)
    } catch {
      setFailed(true)
    }
  }
  return (
    <div>
      {links.length > 0 && (
        <>
          <p className="text-sm text-slate-600">
            {links.length === 1 ? 'Le lien est prêt.' : `${links.length} liens sont prêts.`} Club Ping n’envoie pas
            l’invitation : joignez le lien à votre message. Il ne sera plus affiché ensuite — il faudrait en refaire un.
          </p>
          <ul className="mt-4 max-h-[45vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {links.map(({ draft, url }) => (
              <li key={url} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-800">{draft.clubName}</span>
                  <span className="block truncate text-xs text-slate-500">{url}</span>
                </span>
                <button
                  type="button" onClick={() => void copy(url)}
                  aria-label={`Copier le lien — ${draft.clubName}`}
                  className={`shrink-0 text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
                >
                  {copied === url ? 'Copié' : 'Copier'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {failed && <p role="alert" className="mt-3 text-sm text-red-800">La copie n’a pas abouti. Sélectionnez le lien à la main.</p>}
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
          <button
            type="button" className={PRIMARY_BUTTON_CLASS}
            onClick={() => downloadFile('invitations-club-ping.csv', invitationLinksCsv(links), 'text/csv;charset=utf-8')}
          >
            Télécharger le CSV
          </button>
        )}
        <button type="button" onClick={onClose} className={NEUTRAL_BUTTON_CLASS}>Fermer</button>
      </div>
    </div>
  )
}
