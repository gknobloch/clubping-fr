import { useEffect, useRef, useState } from 'react'
import { NEUTRAL_BUTTON_CLASS } from '@/components/Button'
import { useAppData } from '@/contexts/DataContext'
import {
  agrDivisionName, calendarsOfTeam, fetchAgrCalendar, fetchAgrCalendarSource, isCalendarImported,
  type AgrCalendarEntry, type AgrCalendarSource, type AgrPublishedCalendar,
} from '@/lib/agrDirectory'
import type { AgrScheduleDocument } from '@/lib/agrScheduleDocument'
import { clubNameFromFederation } from '@/lib/ffttNames'
import { activeSeasonId } from '@/lib/season'
import type { Club } from '@/types'

const poolName = (e: Pick<AgrCalendarEntry['ref'], 'division' | 'poule'>) => `${agrDivisionName(e.division)} · Poule ${e.poule}`
const entryKey = ({ ref }: AgrCalendarEntry) => [ref.championnat, ref.phase, ref.division, ref.poule].join('|')

/**
 * The AGR Haut-Rhin's calendars, chosen instead of a file (#857): the poules of
 * the club's own teams first — what an import is for —, then every other.
 * What is picked goes to the review a PDF goes to.
 */
export function AgrCalendarPicker({ club, onPick }: {
  /** A club admin's club; absent for the general admin. */
  club?: Club
  onPick: (doc: AgrScheduleDocument, published: AgrPublishedCalendar) => void
}) {
  const { fetchAgrDirectory, phases, seasons, divisions, groups, matchDays, games } = useAppData()
  const [source, setSource] = useState<AgrCalendarSource | null | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [reading, setReading] = useState('')
  const [error, setError] = useState('')
  const run = useRef(0)

  useEffect(() => {
    let live = true
    setSource(undefined)
    void fetchAgrCalendarSource(club, fetchAgrDirectory).then((s) => { if (live) setSource(s) })
    return () => { live = false }
    // Once per club and per retry, not each time its row changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [club?.id, attempt])
  // A calendar still on its way when the dialog moved on is not opened over it.
  useEffect(() => () => { run.current++ }, [])

  if (source === undefined) return <p role="status" className="text-sm text-slate-500">Lecture du site de l’AGR…</p>
  if (source === null) {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <p>Le site de l’AGR ne répond pas. Réessayez, ou choisissez le PDF du calendrier.</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className={NEUTRAL_BUTTON_CLASS}>Réessayer</button>
      </div>
    )
  }

  const data = { phases, seasonId: activeSeasonId(seasons), divisions, groups, matchDays, games }
  const imported = (e: AgrCalendarEntry) => isCalendarImported(e, data)
  const own = source.teams.map((team) => ({ team, entries: calendarsOfTeam(team, source.menu) }))
  const phaseNumbers = [...new Set(source.menu.map((e) => e.phaseNumber))]
  const championships = [...new Set(source.menu.map((e) => e.ref.championnat))]

  const pick = async (entry: AgrCalendarEntry) => {
    const mine = ++run.current
    setReading(entryKey(entry))
    setError('')
    const result = await fetchAgrCalendar(entry, source, fetchAgrDirectory)
    if (mine !== run.current) return
    setReading('')
    if (result.ok) onPick(result.doc, result.published)
    else setError(result.message)
  }

  return (
    <div className="space-y-4">
      {own.length > 0 && (
        <section aria-labelledby="agr-own-teams">
          <h3 id="agr-own-teams" className="text-sm font-medium text-slate-700">Vos équipes</h3>
          <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
            {own.map(({ team, entries }) => {
              const name = `${club?.displayName ?? clubNameFromFederation(team.team.club)} ${team.team.number ?? 1}`
              return (
                <li key={team.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="text-sm">
                    <span className="block font-medium text-slate-800">{name}</span>
                    <span className="block text-slate-500">{poolName(team)}</span>
                  </span>
                  {entries.length === 0 ? <span className="text-sm text-slate-500">Pas encore de calendrier</span> : (
                    <span className="flex flex-wrap gap-2">
                      {entries.map((e) => (
                        <button
                          key={entryKey(e)} type="button" disabled={!!reading} onClick={() => void pick(e)}
                          aria-label={`${name} — phase ${e.phaseNumber}${imported(e) ? ', déjà importée' : ''}`}
                          className={NEUTRAL_BUTTON_CLASS}
                        >
                          {reading === entryKey(e) ? 'Lecture…' : `Phase ${e.phaseNumber}${imported(e) ? ' ✓' : ''}`}
                        </button>
                      ))}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {club && own.length === 0 && (
        <p className="text-sm text-slate-600">Le site de l’AGR ne donne aucune équipe pour {club.displayName}.</p>
      )}
      <div>
        <label htmlFor="agr-calendar" className="block text-sm font-medium text-slate-700">
          {own.length > 0 ? 'Une autre poule' : 'Poule'}
        </label>
        <select
          id="agr-calendar" value="" disabled={!!reading}
          onChange={(e) => {
            const entry = source.menu.find((m) => entryKey(m) === e.target.value)
            if (entry) void pick(entry)
          }}
          className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
        >
          <option value="">{reading ? 'Lecture…' : 'Choisir une poule…'}</option>
          {phaseNumbers.flatMap((n) => championships.map((ch) => {
            const entries = source.menu.filter((e) => e.phaseNumber === n && e.ref.championnat === ch)
            return entries.length > 0 && (
              <optgroup key={`${n}|${ch}`} label={`Phase ${n} · ${agrDivisionName(ch)}`}>
                {entries.map((e) => (
                  <option key={entryKey(e)} value={entryKey(e)}>{poolName(e.ref)}{imported(e) ? ' — importée' : ''}</option>
                ))}
              </optgroup>
            )
          }))}
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  )
}
