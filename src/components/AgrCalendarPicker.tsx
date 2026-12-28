import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { useAppData } from '@/contexts/DataContext'
import {
  agrDivisionName, calendarsOfTeam, fetchAgrCalendar, fetchAgrCalendarSource, isCalendarImported,
  type AgrCalendarEntry, type AgrCalendarSource, type AgrPublishedCalendar,
} from '@/lib/agrDirectory'
import {
  AGR_SITES, AGR_SITE_NAMES, AGR_SITE_ORGANIZATIONS, DEPARTMENTAL_SECTOR, agrSectorName, agrSiteOfAffiliation, type AgrSite,
} from '@/lib/agrSites'
import { championshipNameFor, competitionsForCalendar } from '@/lib/calendarChampionship'
import { AGR_FEDERATION_ID, clubAffiliations } from '@/lib/federations'
import { ffttPhaseIdForName } from '@/lib/ffttPhases'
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

/** A calendar read, ready to be reviewed. */
export interface PickedCalendar {
  key: string
  doc: AgrScheduleDocument
  /** What the site says beside it; null for a PDF. */
  published: AgrPublishedCalendar | null
}

/** « Tout » over a column: half ticked while only some are. */
function SelectAll({ checked, some, label, ...rest }: {
  checked: boolean; some: boolean; label: string; disabled: boolean; onChange: () => void
}) {
  return (
    <input
      type="checkbox" checked={checked} aria-label={label} className="h-4 w-4" {...rest}
      ref={(el) => { if (el) el.indeterminate = some && !checked }}
    />
  )
}

/**
 * The AGR's calendars, chosen instead of a file (#857).
 *
 * A club ticks its own teams, a column a phase (#852): they are what an import
 * is for, and the only poules it may build. A team no championship of ours can
 * take — the youth, where nobody runs their competition here — is left out.
 * The general admin, who has no team, chooses a poule among every one, sector
 * by sector (#858), of either site.
 */
export function AgrCalendarPicker({ club, onPick }: {
  /** A club admin's club; absent for the general admin. */
  club?: Club
  /** What was read, and a line for each that could not be. */
  onPick: (calendars: PickedCalendar[], unread: string[]) => void
}) {
  const { fetchAgrDirectory, phases, seasons, divisions, groups, matchDays, games, competitions, organizations = [] } = useAppData()
  const clubSite = club && agrSiteOfAffiliation(clubAffiliations(club).find((a) => a.federationId === AGR_FEDERATION_ID))
  const [chosenSite, setChosenSite] = useState<AgrSite>('68')
  const site = clubSite ?? chosenSite
  const [source, setSource] = useState<AgrCalendarSource | null | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  /** « 2/5 » while calendars are being read. */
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
  const teams = source.teams.map((team) => ({
    team, entries: calendarsOfTeam(team, source.menu),
    name: `${club?.displayName ?? clubNameFromFederation(team.team.club)} ${team.team.number ?? 1}`,
  }))
  const agrCompetitions = competitions.filter((c) => c.federationId === AGR_FEDERATION_ID && !c.isArchived)
  const agrOrganizations = organizations.filter((o) => o.federationId === AGR_FEDERATION_ID)
  const placeOf = (championship: string) => ({ organizationId: AGR_SITE_ORGANIZATIONS[site], championship })
  const own = teams.filter(({ team }) =>
    competitionsForCalendar(placeOf(team.championnat), agrCompetitions, agrOrganizations, divisions).length > 0)
  /** The others, under the championship nobody has created. */
  const leftOut = new Map<string, string[]>()
  for (const t of teams.filter((x) => !own.includes(x))) {
    const missing = championshipNameFor(placeOf(t.team.championnat), agrOrganizations)
    leftOut.set(missing, [...(leftOut.get(missing) ?? []), `${agrDivisionName(t.team.division)} ${t.team.team.number ?? 1}`])
  }
  /** A phase the app has: the review files nothing in one nobody created. */
  const hasPhase = (n: number) => phases.some((p) => p.federationId === AGR_FEDERATION_ID && p.status !== 'archived'
    && ffttPhaseIdForName(p.name) === String(n))
  const phaseNumbers = [...new Set(source.menu.map((e) => e.phaseNumber))]
  const championships = [...new Set(source.menu.map((e) => e.ref.championnat))]
  // The département's first, then the sectors in the site's order.
  const sectors = [...new Set(source.menu.map((e) => e.ref.secteur))]
    .sort((a, b) => Number(b === DEPARTMENTAL_SECTOR) - Number(a === DEPARTMENTAL_SECTOR) || Number(a) - Number(b))

  const ownEntries = [...new Map(own.flatMap(({ entries }) => entries).map((e) => [entryKey(e), e])).values()]
    .sort((a, b) => a.phaseNumber - b.phaseNumber)
  const ownPhases = [...new Set(ownEntries.map((e) => e.phaseNumber))]
  const columnOf = (n: number) => ownEntries.filter((e) => e.phaseNumber === n).map(entryKey)
  const chosen = ownEntries.filter((e) => ticked.has(entryKey(e)))
  const tick = (keys: string[], on: boolean) => setTicked((prev) => {
    const next = new Set(prev)
    for (const k of keys) if (on) next.add(k); else next.delete(k)
    return next
  })

  const pick = async (entries: AgrCalendarEntry[]) => {
    const mine = ++run.current
    setError('')
    const read: PickedCalendar[] = []
    const failed: string[] = []
    // One after the other: a volunteers' site, and a page per team beside it.
    for (const [i, entry] of entries.entries()) {
      setReading(entries.length > 1 ? ` ${i + 1}/${entries.length}` : ' ')
      const result = await fetchAgrCalendar(entry, source, fetchAgrDirectory)
      if (mine !== run.current) return
      if (result.ok) read.push({ key: entryKey(entry), doc: result.doc, published: result.published })
      else failed.push(entries.length > 1 ? `${poolName(entry.ref)}, phase ${entry.phaseNumber} : ${result.message}` : result.message)
    }
    setReading('')
    if (read.length > 0) onPick(read, failed)
    else setError(failed.join(' '))
  }

  return shell(
    <>
      {own.length > 0 && (
        <section aria-labelledby="agr-own-teams" className="space-y-2">
          <h3 id="agr-own-teams" className="text-sm font-medium text-slate-700">Vos équipes</h3>
          <div className="rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-700">
                  <th scope="col" className="px-3 py-1 text-left font-medium">Équipe</th>
                  {ownPhases.map((n) => {
                    const column = columnOf(n)
                    return (
                      <th key={n} scope="col" className="w-20 px-1 py-1 font-medium">
                        <label className="flex min-h-11 flex-col items-center justify-center gap-1">
                          Phase {n}
                          <SelectAll
                            label={`Toutes les équipes — phase ${n}`} disabled={!!reading || !hasPhase(n)}
                            checked={column.every((k) => ticked.has(k))} some={column.some((k) => ticked.has(k))}
                            onChange={() => tick(column, !column.every((k) => ticked.has(k)))}
                          />
                        </label>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {own.map(({ team, entries, name }) => (
                  <tr key={team.id}>
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <span className="block font-medium text-slate-800">{name}</span>
                      <span className="block text-slate-500">
                        {[poolName(team), agrSectorName(entries[0]?.ref.secteur)].filter(Boolean).join(' · ')}
                      </span>
                      {entries.length === 0 && <span className="block text-slate-500">Pas encore de calendrier</span>}
                    </th>
                    {ownPhases.map((n) => {
                      const entry = entries.find((e) => e.phaseNumber === n)
                      if (!entry) return <td key={n} />
                      const done = imported(entry)
                      return (
                        <td key={n} className="p-0">
                          <label className="flex min-h-11 flex-col items-center justify-center gap-0.5 text-xs text-slate-500">
                            <input
                              type="checkbox" className="h-4 w-4" disabled={!!reading || !hasPhase(n)}
                              checked={ticked.has(entryKey(entry))} onChange={(e) => tick([entryKey(entry)], e.target.checked)}
                              aria-label={`${name}, ${poolName(team)} — phase ${n}${done ? ', déjà importée' : ''}`}
                            />
                            {done && <span aria-hidden="true">importée</span>}
                          </label>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ownPhases.filter((n) => !hasPhase(n)).map((n) => (
            <p key={n} className="text-sm text-slate-600">
              La phase {n} de l’AGR n’existe pas encore dans l’application : l’administrateur général la crée d’abord.
            </p>
          ))}
          <div className="flex justify-end">
            <button type="button" disabled={chosen.length === 0 || !!reading} onClick={() => void pick(chosen)} className={PRIMARY_BUTTON_CLASS}>
              {reading ? `Lecture${reading.trimEnd()}…` : chosen.length > 1 ? `Vérifier ${chosen.length} calendriers` : 'Vérifier le calendrier'}
            </button>
          </div>
        </section>
      )}
      {club && teams.length === 0 && (
        <p className="text-sm text-slate-600">Le site de l’AGR ne donne aucune équipe pour {club.displayName}.</p>
      )}
      {[...leftOut].map(([missing, names]) => (
        <p key={missing} className="text-sm text-slate-500">
          Non proposé{names.length > 1 ? 's' : ''} : {names.join(', ')}. L’application n’a pas de « {missing} ».
        </p>
      ))}
      {!club && (
        <div>
          <label htmlFor="agr-calendar" className="block text-sm font-medium text-slate-700">Poule</label>
          <select
            id="agr-calendar" value="" disabled={!!reading}
            onChange={(e) => {
              const entry = source.menu.find((m) => entryKey(m) === e.target.value)
              if (entry) void pick([entry])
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
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </>,
  )
}
