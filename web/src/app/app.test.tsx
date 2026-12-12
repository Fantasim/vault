import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as crypto from '@/lib/crypto'
import { setFetch, type Me } from '@/lib/api'
import { useAppUpdate, useCounts, useInstall, usePrefs, useSession } from '@/lib/state'
import { queryClient } from '@/app/query'
import { captureInviteFromLocation, parseJoinFragment } from './invite'
import { closeDialog } from '@/features/files/dialogs-store'
import { createAppRouter } from './router'
import { sectionOf, tabFor } from './shell/nav'
import { mockFetch, meFixture, renderApp, type Call } from './test-utils'

vi.mock('@/lib/crypto', async () => (await import('./crypto-mock')).cryptoMockFactory())

const GB = 1e9
const STRONG = 'otter lantern pickle orbit fjord'

function signedIn(me: Me, extra?: (c: Call) => object | undefined) {
  useSession.setState({ keys: { metaKey: 'm', fpKey: 'f' } as never, keysChecked: true })
  return mockFetch((c) => {
    if (c.url === '/api/state') return { body: { user: me.user, version: 't', first: false } }
    if (c.url === '/api/me') return { body: me }
    return extra?.(c)
  })
}

function renderAt(path: string, me: Me, extra?: (c: Call) => object | undefined) {
  const calls = signedIn(me, extra)
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  renderApp(<RouterProvider router={router} />)
  return { router, calls }
}

beforeEach(() => {
  window.scrollTo = () => {}
  queryClient.clear()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 }, mutations: { retry: false } })
  useSession.setState({ keys: null, keysChecked: false, invite: null, signedOut: false, expired: false })
  useCounts.setState({ bin: 0 })
  useAppUpdate.setState({ reload: null })
  closeDialog()
  localStorage.clear()
  usePrefs.setState({ smaller: 'ask', appearance: 'device' })
  useInstall.setState({ prompt: null, installed: false })
})
afterEach(() => {
  setFetch(null)
  vi.unstubAllGlobals()
})

describe('shell and routes', () => {
  it('shows the rail for a member and loads the Photos screen lazily', async () => {
    renderAt('/photos', meFixture())
    expect((await screen.findByRole('heading', { name: 'Photos' })).isConnected).toBe(true)
    const [rail] = screen.getAllByRole('navigation', { name: 'Main' })
    const names = within(rail!).getAllByRole('link').map((a) => a.getAttribute('aria-label'))
    expect(names).toEqual(['My files', 'Photos', 'Music', 'Recently deleted', 'Settings', 'marie, your account'])
    expect(within(rail!).getByRole('link', { name: 'Photos' }).getAttribute('aria-current')).toBe('page')
  })

  it('gives the admin an Admin entry and the Admin screen', async () => {
    renderAt('/admin', meFixture({ admin: true, username: 'louis', quota: null, used: 2.31 * 1e12 }))
    expect((await screen.findByRole('heading', { name: 'Admin' })).isConnected).toBe(true)
    const [rail] = screen.getAllByRole('navigation', { name: 'Main' })
    expect(within(rail!).getByRole('link', { name: 'Admin' }).isConnected).toBe(true)
  })

  it('sends a member who opens /admin back to My files', async () => {
    const { router } = renderAt('/admin', meFixture())
    expect((await screen.findByRole('heading', { name: 'My files' })).isConnected).toBe(true)
    expect(router.state.location.pathname).toBe('/')
    const [rail] = screen.getAllByRole('navigation', { name: 'Main' })
    expect(within(rail!).queryByRole('link', { name: 'Admin' })).toBeNull()
  })

  it('opens a folder route', async () => {
    renderAt('/f/abc123', meFixture())
    expect((await screen.findByRole('heading', { name: 'My files' })).isConnected).toBe(true)
  })

  it('shows the four phone tabs around the Add button and keeps More active under Settings', async () => {
    renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    const dock = screen.getAllByRole('navigation', { name: 'Main' })[1]!
    expect(within(dock).getAllByRole('link').map((a) => a.textContent)).toEqual(['Files', 'Photos', 'Music', 'More'])
    expect(within(dock).getByRole('link', { name: 'More' }).getAttribute('aria-current')).toBe('page')
    const add = within(dock).getByRole('button', { name: 'Add files' }) as HTMLButtonElement
    expect(add.disabled).toBe(false)
    // Add sits in the middle: two tabs, then Add, then two tabs
    const order = [...dock.querySelectorAll('a, button')].map((e) => e.textContent || e.getAttribute('aria-label'))
    expect(order).toEqual(['Files', 'Photos', 'Add files', 'Music', 'More'])
  })

  it('How it works belongs to Settings on a computer and to More on a phone', () => {
    expect(sectionOf('/how-it-works')).toBe('settings')
    expect(tabFor(sectionOf('/how-it-works'))).toBe('more')
    expect(sectionOf('/f/abc')).toBe('files')
  })

  it('opens the Add sheet from the dock on a screen that is not the files screen', async () => {
    const user = userEvent.setup()
    renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    const dock = screen.getAllByRole('navigation', { name: 'Main' })[1]!
    await user.click(within(dock).getByRole('button', { name: 'Add files' }))
    expect((await screen.findByRole('dialog', { name: 'Add files' })).isConnected).toBe(true)
  })

  it('dims the dock Add button for a paused account', async () => {
    renderAt('/settings', meFixture({ disabled: true }))
    await screen.findByRole('heading', { name: 'Settings' })
    const dock = screen.getAllByRole('navigation', { name: 'Main' })[1]!
    expect((within(dock).getByRole('button', { name: 'Add files' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the bin count on the Recently deleted rail icon when the files screen reports one', async () => {
    useCounts.setState({ bin: 3 })
    renderAt('/', meFixture())
    await screen.findByRole('heading', { name: 'My files' })
    const [rail] = screen.getAllByRole('navigation', { name: 'Main' })
    expect(within(rail!).getByRole('link', { name: 'Recently deleted' }).textContent).toBe('3')
  })

  it('lists the phone More page with Admin for the admin only', async () => {
    renderAt('/more', meFixture({ admin: true }))
    expect((await screen.findByRole('heading', { name: 'More' })).isConnected).toBe(true)
    const more = screen.getByRole('navigation', { name: 'More' })
    const rows = [...within(more).getAllByRole('link'), ...within(more).getAllByRole('button')]
    expect(rows.map((e) => e.textContent)).toEqual([
      'Recently deleted',
      'Downloads' + 'What was downloaded, and from where',
      'Activity' + 'What each device did',
      'Shared links',
      'Settings',
      'Admin',
      'How it works',
      'Sign in on another device' + 'Scan a code with your phone.',
      'Install Vault',
      'Sign out of this device' + "You'll need your password to come back.",
    ])
  })

  it('redirects /join home', async () => {
    const { router } = renderAt('/join', meFixture())
    await screen.findByRole('heading', { name: 'My files' })
    expect(router.state.location.pathname).toBe('/')
  })
})

describe('banners', () => {
  it('says when the account is paused', async () => {
    renderAt('/', meFixture({ disabled: true }))
    const note = await screen.findByText(/Louis paused your account/)
    expect(note.textContent).toContain("you can't add new ones")
  })

  it('warns at 90 % and again when full', async () => {
    const view = renderAt('/', meFixture({ quota: 200 * GB, used: 188 * GB }))
    expect((await screen.findByText(/Your space is 94 % full \(188 GB of 200 GB\)/)).isConnected).toBe(true)
    view.router.invalidate()
  })

  it('says when the space is full', async () => {
    renderAt('/', meFixture({ quota: 500 * GB, used: 500 * GB }))
    expect((await screen.findByText(/Your space is full \(500 GB of 500 GB\)/)).isConnected).toBe(true)
  })

  it('says when there is no connection, and when it comes back', async () => {
    renderAt('/', meFixture())
    await screen.findByRole('heading', { name: 'My files' })
    expect(screen.queryByText(/No connection/)).toBeNull()
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })
    expect((await screen.findByText(/No connection/)).isConnected).toBe(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => expect(screen.queryByText(/No connection/)).toBeNull())
  })

  it('offers Reload when a new version is ready', async () => {
    const user = userEvent.setup()
    const reload = vi.fn()
    renderAt('/', meFixture())
    await screen.findByRole('heading', { name: 'My files' })
    act(() => useAppUpdate.getState().offer(reload))
    await screen.findByText('A new version of Vault is ready.')
    await user.click(screen.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalled()
  })
})

describe('Settings', () => {
  it('remembers what to do with photos and videos', async () => {
    const user = userEvent.setup()
    renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    expect(screen.getByRole('radio', { name: 'Ask each time' }).getAttribute('aria-checked')).toBe('true')
    await user.click(screen.getByRole('radio', { name: 'Always make smaller (High)' }))
    expect(usePrefs.getState().smaller).toBe('smaller')
    expect(localStorage.getItem('vault.smallerPref')).toBe('smaller')
  })

  it('remembers the appearance: like the device, dark or light', async () => {
    const user = userEvent.setup()
    renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    const group = screen.getByRole('radiogroup', { name: 'Appearance' })
    expect(within(group).getByRole('radio', { name: 'Like my device' }).getAttribute('aria-checked')).toBe('true')
    await user.click(within(group).getByRole('radio', { name: 'Light' }))
    expect(usePrefs.getState().appearance).toBe('light')
    expect(localStorage.getItem('vault.appearance')).toBe('light')
  })

  it('shows the space as one ring with the amount, and what is left', async () => {
    renderAt('/settings', meFixture({ quota: 500 * GB, used: 312 * GB, bin: 0 }))
    await screen.findByRole('heading', { name: 'Settings' })
    const ring = screen.getByRole('img', { name: 'Your space: 312 GB used of 500 GB' })
    expect(ring.textContent).toBe('62%')
    expect(screen.getByText('188 GB')).toBeTruthy()
  })

  it('groups its rows by what they are, each group one card with a small label', async () => {
    renderAt('/settings', meFixture({ admin: true }))
    await screen.findByRole('heading', { name: 'Settings' })
    const groups = ['Your space', 'Adding files', 'About', 'Account', 'This device']
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(groups)
    const inGroup = (name: string) => within(screen.getByRole('region', { name }))
    expect(inGroup('Account').getByText('Change password')).toBeTruthy()
    expect(inGroup('Account').getByText('Sign in on another device')).toBeTruthy()
    expect(inGroup('Account').getByText('Sign out of this device')).toBeTruthy()
    expect(inGroup('This device').getByRole('radiogroup', { name: 'Appearance' })).toBeTruthy()
    expect(inGroup('Adding files').getByRole('radiogroup', { name: 'When adding photos and videos' })).toBeTruthy()
    expect(inGroup('About').getByRole('link', { name: 'Open How it works' })).toBeTruthy()
  })

  it('says who is signed in', async () => {
    renderAt('/settings', meFixture({ admin: true }))
    await screen.findByRole('heading', { name: 'Settings' })
    expect(screen.getByText(/^Admin since /)).toBeTruthy()
  })

  it('changes the password: the old one is proven, only locked material is sent', async () => {
    const user = userEvent.setup()
    const { calls } = renderAt('/settings', meFixture(), (c) => (c.url === '/api/me/password' ? { status: 204 } : undefined))
    await screen.findByRole('heading', { name: 'Settings' })
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change password' })
    const button = within(dialog).getByRole('button', { name: 'Change password' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await user.type(screen.getByLabelText('Current password'), 'old password here')
    await user.type(screen.getByLabelText('New password'), STRONG)
    await user.type(screen.getByLabelText('Type it again'), 'otter lantern')
    expect(within(dialog).getByText('Not the same yet.')).toBeTruthy()
    expect(button.disabled).toBe(true)
    await user.clear(screen.getByLabelText('Type it again'))
    await user.type(screen.getByLabelText('Type it again'), STRONG)
    expect(within(dialog).queryByText('Not the same yet.')).toBeNull()
    expect(button.disabled).toBe(false)
    await user.click(button)
    await waitFor(() => expect(calls.some((c) => c.url === '/api/me/password')).toBe(true))
    const sent = calls.find((c) => c.url === '/api/me/password')!
    expect(sent.body).toEqual({
      old_auth: 'OLD',
      kdf: { salt: 'bmV3c2FsdA', iter: 600000 },
      auth: 'NEW',
      wrap_master: 'WRAP2',
    })
    expect(JSON.stringify(sent.body)).not.toContain(STRONG)
    expect(vi.mocked(crypto.changePassword)).toHaveBeenCalledWith('marie', 'old password here', expect.anything(), 'WRAP', STRONG)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change password' })).toBeNull())
  })

  it("says \"That's not your current password.\" when the old password is wrong", async () => {
    const user = userEvent.setup()
    vi.mocked(crypto.changePassword).mockRejectedValueOnce(new crypto.VaultCryptoError('cannot_unlock'))
    renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change password' })
    await user.type(screen.getByLabelText('Current password'), 'wrong password!!')
    await user.type(screen.getByLabelText('New password'), STRONG)
    await user.type(screen.getByLabelText('Type it again'), STRONG)
    await user.click(within(dialog).getByRole('button', { name: 'Change password' }))
    expect((await screen.findByText("That's not your current password.")).isConnected).toBe(true)
  })

  it('asks before signing out of this device, then clears server, keys and local data', async () => {
    const user = userEvent.setup()
    const { calls } = renderAt('/settings', meFixture(), (c) => (c.url === '/api/logout' ? { status: 204 } : undefined))
    await screen.findByRole('heading', { name: 'Settings' })
    await user.click(screen.getByRole('button', { name: 'Sign out of this device' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sign out of this device?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls.some((c) => c.url === '/api/logout')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Sign out of this device' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Sign out of this device?' })).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(calls.some((c) => c.url === '/api/logout')).toBe(true))
    await waitFor(() => expect(crypto.clearLocalData).toHaveBeenCalled())
    expect(useSession.getState().signedOut).toBe(true)
  })

  it('installs Vault through the browser prompt, after a short question', async () => {
    const user = userEvent.setup()
    const prompt = vi.fn(async () => undefined)
    useInstall.setState({ prompt, installed: false })
    renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    await user.click(screen.getByRole('button', { name: 'Install Vault' }))
    const dialog = await screen.findByRole('dialog', { name: 'Install Vault' })
    expect(prompt).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Install' }))
    expect(prompt).toHaveBeenCalledTimes(1)
  })

  it('has no Install button once Vault is installed', async () => {
    useInstall.setState({ prompt: null, installed: true })
    renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    expect(screen.queryByRole('button', { name: 'Install Vault' })).toBeNull()
    expect(screen.getByText('Installed on this device')).toBeTruthy()
  })

  it('links to How it works', async () => {
    const user = userEvent.setup()
    const { router } = renderAt('/settings', meFixture())
    await screen.findByRole('heading', { name: 'Settings' })
    await user.click(screen.getByRole('link', { name: 'Open How it works' }))
    expect((await screen.findByRole('heading', { name: 'How it works' })).isConnected).toBe(true)
    expect(router.state.location.pathname).toBe('/how-it-works')
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }))
    })

    it('lists the choices with their value and changes them in a sheet', async () => {
      const user = userEvent.setup()
      renderAt('/settings', meFixture())
      await screen.findByRole('heading', { name: 'Settings' })
      const smaller = screen.getByRole('button', { name: /Make photos and videos smaller/ })
      expect(smaller.textContent).toContain('Ask each time')
      expect(screen.getByRole('button', { name: /Appearance/ }).textContent).toContain('Like my device')
      await user.click(smaller)
      const sheet = await screen.findByRole('dialog', { name: 'Make photos and videos smaller' })
      await user.click(within(sheet).getByRole('radio', { name: 'Keep originals' }))
      expect(usePrefs.getState().smaller).toBe('keep')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(screen.getByRole('button', { name: /Make photos and videos smaller/ }).textContent).toContain('Always keep originals')
    })
  })
})

describe('How it works', () => {
  it('opens inside the app, with the rail, and goes back to Settings', async () => {
    const user = userEvent.setup()
    const { router } = renderAt('/how-it-works', meFixture())
    expect((await screen.findByRole('heading', { name: 'How it works' })).isConnected).toBe(true)
    expect(screen.getAllByRole('navigation', { name: 'Main' }).length).toBeGreaterThan(0)
    await user.click(screen.getByRole('link', { name: 'Back to Settings' }))
    await screen.findByRole('heading', { name: 'Settings' })
    expect(router.state.location.pathname).toBe('/settings')
  })
})

describe('invitation link', () => {
  it('reads #join=CODE', () => {
    expect(parseJoinFragment('#join=ABCD-1234')).toBe('ABCD-1234')
    expect(parseJoinFragment('join=k3P9_wQ7d')).toBe('k3P9_wQ7d')
    expect(parseJoinFragment('#join=')).toBe('')
    expect(parseJoinFragment('#join=bad code!')).toBe('')
    expect(parseJoinFragment('#other=1')).toBe('')
    expect(parseJoinFragment('')).toBe('')
  })

  it('keeps the code in memory and removes it from the address bar', () => {
    const replaceState = vi.fn()
    const win = {
      location: { hash: '#join=ABCD-1234', pathname: '/files', search: '?x=1' },
      history: { replaceState },
    } as unknown as Window
    captureInviteFromLocation(win)
    expect(useSession.getState().invite).toBe('ABCD-1234')
    expect(replaceState).toHaveBeenCalledWith(null, '', '/files?x=1')
  })

  it('does nothing without a code', () => {
    const replaceState = vi.fn()
    const win = { location: { hash: '', pathname: '/', search: '' }, history: { replaceState } } as unknown as Window
    captureInviteFromLocation(win)
    expect(useSession.getState().invite).toBeNull()
    expect(replaceState).not.toHaveBeenCalled()
  })
})
