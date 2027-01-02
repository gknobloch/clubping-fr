// ---------------------------------------------------------------------------
// Old Cloudflare Pages deployments (#875)
//
// Pages keeps every deployment for ever: 286 of them in December 2026, most of
// them previews of PRs merged months before. What is worth keeping is the
// current one and the one before it, and nothing once a PR is closed.
//
//   node scripts/prune-deployments.mjs --project=<name> --env=preview|production
//        --keep=<n> [--branch=<branch>] [--apply]
//
// Prints its plan and deletes nothing without --apply. Run by preview.yml
// (after each preview, and when the PR closes), dev-site.yml and deploy.yml.
//
// The listing's contract, measured against the live API (#321, #474):
//
//   <no params>    → 25 results   (a cap, not "all of them")
//   ?page=2        → 25 results   (so paging works)
//   ?per_page=100  → 8000024, "Invalid list options provided"
//   ?env=preview   → previews only, production excluded
//
// So: filter by environment, and walk the pages until one brings nothing new.
// Reading only the first is how pr-343 kept serving for three weeks, with the
// job that should have deleted it reporting success.
// ---------------------------------------------------------------------------

import path from 'node:path'
import { fileURLToPath } from 'node:url'

const API = 'https://api.cloudflare.com/client/v4'

// A bound rather than `while (true)`: a listing that never ends would spin
// until the job times out, which reads as an infrastructure problem.
const MAX_PAGES = 1000
const PARALLEL_DELETES = 5

/**
 * The deployments to delete: all but the `keep` newest that were built.
 *
 * - A failed deployment does not count as one of the kept: two broken builds
 *   must not cost the last working one.
 * - One still being built is left alone, unless nothing is to be kept.
 * - `liveId` is what production serves, and it always stays: after a rollback
 *   from the dashboard it may be older than the two newest.
 */
export function deploymentsToDelete(deployments, { keep, branch, liveId }) {
  const status = (d) => d.latest_stage?.status
  const newestFirst = deployments
    .filter((d) => !branch || d.deployment_trigger?.metadata?.branch === branch)
    .sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on))
  const kept = new Set(
    newestFirst.filter((d) => status(d) === 'success').slice(0, keep).map((d) => d.id),
  )
  return newestFirst.filter((d) => {
    if (d.id === liveId || kept.has(d.id)) return false
    return keep === 0 || !['active', 'idle'].includes(status(d))
  })
}

/** The Pages calls of one project. A refused request throws, never reads as empty. */
export function pagesProject({ accountId, token, project, fetchFn = fetch, wait = sleep }) {
  const base = `${API}/accounts/${accountId}/pages/projects/${project}`

  async function request(url, method = 'GET') {
    for (let attempt = 1; ; attempt++) {
      let failure
      try {
        const res = await fetchFn(url, { method, headers: { Authorization: `Bearer ${token}` } })
        const body = await res.json().catch(() => null)
        if (body?.success) return body.result
        failure = new Error(`${method} ${res.status}: ${JSON.stringify(body?.errors ?? null)}`)
        failure.final = res.status < 500 && res.status !== 429
      } catch (error) {
        failure = error
      }
      if (failure.final || attempt === 4) throw failure
      await wait(2000 * attempt)
    }
  }

  return {
    async list(env) {
      const byId = new Map()
      for (let page = 1; page <= MAX_PAGES; page++) {
        const rows = await request(`${base}/deployments?env=${env}&page=${page}`)
        const before = byId.size
        for (const d of rows) byId.set(d.id, d)
        if (byId.size === before) {
          // The filter is asked of the server and checked here: deleting is not
          // the place to trust that a query parameter was understood.
          return [...byId.values()].filter((d) => d.environment === env)
        }
      }
      throw new Error(`gave up after ${MAX_PAGES} pages listing deployments`)
    },
    liveId: async () => (await request(base)).canonical_deployment?.id,
    // force: a preview's newest deployment carries its pr-N alias, and the API
    // refuses to delete an aliased one without it.
    remove: (id) => request(`${base}/deployments/${id}?force=true`, 'DELETE'),
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Deletes, then lists again: a success means they are gone, not that we asked. */
export async function prune(pages, { env, keep, branch, apply = false, log = console.log }) {
  const plan = async () => {
    const liveId = env === 'production' ? await pages.liveId() : undefined
    if (env === 'production' && !liveId) {
      throw new Error('cannot tell which deployment production serves — nothing deleted')
    }
    return deploymentsToDelete(await pages.list(env), { keep, branch, liveId })
  }
  const describe = (d) => `${d.id} (${d.deployment_trigger?.metadata?.branch}, ${d.created_on})`

  const doomed = await plan()
  log(`${doomed.length} ${env} deployment(s) to delete${branch ? ` for ${branch}` : ''}, keeping ${keep}`)
  if (!apply) {
    for (const d of doomed) log(`  would delete ${describe(d)}`)
    return doomed.length
  }
  for (let i = 0; i < doomed.length; i += PARALLEL_DELETES) {
    await Promise.all(
      doomed.slice(i, i + PARALLEL_DELETES).map(async (d) => {
        try {
          await pages.remove(d.id)
          log(`  deleted ${describe(d)}`)
        } catch (error) {
          // Not the verdict: the listing below is.
          log(`  failed to delete ${describe(d)}: ${error.message}`)
        }
      }),
    )
  }
  if (doomed.length === 0) return 0
  const wanted = new Set(doomed.map((d) => d.id))
  const left = (await pages.list(env)).filter((d) => wanted.has(d.id))
  if (left.length > 0) {
    throw new Error(`${left.length} deployment(s) still present: ${left.map((d) => d.id).join(', ')}`)
  }
  return doomed.length
}

/** Strict: an option misread here deletes something. */
export function parseArgs(argv) {
  const options = { apply: false }
  for (const arg of argv) {
    const [, name, value] = /^--(project|env|branch|keep)=(.+)$/.exec(arg) ?? []
    if (arg === '--apply') options.apply = true
    else if (name) options[name] = value
    else throw new Error(`unknown or empty option: ${arg}`)
  }
  if (!options.project) throw new Error('--project is required')
  if (!['preview', 'production'].includes(options.env)) throw new Error('--env is preview or production')
  if (!/^\d+$/.test(options.keep ?? '')) throw new Error('--keep is a number')
  options.keep = Number(options.keep)
  if (options.env === 'production' && options.keep < 1) throw new Error('production keeps at least one')
  return options
}

async function main() {
  const { project, ...options } = parseArgs(process.argv.slice(2))
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env
  if (!accountId || !token) throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required')
  await prune(pagesProject({ accountId, token, project }), options)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`::error::${error.message}`)
    process.exit(1)
  })
}
