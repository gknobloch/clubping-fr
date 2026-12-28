import { useRef, useState, type FormEvent } from 'react'
import { NEUTRAL_BUTTON_CLASS } from '@/components/Button'
import { useAppData } from '@/contexts/DataContext'
import { parseAgrClubs, type AgrDirectoryClub } from '@/lib/agrDirectory'
import { AGR_SITES, type AgrSite } from '@/lib/agrSites'
import { isValidAffiliationNumber } from '@/lib/clubAdminRequests'
import {
  asOneClub, clubNameMatches, clubNumberOf, counterpartOf, ffttSearchTerm, foundClubKey, limitFoundClubs, mergeFoundClubs, parseClubListXml,
  searchAgrClubs, searchOwnClubs, toggleFoundClub, type FoundClub,
} from '@/lib/clubSearch'
import {
  fetchClubDetailXmlFromBrowser, fetchClubSearchXmlFromBrowser, parseClubDetailXml, type FfttClubDetail,
} from '@/lib/ffttClub'
import type { Club } from '@/types'

type Found = FoundClub & { detail?: FfttClubDetail }

/**
 * A club by its name, its town or its number (#852): ours, then the FFTT's and the AGR
 * two (#857, #858). A form of its own, so Enter searches here and sends there.
 * The FFTT is read by the browser, which it does not block (#613).
 *
 * Lines are ticked, not opened: a club in both federations is two of them, and
 * ticking one ticks the other when it is surely the same. The list stays, so
 * either can be unticked. `onPick` gets the club they make — null for none —
 * and whether its other federation was offered here, so is not to be asked again.
 */
export function ClubSearch({ clubs, onPick }: {
  clubs: Club[]
  onPick: (club: FoundClub | null, more: { detail?: FfttClubDetail; offered: boolean }) => void
}) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Found[] | null>(null)
  const [ticked, setTicked] = useState<Found[]>([])
  const [note, setNote] = useState('')
  const run = useRef(0)
  const { fetchAgrDirectory } = useAppData()
  /** The AGR's clubs, site by site, read once — again for the site that did not answer. */
  const directories = useRef(new Map<AgrSite, AgrDirectoryClub[]>())

  const search = async (e: FormEvent) => {
    e.preventDefault()
    const mine = ++run.current
    const number = clubNumberOf(query)
    const term = number ? null : ffttSearchTerm(query)
    setNote('')
    if (!number && !term) {
      setResults(null)
      setNote('Tapez au moins trois lettres du nom ou de la ville, ou un numéro.')
      return
    }
    const own: Found[] = searchOwnClubs(query, clubs)
    let fftt: Found[] = []
    let xml: string | null = ''
    // Every number we do not hold may be the AGR's: its own are six digits.
    const askAgr = !!term || own.length === 0
    const unread = AGR_SITES.filter((s) => !directories.current.has(s))
    if (askAgr && unread.length > 0) {
      setBusy(true)
      const pages = await Promise.all(unread.map((s) => fetchAgrDirectory({ page: 'clubs' }, s)))
      if (mine !== run.current) return
      setBusy(false)
      pages.forEach((page, i) => { if (page !== null) directories.current.set(unread[i], parseAgrClubs(page)) })
    }
    const agr: Found[] = askAgr
      ? AGR_SITES.flatMap((s) => searchAgrClubs(query, directories.current.get(s) ?? [], clubs, s)) : []
    // A number of ours needs no second opinion, and only the FFTT's can be asked for.
    if (term || (own.length === 0 && number && isValidAffiliationNumber(number))) {
      setBusy(true)
      xml = term ? await fetchClubSearchXmlFromBrowser(term) : await fetchClubDetailXmlFromBrowser(number!)
      if (mine !== run.current) return
      setBusy(false)
      if (xml && term) fftt = parseClubListXml(xml).filter((c) => clubNameMatches(c.clubName, query))
      else if (xml) {
        const detail = parseClubDetailXml(xml)
        if (detail) {
          fftt = [{
            clubName: detail.displayName, ffttNumber: detail.affiliationNumber,
            agrNumber: '', agrName: '', organizationId: '', detail,
          }]
        }
      }
    }
    const all = mergeFoundClubs(own, [...fftt, ...agr], clubs)
    const shown = limitFoundClubs(all)
    setResults(shown)
    setTicked([])
    const silent = [...(xml === null ? ['La FFTT'] : []), ...(!askAgr || directories.current.size === AGR_SITES.length ? [] : ['L’AGR'])]
    if (silent.length > 0) {
      setNote(`${silent.join(' et ').replace(' et L', ' et l')} ne ${silent.length > 1 ? 'répondent' : 'répond'} pas : ${
        silent.length > 1 ? 'leurs clubs ne sont pas cherchés.' : 'ses clubs ne sont pas cherchés.'}`)
    } else if (all.length === 0) {
      setNote('Aucun club trouvé : saisissez sa fiche ci-dessous.')
    } else if (all.length > shown.length) {
      setNote(`${all.length} clubs trouvés, ${shown.length} affichés : précisez le nom.`)
    }
  }

  const toggle = (club: Found) => {
    const next = toggleFoundClub(ticked, club, results ?? [])
    setTicked(next)
    onPick(asOneClub(next), {
      detail: next.find((c) => c.detail)?.detail, offered: next.length > 0 && !!counterpartOf(next[0], results ?? []),
    })
  }
  const twoFederations = !!results?.some((c) => c.ffttNumber && !c.agrNumber) && results.some((c) => c.agrNumber && !c.ffttNumber)

  return (
    <div className="mt-4 border-b border-slate-200 pb-4">
      <form onSubmit={search} role="search" noValidate>
        <label htmlFor="club-search" className="block text-sm font-medium text-slate-700">Rechercher un club</label>
        <div className="mt-1 flex gap-2">
          <input
            id="club-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Nom, ville ou numéro" autoComplete="off"
            className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 md:min-h-0"
          />
          <button type="submit" disabled={busy} className={`${NEUTRAL_BUTTON_CLASS} shrink-0 disabled:opacity-50`}>
            {busy ? 'Recherche…' : 'Rechercher'}
          </button>
        </div>
      </form>
      {results && results.length > 0 && (
        <>
          {twoFederations && (
            <p className="mt-2 text-xs text-slate-500">Un même club à la FFTT et à l’AGR : cochez ses deux lignes.</p>
          )}
          <ul aria-label="Clubs trouvés" className="mt-2 max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {results.map((c) => (
              <li key={foundClubKey(c)}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                  <input
                    type="checkbox" checked={ticked.some((t) => foundClubKey(t) === foundClubKey(c))} onChange={() => toggle(c)}
                    className="h-5 w-5 shrink-0 md:h-4 md:w-4"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-slate-800">{c.clubName}</span>{' '}
                    <span className="block text-xs text-slate-500">
                      {[c.ffttNumber && `FFTT ${c.ffttNumber}`, c.agrNumber && `AGR ${c.agrNumber}`, c.clubId && 'déjà dans l’application']
                        .filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {note && <p role="status" className="mt-2 text-sm text-slate-600">{note}</p>}
    </div>
  )
}
