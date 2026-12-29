/**
 * What the server holds, and what is still on its way to it (#884).
 *
 * The screen shows the first with the second applied on top. A write that fails
 * is taken off, and the screen is back to what is actually saved — whatever
 * else was written, or refreshed, in the meantime. Undoing it by hand, one
 * field at a time, would have to know what every other write did since.
 */
export interface Change<S> {
  /** Idempotent: a refresh may already carry it, and it is applied again. */
  apply: (state: S) => S
}

export class SaveLedger<S> {
  private base: S
  private pending: Change<S>[] = []
  /** Landed while a refresh was under way, which may have been read before. */
  private landed: { change: Change<S>; at: number }[] = []
  private clock = 0
  private refreshes = new Set<number>()

  constructor(initial: S) {
    this.base = initial
  }

  /** What the server is known to hold. */
  get saved(): S {
    return this.base
  }

  /** What to show. */
  get shown(): S {
    return this.pending.reduce((state, change) => change.apply(state), this.base)
  }

  /** Another member's, or nobody's: what was on its way is not theirs. */
  reset(state: S): void {
    this.base = state
    this.pending = []
    this.landed = []
  }

  begin(change: Change<S>): void {
    this.pending.push(change)
  }

  /** The server took it. */
  land(change: Change<S>): void {
    this.pending = this.pending.filter((c) => c !== change)
    this.commit(change.apply)
  }

  /** It did not: the screen forgets it. */
  drop(change: Change<S>): void {
    this.pending = this.pending.filter((c) => c !== change)
  }

  /** Something the server is already known to hold. */
  commit(apply: (state: S) => S): void {
    this.base = apply(this.base)
    this.clock += 1
    if (this.refreshes.size) this.landed.push({ change: { apply }, at: this.clock })
  }

  /** A refresh leaves; hand what this returns back to `refreshed` or `abandoned`. */
  refreshing(): number {
    this.clock += 1
    this.refreshes.add(this.clock)
    return this.clock
  }

  /** It came back: what landed since it left may not be in it. */
  refreshed(token: number, state: S): void {
    this.base = this.landed.filter((l) => l.at > token).reduce((s, l) => l.change.apply(s), state)
    this.abandoned(token)
  }

  abandoned(token: number): void {
    this.refreshes.delete(token)
    const oldest = Math.min(...this.refreshes)
    this.landed = this.landed.filter((l) => l.at > oldest)
  }
}
