// The CSV of clubs to invite (#852), as a spreadsheet writes it.
//
// Shared domain logic for the web's review. No browser, RN or Node here.
import {
  agrOrganizationId, nameKey, withFederations, type InvitationDraft,
} from './clubInvitations'
import { parseEmails, peopleFor, splitPersonName, type InvitedPerson } from './invitedPeople'
import { federationsNaming, peopleOfBoth, type PublishedSource } from './otherFederation'

/** Cells of a CSV: quotes, and the separator its first line uses most. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '')
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const sep = [';', '\t', ','].reduce((best, s) =>
    firstLine.split(s).length > firstLine.split(best).length ? s : best)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell.trim())
    if (row.some(Boolean)) rows.push(row)
    row = []
    cell = ''
  }
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (source[i + 1] === '"') { cell += '"'; i++ } else quoted = false
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = '' }
    else if (ch === sep) { row.push(cell.trim()); cell = '' }
    else if (ch === '\n') endRow()
    else if (ch !== '\r') cell += ch
  }
  endRow()
  return rows
}

type Column =
  | 'clubName' | 'ffttNumber' | 'agrNumber' | 'agrName' | 'organization' | 'emails'
  | 'correspondent' | 'ffttEmails' | 'ffttCorrespondent' | 'agrEmails' | 'agrCorrespondent' | 'label' | 'street' | 'postalCode' | 'city'

/** Header names, without accents, spaces or punctuation (`nameKey`). */
const HEADERS: Record<Column, string[]> = {
  clubName: ['club', 'nom', 'nomduclub'],
  ffttNumber: ['nfftt', 'nofftt', 'numerofftt', 'fftt'],
  agrNumber: ['nagr', 'noagr', 'numeroagr', 'agr'],
  agrName: ['nomagr'],
  organization: ['organisation', 'organisationagr'],
  emails: ['emails', 'email', 'mail', 'mails', 'adresses', 'adressesemail', 'adresseemail'],
  correspondent: ['correspondant', 'correspondants', 'contact'],
  ffttEmails: ['emailsfftt', 'emailfftt', 'mailfftt', 'mailsfftt'],
  ffttCorrespondent: ['correspondantfftt', 'correspondantsfftt'],
  agrEmails: ['emailsagr', 'emailagr', 'mailagr', 'mailsagr'],
  agrCorrespondent: ['correspondantagr', 'correspondantsagr'],
  label: ['salle', 'nomdelasalle'],
  street: ['adresse', 'rue', 'adressedelasalle'],
  postalCode: ['codepostal', 'cp'],
  city: ['ville'],
}

export type InvitationCsv =
  | { ok: true; drafts: InvitationDraft[] }
  /** The columns nothing can be done without. */
  | { ok: false; missing: string[] }

const namesIn = (cell: string) => cell.split(/\s*[,;/]\s*|\s+et\s+/).map(splitPersonName)

/**
 * Whom a line invites. « Emails FFTT » and « Emails AGR » say which federation
 * names whom, so each correspondent runs their own side (#877, #907) — and one
 * named by both runs both, on a single link. A line that fills neither has
 * « Emails », whose people are invited to run the whole club.
 */
function peopleOfLine(get: (c: Column) => string, numbers: Pick<InvitationDraft, 'ffttNumber' | 'agrNumber'>): InvitedPerson[] {
  const club = get('clubName')
  const record = (source: PublishedSource, emails: Column, correspondent: Column) => {
    const names = namesIn(get(correspondent))
    return { source, people: peopleFor(parseEmails(get(emails)), names, club), contact: names[0] }
  }
  const records = [record('FFTT', 'ffttEmails', 'ffttCorrespondent'), record('AGR', 'agrEmails', 'agrCorrespondent')]
  if (records.every((r) => r.people.length === 0)) return peopleFor(parseEmails(get('emails')), namesIn(get('correspondent')), club)
  return withFederations(peopleOfBoth(records), numbers, (p) => federationsNaming(p, records))
}

export function parseInvitationCsv(text: string): InvitationCsv {
  const [header = [], ...lines] = parseCsv(text)
  const keys = header.map(nameKey)
  const at = Object.fromEntries(
    (Object.keys(HEADERS) as Column[]).map((c) => [c, keys.findIndex((k) => HEADERS[c].includes(k))]),
  ) as Record<Column, number>
  const missing = [
    ...(at.clubName < 0 ? ['Club'] : []),
    ...(at.ffttNumber < 0 && at.agrNumber < 0 ? ['N° FFTT ou N° AGR'] : []),
    ...(at.emails < 0 && at.ffttEmails < 0 && at.agrEmails < 0 ? ['Emails'] : []),
  ]
  if (missing.length > 0) return { ok: false, missing }

  return {
    ok: true,
    drafts: lines.map((cells) => {
      const get = (c: Column) => (at[c] < 0 ? '' : (cells[at[c]] ?? ''))
      const digits = (c: Column) => get(c).replace(/\s/g, '')
      // Excel drops the leading zero of 06680011.
      const fftt = digits('ffttNumber')
      const agrNumber = digits('agrNumber')
      const numbers = { ffttNumber: /^\d{7}$/.test(fftt) ? `0${fftt}` : fftt, agrNumber }
      return {
        clubName: get('clubName'),
        ...numbers,
        agrName: get('agrName'),
        organizationId: agrNumber ? agrOrganizationId(get('organization'), agrNumber) : '',
        people: peopleOfLine(get, numbers),
        venue: { label: get('label'), street: get('street'), postalCode: get('postalCode'), city: get('city') },
      }
    }),
  }
}
