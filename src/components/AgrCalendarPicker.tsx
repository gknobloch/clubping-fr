import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NEUTRAL_BUTTON_CLASS } from '@/components/Button'
import { useAppData } from '@/contexts/DataContext'
import {
  agrDivisionName, calendarsOfTeam, fetchAgrCalendar, fetchAgrCalendarSource, isCalendarImported,
  type AgrCalendarEntry, type AgrCalendarSource, type AgrPublishedCalendar,
} from '@/lib/agrDirectory'
import {
  AGR_SITES, AGR_SITE_NAMES, DEPARTMENTAL_SECTOR, agrSectorName, agrSiteOfAffiliation, type AgrSite,
} from '@/lib/agrSites'
import { AGR_FEDERATION_ID, clubAffiliations } from '@/lib/federations'
import type { AgrScheduleDocument } from '@/lib/agrScheduleDocument'
import { clubNameFromFederation } from '@/lib/ffttNames'
import { activeSeasonId } from '@/lib/season'
import type { Club } from '@/types'

const poolName = (e: Pick<AgrCalendarEntry['ref'], 'division' | 'poule'>) => `${agrDivisionName(e.division)} · Poule ${e.poule}`
const entryKey = ({ ref }: AgrCalendarEntry) => [ref.secteur, ref.championnat, ref.phase, ref.division, ref.poule].join('|')
const SELECT_CLASS = 'mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 '
  + 'focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20'
/** « Phase 1 · Strasbourg · Messieurs »; the département's own needs no telling. */
const groupName = (phase: number, secteur: string, championnat: string) =>
  [`Phase ${phase}`, agrSectorName(secteur), agrDivisionName(championnat)].filter(Boolean).join(' · ')

/**
 * The AGR's calendars, chosen instead of a file (#857): the poules of the
 * club's own teams first — what an import is for —, then every other, sector by
 * sector (#858). A club has its site; the general admin chooses one.
 * What is picked goes to the review a PDF goes to.
 */
export function AgrCalendarPicker({ club, onPick }: {
  /** A club admin's club; absent for the general admin. */
  club?: Club
  onPick: (doc: AgrScheduleDocument, published: AgrPublishedCalendar) => void
}) {
  const { fetchAgrDirectory, phases, seasons, divisions, groups, matchDays, games } = useAppData()
  const clubSite = club && agrSiteOfAffiliation(clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID))
  const [chosenSite, setChosenSite] = useState<AgrSite>('68')
  const site = clubSite ?? chosenSite
  const [source, setSource] = useState<AgrCalendarSource | null | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [reading, setReading] = useState('')
  const [error, setError] = useState('')
  const run = useRef(0)

  useEffect(() => {
    let live = true
    setSource(undefined)
    void fetchAgrCalendarSource(site, club, fetchAgrDirectory).then((s) => { if (live) setSource(s) })
    return () => { live = false }
    // Once per club, per site and per retry, not each time its row changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [club?.id, site, attempt])
  // A calendar still on its way when the dialog moved on is not opened over it.
  useEffect(() => () => { run.current++ }, [])

  const choice = !clubSite && (
    <div>
      <label htmlFor="agr-site" className="block text-sm font-medium text-slate-700">Organisation</label>
      <select
        id="agr-site" value={site} disabled={!!reading}
        onChange={(e) => { run.current++; setError(''); setChosenSite(e.target.value as AgrSite) }}
        className={SELECT_CLASS}
      >
        {AGR_SITES.map((s) => <option key={s} value={s}>{AGR_SITE_NAMES[s]}</option>)}
      </select>
    </div>
  )
  // One root for the three states: rebuilt, the select would lose the focus —
  // and a choice made as the site answers.
  const shell = (children: ReactNode) => <div className="space-y-4">{choice}{children}</div>
  if (source === undefined) return shell(<p role="status" className="text-sm text-slate-500">Lecture du site de l’AGR…</p>)
  if (source === null) {
    return shell(
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <p>Le site de l’AGR ne répond pas. Réessayez, ou choisissez le PDF du calendrier.</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className={NEUTRAL_BUTTON_CLASS}>Réessayer</button>
      </div>,
    )
  }

  const data = { phases, seasonId: activeSeasonId(seasons), site, divisions, groups, matchDays, games }
  const imported = (e: AgrCalendarEntry) => isCalendarImported(e, data)
  const own = source.teams.map((team) => ({ team, entries: calendarsOfTeam(team, source.menu) }))
  const phaseNumbers = [...new Set(source.menu.map((e) => e.phaseNumber))]
  const championships = [...new Set(source.menu.map((e) => e.ref.championnat))]
  // The département's first, then the sectors in the site's order.
  const sectors = [...new Set(source.menu.map((e) => e.ref.secteur))]
    .sort((a, b) => Number(b === DEPARTMENTAL_SECTOR) - Number(a === DEPARTMENTAL_SECTOR) || Number(a) - Number(b))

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

  return shell(
    <>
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
                    <span className="block text-slate-500">
                      {[poolName(team), agrSectorName(entries[0]?.ref.secteur)].filter(Boolean).join(' · ')}
                    </span>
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
          className={SELECT_CLASS}
        >
          <option value="">{reading ? 'Lecture…' : 'Choisir une poule…'}</option>
          {phaseNumbers.flatMap((n) => sectors.flatMap((sector) => championships.map((ch) => {
            const entries = source.menu.filter((e) => e.phaseNumber === n && e.ref.secteur === sector && e.ref.championnat === ch)
            return entries.length > 0 && (
              <optgroup key={`${n}|${sector}|${ch}`} label={groupName(n, sector, ch)}>
                {entries.map((e) => (
                  <option key={entryKey(e)} value={entryKey(e)}>{poolName(e.ref)}{imported(e) ? ' — importée' : ''}</option>
                ))}
              </optgroup>
            )
          })))}
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </>,
  )
}
