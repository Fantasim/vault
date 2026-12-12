// The signed-in device's side of "Sign in on another device" (PROTOCOL 3.1), with the real crypto: the password is
// checked here, only id/auth/wrap go to the server, the code is polled, counted down, and cancelled when closed.
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { focusManager } from '@tanstack/react-query'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { __testing, createAccount, openDeviceLink } from '@/lib/crypto/account'
import { b64u } from '@/lib/crypto'
import { setFetch } from '@/lib/api'
import { queryClient } from '@/app/query'
import { meFixture, mockFetch, renderApp, type Call } from '@/app/test-utils'
import DeviceLinkDialog, { CODE_TTL_MS, timeLeft } from './DeviceLinkDialog'
import { buildQr } from './DeviceQr'
import { DeviceLinkHost } from './DeviceLinkHost'

const PASSWORD = 'otter lantern pickle orbit fjord'

beforeAll(() => __testing.setIterations(1000))
afterAll(() => __testing.setIterations(null))
beforeEach(() => {
  queryClient.clear()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 }, mutations: { retry: false } })
})
afterEach(() => {
  setFetch(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
  focusManager.setFocused(undefined)
})

type LinkState = { open: boolean; id?: string; expires_at?: number; used_at?: number }

async function server(opts: { state?: (posted: { id: string } | null) => LinkState; hold?: Promise<void> } = {}) {
  const acc = await createAccount('marie', PASSWORD)
  const me = meFixture({ wrap_master: acc.wrapMaster, kdf: acc.kdf })
  let posted: { id: string; auth: string; wrap: string } | null = null
  const calls = mockFetch((c) => {
    if (c.url === '/api/me') return { body: me }
    if (c.url === '/api/me/device-link' && c.method === 'POST') {
      posted = c.body as typeof posted
      const reply = { status: 201, body: { expires_at: Date.now() + CODE_TTL_MS } }
      return opts.hold ? opts.hold.then(() => reply) : reply
    }
    if (c.url === '/api/me/device-link' && c.method === 'GET')
      return { body: opts.state ? opts.state(posted) : { open: true, id: posted?.id, expires_at: 1 } }
    if (c.url === '/api/me/device-link' && c.method === 'DELETE') return { status: 204 }
    return undefined
  })
  return { acc, me, calls, posted: () => posted }
}

function stub(clipboard: string[]) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (s: string) => void clipboard.push(s) },
  })
}

async function showCode(user: ReturnType<typeof userEvent.setup>, password = PASSWORD) {
  await user.type(await screen.findByLabelText('Password'), password)
  await user.click(screen.getByRole('button', { name: 'Show the code' }))
}

const posts = (calls: Call[]) => calls.filter((c) => c.url === '/api/me/device-link' && c.method === 'POST')
const deletes = (calls: Call[]) => calls.filter((c) => c.url === '/api/me/device-link' && c.method === 'DELETE')

describe('Sign in on another device', () => {
  it('a wrong password is caught on this device: no code, and nothing a sign-in would count', async () => {
    const user = userEvent.setup()
    const { calls } = await server()
    renderApp(<DeviceLinkDialog onClose={() => {}} />)
    await showCode(user, 'not my password at all')
    expect(await screen.findByText('Wrong password.')).toBeTruthy()
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /api/me'])
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull()
  })

  it('shows the code: only id, proof and wrap go to the server, and the link is the one the new device needs', async () => {
    const user = userEvent.setup()
    const clipboard: string[] = []
    stub(clipboard)
    const { calls, posted } = await server()
    renderApp(<DeviceLinkDialog onClose={() => {}} />)
    await showCode(user)
    expect(await screen.findByRole('img', { name: 'QR code to sign in on another device' })).toBeTruthy()
    expect(screen.getByText('Anyone who scans this code can open your files for the next 10 minutes. Show it only to your own device.')).toBeTruthy()
    expect(screen.getByRole('img', { name: /^Time left: 10 minutes left$/ })).toBeTruthy()
    const p = posted()!
    expect(Object.keys(p).sort()).toEqual(['auth', 'id', 'wrap'])
    expect(posts(calls)[0]!.headers['X-Vault']).toBe('1')
    expect(b64u.decode(p.wrap)).toHaveLength(60)

    await user.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(clipboard).toHaveLength(1)
    const m = /^http:\/\/localhost(:\d+)?\/#device=([A-Za-z0-9_-]{43})$/.exec(clipboard[0]!)
    expect(m, clipboard[0]).toBeTruthy()
    const secret = m![2]!
    // the new device derives exactly what was registered...
    const opened = await openDeviceLink(b64u.decode(secret))
    expect(opened.id).toBe(p.id)
    expect(opened.auth).toBe(p.auth)
    await expect(opened.unlock(p.wrap, 'marie')).resolves.toBeDefined()
    // ...and the secret itself, and the password, never left this device
    const all = JSON.stringify(calls.map((c) => [c.url, c.body, c.headers]))
    expect(all).not.toContain(secret)
    expect(all).not.toContain(Buffer.from(b64u.decode(secret)).toString('base64'))
    expect(all).not.toContain(PASSWORD)
    // the code on screen holds the same link (same modules as a code made from it)
    const path = document.querySelector('[data-testid="device-qr"] path')!.getAttribute('d')
    expect(path).toBe(buildQr(clipboard[0]!).path)
  })

  it('learns that the code was used by asking every 2 seconds', async () => {
    const user = userEvent.setup()
    let used = false
    const { calls } = await server({ state: (p) => ({ open: !used, id: p?.id, expires_at: 1, used_at: used ? Date.now() : undefined }) })
    const onClose = vi.fn()
    renderApp(<DeviceLinkDialog onClose={onClose} />)
    await showCode(user)
    await screen.findByRole('img', { name: /QR code/ })
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.url === '/api/me/device-link').length).toBeGreaterThan(0))
    used = true
    expect(await screen.findByRole('heading', { name: 'Signed in on the other device' }, { timeout: 5000 })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('closing the dialog cancels the code and forgets it', async () => {
    const user = userEvent.setup()
    const { calls } = await server()
    function Host() {
      const [open, setOpen] = useOpen()
      return <DeviceLinkHost open={open} onClose={() => setOpen(false)} />
    }
    renderApp(<Host />)
    await showCode(user)
    await screen.findByRole('img', { name: /QR code/ })
    expect(deletes(calls)).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(deletes(calls)).toHaveLength(1))
    expect(deletes(calls)[0]!.headers['X-Vault']).toBe('1')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.innerHTML).not.toContain('device=')
  })

  it('closing while the code is being made still cancels it once the server has it', async () => {
    const user = userEvent.setup()
    let release = () => {}
    const hold = new Promise<void>((r) => (release = r))
    const { calls } = await server({ hold })
    const { unmount } = renderApp(<DeviceLinkDialog onClose={() => {}} />)
    await showCode(user)
    await waitFor(() => expect(posts(calls)).toHaveLength(1))
    unmount()
    expect(deletes(calls)).toHaveLength(0)
    release()
    await waitFor(() => expect(deletes(calls)).toHaveLength(1))
  })

  it('"Cancel the code" cancels it too', async () => {
    const user = userEvent.setup()
    const { calls } = await server()
    const onClose = vi.fn()
    const { unmount } = renderApp(<DeviceLinkDialog onClose={onClose} />)
    await showCode(user)
    await screen.findByRole('img', { name: /QR code/ })
    await user.click(screen.getByRole('button', { name: 'Cancel the code' }))
    expect(onClose).toHaveBeenCalled()
    unmount() // the host unmounts it on close
    await waitFor(() => expect(deletes(calls)).toHaveLength(1))
  })

  it('runs out after 10 minutes: cancels it and offers a new one (the password again)', async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { calls } = await server()
    renderApp(<DeviceLinkDialog onClose={() => {}} />)
    await showCode(user)
    await screen.findByRole('img', { name: /QR code/ })
    // the countdown starts in an effect, which on a busy machine has not run yet when the code is first on screen
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0))
    await act(async () => {
      vi.advanceTimersByTime(CODE_TTL_MS - 30_000)
    })
    // the real clock runs too (shouldAdvanceTime): on a busy machine some of the last 30 seconds have already gone by
    expect(screen.getByRole('img', { name: /^Time left: ([12]?\d|30) seconds? left$/ })).toBeTruthy()
    await act(async () => {
      vi.advanceTimersByTime(31_000)
    })
    expect(await screen.findByRole('heading', { name: 'The code ran out' })).toBeTruthy()
    expect(deletes(calls).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show a new code' }))
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('')
  })

  it('a newer code from another tab ends this one, without cancelling the newer one', async () => {
    const user = userEvent.setup()
    const { calls } = await server({ state: () => ({ open: true, id: 'SomeoneElsesNewerCodeA', expires_at: 1 }) })
    const { unmount } = renderApp(<DeviceLinkDialog onClose={() => {}} />)
    await showCode(user)
    expect(await screen.findByRole('heading', { name: 'This code no longer works' }, { timeout: 5000 })).toBeTruthy()
    unmount()
    expect(deletes(calls)).toHaveLength(0)
  })

  it('stops asking while the page is hidden', async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { calls } = await server()
    renderApp(<DeviceLinkDialog onClose={() => {}} />)
    await showCode(user)
    await screen.findByRole('img', { name: /QR code/ })
    const gets = () => calls.filter((c) => c.method === 'GET' && c.url === '/api/me/device-link').length
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0))
    // one poll at a time: the next one is only planned once the answer to the last came back
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_050)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_050)
    })
    const seen = gets()
    expect(seen).toBeGreaterThanOrEqual(2)
    act(() => focusManager.setFocused(false))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    expect(gets()).toBe(seen)
  })

  it('time left is in plain words', () => {
    expect(timeLeft(CODE_TTL_MS)).toBe('10 minutes left')
    expect(timeLeft(61_000)).toBe('2 minutes left')
    expect(timeLeft(60_000)).toBe('1 minute left')
    expect(timeLeft(59_000)).toBe('59 seconds left')
    expect(timeLeft(1_000)).toBe('1 second left')
    expect(timeLeft(-5)).toBe('0 seconds left')
  })
})

describe('the QR code', () => {
  it('is level H with a centred hole for the mark that leaves the finder patterns alone', () => {
    const url = 'https://files.arysociety.com/#device=' + 'A'.repeat(43)
    const qr = buildQr(url)
    expect(qr.n).toBe(49) // 80 bytes: version 8 at level H (version 5 at level M)
    expect(qr.n % 2).toBe(1)
    expect(qr.hole.size % 2).toBe(1)
    expect(qr.hole.from * 2 + qr.hole.size).toBe(qr.n)
    expect(qr.hole.from).toBeGreaterThan(8) // finder patterns and separators: the first and last 8 rows and columns
    expect((qr.hole.size * qr.hole.size) / (qr.n * qr.n)).toBeLessThan(0.07) // far less than the 30 % level H restores
    expect(buildQr(url).path).toBe(qr.path)
    expect(buildQr(url.replace('A', 'B')).path).not.toBe(qr.path)
  })
})

import { useState } from 'react'
function useOpen() {
  return useState(true)
}
