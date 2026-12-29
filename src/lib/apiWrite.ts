import { useSyncExternalStore } from 'react'
import { SAVE_OUTDATED, saveLabel, saveRefusal } from './saveFailures'

/**
 * The web's optimistic writes, and the ones that did not land (#884).
 *
 * `DataContext` shows a change, then hands it to `api()`. Nothing looked at the
 * answer: a refusal, a server in trouble or a lost connection left the change on
 * screen until the next load took it away. They are kept here, for
 * `SaveFailureNotice` to say so and send them again.
 */

// Read the current session token (set by AuthContext) for the Authorization
// header. Read at call time so mutations always use the latest token.
function sessionToken(): string | null {
  try {
    return window.localStorage.getItem('pp-club-session')
  } catch {
    return null
  }
}

export function authHeaders(): Record<string, string> {
  const token = sessionToken()
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

export interface FailedSave {
  id: number
  what: string
  reason: string
  retryable: boolean
  path: string
  options: RequestInit
}

let failures: FailedSave[] = []
let nextId = 1
/** The latest write of each thing, sent or landed: a failure of an older one is moot. */
const latest = new Map<string, number>()
const listeners = new Set<() => void>()

function publish(next: FailedSave[]) {
  if (next.length === failures.length && next.every((f, i) => f === failures[i])) return
  failures = next
  listeners.forEach((l) => l())
}

/**
 * What a write changes, one entry per field, so that a newer write of the same
 * thing is known to replace an older one — whichever of the single and batch
 * routes each went through.
 */
export function saveTargets(path: string, options: RequestInit = {}): string[] {
  let body: Record<string, unknown> = {}
  try {
    const parsed: unknown = typeof options.body === 'string' ? JSON.parse(options.body) : null
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
  } catch {
    // Not JSON: its path is all there is to tell it by.
  }
  const family = path.replace(/\/(set|clear|batch)$/, '')
  const rowTargets = (row: Record<string, unknown>): string[] => {
    if (typeof row.id === 'string') return fieldTargets(`${family}/${row.id}`, row)
    const ids = Object.keys(row).filter((k) => k.endsWith('Id') || k === 'date').sort()
    return [`${family}?${ids.map((k) => `${k}=${String(row[k])}`).join('&')}`]
  }
  if (Array.isArray(body.updates)) return (body.updates as Record<string, unknown>[]).flatMap(rowTargets)
  if (family !== path) return rowTargets(body)
  if (options.method === 'PATCH') return fieldTargets(path, body)
  if (options.method === 'POST' && typeof body.id === 'string') return [`${path}/${body.id}`]
  return [path]
}

const fieldTargets = (path: string, row: Record<string, unknown>) =>
  Object.keys(row).filter((k) => k !== 'id').map((field) => `${path}#${field}`)

/** An older failure this write replaces is dropped; one it only overlaps must not be sent over it. */
function supersede(path: string, options: RequestInit) {
  if (failures.length === 0) return
  const newer = new Set(saveTargets(path, options))
  publish(failures.flatMap((f) => {
    const theirs = saveTargets(f.path, f.options)
    if (!theirs.some((t) => newer.has(t))) return [f]
    return theirs.every((t) => newer.has(t)) ? [] : [{ ...f, reason: SAVE_OUTDATED, retryable: false }]
  }))
}

/**
 * Send a change already on screen. Resolves with the response whatever it says,
 * or undefined when none came. `quiet` for a write nobody asked for.
 */
export async function api(path: string, options: RequestInit = {}, { quiet = false } = {}): Promise<Response | undefined> {
  const token = sessionToken()
  const id = nextId++
  const targets = saveTargets(path, options)
  targets.forEach((t) => latest.set(t, id))
  // A microtask later: some callers send from inside a state updater, where
  // publishing would update another component mid-render.
  queueMicrotask(() => supersede(path, options))
  let res: Response | undefined
  try {
    res = await fetch(`/api${path}`, { headers: authHeaders(), ...options })
  } catch (err) {
    console.error(err)
  }
  // Signed out, or another profile, since: not theirs to be told, nor to send.
  if (res?.ok || quiet || sessionToken() !== token) return res
  const body: unknown = res ? await res.clone().json().catch(() => null) : null
  if (sessionToken() !== token) return res
  // Written again while this one was on its way: the newer says what became of it.
  const replaced = targets.filter((t) => latest.get(t) !== id).length
  if (replaced === targets.length && replaced > 0) return res
  publish([...failures, {
    id, what: saveLabel(path), path, options,
    ...(replaced ? { reason: SAVE_OUTDATED, retryable: false } : saveRefusal(res?.status ?? null, body)),
  }])
  return res
}

/**
 * Send what failed again, in the order it was first sent: a team follows the
 * club it belongs to. A refusal goes too when something else is retried — it
 * may only have been refused for want of the one before it. How many landed.
 */
export async function retryFailedSaves(): Promise<number> {
  const again = failures.filter((f) => f.reason !== SAVE_OUTDATED)
  publish(failures.filter((f) => f.reason === SAVE_OUTDATED))
  let landed = 0
  for (const f of again) if ((await api(f.path, f.options))?.ok) landed += 1
  return landed
}

export function forgetFailedSaves(): void {
  publish([])
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useFailedSaves(): FailedSave[] {
  return useSyncExternalStore(subscribe, () => failures)
}
