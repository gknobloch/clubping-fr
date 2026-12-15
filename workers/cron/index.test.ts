// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { JOBS, runCron, type CronEnv } from './index'

const env: CronEnv = {
  GITHUB_TOKEN: 'gh-token',
  NOTIFY_SECRET: 'notify-secret',
  GITHUB_REPOSITORY: 'owner/repo',
  NOTIFY_URL: 'https://example.test/api/notifications/dispatch',
}

function fetcher(status = 204, body = '') {
  return vi.fn(async () => new Response(status === 204 ? null : body, { status })) as unknown as typeof fetch & {
    mock: { calls: [string, RequestInit][] }
  }
}

describe('cron worker (#836)', () => {
  it('declares exactly the crons wrangler.toml schedules', () => {
    const toml = readFileSync(fileURLToPath(new URL('./wrangler.toml', import.meta.url).href), 'utf8')
    const block = /crons\s*=\s*\[([\s\S]*?)\]/.exec(toml)?.[1] ?? ''
    const crons = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    expect(crons.sort()).toEqual(Object.keys(JOBS).sort())
  })

  it('starts the store-versions workflow on main every hour', async () => {
    const f = fetcher()
    await runCron('17 * * * *', env, f)
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://api.github.com/repos/owner/repo/actions/workflows/store-versions.yml/dispatches')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gh-token')
    expect((init.headers as Record<string, string>)['User-Agent']).toBeTruthy()
    expect(JSON.parse(init.body as string)).toEqual({ ref: 'main' })
  })

  it('calls the reminder sweep at 17:00, as notify.yml does', async () => {
    const f = fetcher(200, '{"sent":0}')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await runCron('0 17 * * *', env, f)
    const [url, init] = f.mock.calls[0]
    expect(url).toBe(env.NOTIFY_URL)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer notify-secret')
    expect(init.body).toBe('{}')
  })

  it('fails loudly when GitHub refuses, with its answer', async () => {
    await expect(runCron('17 * * * *', env, fetcher(403, 'Resource not accessible'))).rejects.toThrow(
      /403 — Resource not accessible/,
    )
  })

  it('fails loudly when the sweep refuses', async () => {
    await expect(runCron('0 17 * * *', env, fetcher(404, 'Not Found'))).rejects.toThrow(/404/)
  })

  it('names the missing secret instead of sending an empty bearer', async () => {
    const f = fetcher()
    await expect(runCron('17 * * * *', { ...env, GITHUB_TOKEN: undefined }, f)).rejects.toThrow(/GITHUB_TOKEN/)
    await expect(runCron('0 17 * * *', { ...env, NOTIFY_SECRET: undefined }, f)).rejects.toThrow(/NOTIFY_SECRET/)
    expect(f).not.toHaveBeenCalled()
  })

  it('refuses a trigger it has no job for', async () => {
    await expect(runCron('*/5 * * * *', env, fetcher())).rejects.toThrow(/No job/)
  })
})
