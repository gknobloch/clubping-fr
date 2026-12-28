import { licenceHolders, withLicenceHolders } from './licenceHolders'
import { describe, expect, it } from 'vitest'
import type { Player, User } from '@/types'
import { buildImportRows, defaultImportSelection, importCandidates, listedMemberIds, personCandidates, playerImportDone, playerImportSummary, playerImportWrites, presumedLinks,
  transferText, writableFields, type ImportFederation } from './ffttPlayers'
import { parseAgrPlayerListLines, type AgrPlayerList } from './agrPlayerList'
import { AGR_PLAYER_LIST } from './__fixtures__/agrPlayerList'

// #648 — the FFTT's import review, serving an AGR player list: the AGR
// licence is matched and written, the classement filed, and a person who
// exists keeps their name.

const AGR: ImportFederation = { id: 'agr', shortName: 'AGR' }
const list = (parseAgrPlayerListLines(AGR_PLAYER_LIST) as AgrPlayerList).licences
const player = (over: Partial<Player> & Pick<Player, 'id'>): Player => ({
  firstName: 'X', lastName: 'Y', licenseNumber: '', phone: '', status: 'active', clubId: 'landser', ...over,
})
// Lucas is known under his AGR licence, and spelled our way.
const lucas = player({ id: 'lucas', firstName: 'Lucas', lastName: 'Martín', licences: [{ federationId: 'agr', number: '1251100' }] })
// Joris plays at Rixheim (FFTT 681001) — a distinct profile, never matched by an FFTT number.
const joris = player({ id: 'joris', firstName: 'Joris', lastName: 'Simon', licenseNumber: '353200', clubId: 'landser' })
const players = [lucas, joris]
const users = players.map((p) => ({ ...p, role: 'player', isPlayer: true }) as User)

const rows = () => buildImportRows(list, players, [], 'phase-agr-27-1', importCandidates(users, 'landser', AGR), [], undefined, new Map(), AGR)

describe('the import review, for an AGR list (#648)', () => {
  it('matches a member on their AGR licence — never on the FFTT number', () => {
    const r = rows()
    expect(r.find((x) => x.licence.licence === '1251100')?.playerId).toBe('lucas')
    // Joris's FFTT number happens to equal this AGR licence: not a match.
    expect(r.find((x) => x.licence.licence === '353200')?.playerId).toBeUndefined()
  })

  it('never renames a person who exists, and calls the value a classement', () => {
    const fields = rows().find((x) => x.playerId === 'lucas')!.fields
    expect(fields.find((f) => f.key === 'lastName')).toMatchObject({ current: 'Martín', incoming: 'Martin', unchanged: true })
    expect(fields.find((f) => f.key === 'points')).toMatchObject({ label: 'Classement', incoming: '80' })
    expect(fields.find((f) => f.key === 'licenseNumber')?.label).toBe('N° licence AGR')
  })

  it('writes the AGR licence to the member’s licences, and the classement to the AGR phase', () => {
    const r = rows()
    const writes = playerImportWrites(r, defaultImportSelection(r), {
      clubId: 'landser', phaseId: 'phase-agr-27-1', newId: (() => { let n = 0; return () => `new-${n++}` })(), federationId: 'agr',
    })
    expect(writes.creates[0]).toMatchObject({
      lastName: 'Bernard', licenseNumber: '', licences: [{ federationId: 'agr', number: '351100' }], clubId: 'landser',
    })
    expect(writes.points).toContainEqual({ phaseId: 'phase-agr-27-1', playerId: 'lucas', points: '80' })
    expect(writes.updates.find((u) => u.id === 'lucas')).toBeUndefined()
  })

  it('suggests a namesake, and confirming it gives them the AGR licence', () => {
    const r = rows()
    const simon = r.find((x) => x.licence.licence === '353200')!
    expect(simon.link).toMatchObject({ id: 'joris', on: 'name' })
    const confirmed = buildImportRows(list, players, [], 'phase-agr-27-1', importCandidates(users, 'landser', AGR), [], undefined, new Map([['353200', 'joris']]), AGR)
    const writes = playerImportWrites(confirmed, defaultImportSelection(confirmed), {
      clubId: 'landser', phaseId: 'phase-agr-27-1', newId: () => 'n', federationId: 'agr',
    })
    expect(writes.updates.find((u) => u.id === 'joris')?.patch).toEqual({ licences: [{ federationId: 'agr', number: '353200' }] })
  })
})

// #877 — a club in two federations, each with its own administrator: the second
// list names the people the first one brought in.
describe('a member the other federation brought in (#877)', () => {
  const open = (members: Player[], incoming: typeof list, federation?: ImportFederation) => {
    const everybody = members.map((p) => ({ ...p, role: 'player', isPlayer: true }) as User)
    const build = (links: Map<string, string>) => buildImportRows(
      incoming, members, [], 'ph', importCandidates(everybody, 'landser', federation), [], undefined, links, federation)
    const reviewed = build(presumedLinks(build(new Map())))
    return playerImportWrites(reviewed, defaultImportSelection(reviewed), {
      clubId: 'landser', phaseId: 'ph', newId: () => 'new', federationId: federation?.id,
    })
  }
  const line = { ...list[0], licence: '777', firstName: 'Zoe', lastName: 'Valmont' }
  const zoe = (over: Partial<Player>) => player({ id: 'zoe', firstName: 'Zoé', lastName: 'Valmont', ...over })

  it('is updated, both ways', () => {
    expect(open([zoe({ licences: [{ federationId: 'agr', number: '351100' }] })], [line]))
      .toMatchObject({ created: 0, updated: 1, updates: [{ id: 'zoe', patch: { licenseNumber: '777' } }] })
    expect(open([zoe({ licenseNumber: '6812345' })], [line], AGR))
      .toMatchObject({ created: 0, updated: 1, updates: [{ id: 'zoe', patch: { licences: [{ federationId: 'agr', number: '777' }] } }] })
  })

  it('stays a question when the name does not settle it', () => {
    const agr = { licences: [{ federationId: 'agr', number: '351100' }] }
    // Archived, two lines of the list, or another number in this federation.
    expect(open([zoe({ ...agr, status: 'archived' })], [line]).created).toBe(1)
    expect(open([zoe(agr)], [line, { ...line, licence: '778' }]).created).toBe(2)
    expect(open([zoe({ ...agr, licenseNumber: '776' })], [line]).created).toBe(1)
  })
})

// #731 — someone the AGR list names already plays the FFTT in another club.
describe('a person of another club, for an AGR list (#731)', () => {
  const bernard = list.find((l) => l.licence === '351100')!
  const rixheim = { ...player({ id: 'p-rix', clubId: 'rixheim' }), firstName: bernard.firstName, lastName: bernard.lastName, email: 'b@example.fr', personId: 'person-b' }
  const everyone = [...users, { ...rixheim, role: 'player', isPlayer: true } as User]
  const clubs = [{ id: 'rixheim', displayName: 'Rixheim PPA' }, { id: 'landser', displayName: 'ASL Landser' }]
  const persons = personCandidates(everyone, clubs, 'landser', AGR)
  const build = (links: Map<string, string>) =>
    buildImportRows(list, players, [], 'phase-agr-27-1', importCandidates(users, 'landser', AGR), [], undefined, links, AGR, persons)

  it('asks whether the licensee is the person who plays at Rixheim', () => {
    expect(build(new Map()).find((x) => x.licence.licence === '351100')?.link)
      .toMatchObject({ id: 'person-b', on: 'person', clubNames: ['Rixheim PPA'] })
  })

  it('confirmed, adds a profile on that person — licence and classement under the minted id', () => {
    const r = build(new Map([['351100', 'person-b']]))
    const row = r.find((x) => x.licence.licence === '351100')!
    expect(row.join).toMatchObject({ personId: 'person-b', sourceId: 'p-rix' })
    // The person keeps their name: only the licence and the classement are written.
    expect(writableFields(row.fields).map((f) => f.key)).toEqual(['licenseNumber', 'points'])
    const writes = playerImportWrites(r, defaultImportSelection(r), {
      clubId: 'landser', phaseId: 'phase-agr-27-1', newId: () => 'minted', federationId: 'agr',
    })
    expect(writes.profiles).toEqual([
      { id: 'minted', sourceId: 'p-rix', clubId: 'landser', licences: [{ federationId: 'agr', number: '351100' }] },
    ])
    expect(writes.creates.find((c) => c.licences?.[0].number === '351100')).toBeUndefined()
    expect(writes.points).toContainEqual(expect.objectContaining({ playerId: 'minted' }))
  })

  it('is never offered for an FFTT list, nor for someone already in the club', () => {
    expect(personCandidates(everyone, clubs, 'landser')).toEqual([])
    expect(personCandidates(everyone, clubs, 'rixheim', AGR).find((p) => p.personId === 'person-b')).toBeUndefined()
  })
})

// #852 — who a list names in another club: the same person under another
// federation, taken as such, or a licensee who changed club, who leaves it.
describe('licensees of another club (#852)', () => {
  const user = (over: Partial<User> & Pick<User, 'id' | 'clubId'>): User => ({
    role: 'player', isPlayer: true, status: 'active', firstName: 'Paul', lastName: 'Martin', personId: `person-${over.id}`, ...over,
  })
  const club = (id: string, displayName: string, fftt: string, agr: string) =>
    ({ id, displayName, affiliationNumber: fftt, affiliations: agr ? [{ federationId: 'agr', affiliationNumber: agr }] : [] })
  const clubs = [club('rixheim', 'Rixheim PPA', '06680011', ''), club('kembs', 'Kembs TT', '06680140', '680021'), club('landser', 'ASL Landser', '', '680036')]
  const licence = (over: object = {}) =>
    ({ licence: '6811111', lastName: 'Martin', firstName: 'Paul', clubNumber: '', clubName: '', points: '900', category: 'S', ...over })
  /** The members as a club admin reads them (#870), with what the API then says of the list. */
  const asRead = (members: User[], clubId: string, incoming: ReturnType<typeof licence>[], federationId = 'fftt') => withLicenceHolders(
    members.map((u) => (u.clubId === clubId ? u : { ...u, licenseNumber: '', licences: [] })),
    licenceHolders(members.filter((u) => u.clubId !== clubId), incoming, federationId))
  /** The review as a screen opens it. */
  const open = (clubId: string, everybody: User[], incoming = [licence()], federation?: ImportFederation, links?: Map<string, string>) => {
    const members = asRead(everybody, clubId, incoming, federation?.id)
    const build = (l: Map<string, string>) => buildImportRows(
      incoming, members.filter((u) => u.isPlayer) as unknown as Player[], [], 'ph', importCandidates(members, clubId, federation), [], '27', l,
      federation, personCandidates(members, clubs, clubId, federation), { clubId, clubs, users: members })
    const reviewed = build(links ?? presumedLinks(build(new Map())))
    const selected = defaultImportSelection(reviewed)
    return {
      reviewed, selected, summary: playerImportSummary(reviewed, selected, federation?.shortName),
      writes: playerImportWrites(reviewed, selected, { clubId, phaseId: 'ph', seasonId: '27', newId: () => 'new', federationId: federation?.id }),
    }
  }

  it('moves a licence another club still holds, and says the profile there is archived', () => {
    const { reviewed, writes, summary } = open('rixheim', [user({ id: 'k', clubId: 'kembs', licenseNumber: '6811111' })])
    expect(transferText(reviewed[0].join!, 'FFTT')).toBe('Vient de Kembs TT, où son profil sera archivé.')
    expect(writes).toMatchObject({
      created: 0, joined: 1, updated: 0, updates: [], creates: [],
      profiles: [{ id: 'new', sourceId: 'k', clubId: 'rixheim', licenseNumber: '6811111', transfer: 'fftt' }],
      points: [{ playerId: 'new', points: '900' }], categories: [{ playerId: 'new', category: 'S' }],
    })
    expect(summary).toEqual([{
      key: 'moved', text: '1 joueur vient d’un autre club FFTT', detail: 'Profil archivé là-bas : Paul Martin (Kembs TT).',
    }])
    // Of the club from now on: the season's licences count them.
    expect(listedMemberIds([licence()], [], writes)).toEqual(['new'])
  })

  it('keeps a profile that plays another federation there, or runs the club', () => {
    for (const over of [{ licences: [{ federationId: 'agr', number: '351100' }] }, { role: 'club_admin' as const }]) {
      const { reviewed, summary } = open('rixheim', [user({ id: 'k', clubId: 'kembs', licenseNumber: '6811111', ...over })])
      expect(transferText(reviewed[0].join!, 'FFTT')).toBe('Vient de Kembs TT, où son profil reste, sans sa licence FFTT.')
      expect(summary[0].detail).toBe('Profil gardé là-bas, sans la licence FFTT : Paul Martin (Kembs TT).')
    }
  })

  it('takes up again the profile somebody had here', () => {
    const here = user({ id: 'old', clubId: 'rixheim', licenseNumber: '6811111', status: 'archived', personId: 'p' })
    const there = user({ id: 'k', clubId: 'kembs', licenseNumber: '6811111', personId: 'p' })
    expect(open('rixheim', [here, there]).writes.profiles).toMatchObject([{ id: 'old', sourceId: 'k', transfer: 'fftt' }])
    // Left there already: only this club's own row is at stake.
    expect(open('rixheim', [{ ...here, status: 'active' }, { ...there, status: 'archived' }]).writes.profiles).toEqual([])
  })

  it('joins someone known under the other federation alone, both ways, unless told otherwise', () => {
    const fftt = user({ id: 'r', clubId: 'rixheim', licenseNumber: '6811111' })
    const agr = user({ id: 'l', clubId: 'landser', licences: [{ federationId: 'agr', number: '351100' }] })
    for (const [clubId, member, federation] of [['landser', fftt, AGR], ['rixheim', agr, undefined]] as const) {
      const { reviewed, writes, summary } = open(clubId, [member], [licence({ licence: '777' })], federation)
      expect(reviewed[0].join).toMatchObject({ sourceId: member.id })
      expect(reviewed[0].join?.transfer).toBeUndefined()
      expect(writes.profiles[0]).not.toHaveProperty('transfer')
      expect(summary[0]).toMatchObject({ key: 'joined', text: '1 joueur joue aussi dans un autre club' })
      // « Ce n'est pas la même personne »: a new one, still offered.
      const undone = open(clubId, [member], [licence({ licence: '777' })], federation, new Map())
      expect(undone.writes).toMatchObject({ created: 1, joined: 0 })
      expect(undone.reviewed[0].link).toMatchObject({ on: 'person' })
    }
  })

  it('only asks when the person has another number of this federation, or two lines bear the name', () => {
    const other = user({ id: 'l', clubId: 'kembs', licences: [{ federationId: 'agr', number: '999' }] })
    const asked = open('landser', [other], [licence({ licence: '777' })], AGR)
    expect(asked.reviewed[0].join).toBeUndefined()
    expect(asked.reviewed[0].link).toMatchObject({ on: 'person' })
    // For the FFTT, another number elsewhere is another person.
    expect(open('rixheim', [user({ id: 'k', clubId: 'kembs', licenseNumber: '222' })]).reviewed[0].link).toBeUndefined()
    const twice = open('landser', [user({ id: 'r', clubId: 'rixheim', licenseNumber: '1' })], [licence({ licence: '7' }), licence({ licence: '8' })], AGR)
    expect(twice.writes).toMatchObject({ created: 2, joined: 0 })
  })

  it('counts what changes on the members the club has, and what is left out', () => {
    const held = [
      user({ id: 'a', clubId: 'rixheim', licenseNumber: '1' }), user({ id: 'b', clubId: 'rixheim', licenseNumber: '2', firstName: 'Lou' }),
    ]
    const incoming = [licence({ licence: '1' }), licence({ licence: '2', firstName: 'Lou', category: '' }), licence({ licence: '3', firstName: 'Zoé' })]
    const { reviewed, selected } = open('rixheim', held, incoming)
    expect(playerImportSummary(reviewed, selected)).toEqual([
      { key: 'created', text: '1 nouveau joueur' },
      { key: 'updated', text: '2 joueurs mis à jour', detail: expect.stringMatching(/^Points.* : 2 · Catégorie.* : 1\.$/) },
    ])
    const fewer = new Set([...selected].filter((k) => !k.startsWith('3:')))
    expect(playerImportSummary(reviewed, fewer).pop()).toEqual({ key: 'ignored', text: '1 joueur ignoré' })
    expect(playerImportDone({ created: 2, joined: 1, updated: 0 })).toBe('2 joueurs créés · 1 venu d’un autre club · 0 mis à jour.')
  })
})
