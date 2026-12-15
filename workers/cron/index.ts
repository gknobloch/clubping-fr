/**
 * The clock for the two scheduled jobs (#836).
 *
 * GitHub's cron started them hours late — the hourly store check two or three
 * times a day, the 17:00 availability reminder overnight — so the clock moved
 * here, where a cron trigger fires on the minute. The jobs themselves stay
 * where they were:
 *
 * - the store check runs in GitHub Actions (`store-versions.yml`), because it
 *   holds the Play service account and that key stays a GitHub secret (#708).
 *   This Worker only asks GitHub to start it (`workflow_dispatch`);
 * - the reminder is an API route (`POST /api/notifications/dispatch`, #495),
 *   called exactly as `notify.yml` calls it.
 *
 * Both jobs are idempotent, so GitHub's own schedules are kept as a backstop:
 * a late second run changes nothing, and if this Worker's token lapses the
 * jobs still run — late, as before.
 *
 * A failure throws: Cloudflare marks the invocation as failed in the Worker's
 * cron log, which is the only place anyone will see it.
 */

export interface CronEnv {
  /** Fine-grained token, "Actions: Read and write" on this repo only. */
  GITHUB_TOKEN?: string
  /** The Pages project's NOTIFY_SECRET. */
  NOTIFY_SECRET?: string
  /** owner/name, from wrangler.toml. */
  GITHUB_REPOSITORY: string
  /** The reminder route, from wrangler.toml. */
  NOTIFY_URL: string
}

type Job = (env: CronEnv, fetcher: typeof fetch) => Promise<void>

/** Start a GitHub workflow on main. GitHub answers 204 with no body. */
function runWorkflow(file: string): Job {
  return async (env, fetcher) => {
    if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is not set — the workflow cannot be started')
    const res = await fetcher(
      `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/${file}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          // GitHub refuses API requests without one.
          'User-Agent': 'clubping-fr-cron',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'main' }),
      },
    )
    if (!res.ok) throw new Error(`${file}: GitHub answered ${res.status} — ${await res.text()}`)
  }
}

/** The availability sweep, as notify.yml calls it. */
const dispatchNotifications: Job = async (env, fetcher) => {
  if (!env.NOTIFY_SECRET) throw new Error('NOTIFY_SECRET is not set — the endpoint would answer 404')
  const res = await fetcher(env.NOTIFY_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.NOTIFY_SECRET}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  // The body says what was sent, or why not: printed either way, so the cron
  // log reads like notify.yml's did.
  const text = await res.text()
  if (!res.ok) throw new Error(`notifications: ${res.status} — ${text}`)
  console.log(`notifications: ${text}`)
}

/**
 * Each cron expression of wrangler.toml, and what it starts. Cloudflare hands
 * the expression back verbatim as `controller.cron`, so the keys must be
 * spelled exactly as there.
 */
export const JOBS: Record<string, Job> = {
  '17 * * * *': runWorkflow('store-versions.yml'),
  '0 17 * * *': dispatchNotifications,
}

export async function runCron(cron: string, env: CronEnv, fetcher: typeof fetch = fetch): Promise<void> {
  const job = JOBS[cron]
  // A trigger with no job is a wrangler.toml edited without this file.
  if (!job) throw new Error(`No job for cron "${cron}"`)
  await job(env, fetcher)
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runCron(controller.cron, env))
  },
} satisfies ExportedHandler<CronEnv>
