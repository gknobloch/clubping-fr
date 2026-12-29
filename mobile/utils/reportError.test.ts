// #887 — what a release build does with an error no code caught. `__DEV__` is
// read when the module loads its rules, so each case loads it afresh.
export {}

const flags = globalThis as unknown as { __DEV__: boolean }

function load() {
  let mod!: typeof import('./reportError')
  jest.isolateModules(() => {
    jest.doMock('expo-updates', () => ({ isEmbeddedLaunch: false, updateId: '0b7e52aa-1', reloadAsync: jest.fn() }))
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('./reportError') as typeof import('./reportError')
  })
  return mod
}

describe('reportError', () => {
  const post = jest.fn(async () => ({ ok: true }))
  beforeEach(() => {
    flags.__DEV__ = false
    post.mockClear()
    globalThis.fetch = post as unknown as typeof fetch
  })
  afterEach(() => { flags.__DEV__ = true })
  const body = () => JSON.parse((post.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)

  it('says which screen, by its shape, and which update', async () => {
    const m = load()
    m.setCurrentScreen(['(tabs)', '(detail)', 'match', '[gameId]'])
    await m.reportError(new Error('broken'), { source: 'screen' })
    expect(body()).toMatchObject({ platform: 'ios', screen: 'match/[gameId]', message: 'broken' })
    expect(body().version).toMatch(/\(0b7e52\)$/)
  })

  it('sends nothing from a development build', async () => {
    flags.__DEV__ = true
    await load().reportError(new Error('broken'), { source: 'screen' })
    expect(post).not.toHaveBeenCalled()
  })

  it('shows the error screen where the app used to close', () => {
    const m = load()
    const close = jest.fn()
    const show = jest.fn()
    const stop = m.onFatalError(show)
    m.handleGlobalError(close)(new Error('tap'), true)
    expect(show).toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    stop()
  })

  it('closes as before when there is no screen yet, once the report has left', async () => {
    const m = load()
    const close = jest.fn()
    m.handleGlobalError(close)(new Error('boot'), true)
    expect(close).not.toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 0))
    expect(post).toHaveBeenCalled()
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ message: 'boot' }), true)
  })
})
