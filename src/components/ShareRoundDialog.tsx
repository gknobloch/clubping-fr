import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { useAuth } from '@/contexts/AuthContext'
import { ICON_TARGET_CLASS } from '@/components/Button'
import { ModalShell } from '@/components/ModalShell'
import { Switcher } from '@/components/Switcher'
import {
  ChevronRightIcon, CopyIcon, DownloadIcon, ImageIcon, LinkIcon, ShareIcon, WhatsAppIcon,
} from '@/components/icons'
import { renderRoundFlyer } from '@/components/roundFlyerCanvas'
import { whatsAppShareUrl } from '@/lib/gameShare'
import {
  roundFlyer, roundHasResults, roundMessage, roundShare, roundShareUrl, type RoundShareKind,
} from '@/lib/roundShare'

type Done = 'text' | 'link' | 'failed' | null
type Flyer = { status: 'pending' } | { status: 'ready'; blob: Blob; url: string } | { status: 'none' }

/**
 * « Partager la journée » (#783) — the club's matches of one journée, as #747
 * shares one: the text with a line per match, the link alone, or a flyer to
 * post as an image. Its programme, or once a score is in, its results (#793).
 *
 * Opens on the journée the screen is on, with its own switcher: the matrix of
 * a desktop shows three journées at once and has none selected. One phase, so
 * one federation — the one on screen (#645).
 */
export function ShareRoundDialog({ clubId, phaseId, numbers, initialNumber, onClose }: {
  clubId: string
  phaseId: string
  /** The journées of the phase, in order. */
  numbers: number[]
  initialNumber: number
  onClose: () => void
}) {
  const { teams, games, matchDays, groups, divisions, clubs } = useAppData()
  const { token } = useAuth()
  const [number, setNumber] = useState(initialNumber)
  const [done, setDone] = useState<Done>(null)
  const [flyer, setFlyer] = useState<Flyer>({ status: 'pending' })
  const [logo, setLogo] = useState<Blob | null | undefined>(undefined)

  const club = clubs.find((c) => c.id === clubId)
  const round = useMemo(
    () => roundShare({ clubId, phaseId, number, teams, games, matchDays, groups, divisions, clubs }),
    [clubId, phaseId, number, teams, games, matchDays, groups, divisions, clubs],
  )
  // The origin the member is on: a preview shares a preview (#747).
  const url = roundShareUrl({ phaseId, number }, window.location.origin)
  // The results once there is one to share (#793), the programme before —
  // and whichever the member picked, while this journée has both.
  const hasResults = roundHasResults(round)
  const [picked, setPicked] = useState<RoundShareKind | null>(null)
  const kind: RoundShareKind = hasResults ? (picked ?? 'resultats') : 'programme'
  const message = roundMessage(round, kind, url)
  const preview = roundMessage(round, kind, '')
  const empty = round.games.length === 0
  const index = numbers.indexOf(number)

  // Whether the collapsed preview hides anything — measured, since a line
  // count says nothing of how the bullets wrap at this width.
  const previewRef = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  useLayoutEffect(() => {
    const el = previewRef.current
    if (!el || expanded) return
    setOverflows(el.scrollHeight > el.clientHeight + 1)
  }, [preview, expanded])

  // The logo, once: the flyer is redrawn per journée, the club stays the same.
  useEffect(() => {
    if (!club?.logoUpdatedAt) {
      setLogo(null)
      return
    }
    let active = true
    fetch(`/api/clubs/${club.id}/logo?v=${encodeURIComponent(club.logoUpdatedAt)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .catch(() => null)
      .then((blob) => active && setLogo(blob))
    return () => {
      active = false
    }
  }, [club?.id, club?.logoUpdatedAt, token])

  useEffect(() => {
    if (logo === undefined) return
    if (empty) {
      setFlyer({ status: 'none' })
      return
    }
    let active = true
    let objectUrl: string | null = null
    setFlyer({ status: 'pending' })
    renderRoundFlyer((hasLogo) => roundFlyer(round, kind, { hasLogo }), logo)
      .catch(() => null)
      .then((blob) => {
        if (!active) return
        if (!blob) {
          setFlyer({ status: 'none' })
          return
        }
        objectUrl = URL.createObjectURL(blob)
        setFlyer({ status: 'ready', blob, url: objectUrl })
      })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [round, kind, logo, empty])

  const fileName = kind === 'resultats' ? `resultats-journee-${number}.png` : `journee-${number}.png`
  const flyerFile = flyer.status === 'ready' ? new File([flyer.blob], fileName, { type: 'image/png' }) : null
  // Sharing a file is a phone's gesture; a desktop browser saves it instead.
  const canShareFile = !!flyerFile && typeof navigator.canShare === 'function' && navigator.canShare({ files: [flyerFile] })
  const canShare = typeof navigator.share === 'function'

  async function copy(text: string, what: 'text' | 'link') {
    try {
      await navigator.clipboard.writeText(text)
      setDone(what)
    } catch {
      setDone('failed')
    }
  }

  async function shareText() {
    try {
      await navigator.share({ text: message })
      onClose()
    } catch {
      /* dismissed: stay on the choices */
    }
  }

  async function shareFlyer() {
    if (!flyerFile) return
    try {
      await navigator.share({ files: [flyerFile], title: kind === 'resultats' ? `Résultats journée ${number}` : `Journée ${number}` })
      onClose()
    } catch {
      /* dismissed */
    }
  }

  const row = 'flex min-h-11 w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50 last:border-b-0 disabled:opacity-50 disabled:hover:bg-transparent'

  return (
    <ModalShell onClose={onClose} labelledBy="share-round-title" closeOnBackdrop>
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <h2 id="share-round-title" className="font-display text-lg font-semibold text-slate-800">
            Partager la journée
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className={`shrink-0 text-slate-400 hover:text-slate-600 ${ICON_TARGET_CLASS}`}
          >
            ✕
          </button>
        </div>
        <div className="flex flex-col gap-3 overflow-y-auto px-4 py-3">
          {numbers.length > 1 && (
            <Switcher
              title={`Journée ${number}`}
              prevLabel="Journée précédente"
              nextLabel="Journée suivante"
              onPrev={index > 0 ? () => { setNumber(numbers[index - 1]); setDone(null) } : undefined}
              onNext={index >= 0 && index < numbers.length - 1 ? () => { setNumber(numbers[index + 1]); setDone(null) } : undefined}
            />
          )}
          {hasResults && (
            <div role="group" aria-label="Que partager" className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
              {([['programme', 'Programme'], ['resultats', 'Résultats']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={kind === value}
                  onClick={() => { setPicked(value); setDone(null) }}
                  className={`min-h-11 rounded-md text-sm font-medium md:min-h-9 ${
                    kind === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {empty ? (
            <p className="text-sm text-slate-600" data-testid="share-round-empty">
              Aucun match du club sur cette journée.
            </p>
          ) : (
            <div className="flex items-start gap-3">
              <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                {flyer.status === 'ready' ? (
                  <img src={flyer.url} alt={kind === 'resultats' ? `Affiche des résultats de la journée ${number}` : `Affiche de la journée ${number}`} className="h-full w-full" data-testid="share-round-flyer" />
                ) : flyer.status === 'pending' ? (
                  <span className="text-xs text-slate-400">Affiche…</span>
                ) : (
                  <ImageIcon className="h-6 w-6 text-slate-300" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                {/* Collapsed to the thumbnail's height: nine matches of text
                    pushed the choices below the fold, and the text is the
                    least of what the dialog is for. */}
                <p
                  ref={previewRef}
                  className={`whitespace-pre-line break-words text-xs text-slate-500 ${expanded ? '' : 'line-clamp-6'}`}
                  data-testid="share-round-message"
                >
                  {preview}
                </p>
                {(overflows || expanded) && (
                  <button
                    type="button"
                    onClick={() => setExpanded((e) => !e)}
                    aria-expanded={expanded}
                    className="mt-1 min-h-11 text-xs font-medium text-accent-600 hover:text-accent-700 md:min-h-0"
                  >
                    {expanded ? 'Réduire' : 'Voir tout le texte'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        <ul className="border-t border-slate-100">
          <li>
            {empty ? (
              <button type="button" className={row} disabled>
                <WhatsAppIcon className="h-5 w-5 shrink-0 text-green-600" />
                <span className="flex-1 font-medium text-slate-800">Envoyer sur WhatsApp</span>
              </button>
            ) : (
              <a href={whatsAppShareUrl(message)} target="_blank" rel="noopener noreferrer" className={row} onClick={onClose}>
                <WhatsAppIcon className="h-5 w-5 shrink-0 text-green-600" />
                <span className="flex-1 font-medium text-slate-800">Envoyer sur WhatsApp</span>
                <ChevronRightIcon className="h-5 w-5 shrink-0 text-slate-400" />
              </a>
            )}
          </li>
          <li>
            <button type="button" className={row} disabled={empty} onClick={() => copy(message, 'text')}>
              <CopyIcon className="h-5 w-5 shrink-0 text-slate-500" />
              <span className="flex-1 font-medium text-slate-800">{done === 'text' ? 'Texte copié' : 'Copier le texte'}</span>
            </button>
          </li>
          <li>
            <button type="button" className={row} onClick={() => copy(url, 'link')}>
              <LinkIcon className="h-5 w-5 shrink-0 text-slate-500" />
              <span className="flex-1 font-medium text-slate-800">{done === 'link' ? 'Lien copié' : 'Copier le lien'}</span>
            </button>
          </li>
          {/* The flyer: shared as a file where the browser can (a phone), and
              always saved — a desktop posts it from a file. */}
          {canShareFile && (
            <li>
              <button type="button" className={row} onClick={shareFlyer}>
                <ImageIcon className="h-5 w-5 shrink-0 text-slate-500" />
                <span className="flex-1 font-medium text-slate-800">Partager l’affiche</span>
                <ChevronRightIcon className="h-5 w-5 shrink-0 text-slate-400" />
              </button>
            </li>
          )}
          {flyer.status !== 'none' && !empty && (
            <li>
              {flyer.status === 'ready' ? (
                <a href={flyer.url} download={fileName} className={row} data-testid="share-round-download">
                  <DownloadIcon className="h-5 w-5 shrink-0 text-slate-500" />
                  <span className="flex-1 font-medium text-slate-800">Enregistrer l’affiche</span>
                </a>
              ) : (
                <button type="button" className={row} disabled>
                  <DownloadIcon className="h-5 w-5 shrink-0 text-slate-500" />
                  <span className="flex-1 font-medium text-slate-800">Préparation de l’affiche…</span>
                </button>
              )}
            </li>
          )}
          {canShare && (
            <li>
              <button type="button" className={row} disabled={empty} onClick={shareText}>
                <ShareIcon className="h-5 w-5 shrink-0 text-slate-500" />
                <span className="flex-1 font-medium text-slate-800">Autres applications…</span>
                <ChevronRightIcon className="h-5 w-5 shrink-0 text-slate-400" />
              </button>
            </li>
          )}
        </ul>
        {done === 'failed' && (
          <p role="alert" className="border-t border-slate-100 px-4 py-3 text-sm text-red-600">
            Impossible de copier. Le lien : <span className="break-all">{url}</span>
          </p>
        )}
      </div>
    </ModalShell>
  )
}
