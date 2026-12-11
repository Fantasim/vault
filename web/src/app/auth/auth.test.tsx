import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as crypto from '@/lib/crypto'
import { setFetch } from '@/lib/api'
import { useSession } from '@/lib/state'
import { queryClient } from '@/app/query'
import { json, meFixture, mockFetch, renderApp, type Call } from '@/app/test-utils'
import { AuthGate } from './AuthGate'
import { SignInForm } from './SignInForm'
import { SignUpForm } from './SignUpForm'

vi.mock('@/lib/crypto', () => {
  class VaultCryptoError extends Error {
    code: string
    constructor(code: string, message?: string) {
      super(message ?? code)
      this.code = code
    }
  }
  const keys = { metaKey: 'meta', fpKey: 'fp' }
  return {
    VaultCryptoError,
    foldUsername: (s: string) => s.trim().toLowerCase(),
    preparePasswordCheck: () => Promise.resolve(),
    evaluatePassword: (pw: string) => {
      const length = [...pw].length
      const level = length >= 16 ? 4 : length >= 8 ? 2 : 0
      return { level, label: 'x', guesses: 1, length, ok: length >= 16, tips: ['Add more words: 4 or 5 unusual words with spaces work well.'] }
    },
    createAccount: vi.fn(async () => ({ kdf: { salt: 'c2FsdA', iter: 600000 }, auth: 'AUTH', wrapMaster: 'WRAP', keys })),
    startLogin: vi.fn(async (_u: string, p: string) => ({
      auth: 'AUTH',
      unlock: vi.fn(async () => keys),
    })),
    saveKeys: vi.fn(async () => {}),
    loadKeys: vi.fn(async () => null),
    clearLocalData: vi.fn(async () => {}),
    onClearLocalData: vi.fn(() => () => {}),
  }
})

const STRONG = 'otter lantern pickle orbit fjord'
const okState = { user: null, version: 'test', first: false }

function resetAll() {
  localStorage.clear() // what the device remembers for working offline must not leak from one test into the next
  queryClient.clear()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 }, mutations: { retry: false } })
  useSession.setState({ keys: null, keysChecked: false, invite: null, signedOut: false, expired: false })
  vi.mocked(crypto.saveKeys).mockClear()
  vi.mocked(crypto.loadKeys).mockReset()
  vi.mocked(crypto.loadKeys).mockResolvedValue(null)
}

beforeEach(resetAll)
afterEach(() => {
  setFetch(null)
  vi.unstubAllGlobals()
})

describe('SignInForm', () => {
  function api(login: (c: Call) => object) {
    return mockFetch((c) => {
      if (c.url.startsWith('/api/kdf')) return { body: { salt: 'c2FsdA', iter: 600000 } }
      if (c.url === '/api/login') return login(c)
      if (c.url === '/api/state') return { body: { user: { id: 1, username: 'marie', admin: false }, version: 't', first: false } }
      return undefined
    })
  }

  it('signs in, saves the keys on this device and opens the session', async () => {
    const user = userEvent.setup()
    const calls = api(() => ({ body: meFixture() }))
    renderApp(<SignInForm />)
    await user.type(screen.getByLabelText('Your name'), 'Marie')
    await user.type(screen.getByLabelText('Password'), 'hunter2')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(crypto.saveKeys).toHaveBeenCalledTimes(1))
    expect(crypto.saveKeys).toHaveBeenCalledWith('1', { metaKey: 'meta', fpKey: 'fp' })
    expect(useSession.getState().keys).not.toBeNull()
    const login = calls.find((c) => c.url === '/api/login')!
    expect(login.body).toEqual({ username: 'marie', auth: 'AUTH' })
    expect(login.headers['X-Vault']).toBe('1')
    // The password itself never goes to the server.
    expect(JSON.stringify(calls.map((c) => c.body))).not.toContain('hunter2')
  })

  it('says "Wrong name or password" with the tries left when the server counts them', async () => {
    const user = userEvent.setup()
    api(() => ({ status: 401, body: { error: 'bad_login', tries_left: 4 } }))
    renderApp(<SignInForm />)
    await user.type(screen.getByLabelText('Your name'), 'marie')
    await user.type(screen.getByLabelText('Password'), 'nope')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Wrong name or password. 4 tries left before a pause.')
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('')
    expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true')
    expect(crypto.saveKeys).not.toHaveBeenCalled()
  })

  it('pauses the button after too many tries and says when to come back', async () => {
    const user = userEvent.setup()
    api(() => ({ status: 429, body: { error: 'slow_down', retry_after: 900 } }))
    renderApp(<SignInForm />)
    await user.type(screen.getByLabelText('Your name'), 'Marie')
    await user.type(screen.getByLabelText('Password'), 'nope')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/Too many tries\. For your safety, signing in as marie is paused\. Try again at \d/)
    const button = screen.getByRole('button', { name: /^Sign in at/ }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('unlocks with the name fixed when only the keys are missing', async () => {
    const user = userEvent.setup()
    api(() => ({ body: meFixture() }))
    renderApp(<SignInForm lockedName="marie" />)
    const name = screen.getByLabelText('Your name') as HTMLInputElement
    expect(name.value).toBe('marie')
    expect(name.readOnly).toBe(true)
    await user.type(screen.getByLabelText('Password'), 'hunter2')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await waitFor(() => expect(crypto.saveKeys).toHaveBeenCalled())
  })
})

describe('SignUpForm', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>, opts: { password?: string; again?: string; tick?: boolean } = {}) {
    await user.type(screen.getByLabelText('Your name'), 'Marie')
    await user.type(screen.getByLabelText('Password'), opts.password ?? STRONG)
    await user.type(screen.getByLabelText('Type it again'), opts.again ?? opts.password ?? STRONG)
    if (opts.tick !== false) await user.click(screen.getByRole('checkbox'))
  }

  it('keeps Join off until the password is Very strong, typed twice, and the box is ticked', async () => {
    const user = userEvent.setup()
    mockFetch(() => undefined)
    renderApp(<SignUpForm mode="join" invite="CODE" quota={100 * 1e9} />)
    const join = () => screen.getByRole('button', { name: 'Join' }) as HTMLButtonElement
    expect(join().disabled).toBe(true)
    expect(document.body.textContent).toContain('100 GB of space')

    await fill(user, { password: 'short', again: 'short' })
    expect(screen.getByTestId('strength-meter').textContent).toContain('Too weak')
    expect(join().disabled).toBe(true)

    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), STRONG)
    expect(screen.getByTestId('strength-meter').textContent).toContain('Very strong')
    expect(join().disabled).toBe(true) // the repeat does not match yet

    await user.clear(screen.getByLabelText('Type it again'))
    await user.type(screen.getByLabelText('Type it again'), 'otter lantern')
    expect(screen.getByText('Not the same yet.').isConnected).toBe(true)
    expect(join().disabled).toBe(true)

    await user.clear(screen.getByLabelText('Type it again'))
    await user.type(screen.getByLabelText('Type it again'), STRONG)
    expect(screen.queryByText('Not the same yet.')).toBeNull()
    expect(join().disabled).toBe(false)

    await user.click(screen.getByRole('checkbox'))
    expect(join().disabled).toBe(true)
  })

  it('creates the account: only locked material is sent, keys are saved', async () => {
    const user = userEvent.setup()
    const calls = mockFetch((c) => {
      if (c.url === '/api/register') return { status: 201, body: meFixture() }
      if (c.url === '/api/state') return { body: okState }
      return undefined
    })
    renderApp(<SignUpForm mode="join" invite="CODE" quota={null} />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(crypto.saveKeys).toHaveBeenCalledTimes(1))
    const reg = calls.find((c) => c.url === '/api/register')!
    expect(reg.body).toEqual({
      invite: 'CODE',
      username: 'marie',
      kdf: { salt: 'c2FsdA', iter: 600000 },
      auth: 'AUTH',
      wrap_master: 'WRAP',
    })
    expect(JSON.stringify(calls.map((c) => c.body))).not.toContain(STRONG)
  })

  it('shows "name taken" on the name field and returns to the form', async () => {
    const user = userEvent.setup()
    mockFetch((c) => (c.url === '/api/register' ? { status: 409, body: { error: 'name_taken' } } : undefined))
    renderApp(<SignUpForm mode="join" invite="CODE" />)
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Join' }))
    const err = await screen.findByText('Someone already uses this name. Try another.')
    expect(err.isConnected).toBe(true)
    expect(screen.getByLabelText('Your name').getAttribute('aria-invalid')).toBe('true')
  })

  it('asks the first admin for the setup code when there is no invite link', async () => {
    const user = userEvent.setup()
    const calls = mockFetch((c) => (c.url === '/api/register' ? { status: 201, body: meFixture({ admin: true }) } : c.url === '/api/state' ? { body: okState } : undefined))
    renderApp(<SignUpForm mode="setup" invite={null} />)
    expect(screen.getByRole('heading', { name: 'Set up Vault' }).isConnected).toBe(true)
    const create = screen.getByRole('button', { name: 'Create my account' }) as HTMLButtonElement
    await fill(user)
    expect(create.disabled).toBe(true) // still needs the code
    await user.type(screen.getByLabelText('Setup code'), 'ABCD-EFGH')
    expect(create.disabled).toBe(false)
    await user.click(create)
    await waitFor(() => expect(calls.some((c) => c.url === '/api/register')).toBe(true))
    expect((calls.find((c) => c.url === '/api/register')!.body as { invite: string }).invite).toBe('ABCD-EFGH')
  })

  it('rejects a name that is too short before asking the server', async () => {
    const user = userEvent.setup()
    const calls = mockFetch(() => undefined)
    renderApp(<SignUpForm mode="join" invite="CODE" />)
    await user.type(screen.getByLabelText('Your name'), 'ab')
    await user.type(screen.getByLabelText('Password'), STRONG)
    await user.type(screen.getByLabelText('Type it again'), STRONG)
    await user.click(screen.getByRole('checkbox'))
    // The button stays off for a bad name, so submit with Enter to see the message.
    await user.type(screen.getByLabelText('Type it again'), '{Enter}')
    expect(calls.filter((c) => c.url === '/api/register')).toHaveLength(0)
  })
})

describe('AuthGate', () => {
  const child = <p>The app</p>

  it('shows "This browser can\'t run Vault" without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined)
    mockFetch(() => ({ body: okState }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: "This browser can't run Vault" })).isConnected).toBe(true)
  })

  it('offers a retry when the server cannot be reached', async () => {
    mockFetch(() => ({ status: 500, body: { error: 'server' } }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: "Couldn't reach Vault" })).isConnected).toBe(true)
    expect(screen.getByRole('button', { name: 'Try again' }).isConnected).toBe(true)
  })

  it('shows set-up for the very first visit', async () => {
    mockFetch(() => ({ body: { user: null, version: 't', first: true } }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: 'Set up Vault' })).isConnected).toBe(true)
    expect(screen.getByLabelText('Setup code').isConnected).toBe(true)
  })

  it('shows the sign-in form to someone with no session and no invite', async () => {
    mockFetch(() => ({ body: okState }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: 'Sign in' })).isConnected).toBe(true)
  })

  it('greets an invited person with their space', async () => {
    useSession.setState({ invite: 'CODE' })
    const calls = mockFetch((c) => {
      if (c.url === '/api/state') return { body: okState }
      if (c.url === '/api/join') return { body: { quota: 100 * 1e9, first: false } }
      return undefined
    })
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: 'Join Vault' })).isConnected).toBe(true)
    expect(document.body.textContent).toContain('100 GB of space')
    expect(calls.find((c) => c.url === '/api/join')!.body).toEqual({ code: 'CODE' })
  })

  it('says the invite cannot be used, and lets the person sign in instead', async () => {
    const user = userEvent.setup()
    useSession.setState({ invite: 'OLD' })
    mockFetch((c) => (c.url === '/api/state' ? { body: okState } : { status: 400, body: { error: 'bad_invite' } }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: "This invite can't be used" })).isConnected).toBe(true)
    await user.click(screen.getByRole('button', { name: 'I already have an account' }))
    expect((await screen.findByRole('heading', { name: 'Sign in' })).isConnected).toBe(true)
  })

  it('asks for the password again when the session is good but the keys are gone', async () => {
    mockFetch(() => ({ body: { user: { id: 1, username: 'marie', admin: false }, version: 't', first: false } }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: 'Unlock Vault' })).isConnected).toBe(true)
    expect((screen.getByLabelText('Your name') as HTMLInputElement).value).toBe('marie')
  })

  it('opens the app without a password when the keys are still on this device', async () => {
    vi.mocked(crypto.loadKeys).mockResolvedValue({ metaKey: 'm', fpKey: 'f' } as never)
    mockFetch(() => ({ body: { user: { id: 1, username: 'marie', admin: false }, version: 't', first: false } }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByText('The app')).isConnected).toBe(true)
    expect(crypto.loadKeys).toHaveBeenCalledWith('1')
  })

  it('shows "You are signed out" after signing out of the device, then the form', async () => {
    const user = userEvent.setup()
    useSession.setState({ signedOut: true })
    mockFetch(() => ({ body: okState }))
    renderApp(<AuthGate>{child}</AuthGate>)
    expect((await screen.findByRole('heading', { name: 'You are signed out' })).isConnected).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect((await screen.findByRole('heading', { name: 'Sign in' })).isConnected).toBe(true)
  })

  it('lets someone without an account read How it works from the sign-in form, and come back', async () => {
    const user = userEvent.setup()
    mockFetch(() => ({ body: okState }))
    renderApp(<AuthGate>{child}</AuthGate>)
    await user.click(await screen.findByRole('link', { name: 'How it works' }))
    expect((await screen.findByRole('heading', { name: 'How it works' })).isConnected).toBe(true)
    expect(screen.getByText('Locked on your device.', { exact: false }).isConnected).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect((await screen.findByRole('heading', { name: 'Sign in' })).isConnected).toBe(true)
  })

  it('goes back to sign-in when the session ends while using the app', async () => {
    vi.mocked(crypto.loadKeys).mockResolvedValue({ metaKey: 'm', fpKey: 'f' } as never)
    let signedIn = true
    mockFetch((c) => {
      if (c.url === '/api/state')
        return {
          body: signedIn ? { user: { id: 1, username: 'marie', admin: false }, version: 't', first: false } : okState,
        }
      return json({ error: 'unauthorized' }, 401)
    })
    const { rerender } = renderApp(<AuthGate>{child}</AuthGate>)
    await screen.findByText('The app')
    signedIn = false
    const { api } = await import('@/lib/api')
    await api.usage().catch(() => {})
    const user = userEvent.setup()
    expect((await screen.findByRole('heading', { name: 'You are signed out' })).isConnected).toBe(true)
    expect(document.body.textContent).toContain('usually after 30 days')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect((await screen.findByRole('heading', { name: 'Sign in' })).isConnected).toBe(true)
    rerender(<></>)
  })
})
