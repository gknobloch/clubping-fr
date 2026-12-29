import { SaveLedger } from './saveLedger'

type S = Record<string, string>
const set = (key: string, value: string) => ({ apply: (s: S): S => ({ ...s, [key]: value }) })

it('shows a change on its way, and forgets one that failed', () => {
  const ledger = new SaveLedger<S>({ a: 'before' })
  const change = set('a', 'after')
  ledger.begin(change)
  expect(ledger.shown).toEqual({ a: 'after' })
  expect(ledger.saved).toEqual({ a: 'before' })
  ledger.drop(change)
  expect(ledger.shown).toEqual({ a: 'before' })
})

it('goes back past a first change that failed too', () => {
  const ledger = new SaveLedger<S>({ a: 'before' })
  const [first, second] = [set('a', 'yes'), set('a', 'no')]
  ledger.begin(first)
  ledger.begin(second)
  ledger.drop(first)
  expect(ledger.shown).toEqual({ a: 'no' })
  ledger.drop(second)
  expect(ledger.shown).toEqual({ a: 'before' })
})

it('keeps a change across a refresh that was read before it', () => {
  const ledger = new SaveLedger<S>({})
  const pending = set('pending', 'mine')
  const landed = set('landed', 'mine')
  ledger.begin(landed)
  const token = ledger.refreshing()
  ledger.begin(pending)
  ledger.land(landed)
  ledger.refreshed(token, { landed: 'theirs', other: 'new' })
  expect(ledger.shown).toEqual({ landed: 'mine', pending: 'mine', other: 'new' })
  // The next refresh leaves after it landed: the server's word is final.
  ledger.refreshed(ledger.refreshing(), { landed: 'theirs' })
  expect(ledger.shown).toEqual({ landed: 'theirs', pending: 'mine' })
})

it('starts over for somebody else', () => {
  const ledger = new SaveLedger<S>({ a: 'x' })
  ledger.begin(set('a', 'y'))
  ledger.reset({})
  expect(ledger.shown).toEqual({})
})
