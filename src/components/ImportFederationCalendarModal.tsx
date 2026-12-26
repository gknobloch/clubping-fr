import { useRef, useState } from 'react'
import { useAppData } from '@/contexts/DataContext'
import { AgrCalendarPicker, type PickedCalendar } from '@/components/AgrCalendarPicker'
import { CalendarReview, type CalendarOutcome, type CalendarReviewHandle, type CalendarReviewState } from '@/components/CalendarReview'
import { ModalShell } from '@/components/ModalShell'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { extractPdfScheduleLines } from '@/lib/pdfScheduleText'
import { isAgrScheduleDocument, parseAgrScheduleLines } from '@/lib/agrScheduleDocument'
import { agrSiteOfAffiliation } from '@/lib/agrSites'
import { AGR_FEDERATION_ID, clubAffiliations } from '@/lib/federations'

/** One imported calendar: what was created, and what is still to come. */
function Outcome({ outcome: { title, summary, awaitsPhase2 }, named }: { outcome: CalendarOutcome; named: boolean }) {
  const { created, updatedGames, moved, returnLeg } = summary
  return (
    <div className="space-y-1">
      {named && <p className="font-medium text-slate-800">{title}</p>}
      <p>
        {created.group ? 'Poule créée' : 'Poule retrouvée'} : {created.teams} équipe(s), {created.matchDays} journée(s)
        et {created.games} rencontre(s) ajoutées{created.clubs ? `, ${created.clubs} club(s) créé(s)` : ''}
        {updatedGames ? ` ; ${updatedGames} rencontre(s) mise(s) à jour` : ''}.
      </p>
      {moved?.teams ? (
        <p>
          {moved.teams} équipe(s) retirée(s) de leur ancienne poule
          {moved.games ? `, avec ${moved.games} rencontre(s)` : ''}.
        </p>
      ) : null}
      {!created.teams && !created.games && !updatedGames && (
        <p className="text-slate-500">Rien de nouveau : ce calendrier était déjà importé.</p>
      )}
      {returnLeg ? (
        <p>
          Phase retour préparée en phase 2 : {returnLeg.matchDays} journée(s) et {returnLeg.games} rencontre(s)
          ajoutées, dates à confirmer jusqu’au calendrier de la phase 2.
        </p>
      ) : awaitsPhase2 ? (
        <p className="text-slate-500">La phase retour sera préparée dès que la phase 2 sera créée.</p>
      ) : null}
    </div>
  )
}

/**
 * Import poule calendars of a federation without an API (#647) — the AGR's
 * « Calendrier de 1ère Phase », off its site (#857, #858) or as a PDF. Read in
 * the browser, reviewed here (`CalendarReview`), written by
 * `POST /federation-schedules/import`.
 *
 * A club takes its teams' calendars together (#852): ticked on the site's
 * list, reviewed on one page, imported one after the other — the second finds
 * the clubs and the division the first created. One that is refused stays on
 * the page, with the reason; the others are in.
 */
export function ImportFederationCalendarModal({
  federationId, viewerClubId, onClose,
}: {
  federationId: string
  /** A club admin's club — absent for the general admin. */
  viewerClubId?: string
  onClose: () => void
}) {
  const { clubs, federations = [] } = useAppData()
  const federation = federations.find((f) => f.id === federationId)
  const viewerClub = clubs.find((c) => c.id === viewerClubId)
  const viewerAffiliation = viewerClub && clubAffiliations(viewerClub).find((a) => a.federationId === federationId)
  const onSite = federationId === AGR_FEDERATION_ID && (!viewerClub || agrSiteOfAffiliation(viewerAffiliation) !== null)

  /** The calendars under review; empty, one is still to be chosen. */
  const [calendars, setCalendars] = useState<PickedCalendar[]>([])
  /** Chosen together: they stay cards, even once a single one is left. */
  const [several, setSeveral] = useState(false)
  const [states, setStates] = useState<Record<string, CalendarReviewState>>({})
  const handles = useRef(new Map<string, CalendarReviewHandle>())
  const [notes, setNotes] = useState<string[]>([])
  const [outcomes, setOutcomes] = useState<CalendarOutcome[]>([])
  /** Which calendar is being written, 1-based; 0 at rest. */
  const [importing, setImporting] = useState(0)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  /** The last thing read wins: a page still on its way never replaces a file. */
  const reads = useRef(0)

  const review = (picked: PickedCalendar[], unread: string[] = []) => {
    reads.current++
    setReading(false)
    setError('')
    setStates({})
    setNotes(unread)
    setSeveral(picked.length > 1)
    setCalendars(picked)
  }
  /** Back to the choice, for the club's next teams. */
  const another = () => {
    review([])
    setOutcomes([])
  }

  async function read(file: File) {
    const mine = ++reads.current
    setReading(true)
    setError('')
    try {
      const lines = await extractPdfScheduleLines(file)
      if (mine !== reads.current) return
      if (!isAgrScheduleDocument(lines)) {
        setError(lines.length
          ? 'Ce fichier n’est pas un calendrier de poule de l’AGR.'
          : 'Ce PDF n’a pas de texte lisible : il faut le calendrier exporté par l’AGR, pas une photo.')
        return
      }
      const doc = parseAgrScheduleLines(lines)
      if ('error' in doc) { setError(doc.error); return }
      review([{ key: 'pdf', doc, published: null }])
    } catch {
      setError('Impossible de lire ce fichier.')
    } finally {
      setReading(false)
    }
  }

  const readyKeys = calendars.filter((c) => states[c.key]?.ready).map((c) => c.key)

  // One after the other, never at once: each finds what the one before made.
  async function importAll() {
    const done: string[] = []
    for (const [i, key] of readyKeys.entries()) {
      setImporting(i + 1)
      const outcome = await handles.current.get(key)?.submit()
      if (!outcome) continue
      done.push(key)
      setOutcomes((prev) => [...prev, outcome])
    }
    setImporting(0)
    setCalendars((prev) => prev.filter((c) => !done.includes(c.key)))
  }

  const finished = outcomes.length > 0 && calendars.length === 0
  return (
    <ModalShell onClose={onClose} labelledBy="import-federation-calendar-title">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl bg-white p-6 shadow-lg">
        <h2 id="import-federation-calendar-title" className="font-display text-lg font-semibold text-slate-800">
          Importer {onSite && viewerClub ? 'des calendriers' : 'un calendrier'} {federation?.shortName ?? ''}
        </h2>

        {outcomes.length > 0 && (
          <div role="status" className={`mt-4 space-y-3 text-sm text-slate-700 ${finished ? '' : 'rounded-lg border border-green-200 bg-green-50 px-3 py-2'}`}>
            {outcomes.map((o, i) => <Outcome key={i} outcome={o} named={several} />)}
          </div>
        )}
        {finished ? (
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            {onSite && (
              <button type="button" onClick={another} className={NEUTRAL_BUTTON_CLASS}>Importer un autre calendrier</button>
            )}
            <button type="button" onClick={onClose} className={PRIMARY_BUTTON_CLASS}>Fermer</button>
          </div>
        ) : calendars.length === 0 ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-slate-500">
              {onSite
                ? 'Les calendriers publiés par l’AGR. '
                : 'Le PDF d’une poule tel que l’AGR l’envoie (« Calendrier de 1ère Phase »). '}
              Vous vérifierez la phase, la compétition et les clubs avant d’importer.
            </p>
            {onSite && <AgrCalendarPicker club={viewerClub} onPick={review} />}
            <label className="flex min-h-[88px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-4 py-6 text-sm text-slate-500 hover:border-accent-400 hover:text-accent-600">
              <span>{reading ? 'Lecture…' : onSite ? 'Ou choisir le PDF du calendrier…' : 'Choisir le PDF du calendrier…'}</span>
              <input
                type="file"
                accept="application/pdf"
                className="hidden"
                disabled={reading}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void read(file)
                  e.target.value = ''
                }}
              />
            </label>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className={NEUTRAL_BUTTON_CLASS}>Annuler</button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {notes.length > 0 && (
              <ul role="status" className="text-sm text-slate-600">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
            )}
            {/* Nothing is changed under an import being written. */}
            <fieldset disabled={importing > 0} className="m-0 min-w-0 space-y-3 border-0 p-0">
              {calendars.map((c, i) => (
                <CalendarReview
                  key={c.key}
                  ref={(h) => { if (h) handles.current.set(c.key, h); else handles.current.delete(c.key) }}
                  federationId={federationId} viewerClubId={viewerClubId} doc={c.doc} published={c.published}
                  folded={several ? { onRemove: () => setCalendars((prev) => prev.filter((x) => x.key !== c.key)) } : undefined}
                  takenCaptains={calendars.flatMap((o, j) => {
                    const state = states[o.key]
                    const same = o.doc.phaseNumber === c.doc.phaseNumber && o.doc.championship === c.doc.championship
                    return j === i || !same || !state ? [] : j < i ? state.captainIds : state.chosenIds
                  })}
                  onState={(state) => setStates((prev) => ({ ...prev, [c.key]: state }))}
                />
              ))}
            </fieldset>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className={NEUTRAL_BUTTON_CLASS}>{outcomes.length > 0 ? 'Fermer' : 'Annuler'}</button>
              <button type="button" onClick={() => void importAll()} disabled={readyKeys.length === 0 || importing > 0} className={PRIMARY_BUTTON_CLASS}>
                {importing > 0 ? `Import${several ? ` ${importing}/${readyKeys.length}` : ''}…`
                  : readyKeys.length > 1 ? `Importer ${readyKeys.length} calendriers` : 'Importer'}
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  )
}
