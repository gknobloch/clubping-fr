import { useRef, useState, type FormEvent } from 'react'
import { NEUTRAL_BUTTON_CLASS } from '@/components/Button'
import { useAppData } from '@/contexts/DataContext'
import { parseAgrClubs, type AgrDirectoryClub } from '@/lib/agrDirectory'
import { AGR_SITES, type AgrSite } from '@/lib/agrSites'
import { isValidAffiliationNumber } from '@/lib/clubAdminRequests'
import {
  clubNameMatches, clubNumberOf, ffttSearchTerm, limitFoundClubs, mergeFoundClubs, parseClubListXml, searchAgrClubs, searchOwnClubs,
  type FoundClub,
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
 */
export function ClubSearch({ clubs, onPick }: { clubs: Club[]; onPick: (club: FoundClub, detail?: FfttClubDetail) => void }) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Found[] | null>(null)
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

  const pick = ({ detail, ...found }: Found) => {
    setResults(null)
    setNote('')
    onPick(found, detail)
  }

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
        <ul aria-label="Clubs trouvés" className="mt-2 max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
          {results.map((c) => (
            <li key={c.clubId ?? (c.ffttNumber || c.agrNumber)}>
              <button type="button" onClick={() => pick(c)} className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-slate-50">
                <span className="block font-medium text-slate-800">{c.clubName}</span>
                <span className="block text-xs text-slate-500">
                  {[c.ffttNumber && `FFTT ${c.ffttNumber}`, c.agrNumber && `AGR ${c.agrNumber}`, c.clubId && 'déjà dans l’application']
                    .filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && <p role="status" className="mt-2 text-sm text-slate-600">{note}</p>}
    </div>
  )
}
