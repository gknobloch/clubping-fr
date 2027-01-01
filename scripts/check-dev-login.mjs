// ---------------------------------------------------------------------------
// Does every preview still online ask for the dev login password? (#909)
//
//   CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… node scripts/check-dev-login.mjs
//
// Every deployment reads the one dev database, and each runs the code and the
// variables it was built with: one built before the password names everybody to
// whoever opens it. refresh-dev-db.sh asks before it loads real names.
// ---------------------------------------------------------------------------

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pagesProject } from './prune-deployments.mjs'

export const PROJECT = 'clubping-fr-dev'

/** Null when the deployment keeps its list to itself, else what is wrong with it. */
export async function complaint(url, fetchFn = fetch) {
  try {
    const res = await fetchFn(`${url}/api/auth/dev/users`, { redirect: 'manual' })
    // 401: it asks. 404: no dev login there, or no password set, which closes it.
    if (res.status === 401 || res.status === 404) return null
    return res.status === 200 ? 'lists every member without a password' : `answered ${res.status}`
  } catch (error) {
    // Unreachable is not an answer: it may be open to somebody else.
    return `could not be asked (${error.message})`
  }
}

export async function openDeployments(pages, fetchFn = fetch) {
  const all = [...await pages.list('preview'), ...await pages.list('production')]
    // One that never built serves nothing.
    .filter((d) => d.url && d.latest_stage?.status === 'success')
  const asked = await Promise.all(all.map(async (d) => ({
    id: d.id, url: d.url, branch: d.deployment_trigger?.metadata?.branch, wrong: await complaint(d.url, fetchFn),
  })))
  return { count: all.length, open: asked.filter((d) => d.wrong) }
}

async function main() {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env
  if (!accountId || !token) throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required')
  const { count, open } = await openDeployments(pagesProject({ accountId, token, project: PROJECT }))
  if (open.length === 0) return console.log(`  ✓ ${count} deployment(s) of ${PROJECT}, none open`)
  for (const d of open) console.error(`  ${d.branch ?? '?'} ${d.url} ${d.wrong}`)
  throw new Error(
    `${open.length} of ${count} deployment(s) would show real names to anybody. Delete them, or redeploy them with DEV_LOGIN_PASSWORD set.`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`✘ ${error.message}`)
    process.exit(1)
  })
}
