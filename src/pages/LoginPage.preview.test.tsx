import { afterEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@/test/test-utils'

// `__PR_NUMBER__` is a compile-time substitution from vite.config.ts, so it
// cannot be stubbed per test — which is why IS_PREVIEW lives in its own
// module. Mocking that module is the only way to exercise the preview branch.
// Kept in a separate file because the mock is module-scoped and the sibling
// LoginPage.test.tsx covers the non-preview default.
vi.mock('@/lib/preview', () => ({
  COMMIT_SHA: 'abcdef1234',
  PREVIEW_NAME: 'Preview — PR #42',
  IS_PREVIEW: true,
}))

const { LoginPage } = await import('./LoginPage')

describe('LoginPage — PR preview (#313)', () => {
  it('replaces the OTP flow with the dev login', () => {
    render(<LoginPage />)

    // The whole point: on a preview every address is @example.invalid, so
    // "receive a code" could never deliver one and must not be offered.
    expect(screen.queryByLabelText(/Adresse e-mail/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Recevoir un code/i })).not.toBeInTheDocument()

    expect(screen.getByPlaceholderText(/Nom ou adresse email/i)).toBeInTheDocument()
  })

  it('carries the same brand header as the e-mail form (#351)', () => {
    render(<LoginPage />)

    // The preview's picker replaces the OTP form entirely, so it is the whole
    // login screen here — it must introduce the app just the same.
    expect(screen.getByRole('img', { name: 'Club Ping' })).toBeInTheDocument()
    expect(screen.getByText(/Le tennis de table de club au quotidien/i)).toBeInTheDocument()
  })

  it('says it is a preview rather than showing the dev-mode separator', () => {
    render(<LoginPage />)

    expect(screen.getByText(/Préversion/i)).toBeInTheDocument()
    expect(screen.queryByText(/Mode développement/i)).not.toBeInTheDocument()
  })
})

// #909 — a preview's members have their real names and its address is public.
describe('LoginPage — the preview’s password (#909)', () => {
  const lea = { id: 'u-lea', role: 'player', isPlayer: true, firstName: 'Léa', lastName: 'Dubois' }
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })

  /** A preview whose password is « ouvre-toi ». */
  function preview(answer?: () => unknown) {
    const sent: Array<{ url: string; body?: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).includes('/auth/dev/')) return json(401, { error: 'unauthorized' })
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      sent.push({ url: String(url), body })
      if (answer) return answer()
      if (!body?.password) return json(401, { error: 'password_required' })
      if (body.password !== 'ouvre-toi') return json(401, { error: 'wrong_password' })
      return String(url).endsWith('/login') ? json(200, { token: 't', user: lea }) : json(200, { users: [lea] })
    }))
    return sent
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    window.localStorage?.removeItem?.('clubping-dev-password')
  })

  it('asks for it before showing anybody, and says when it is wrong', async () => {
    preview()
    render(<LoginPage />)

    const field = await screen.findByLabelText('Mot de passe de la préversion')
    expect(field).toHaveAttribute('type', 'password')
    expect(screen.queryByPlaceholderText(/Nom ou adresse email/i)).not.toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'non' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }))
    expect(await screen.findByText('Mot de passe incorrect.')).toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'ouvre-toi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }))
    fireEvent.focus(await screen.findByPlaceholderText(/Nom ou adresse email/i))
    expect(await screen.findByText('Léa Dubois')).toBeInTheDocument()
  })

  it('says to wait after too many tries', async () => {
    preview(() => json(429, { error: 'too_many_attempts' }))
    render(<LoginPage />)
    fireEvent.change(await screen.findByLabelText('Mot de passe de la préversion'), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continuer' }))
    expect(await screen.findByText(/Trop d’essais/)).toBeInTheDocument()
  })

  it('says so when nobody has set one, rather than offering invented members', async () => {
    preview(() => json(404, { error: 'not_found' }))
    render(<LoginPage />)
    await waitFor(() => expect(screen.getByText(/son mot de passe n’a pas été défini/)).toBeInTheDocument())
    expect(screen.queryByPlaceholderText(/Nom ou adresse email/i)).not.toBeInTheDocument()
  })
})
