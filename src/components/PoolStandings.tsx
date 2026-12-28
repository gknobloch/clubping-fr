import { useMemo, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { ImportPoolResultsModal } from '@/components/ImportPoolResultsModal'
import { TEXT_TARGET_CLASS } from '@/components/Button'
import { DownloadIcon } from '@/components/icons'
import { RESULTS_SOURCE_NAME, mayImportPoolResults, resultsSourceOf } from '@/lib/poolResults'
import { firstLegOf, poolStandings, standingsFederationOf, standingsNote } from '@/lib/poolStandings'
import { poolTitle } from '@/lib/poolLabel'
import { getTeamName } from '@/lib/teamName'
import { todayIso } from '@/lib/weeks'

/**
 * A poule's standings (#806), computed from the scores we hold: rank, points,
 * played, V / N / D, parties for and against. The club's teams stand out,
 * `highlightTeamId` most. Says how many played fixtures still lack a score —
 * standings that silently skip them would read as complete — and offers
 * « Résultats FFTT » or « Résultats AGR » to whoever may import them
 * (`mayImportPoolResults`). Counted by the poule's federation's rules (#831);
 * nothing for a poule that has no standings (`standingsFederationOf`: the
 * FFTT's, the AGR's).
 */
export function PoolStandings({ groupId, highlightTeamId, clubId, heading }: {
  groupId: string
  highlightTeamId?: string
  /** The viewer's club, whose teams stand out. */
  clubId?: string
  /** Defaults to « Classement · Groupe N ». */
  heading?: string
}) {
  const { user } = useAuth()
  const { groups, divisions, competitions, phases, matchDays, games, teams, clubs } = useAppData()
  const [importing, setImporting] = useState(false)
  const group = groups.find((g) => g.id === groupId)
  const federation = standingsFederationOf(group, { divisions, competitions })
  // A return leg goes on from phase 1 (#852).
  const firstLeg = useMemo(
    () => firstLegOf(groupId, { groups, divisions, competitions, phases, teams }),
    [groupId, groups, divisions, competitions, phases, teams],
  )
  const standings = useMemo(
    () => poolStandings(groupId, { groups, matchDays, games }, todayIso(), federation ?? undefined, firstLeg),
    [groupId, groups, matchDays, games, federation, firstLeg],
  )
  if (!group || !federation || standings.rows.length === 0) return null

  const title = heading ?? `Classement · ${poolTitle(group, { divisions, competitions })}`
  const source = resultsSourceOf(group, { divisions, competitions })
  const mayImport = !!source && mayImportPoolResults(user, group, { teams, divisions, competitions })
  // Its phase-1 results too, which these standings count.
  const firstGroup = groups.find((g) => g.id === firstLeg?.groupId)
  const importIds = [
    ...(firstGroup && mayImportPoolResults(user, firstGroup, { teams, divisions, competitions }) ? [firstGroup.id] : []), groupId,
  ]
  // Only where there is one: a column of zeros on every other poule says nothing.
  const showForfeits = standings.rows.some((row) => row.forfeits > 0)
  const nameOf = (id: string) => {
    const t = teams.find((x) => x.id === id)
    return t ? getTeamName(t, clubs) : '?'
  }

  return (
    <section aria-label={title} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-baseline justify-between gap-3 px-5 pt-4 pb-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
        {mayImport && (
          <button
            type="button"
            onClick={() => setImporting(true)}
            className={`inline-flex items-center gap-1.5 text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
          >
            <DownloadIcon />
            Résultats {RESULTS_SOURCE_NAME[source!]}
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-y border-slate-100 bg-slate-50 text-xs text-slate-500">
              <th scope="col" className="px-3 py-1.5 text-right font-medium sm:pl-5"><abbr title="Rang">Rg</abbr></th>
              <th scope="col" className="w-full px-2 py-1.5 text-left font-medium">Équipe</th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold text-slate-700"><abbr title="Points">Pts</abbr></th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium"><abbr title="Joués">J</abbr></th>
              <th scope="col" className="hidden px-2 py-1.5 text-right font-medium sm:table-cell"><abbr title="Victoires">V</abbr></th>
              <th scope="col" className="hidden px-2 py-1.5 text-right font-medium sm:table-cell"><abbr title="Nuls">N</abbr></th>
              <th scope="col" className="hidden px-2 py-1.5 text-right font-medium sm:table-cell"><abbr title="Défaites">D</abbr></th>
              {showForfeits && (
                <th scope="col" className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">
                  <abbr title="Forfaits et pénalités, comptés dans les défaites">F/P</abbr>
                </th>
              )}
              <th scope="col" className="whitespace-nowrap px-3 py-1.5 text-right font-medium sm:pr-5">Parties</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {standings.rows.map((row, i) => {
              const team = teams.find((t) => t.id === row.teamId)
              const own = row.teamId === highlightTeamId
              const club = !!clubId && team?.clubId === clubId
              const shared = standings.rows[i - 1]?.rank === row.rank
              return (
                <tr
                  key={row.teamId}
                  aria-current={own ? 'true' : undefined}
                  className={own ? 'bg-accent-50 font-semibold text-slate-900' : club ? 'font-medium text-slate-900' : 'text-slate-700'}
                >
                  <td className="px-3 py-2 text-right text-slate-500 sm:pl-5">{shared ? '' : row.rank}</td>
                  <td className="max-w-0 truncate px-2 py-2">{nameOf(row.teamId)}</td>
                  <td className="px-2 py-2 text-right font-semibold text-slate-900">{row.points}</td>
                  <td className="px-2 py-2 text-right">{row.played}</td>
                  <td className="hidden px-2 py-2 text-right sm:table-cell">{row.won}</td>
                  <td className="hidden px-2 py-2 text-right sm:table-cell">{row.drawn}</td>
                  <td className="hidden px-2 py-2 text-right sm:table-cell">{row.lost}</td>
                  {showForfeits && <td className="hidden px-2 py-2 text-right sm:table-cell">{row.forfeits}</td>}
                  <td className="whitespace-nowrap px-3 py-2 text-right sm:pr-5">{row.partiesFor} – {row.partiesAgainst}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-3 text-xs text-slate-500">
        {standingsNote(standings.missing, federation, firstLeg)}
      </p>
      {importing && source && (
        <ImportPoolResultsModal
          source={source}
          groupIds={importIds}
          context={title}
          onClose={() => setImporting(false)}
        />
      )}
    </section>
  )
}
