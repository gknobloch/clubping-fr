import { describe, expect, it } from 'vitest'
import {
  licencesOfName, maskEmail, mergeLicences, nameFromEmail, parseEmails, peopleFor, reachablePeople, splitAddresses, splitPersonName,
} from './invitedPeople'

const LEA = { firstName: 'Léa', lastName: 'Dubois' }

describe('who an invitation is for (#852)', () => {
  it('reads addresses once each, whatever separates them', () => {
    expect(parseEmails('A@example.fr; a@example.fr / pas-une-adresse')).toEqual(['A@example.fr'])
  })

  it('splits a name on its capitals, wherever they stand', () => {
    for (const text of ['Jean-Luc DE MORLAY', 'DE MORLAY Jean-Luc']) {
      expect(splitPersonName(text)).toEqual({ firstName: 'Jean-Luc', lastName: 'De Morlay' })
    }
    expect(splitPersonName('Léa Dubois')).toEqual(LEA)
    expect(splitPersonName('')).toEqual({ firstName: '', lastName: '' })
  })

  it('reads a name off an address that spells one, and nothing off the others', () => {
    expect(nameFromEmail('lea.dubois68@example.fr')).toEqual({ firstName: 'Lea', lastName: 'Dubois' })
    for (const e of ['ldubois@example.fr', 'l.dubois@example.fr', 'contact.valmont@example.fr', 'tennis.lac@example.fr', 'a.b.c@example.fr']) {
      expect(nameFromEmail(e), e).toBeNull()
    }
    // « valmont » is the club's town, not somebody.
    expect(nameFromEmail('asl.valmont@example.fr', 'VALMONT ASL')).toBeNull()
  })

  it('one correspondent, two addresses: theirs is theirs, the other spells its own', () => {
    expect(peopleFor(['paul.simon@example.fr', 'lea.dubois@example.fr'], [LEA])).toEqual([
      { email: 'paul.simon@example.fr', firstName: 'Paul', lastName: 'Simon' },
      { email: 'lea.dubois@example.fr', ...LEA },
    ])
    // A couple shares a family name: the first name decides.
    expect(peopleFor(['paul.dubois@example.fr', 'lea.dubois@example.fr'], [LEA]).map((p) => p.firstName)).toEqual(['Paul', 'Léa'])
  })

  it('never gives a name to an address it might not be', () => {
    expect(peopleFor(['club@example.fr', 'ping68@example.fr'], [LEA]).map((p) => p.lastName)).toEqual(['', ''])
  })

  it('as many names as addresses pair up', () => {
    expect(peopleFor(['club@example.fr'], [LEA])).toEqual([{ email: 'club@example.fr', ...LEA }])
    expect(peopleFor(['zz@example.fr', 'lea.dubois@example.fr'], [LEA, { firstName: 'Paul', lastName: 'Simon' }]).map((p) => p.firstName))
      .toEqual(['Paul', 'Léa'])
  })

  it('several addresses in one field are several people, each reached once', () => {
    const typed = [{ email: 'a@example.fr, b@example.fr', ...LEA }, { email: 'B@example.fr', firstName: '', lastName: '' }, { email: '', firstName: 'X', lastName: '' }]
    expect(splitAddresses(typed)).toHaveLength(4)
    expect(reachablePeople(typed)).toEqual([
      { email: 'a@example.fr', ...LEA }, { email: 'b@example.fr', firstName: '', lastName: '' },
    ])
  })

  it('masks an address for whoever was forwarded the link', () => {
    expect(maskEmail('lea.dubois@example.fr')).toBe('l•••@example.fr')
  })
})

describe('their licence, among the club’s', () => {
  const list = [
    { number: '1', firstName: 'Lea', lastName: 'Dubois' },
    { number: '2', firstName: 'Paul', lastName: 'Dubois' },
    { number: '3', firstName: 'Hugo', lastName: 'Morel' },
  ]
  it('is found by the name, accents and order aside', () => {
    expect(licencesOfName(list, LEA)).toEqual({ same: [list[0]], close: [] })
    expect(licencesOfName(list, { firstName: 'dubois', lastName: 'léa' }).same).toEqual([list[0]])
  })
  it('a family name alone is only a question', () => {
    expect(licencesOfName(list, { firstName: 'L.', lastName: 'Dubois' })).toEqual({ same: [], close: [list[0], list[1]] })
    expect(licencesOfName(list, { firstName: 'Inès', lastName: 'Petit' })).toEqual({ same: [], close: [] })
    expect(licencesOfName(list, { firstName: '', lastName: 'Dubois' })).toEqual({ same: [], close: [] })
  })
  it('two lists make one, the first one’s spelling kept', () => {
    expect(mergeLicences([{ number: '1', ...LEA }], list).map((l) => l.firstName)).toEqual(['Léa', 'Paul', 'Hugo'])
  })
})
