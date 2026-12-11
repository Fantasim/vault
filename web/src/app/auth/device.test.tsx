// The new device's side of "Sign in on another device" (PROTOCOL 3.1), with the real crypto: the #device= fragment is
// taken out of the address before anything else, the secret never goes to the server, and every outcome of the claim.
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { __testing, createAccount, createDeviceLink } from '@/lib/crypto/account'
import { b64u, clearKeys, loadKeys } from '@/lib/crypto'
import { setFetch } from '@/lib/api'
import { useSession } from '@/lib/state'
import { queryClient } from '@/app/query'
import { json, meFixture, mockFetch, renderApp, type Call } from '@/app/test-utils'
import { captureDeviceCodeFromLocation, deviceSecret, forgetDeviceCode, parseDeviceFragment, watchDeviceCodes } from '@/app/device-code'
import { AuthGate } from './AuthGate'

const PASSWORD = 'otter lantern pickle orbit fjord'

beforeAll(() => __testing.setIterations(1000))
afterAll(() => __testing.setIterations(null))

beforeEach(async () => {
  localStorage.clear()
  queryClient.clear()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 }, mutations: { retry: false } })
  useSession.setState({ keys: null, keysChecked: false, invite: null, signedOut: false, expired: false, deviceCode: null })
  forgetDeviceCode()
  await clearKeys()
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  setFetch(null)
  vi.restoreAllMocks()
})

/** A real code for "marie": what the signed-in device would have made and sent. */
async function realCode() {
  const acc = await createAccount('marie', PASSWORD)
  const link = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
  const me = meFixture({ wrap_master: acc.wrapMaster, kdf: acc.kdf })
  return { acc, link, me }
}

/** Everything the page sent, as one string: the secret must never be in it, in any spelling. */
function sent(calls: Call[]): string {
  return JSON.stringify(calls.map((c) => [c.method, c.url, c.body, c.headers]))
}

function noSecretIn(calls: Call[], secret: string) {
  const all = sent(calls)
  const raw = b64u.decode(secret)
  expect(all).not.toContain(secret)
  expect(all).not.toContain(Buffer.from(raw).toString('base64'))
  expect(all).not.toContain(Buffer.from(raw).toString('hex'))
  expect(all).not.toContain('device=')
}

describe('the #device= fragment', () => {
  it('parses only a 32-byte secret spelled the one canonical way', () => {
    const secret = b64u.encode(new Uint8Array(32).fill(7))
    expect(parseDeviceFragment('#device=' + secret)).toEqual(new Uint8Array(32).fill(7))
    expect(parseDeviceFragment('#device=' + secret.slice(0, 42))).toBeNull()
    expect(parseDeviceFragment('#device=' + secret + 'A')).toBeNull()
    expect(parseDeviceFragment('#device=' + secret.slice(0, 42) + 'x')).toBeNull() // last character with stray bits
    expect(parseDeviceFragment('#device=' + secret + '&join=X')).toBeNull()
    expect(parseDeviceFragment('#join=' + secret)).toBeNull()
    expect(parseDeviceFragment('')).toBeNull()
  })

  it('is taken out of the address bar and the history entry before it is read', () => {
    const secret = b64u.encode(new Uint8Array(32).fill(9))
    window.history.replaceState(null, '', '/#device=' + secret)
    const before = window.history.length
    const replace = vi.spyOn(window.history, 'replaceState')
    const push = vi.spyOn(window.history, 'pushState')
    const setCode = vi.spyOn(useSession.getState(), 'setDeviceCode')
    captureDeviceCodeFromLocation()
    expect(window.location.hash).toBe('')
    expect(window.location.href).not.toContain(secret)
    expect(window.history.length).toBe(before) // replaced, not a new entry: Back does not bring it back
    expect(push).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledWith(null, '', '/')
    expect(replace.mock.invocationCallOrder[0]!).toBeLessThan(setCode.mock.invocationCallOrder[0]!)
    expect(useSession.getState().deviceCode).toBe('pending')
    expect(deviceSecret()).toEqual(new Uint8Array(32).fill(9))
    // and wiped when done
    const held = deviceSecret()!
    forgetDeviceCode()
    expect(deviceSecret()).toBeNull()
    expect([...held].every((b) => b === 0)).toBe(true)
    expect(useSession.getState().deviceCode).toBeNull()
  })

  it('something that is not a code is removed too, and says so', () => {
    window.history.replaceState(null, '', '/files?x=1#device=nope')
    captureDeviceCodeFromLocation()
    expect(window.location.hash).toBe('')
    expect(window.location.pathname + window.location.search).toBe('/files?x=1')
    expect(useSession.getState().deviceCode).toBe('bad')
    expect(deviceSecret()).toBeNull()
  })

  it('a code opened in a tab where Vault already runs (only the fragment changes) is caught too', async () => {
    const stop = watchDeviceCodes()
    try {
      const secret = b64u.encode(new Uint8Array(32).fill(5))
      window.location.hash = '#device=' + secret
      await waitFor(() => expect(useSession.getState().deviceCode).toBe('pending'))
      expect(window.location.hash).toBe('')
      expect(window.location.href).not.toContain(secret)
      expect(deviceSecret()).toEqual(new Uint8Array(32).fill(5))
    } finally {
      stop()
    }
  })

  it('other addresses are left alone', () => {
    window.history.replaceState(null, '', '/#join=ABCD-EFGH-JKLM')
    captureDeviceCodeFromLocation()
    expect(window.location.hash).toBe('#join=ABCD-EFGH-JKLM')
    expect(useSession.getState().deviceCode).toBeNull()
  })
})

describe('landing with a code', () => {
  function land(secret: string) {
    window.history.replaceState(null, '', '/#device=' + secret)
    captureDeviceCodeFromLocation()
  }

  it('signs this device in with the same keys as the password, and never sends the secret', async () => {
    const { acc, link, me } = await realCode()
    let signedIn = false
    const calls = mockFetch((c) => {
      if (c.url === '/api/state') return { body: { user: signedIn ? { id: 1, username: 'marie', admin: false } : null, version: 't', first: false } }
      if (c.url === '/api/device-link/claim') {
        const b = c.body as { id: string; auth: string }
        if (b.id !== link.id || b.auth !== link.auth) return { status: 404, body: { error: 'bad_device_link' } }
        signedIn = true
        return { body: { me, wrap_dl: link.wrap } }
      }
      return undefined
    })
    land(link.secret)
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    // first the account is named, and nothing of it shows or is kept until Continue
    expect(await screen.findByRole('heading', { name: 'Signed in as marie' })).toBeTruthy()
    expect(screen.getByText("This device now opens marie's files.")).toBeTruthy()
    expect(screen.queryByText('the app')).toBeNull()
    expect(await loadKeys('1')).toBeNull()
    expect(useSession.getState().keys).toBeNull()
    expect(deviceSecret()).toBeNull() // used up: wiped already
    await userEvent.setup().click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('the app')).toBeTruthy()
    const claim = calls.find((c) => c.url === '/api/device-link/claim')!
    expect(claim.method).toBe('POST')
    expect(claim.body).toEqual({ id: link.id, auth: link.auth })
    expect(claim.headers['X-Vault']).toBe('1')
    noSecretIn(calls, link.secret)
    // the keys are stored as after a normal sign-in, non-extractable, and open what the password's keys sealed
    const stored = await loadKeys('1')
    expect(stored?.metaKey.extractable).toBe(false)
    expect(stored?.fpKey.extractable).toBe(false)
    const { encryptMeta, decryptMeta } = await import('@/lib/crypto')
    const sealed = await encryptMeta(acc.keys.metaKey, { name: 'Itinerary.pdf', type: '', size: 1 }, 'AAAAAAAAAAAAAAAAAAAAAA')
    expect((await decryptMeta(stored!.metaKey, sealed, 'AAAAAAAAAAAAAAAAAAAAAA')).name).toBe('Itinerary.pdf')
    expect(deviceSecret()).toBeNull()
    expect(useSession.getState().deviceCode).toBeNull()
    expect(window.location.href).not.toContain('device')
  })

  it('"This is not me" signs out, keeps nothing, and leads to the normal sign-in', async () => {
    const user = userEvent.setup()
    const { link, me } = await realCode()
    let signedIn = false
    const calls = mockFetch((c) => {
      if (c.url === '/api/state') return { body: { user: signedIn ? { id: 1, username: 'marie', admin: false } : null, version: 't', first: false } }
      if (c.url === '/api/device-link/claim') {
        signedIn = true
        return { body: { me, wrap_dl: link.wrap } }
      }
      if (c.url === '/api/logout') {
        signedIn = false
        return { status: 204 }
      }
      return undefined
    })
    land(link.secret)
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    await user.click(await screen.findByRole('button', { name: 'This is not me: sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.queryByText('the app')).toBeNull()
    expect(calls.some((c) => c.url === '/api/logout' && c.method === 'POST')).toBe(true)
    expect(await loadKeys('1')).toBeNull()
    expect(useSession.getState().keys).toBeNull()
    expect(useSession.getState().deviceCode).toBeNull()
    expect(JSON.stringify({ ...localStorage })).not.toContain('marie')
  })

  it('a used, cancelled or expired code says so, forgets the secret, and leads to the normal sign-in', async () => {
    const user = userEvent.setup()
    const { link } = await realCode()
    const calls = mockFetch((c) => {
      if (c.url === '/api/state') return { body: { user: null, version: 't', first: false } }
      if (c.url === '/api/device-link/claim') return { status: 404, body: { error: 'bad_device_link' } }
      return undefined
    })
    land(link.secret)
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    expect(await screen.findByRole('heading', { name: 'This code no longer works' })).toBeTruthy()
    expect(screen.getByText('Codes work once, for 10 minutes. Show a new one on your signed-in device.')).toBeTruthy()
    expect(deviceSecret()).toBeNull()
    noSecretIn(calls, link.secret)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(await loadKeys('1')).toBeNull()
  })

  it('a malformed code says so without asking the server', async () => {
    const calls = mockFetch((c) => (c.url === '/api/state' ? { body: { user: null, version: 't', first: false } } : undefined))
    window.history.replaceState(null, '', '/#device=short')
    captureDeviceCodeFromLocation()
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    expect(await screen.findByRole('heading', { name: 'This code no longer works' })).toBeTruthy()
    expect(calls.some((c) => c.url.includes('device-link'))).toBe(false)
  })

  it('a wrap that does not open is not kept half signed in', async () => {
    const { link, me } = await realCode()
    const other = await realCode()
    const calls = mockFetch((c) => {
      if (c.url === '/api/state') return { body: { user: null, version: 't', first: false } }
      if (c.url === '/api/device-link/claim') return { body: { me, wrap_dl: other.link.wrap } }
      if (c.url === '/api/logout') return { status: 204 }
      return undefined
    })
    land(link.secret)
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    expect(await screen.findByRole('heading', { name: 'This code no longer works' })).toBeTruthy()
    expect(calls.some((c) => c.url === '/api/logout')).toBe(true)
    expect(await loadKeys('1')).toBeNull()
    expect(useSession.getState().keys).toBeNull()
  })

  it('too many tries: says when to come back', async () => {
    const { link } = await realCode()
    mockFetch((c) => {
      if (c.url === '/api/state') return { body: { user: null, version: 't', first: false } }
      if (c.url === '/api/device-link/claim') return json({ error: 'slow_down', retry_after: 60 }, 429, { 'Retry-After': '60' })
      return undefined
    })
    land(link.secret)
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    expect(await screen.findByRole('heading', { name: 'Too many tries' })).toBeTruthy()
    expect(screen.getByText(/Try again at \d/)).toBeTruthy()
  })

  it('a device signed in as someone else asks first; staying keeps them and never claims', async () => {
    const user = userEvent.setup()
    const { link } = await realCode()
    const calls = mockFetch((c) => {
      if (c.url === '/api/state') return { body: { user: { id: 2, username: 'paul', admin: false }, version: 't', first: false } }
      return undefined
    })
    useSession.setState({ keys: { metaKey: {} as CryptoKey, fpKey: {} as CryptoKey }, keysChecked: true })
    land(link.secret)
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    expect(await screen.findByRole('heading', { name: 'Sign out of paul and sign in with this code?' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Stay signed in as paul' }))
    expect(await screen.findByText('the app')).toBeTruthy()
    expect(calls.some((c) => c.url.includes('device-link') || c.url === '/api/logout')).toBe(false)
    expect(deviceSecret()).toBeNull()
  })

  it('...and signing out first ends that session before the code is used', async () => {
    const user = userEvent.setup()
    const { link, me } = await realCode()
    let who: { id: number; username: string; admin: boolean } | null = { id: 2, username: 'paul', admin: false }
    const calls = mockFetch((c) => {
      if (c.url === '/api/state') return { body: { user: who, version: 't', first: false } }
      if (c.url === '/api/logout') {
        who = null
        return { status: 204 }
      }
      if (c.url === '/api/device-link/claim') {
        who = { id: 1, username: 'marie', admin: false }
        return { body: { me, wrap_dl: link.wrap } }
      }
      return undefined
    })
    useSession.setState({ keys: { metaKey: {} as CryptoKey, fpKey: {} as CryptoKey }, keysChecked: true })
    land(link.secret)
    renderApp(
      <AuthGate>
        <p>the app</p>
      </AuthGate>,
    )
    await user.click(await screen.findByRole('button', { name: 'Sign out and continue' }))
    await user.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('the app')).toBeTruthy()
    const order = calls.map((c) => c.url).filter((u) => u === '/api/logout' || u === '/api/device-link/claim')
    expect(order).toEqual(['/api/logout', '/api/device-link/claim'])
    await waitFor(async () => expect(await loadKeys('1')).not.toBeNull())
    noSecretIn(calls, link.secret)
  })
})
