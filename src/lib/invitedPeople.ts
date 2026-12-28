// Who an invitation is for (#852): the addresses a federation publishes, and
// the names that go with them.
//
// Shared domain logic — imported by the web app and the API. No browser, RN or
// Node here.
//
// A federation names one correspondent and may publish two addresses. The name
// goes to the address that is theirs, and an address written `lea.dubois@` says
// who the other one is. Every name found here is a proposal: the general admin
// sees it before the link exists, and the person before they confirm.
import { isPlausibleEmail } from './clubAdminRequests'
import { normalizePersonName } from './ffttPlayers'
import { personNameKey } from './namesakes'

export interface InvitedPerson {
  email: string
  firstName: string
  lastName: string
  /** The federations they are invited to run (#877); absent = every one of the invitation. */
  federations?: string[]
}

type Name = Pick<InvitedPerson, 'firstName' | 'lastName'>

export const NO_ONE: InvitedPerson = { email: '', firstName: '', lastName: '' }

/** Addresses out of a cell, whatever separates them; each once, case aside. */
export function parseEmails(cell: string): string[] {
  const seen = new Set<string>()
  return cell.split(/[\s,;/]+/).filter((e) => {
    const k = e.toLowerCase()
    if (!isPlausibleEmail(e) || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

const isCapitals = (word: string) => /\p{Lu}/u.test(word) && !/\p{Ll}/u.test(word)

/**
 * « Jean-Luc DUBOIS », « DUBOIS Jean Luc », « Léa Dubois ». The capitals are the
 * family name wherever they stand; without any, the first word is the first name.
 */
export function splitPersonName(text: string): Name {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const from = words.findIndex(isCapitals)
  if (from < 0 || words.every(isCapitals)) {
    return { firstName: normalizePersonName(words[0] ?? ''), lastName: normalizePersonName(words.slice(1).join(' ')) }
  }
  const after = words.slice(from).findIndex((w) => !isCapitals(w))
  const to = after < 0 ? words.length : from + after
  return {
    firstName: normalizePersonName([...words.slice(0, from), ...words.slice(to)].join(' ')),
    lastName: normalizePersonName(words.slice(from, to).join(' ')),
  }
}

/** Boxes that are a club's or an office's, not somebody's name. */
const NOT_A_NAME = new Set([
  'admin', 'asso', 'association', 'bureau', 'club', 'comite', 'contact', 'correspondant', 'equipe', 'info', 'infos',
  'mail', 'mairie', 'ping', 'pong', 'president', 'presidente', 'secretaire', 'secretariat', 'sport', 'sports',
  'table', 'tennis', 'tresorier', 'tresoriere',
])

/**
 * The name an address spells: « lea.dubois68@… ». Two words of three letters or
 * more on either side of a dot, neither an office nor a word of the club's own
 * name — anything else says nothing for sure.
 */
export function nameFromEmail(email: string, clubName = ''): Name | null {
  const parts = email.split('@')[0].toLowerCase().replace(/\d+$/, '').split(/[._]/)
  const club = new Set(personNameKey('', clubName).split(' '))
  if (parts.length !== 2) return null
  if (!parts.every((p) => /^[a-z]+(?:-[a-z]+)*$/.test(p) && p.length >= 3 && !NOT_A_NAME.has(p) && !club.has(p))) return null
  return { firstName: normalizePersonName(parts[0]), lastName: normalizePersonName(parts[1]) }
}

/** How surely an address is this person's: both names in it, the family name alone, or neither. */
function addressFits(email: string, name: Name): 0 | 1 | 2 {
  const letters = (s: string) => personNameKey('', s).replace(/ /g, '')
  const local = letters(email.split('@')[0])
  const [first, last] = [letters(name.firstName), letters(name.lastName)]
  if (last.length < 3 || !local.includes(last)) return 0
  return first && local.includes(first) ? 2 : 1
}

/**
 * Each address with its person. A name goes to the address that spells it; as
 * many names as addresses, and those left pair up in order; an address nobody
 * was named for may still spell its own. Otherwise the name stays empty.
 */
export function peopleFor(emails: readonly string[], names: readonly Name[], clubName = ''): InvitedPerson[] {
  const found = new Map<string, Name>()
  const left = names.filter((n) => n.firstName || n.lastName)
  const paired = left.length === emails.length
  const take = (email: string, name: Name) => {
    found.set(email, name)
    left.splice(left.indexOf(name), 1)
  }
  for (const wanted of [2, 1] as const) {
    for (const name of [...left]) {
      const fits = emails.filter((e) => !found.has(e) && addressFits(e, name) === wanted)
      if (fits.length === 1) take(fits[0], name)
    }
  }
  if (paired) for (const email of emails) if (!found.has(email)) take(email, left[0])
  return emails.map((email) => ({
    email, ...(found.get(email) ?? nameFromEmail(email, clubName) ?? { firstName: '', lastName: '' }),
  }))
}

/** One row per address, for a field several were pasted into. */
export function splitAddresses(people: readonly InvitedPerson[]): InvitedPerson[] {
  return people.flatMap((p) => {
    const emails = parseEmails(p.email)
    return emails.length > 1 ? emails.map((email, i) => (i === 0 ? { ...p, email } : { ...NO_ONE, email })) : [p]
  })
}

/** Those who can be written to, each address once. */
export function reachablePeople(people: readonly InvitedPerson[]): InvitedPerson[] {
  const seen = new Set<string>()
  return splitAddresses(people).flatMap((p) => {
    const [email] = parseEmails(p.email)
    if (!email || seen.has(email.toLowerCase())) return []
    seen.add(email.toLowerCase())
    return [{ email, firstName: p.firstName.trim(), lastName: p.lastName.trim(), ...(p.federations ? { federations: p.federations } : {}) }]
  })
}

export const personLabel = (p: Name) => `${p.firstName} ${p.lastName}`.trim()

/** « l•••@example.fr »: enough for its owner, not for whoever was forwarded the link. */
export const maskEmail = (email: string) => email.replace(/^(.)[^@]*/, '$1•••')

// ---------------------------------------------------------------------------
// Their licence
// ---------------------------------------------------------------------------

/** A licensee of the club, as its federation or our own records list them. */
export interface ListedLicence extends Name {
  number: string
}

/** Lists put together: each number once, the first list's spelling kept. */
export function mergeLicences(...lists: ReadonlyArray<readonly ListedLicence[]>): ListedLicence[] {
  const byNumber = new Map<string, ListedLicence>()
  for (const l of lists.flat()) if (l.number && !byNumber.has(l.number)) byNumber.set(l.number, l)
  return [...byNumber.values()]
}

/** More than this is a list to search, not a proposal. */
const CLOSE_LIMIT = 5

/**
 * The licensees who may be this person. `same`: their name, whatever the
 * accents or the order. `close`: their family name — the FFTT's « J-Luc » and a
 * brother alike, so a question and never an answer.
 */
export function licencesOfName(list: readonly ListedLicence[], name: Name): { same: ListedLicence[]; close: ListedLicence[] } {
  const words = (n: Name) => personNameKey(n.firstName, n.lastName).split(' ').sort().join(' ')
  const family = personNameKey('', name.lastName)
  if (!family || !name.firstName.trim()) return { same: [], close: [] }
  const same = list.filter((l) => words(l) === words(name))
  if (same.length > 0) return { same, close: [] }
  const close = list.filter((l) => personNameKey('', l.lastName) === family)
  return { same, close: close.length <= CLOSE_LIMIT ? close : [] }
}
