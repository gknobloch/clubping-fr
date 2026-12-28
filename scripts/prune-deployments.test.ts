// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error — plain ESM script, no type declarations by design
import { deploymentsToDelete, pagesProject, parseArgs, prune } from './prune-deployments.mjs'

// What is deleted here cannot be brought back, and what is missed stays online
// for months (#875): both directions are tested, against an API that behaves
// as the real one was measured to (25 a page, per_page refused).

type Row = {
  id: string
  environment: string
  created_on: string
  latest_stage: { status: string }
  deployment_trigger: { metadata: { branch: string } }
}

/** `n` is its age: d1 is the newest. */
const row = (id: string, n: number, branch = 'main', status = 'success', env = 'production'): Row => ({
  id,
  environment: env,
  created_on: new Date(Date.UTC(2026, 11, 27) - n * 3_600_000).toISOString(),
  latest_stage: { status },
  deployment_trigger: { metadata: { branch } },
})
const preview = (id: string, n: number, branch: string, status = 'success') =>
  row(id, n, branch, status, 'preview')
const ids = (rows: Row[]) => rows.map((d) => d.id)

describe('deploymentsToDelete', () => {
  it('keeps the current deployment and the one before it', () => {
    const rows = [row('c', 3), row('a', 1), row('d', 4), row('b', 2)]
    expect(ids(deploymentsToDelete(rows, { keep: 2 }))).toEqual(['c', 'd'])
  })

  it('touches one branch only', () => {
    const rows = [preview('a', 1, 'pr-85'), preview('b', 2, 'pr-856'), preview('c', 3, 'pr-85')]
    expect(ids(deploymentsToDelete(rows, { keep: 0, branch: 'pr-85' }))).toEqual(['a', 'c'])
  })

  it('never deletes what production serves, even after a rollback', () => {
    const rows = [row('a', 1), row('b', 2), row('c', 3), row('live', 4)]
    expect(ids(deploymentsToDelete(rows, { keep: 2, liveId: 'live' }))).toEqual(['c'])
  })

  it('does not count a failed deployment as one of the two', () => {
    const rows = [row('broken', 1, 'main', 'failure'), row('a', 2), row('b', 3), row('c', 4)]
    expect(ids(deploymentsToDelete(rows, { keep: 2 }))).toEqual(['broken', 'c'])
  })

  it('leaves one still being built, unless nothing is to stay', () => {
    const rows = [preview('building', 1, 'pr-1', 'active'), preview('a', 2, 'pr-1')]
    expect(deploymentsToDelete(rows, { keep: 2 })).toEqual([])
    expect(ids(deploymentsToDelete(rows, { keep: 0 }))).toEqual(['building', 'a'])
  })
})

/** The Pages API as measured: 25 a page, filtered by env, per_page refused. */
function fakePages(rows: Row[], { live = 'none', stuck = [] as string[], flaky = 0 } = {}) {
  const requests: string[] = []
  let failures = flaky
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const fetchFn = async (url: string, init: { method: string }) => {
    requests.push(`${init.method} ${url}`)
    if (failures-- > 0) return reply(503, { success: false, errors: [] })
    const { pathname, searchParams } = new URL(url)
    if (searchParams.has('per_page')) return reply(400, { success: false, errors: [{ code: 8000024 }] })
    const id = /\/deployments\/([^/]+)$/.exec(pathname)?.[1]
    if (init.method === 'DELETE') {
      if (stuck.includes(id!)) return reply(400, { success: false, errors: [{ code: 1 }] })
      rows = rows.filter((d) => d.id !== id)
      return reply(200, { success: true, result: null })
    }
    if (!pathname.endsWith('/deployments')) {
      return reply(200, { success: true, result: { canonical_deployment: { id: live } } })
    }
    const page = Number(searchParams.get('page'))
    const listed = rows.filter((d) => d.environment === searchParams.get('env'))
    return reply(200, { success: true, result: listed.slice((page - 1) * 25, page * 25) })
  }
  const pages = pagesProject({
    accountId: 'acct', token: 't', project: 'p', fetchFn, wait: async () => {},
  })
  return { pages, requests, left: () => ids(rows) }
}
const log = () => {}

describe('prune', () => {
  const many = Array.from({ length: 60 }, (_, i) => preview(`p${i}`, i, i % 2 ? 'pr-1' : 'pr-2'))

  it('finds a branch beyond the first page of the listing', async () => {
    const api = fakePages([...many, preview('old', 99, 'pr-705')])
    expect(await prune(api.pages, { env: 'preview', keep: 0, branch: 'pr-705', apply: true, log })).toBe(1)
    expect(api.left()).toEqual(ids(many))
  })

  it('empties the previews without touching production', async () => {
    const api = fakePages([row('live', 1), ...many], { live: 'live' })
    await prune(api.pages, { env: 'preview', keep: 0, apply: true, log })
    expect(api.left()).toEqual(['live'])
  })

  it('deletes nothing without --apply', async () => {
    const api = fakePages(many)
    expect(await prune(api.pages, { env: 'preview', keep: 0, log })).toBe(60)
    expect(api.requests.some((r) => r.startsWith('DELETE'))).toBe(false)
  })

  it('fails when a deployment is still there afterwards', async () => {
    const api = fakePages([preview('a', 1, 'pr-1')], { stuck: ['a'] })
    await expect(prune(api.pages, { env: 'preview', keep: 0, apply: true, log })).rejects.toThrow(/still present: a/)
  })

  it('refuses to touch production without knowing what it serves', async () => {
    const api = fakePages([row('a', 1), row('b', 2), row('c', 3)], { live: '' })
    await expect(prune(api.pages, { env: 'production', keep: 2, apply: true, log })).rejects.toThrow(/which deployment/)
    expect(api.left()).toEqual(['a', 'b', 'c'])
  })

  it('tries again on a server error, and never reads one as an empty list', async () => {
    const passing = fakePages([preview('a', 1, 'pr-1')], { flaky: 2 })
    expect(await prune(passing.pages, { env: 'preview', keep: 0, apply: true, log })).toBe(1)
    const down = fakePages([preview('a', 1, 'pr-1')], { flaky: 99 })
    await expect(prune(down.pages, { env: 'preview', keep: 0, apply: true, log })).rejects.toThrow(/503/)
  })
})

describe('parseArgs', () => {
  it('reads what the workflows pass', () => {
    expect(parseArgs(['--project=p', '--env=preview', '--branch=pr-1', '--keep=0', '--apply'])).toEqual({
      project: 'p', env: 'preview', branch: 'pr-1', keep: 0, apply: true,
    })
  })

  it.each([
    [['--project=p', '--env=preview', '--branch=', '--keep=0']], // would mean every branch
    [['--project=p', '--env=preview']],
    [['--project=p', '--env=prod', '--keep=2']],
    [['--project=p', '--env=production', '--keep=0']],
  ])('refuses %j', (argv) => {
    expect(() => parseArgs(argv)).toThrow()
  })
})
