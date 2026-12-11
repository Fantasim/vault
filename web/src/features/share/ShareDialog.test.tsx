// The Share dialog (PROTOCOL 4.6) with the real crypto and the real library: how long, an optional password, the
// link; an item that already has a link shows it (copy, stop, make another); a big folder shows how far it got.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { renderApp } from '@/app/test-utils'
import { setFetch } from '@/lib/api'
import { b64u } from '@/lib/crypto'
import { __testing } from '@/lib/crypto/account'
import { encryptFileKey, encryptMeta } from '@/lib/crypto/format'
import { __shareTesting, openShareLink } from '@/lib/crypto/share'
import { __resetLibraryForTests, syncNow } from '@/features/library/store'
import { seedFile, seedFolder, startedRig, type Rig } from '@/features/library/test-helpers'
import { fakeShares, type FakeShares } from './fake-shares'
import ShareDialog from './ShareDialog'

beforeAll(() => {
  __testing.setIterations(1000)
  __shareTesting.setIterations(1000)
})
afterAll(() => {
  __testing.setIterations(null)
  __shareTesting.setIterations(null)
})

let rig: Rig
let shares: FakeShares
let hold: Promise<void> | null = null
let folder = ''

beforeEach(async () => {
  queryClient.clear()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 }, mutations: { retry: false } })
  rig = await startedRig()
  shares = fakeShares()
  hold = null
  setFetch(async (path, init) => {
    if (hold && path === '/api/shares' && init?.method === 'POST') await hold
    return (await shares.handle(path, init)) ?? rig.server.handle(path, init)
  })
  folder = await seedFolder(rig, 'Trip')
  await seedFile(rig, { name: 'plan.txt', folder })
  await seedFile(rig, { name: 'beach.jpg', folder })
  await syncNow()
})
afterEach(() => {
  setFetch(null)
  __resetLibraryForTests()
  vi.restoreAllMocks()
})

function clipboard(): string[] {
  const got: string[] = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => void got.push(s) } })
  return got
}

describe('Share', () => {
  it('makes a link for 7 days by default; the link is shown whole, copied, and opens what was shared', async () => {
    const user = userEvent.setup()
    const copied = clipboard()
    renderApp(<ShareDialog target={{ kind: 'folder', id: folder }} onClose={() => {}} />)
    const dialog = await screen.findByRole('dialog', { name: 'Share' })
    expect(within(dialog).getByText('Trip')).toBeTruthy()
    expect(within(dialog).getByText('2 files')).toBeTruthy()
    expect(within(dialog).getByRole('radio', { name: '7 days' }).getAttribute('aria-checked')).toBe('true')
    await user.click(within(dialog).getByRole('button', { name: 'Create link' }))
    const ready = await screen.findByRole('dialog', { name: 'Link ready' })
    const link = (within(ready).getByLabelText('Link') as HTMLTextAreaElement).value
    expect(link).toMatch(/\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/)
    expect(within(ready).getAllByRole('status').some((b) => b.textContent === 'Anyone with this link can open it. You can stop it at any time.')).toBe(true)
    await user.click(within(ready).getByRole('button', { name: 'Copy link' }))
    expect(copied).toEqual([link])
    // The server got the proof the link derives, not the link's secret.
    const s = [...shares.shares.values()][0]!
    expect((await openShareLink(b64u.decode(link.split('#')[1]!))).auth).toBe(s.auth)
    expect(JSON.stringify([...shares.calls])).not.toContain(link.split('#')[1])
    expect(s.rows.size).toBe(2)
    expect(s.expires_at! - Date.now()).toBeGreaterThan(6.9 * 86_400_000)
    // No "Send…" where the device has no share sheet.
    expect(within(ready).queryByRole('button', { name: 'Send…' })).toBeNull()
  })

  it('asks for a password behind a switch: at least 8 characters, and says to pass it on yourself', async () => {
    const user = userEvent.setup()
    renderApp(<ShareDialog target={{ kind: 'folder', id: folder }} onClose={() => {}} />)
    const dialog = await screen.findByRole('dialog', { name: 'Share' })
    await user.click(within(dialog).getByRole('radio', { name: 'Never' }))
    await user.click(within(dialog).getByRole('switch', { name: 'Ask for a password' }))
    expect(within(dialog).getByText("You'll have to tell them the password yourself.")).toBeTruthy()
    await user.type(within(dialog).getByLabelText('Password for the link'), 'short')
    expect(within(dialog).getByText('At least 8 characters.')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: 'Create link' }) as HTMLButtonElement).disabled).toBe(true)
    await user.type(within(dialog).getByLabelText('Password for the link'), ' enough')
    await user.click(within(dialog).getByRole('button', { name: 'Create link' }))
    await screen.findByRole('dialog', { name: 'Link ready' })
    const posted = shares.calls.find((c) => c.method === 'POST')!.body as Record<string, unknown>
    expect(posted.salt).toBeTypeOf('string')
    expect(posted.expires_at).toBeUndefined()
    expect(JSON.stringify(posted)).not.toContain('short enough')
  })

  it('an item that already has a link shows it; Stop sharing asks first', async () => {
    const user = userEvent.setup()
    renderApp(<ShareDialog target={{ kind: 'folder', id: folder }} onClose={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Create link' }))
    const link = ((await screen.findByLabelText('Link')) as HTMLTextAreaElement).value
    let closed = false
    const view = renderApp(<ShareDialog target={{ kind: 'folder', id: folder }} onClose={() => (closed = true)} />)
    // The second dialog (the same item again) shows the link it already has, opened from owner_wrap.
    const box = await waitFor(() => {
      const all = screen.getAllByLabelText('Link') as HTMLTextAreaElement[]
      expect(all.length).toBe(2)
      return all[1]!
    })
    await waitFor(() => expect(box.value).toBe(link))
    const dialogs = screen.getAllByRole('dialog', { name: 'Share' })
    const d = dialogs.at(-1)!
    expect(within(d).getByText(/Works until .*Not opened yet/)).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Stop sharing' }))
    expect(await within(d).findByText('Stop this link?')).toBeTruthy()
    expect(within(d).getByText('People who have it can no longer open it. What they already saved stays with them.')).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Stop the link' }))
    await waitFor(() => expect(closed).toBe(true))
    expect(shares.calls.some((c) => c.method === 'DELETE')).toBe(true)
    view.unmount()
  })

  it('a big folder shows how far the preparing got', async () => {
    const user = userEvent.setup()
    const many = await seedFolder(rig, 'Many')
    const raw = new Uint8Array(32).fill(3)
    for (let i = 0; i < 1204; i++) {
      const id = `m${String(i).padStart(21, '0')}`
      rig.server.seedFile({
        id,
        folder: many,
        size: 29,
        chunks: 1,
        meta: await encryptMeta(rig.keys.metaKey, { name: `${i}.txt`, type: 'text/plain', size: 1 }, id),
        key_wrap: await encryptFileKey(rig.keys.metaKey, raw, id),
        ext: 'txt',
        kind: 'text',
        fp: `m${i}`,
        rev: ++rig.server.rev,
      })
    }
    await syncNow()
    let release = () => {}
    hold = new Promise((r) => (release = r))
    renderApp(<ShareDialog target={{ kind: 'folder', id: many }} onClose={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Create link' }))
    expect(await screen.findByText(/^Preparing 1.204 files$/)).toBeTruthy()
    expect(screen.getByRole('img', { name: /Preparing the files/ })).toBeTruthy()
    await act(async () => release())
    expect(await screen.findByRole('dialog', { name: 'Link ready' }, { timeout: 10_000 })).toBeTruthy()
    expect([...shares.shares.values()][0]!.rows.size).toBe(1204)
  })

  it('offline: no link can be made', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    renderApp(<ShareDialog target={{ kind: 'folder', id: folder }} onClose={() => {}} />)
    const dialog = await screen.findByRole('dialog', { name: 'Share' })
    expect(within(dialog).getByText("You're offline. Connect to share.")).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: 'Create link' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
