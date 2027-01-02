import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// #313 — dev login ("sign in as anyone") is enabled on preview deployments,
// behind one shared password (#909); on production it would be a full
// authentication bypass.
//
// Nothing in the app can catch that mistake: VITE_DEV_LOGIN is read at build
// time, so a stray line in deploy.yml would ship a production bundle with the
// bypass baked in and every test still green. Hence a check on the workflow
// files themselves.
const read = (name: string) =>
  readFileSync(resolve(process.cwd(), '.github/workflows', name), 'utf8')

describe('workflows — dev login gating (#313)', () => {
  it('never enables dev login on the production deploy', () => {
    expect(read('deploy.yml')).not.toContain('VITE_DEV_LOGIN')
  })

  it('enables dev login on previews', () => {
    // Exactly 'true': AuthContext compares the string, so VITE_DEV_LOGIN=1
    // would silently leave previews on the real Resend flow.
    expect(read('preview.yml')).toMatch(/VITE_DEV_LOGIN:\s*'true'/)
    expect(read('dev-site.yml')).toMatch(/VITE_DEV_LOGIN:\s*'true'/)
  })
})

// The client flag only decides whether the picker is drawn. DEV_LOGIN_ENABLED
// is the one that matters: it makes /api/auth/dev/* mint a session for any user. In the top-level [vars] — which Cloudflare applies to the
// production deployment — that is a complete authentication bypass against real
// member data.
describe('wrangler.toml — server-side dev login gating (#313)', () => {
  const toml = readFileSync(resolve(process.cwd(), 'wrangler.toml'), 'utf8')
  const [production, preview] = toml.split('[env.preview.vars]')

  it('never enables the dev login endpoints in production', () => {
    expect(production).not.toContain('DEV_LOGIN_ENABLED')
  })

  it('enables them for the preview environment', () => {
    expect(preview).toMatch(/DEV_LOGIN_ENABLED\s*=\s*"true"/)
  })

  it('never opens them without a password, nor writes the password down (#909)', () => {
    // The preview database names real members; "open" is a local machine's.
    expect(toml).not.toMatch(/DEV_LOGIN_ENABLED\s*=\s*["']open/)
    expect(toml).not.toMatch(/DEV_LOGIN_PASSWORD\s*=/)
    for (const name of ['preview.yml', 'dev-site.yml', 'deploy.yml']) expect(read(name)).not.toMatch(/DEV_LOGIN_PASSWORD\s*[:=]/)
  })

  // EMAIL_REDIRECT_TO diverts every outgoing message to one address (#474).
  // On preview that is a safety net — the onboarding flow writes to clubs, and
  // a preview must not reach them. In production it would swallow the lot,
  // sign-in codes included, and the app would look perfectly healthy doing it.
  it('never redirects e-mail in production', () => {
    expect(production).not.toContain('EMAIL_REDIRECT_TO')
  })

  it('redirects every preview e-mail to the dev address', () => {
    expect(preview).toMatch(/EMAIL_REDIRECT_TO\s*=\s*"clubping\.dev@leskno\.fr"/)
  })

  // AUTH_GUARD_DISABLED belongs to .dev.vars and nowhere else (#138). Deployed —
  // in either environment — it turns off the session guard for every request,
  // which no test of the app itself would notice: everything simply works.
  it('never disables the session guard in any deployed environment', () => {
    expect(toml).not.toContain('AUTH_GUARD_DISABLED')
  })
})

// #321, #474, #875 — old deployments pile up in silence: nothing in the app
// shows them. How they are listed and deleted is scripts/prune-deployments.mjs,
// tested there; this holds what each workflow asks of it.
describe('workflows — old deployments are deleted (#321, #875)', () => {
  const prunes = (name: string) =>
    [...read(name).matchAll(/prune-deployments\.mjs ([\s\S]*?--apply)/g)].map((m) => m[1].replace(/\s+/g, ' '))
  const branch = '--branch=pr-${{ github.event.pull_request.number }}'

  it('keeps two previews of an open PR, and none of a closed one', () => {
    expect(prunes('preview.yml')).toEqual([
      `--project=clubping-fr-dev --env=preview ${branch} --keep=0 --apply`,
      `--project=clubping-fr-dev --env=preview ${branch} --keep=2 --apply`,
    ])
    const [cleanup, preview] = read('preview.yml').split('\n  preview:\n')
    expect(cleanup).toContain("if: github.event.action == 'closed'")
    expect(cleanup).toContain('--keep=0')
    expect(preview).toContain('--keep=2')
  })

  it('never cleans a PR up while one of its previews is still being built', () => {
    const preview = read('preview.yml')
    expect(preview).toMatch(/^concurrency:\n {2}group: preview-\$\{\{ github\.event\.pull_request\.number \}\}$/m)
    expect(preview).toMatch(/^ {2}cancel-in-progress: false$/m)
  })

  it('keeps two deployments of the dev site, and touches no PR’s (#911)', () => {
    expect(prunes('dev-site.yml')).toEqual([
      '--project=clubping-fr-dev --env=preview --branch=dev --keep=2 --apply',
    ])
  })

  it('keeps two production deployments, and no preview in that project', () => {
    expect(prunes('deploy.yml')).toEqual([
      '--project=clubping-fr --env=production --keep=2 --apply',
      '--project=clubping-fr --env=preview --keep=0 --apply',
    ])
  })
})

// #319 — mobile/ has its own tsconfig, so `npm run build` never typechecks it.
// A type error introduced in the SHARED src/types by #282 therefore sat in
// mobile/contexts/DataContext.tsx until someone happened to run tsc by hand.
// The job below is what closes that gap; this pins it in place.
describe('workflows — mobile typecheck runs in CI (#319)', () => {
  const test = read('test.yml')

  it('typechecks mobile/ on every PR', () => {
    expect(test).toContain('mobile-typecheck:')
    expect(test).toMatch(/run: npm run typecheck\n\s+working-directory: mobile/)
  })

  it('installs mobile dependencies first', () => {
    // Without them tsc cannot resolve expo/tsconfig.base and fails for the
    // wrong reason — a red job that says nothing about the code.
    expect(test).toMatch(/run: npm ci\n\s+working-directory: mobile/)
  })

  // #326 — the job shipped with --legacy-peer-deps because the lockfile carried
  // react@19.2.0 alongside react-dom@19.2.7, a pairing React itself forbids.
  // Pinning react-dom removed the need for the flag; putting it back would let
  // the next such drift install quietly instead of failing here.
  it('installs without --legacy-peer-deps (#326)', () => {
    // Comments stripped: they name the flag precisely because it is banned.
    const script = test
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n')
    expect(script).not.toContain('--legacy-peer-deps')
  })
})

// #148 — the mobile app had no test runner, so "all new features should include
// unit tests" (CLAUDE.md) was unenforceable there. The harness only helps if it
// runs on every PR, and nothing in the mobile app can check its own CI wiring.
describe('workflows — mobile unit tests run in CI (#148)', () => {
  const test = read('test.yml')

  it('runs the mobile suite on every PR', () => {
    expect(test).toContain('mobile-unit:')
    expect(test).toMatch(/run: npm run test:run\n\s+working-directory: mobile/)
  })

  it('installs mobile dependencies first', () => {
    expect(test).toMatch(/run: npm ci\n\s+working-directory: mobile/)
  })
})

describe('mobile — the test harness stays wired up (#148)', () => {
  const pkg = JSON.parse(
    readFileSync(resolve(process.cwd(), 'mobile/package.json'), 'utf8'),
  ) as { scripts: Record<string, string>; devDependencies: Record<string, string> }

  it('exposes a non-interactive test:run script', () => {
    // CI calls this one; `test` is the watch mode and would hang the job.
    expect(pkg.scripts['test:run']).toBe('jest')
  })

  it('declares jest-expo', () => {
    // The preset is what makes React Native modules importable under Jest;
    // plain jest would fail on the first `react-native` import.
    expect(pkg.devDependencies['jest-expo']).toBeDefined()
  })
})

// #326 — react and react-dom are released in lockstep and must be the same
// version. react-dom is not imported by this app (it is a web-target peer of
// @expo/metro-runtime) but npm installs it regardless, so leaving it undeclared
// means npm resolves it to whatever is latest — which is exactly how it drifted
// to 19.2.7 against a react pinned at 19.2.0 and broke `npm ci`.
describe('mobile — react and react-dom stay in lockstep (#326)', () => {
  const pkg = JSON.parse(
    readFileSync(resolve(process.cwd(), 'mobile/package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> }

  it('declares react-dom explicitly', () => {
    expect(pkg.dependencies['react-dom']).toBeDefined()
  })

  it('pins it to the same version as react', () => {
    // Exact pins, as expo install writes them: a range would let the two drift
    // apart again on the next lockfile regeneration.
    expect(pkg.dependencies['react-dom']).toBe(pkg.dependencies.react)
  })
})

// #312 — both workflows applied every migration on every run and ended the
// command in `|| true`, so a genuine failure was indistinguishable from the
// expected failure of re-applying a non-idempotent ALTER TABLE. It was
// swallowed, the job stayed green, and the deploy shipped against a broken
// schema — which is how #293 reached production.
describe('workflows — migrations fail loudly (#312)', () => {
  const migrationSteps = (name: string) =>
    read(name)
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .filter((line) => /wrangler d1/.test(line))

  it.each(['deploy.yml', 'preview.yml', 'dev-site.yml'])('%s tolerates no migration failure', (file) => {
    const steps = migrationSteps(file)
    expect(steps.length).toBeGreaterThan(0)
    for (const step of steps) expect(step).not.toContain('|| true')
  })

  it.each(['deploy.yml', 'preview.yml', 'dev-site.yml'])('%s uses the native migration system', (file) => {
    // `d1 execute --file` in a loop is what replayed the whole history on every
    // run; `migrations apply` records what it has done and repeats nothing.
    const steps = migrationSteps(file)
    expect(steps.some((s) => s.includes('d1 migrations apply'))).toBe(true)
    // The old form was `d1 execute --file="$f"` inside a shell loop, so match
    // on --file= rather than on any literal path.
    expect(steps.some((s) => /d1 execute\b.*--file=/.test(s))).toBe(false)
  })

  it('builds a database from scratch on every PR', () => {
    // The check that would have caught 0002-0005 failing on an empty database.
    expect(read('test.yml')).toMatch(/d1 migrations apply .* --local/)
  })
})

describe('workflows — database targets (#296, #313)', () => {
  it.each(['preview.yml', 'dev-site.yml'])('%s migrates the dev database, never production', (name) => {
    const preview = read(name)
    expect(preview).toContain('clubping-fr-dev')
    expect(preview).not.toContain('clubping-fr-prod')
  })

  it('runs the production deploy against the production database', () => {
    expect(read('deploy.yml')).toContain('clubping-fr-prod')
  })
})

// #871 — D1's free quota is per Cloudflare account, and one shared with
// previews can take production's database down until midnight UTC. A single
// secret from the wrong pair undoes the split without failing anything visible.
describe('Cloudflare accounts — previews never share production’s (#871)', () => {
  const secretsOf = (name: string) =>
    [...read(name).matchAll(/secrets\.(\w*CLOUDFLARE\w*)/g)].map((m) => m[1])

  it.each(['preview.yml', 'dev-site.yml'])('%s deploys, migrates and cleans up with the dev account only', (name) => {
    const secrets = secretsOf(name)
    expect(secrets.length).toBeGreaterThan(0)
    for (const secret of secrets) expect(secret).toMatch(/^CLUBPING_FR_DEV_CLOUDFLARE_/)
    expect(read(name)).toContain('--project-name=clubping-fr-dev ')
    // Production's project is the same name without its suffix.
    expect(read(name)).not.toMatch(/--project(-name)?=clubping-fr(?!-dev\b)/)
  })

  // Without a branch, or on `main`, wrangler deploys the project's production
  // environment, and hands it production's configuration (#911).
  it('never deploys to the dev project without naming a preview branch', () => {
    const branches = (name: string) =>
      [...read(name).matchAll(/pages deploy --project-name=clubping-fr-dev(.*)/g)].map((m) => m[1].trim())
    expect(branches('dev-site.yml')).toEqual(['--branch=dev'])
    expect(branches('preview.yml')).toEqual([expect.stringMatching(/^--branch="pr-\$/)])
  })

  it.each(['deploy.yml', 'cron-worker.yml', 'store-versions.yml'])('%s uses production’s only', (name) => {
    const secrets = secretsOf(name)
    expect(secrets.length).toBeGreaterThan(0)
    for (const secret of secrets) expect(secret).toMatch(/^CLUBPING_FR_CLOUDFLARE_/)
  })

  it('names a real preview database, and not production’s', () => {
    // Red until the dev account's database id is filled in, on purpose: merged
    // without it, every preview deploy fails.
    const toml = readFileSync(resolve(process.cwd(), 'wrangler.toml'), 'utf8')
    const ids = [...toml.matchAll(/^database_id = "([^"]*)"/gm)].map((m) => m[1])
    expect(ids).toHaveLength(2)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    expect(ids[1]).not.toBe(ids[0])
  })

  it('cleans the copy before it leaves the machine, and checks the previews first (#909)', () => {
    const script = readFileSync(resolve(process.cwd(), 'scripts/refresh-dev-db.sh'), 'utf8')
    const at = (text: string) => {
      expect(script, text).toContain(text)
      return script.indexOf(text)
    }
    expect(at('"$DUMP" "$NORM" --dev-copy')).toBeLessThan(at('--remote --file="$NORM"'))
    expect(at('check-dev-login.mjs"')).toBeLessThan(at('--remote --file="$DROPS"'))
    // The raw export never goes in: only the cleaned file is loaded.
    expect(script).not.toContain('--file="$DUMP"')
  })

  it('writes the dev database with the dev account’s token', () => {
    const script = readFileSync(resolve(process.cwd(), 'scripts/refresh-dev-db.sh'), 'utf8')
    const calls = script.split('\n').filter((line) => line.includes('"$DEV_DB" --remote'))
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toContain('dev_wrangler ')
  })
})

// #495 — the daily push sweep authenticates with a shared secret rather than a
// session, because it is called by a scheduled workflow with nobody at the
// keyboard. Two things have to stay true about that secret, and neither is
// observable from the app: it must never be committed, and the production
// environment must actually have one, or the endpoint 404s and a whole club
// stops being asked for its availabilities with the job still green.
describe('notifications — the dispatch secret (#495)', () => {
  const toml = readFileSync(resolve(process.cwd(), 'wrangler.toml'), 'utf8')
  const notify = read('notify.yml')

  it('keeps NOTIFY_SECRET out of wrangler.toml', () => {
    // [vars] is committed plain text. This one is a Pages *secret*, set in the
    // dashboard, exactly like RESEND_API_KEY — a value in here is a value in
    // the repository.
    expect(toml).not.toMatch(/NOTIFY_SECRET\s*=/)
  })

  it('calls production, over https, with the secret as a bearer token', () => {
    expect(notify).toContain('https://clubping.fr/api/notifications/dispatch')
    expect(notify).toMatch(/Authorization: Bearer \$NOTIFY_SECRET/)
  })

  it('fails the run when the API refuses', () => {
    // Without this the job is green whatever the endpoint answered, and a
    // rotated secret means a silent week.
    expect(notify).toMatch(/--fail-with-body/)
  })

  it('fails rather than calling with an empty secret', () => {
    expect(notify).toMatch(/if \[ -z "\$NOTIFY_SECRET" \]/)
  })

  it('runs once a day, not once an hour', () => {
    const crons = [...notify.matchAll(/cron:\s*'([^']+)'/g)].map((m) => m[1])
    expect(crons).toHaveLength(1)
    expect(crons[0]).toMatch(/^\d+ \d+ \* \* \*$/)
  })
})
