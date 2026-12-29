import { Hono, type Context } from 'hono'
import { matchedRoutes } from 'hono/route'
import type { Env } from './auth'
import { sendEmail } from './email'
import { CONTACT_EMAIL } from '../../src/lib/contact'
import {
  errorKey, errorText, readErrorReport,
  type ErrorPlatform, type ErrorReport, type ErrorSource,
} from '../../src/lib/errorReports'

/**
 * Errors, counted and e-mailed (#887).
 *
 * `POST /api/error-reports` is public: a screen can break before anybody is
 * signed in, and a report says nothing of who sent it. So anybody can call it,
 * and what bounds it is here, in one statement each: a day takes so many new
 * errors, and sends so many e-mails. The e-mails share their quota with the
 * sign-in codes, which must never be what a broken screen used up.
 */
export const errorReportsApp = new Hono<Env>()

const DAY = 24 * 60 * 60 * 1000
export const NEW_ERRORS_PER_DAY = 200
export const EMAILS_PER_DAY = 10
const KEEP_FOR = 90 * DAY
const MAX_BODY = 32_000

errorReportsApp.post('/', async (c) => {
  const body = await c.req.text()
  if (body.length > MAX_BODY) return c.json({ error: 'too_large' }, 413)
  let parsed: unknown = null
  try { parsed = JSON.parse(body) } catch { /* refused below */ }
  const report = readErrorReport(parsed)
  // The server speaks for itself, below; nobody else speaks for it.
  if (!report || report.platform === 'server' || report.source === 'server') return c.json({ error: 'invalid_params' }, 400)
  await recordErrorReport(c.env, report)
  return c.body(null, 204)
})

interface Recorded {
  first_seen_at: number
  seen_count: number
  emailed_at: number | null
}

/**
 * Count it, and e-mail it if nobody was told in the last day. Never throws:
 * whatever called this has already gone wrong once.
 */
export async function recordErrorReport(env: Env['Bindings'], report: ErrorReport, now = Date.now()): Promise<void> {
  try {
    const key = errorKey(report)
    const row = await env.DB.prepare(
      `INSERT INTO error_reports
         (key, platform, source, screen, message, stack, version, device, first_seen_at, last_seen_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9
        WHERE EXISTS (SELECT 1 FROM error_reports WHERE key = ?1)
           OR (SELECT COUNT(*) FROM error_reports WHERE first_seen_at > ?10) < ?11
       ON CONFLICT(key) DO UPDATE SET
         stack = excluded.stack, version = excluded.version, device = excluded.device,
         last_seen_at = excluded.last_seen_at, seen_count = seen_count + 1
       RETURNING first_seen_at, seen_count, emailed_at`,
    ).bind(
      key, report.platform, report.source, report.screen, report.message,
      report.stack ?? null, report.version ?? null, report.device ?? null, now, now - DAY, NEW_ERRORS_PER_DAY,
    ).first<Recorded>()
    if (!row) return
    if (row.seen_count === 1) {
      await env.DB.prepare('DELETE FROM error_reports WHERE last_seen_at < ?').bind(now - KEEP_FOR).run()
    }
    if (row.emailed_at !== null && row.emailed_at > now - DAY) return

    // Taken before it is sent: two members on the same broken screen are one e-mail.
    const mine = await env.DB.prepare(
      `UPDATE error_reports SET emailed_at = ?1
        WHERE key = ?2 AND (emailed_at IS NULL OR emailed_at <= ?3)
          AND (SELECT COUNT(*) FROM error_reports WHERE emailed_at > ?3) < ?4
       RETURNING key`,
    ).bind(now, key, now - DAY, EMAILS_PER_DAY).first<{ key: string }>()
    if (!mine) return
    try {
      await sendEmail(env, { to: CONTACT_EMAIL, ...errorEmail(report, row) })
    } catch (e) {
      // Nobody was told: the next occurrence tries again.
      await env.DB.prepare('UPDATE error_reports SET emailed_at = ? WHERE key = ?').bind(row.emailed_at, key).run()
      throw e
    }
  } catch (e) {
    console.error('[error-reports] rapport non enregistré', e)
  }
}

/** An error of the API's own, under the route it was answering — never its path. */
export async function reportServerError(c: Context<Env>, error: unknown): Promise<void> {
  const route = matchedRoutes(c).map((r) => r.path).filter((path) => !path.endsWith('*')).pop()
  const report = readErrorReport({
    platform: 'server', source: 'server', screen: `${c.req.method} ${route ?? '?'}`, ...errorText(error),
  })
  if (report) await recordErrorReport(c.env, report)
}

const PLATFORM_LABELS: Record<ErrorPlatform, string> = {
  web: 'Site', ios: 'App iPhone / iPad', android: 'App Android', server: 'Serveur',
}
const SOURCE_LABELS: Record<ErrorSource, string> = {
  screen: 'L’écran n’a pas pu s’afficher : le membre a vu « Quelque chose s’est mal passé ».',
  background: 'L’écran est resté affiché, mais une opération a échoué.',
  server: 'Le serveur a répondu par une erreur.',
}

const when = (ms: number) =>
  new Date(ms).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' })

export function errorEmail(report: ErrorReport, seen: Pick<Recorded, 'first_seen_at' | 'seen_count'>) {
  const place = `${PLATFORM_LABELS[report.platform]}${report.version ? ` ${report.version}` : ''}`
  return {
    subject: `[Club Ping] Erreur — ${place}, ${report.screen}`,
    text: [
      report.message,
      '',
      SOURCE_LABELS[report.source],
      '',
      `Où : ${place}`,
      `Écran : ${report.screen}`,
      ...(report.device ? [`Appareil : ${report.device}`] : []),
      seen.seen_count === 1
        ? 'Vue pour la première fois.'
        : `Vue ${seen.seen_count} fois depuis le ${when(seen.first_seen_at)}.`,
      ...(report.stack ? ['', 'Détail technique :', report.stack] : []),
      '',
      '—',
      `Une même erreur n’est envoyée qu’une fois par jour, et ${EMAILS_PER_DAY} au plus en tout. Le rapport ne dit pas qui l’a rencontrée.`,
    ].join('\n'),
  }
}
