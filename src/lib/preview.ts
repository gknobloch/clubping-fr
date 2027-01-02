/**
 * Build-time identity of a deployment that runs on the dev database: a PR's
 * preview, or the permanent dev site (#911).
 *
 * `PR_NUMBER` and `DEV_SITE` are injected by vite.config.ts from the
 * environment, and only preview.yml and dev-site.yml set them — deploy.yml sets
 * neither. So `IS_PREVIEW` is false in production and false in local dev.
 *
 * It lives in its own module rather than being read inline so that both the
 * preview banner and the login page share one definition, and so tests can
 * mock it — `__PR_NUMBER__` is a compile-time substitution and cannot be
 * stubbed per test.
 */
export function previewName(prNumber: string, devSite: boolean): string {
  if (prNumber) return `Preview — PR #${prNumber}`
  return devSite ? 'Dev — main' : ''
}

export const COMMIT_SHA = __COMMIT_SHA__
/** What the banner calls this deployment; empty when it is not a preview. */
export const PREVIEW_NAME = previewName(__PR_NUMBER__, __DEV_SITE__)
export const IS_PREVIEW = PREVIEW_NAME !== ''
