// Shared links (/shared): one row per link with what it opens, how long it still works, how often it was opened; the
// ended ones below; Stop asks first; nothing shared says so.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { mockFetch, renderApp } from '@/app/test-utils'
import { setFetch, type Share } from '@/lib/api'
import { __resetLibraryForTests, useLibraryStore } from '@/features/library/store'
import { makeFile } from '@/features/viewer/fixtures'

vi.mock('@tanstack/react-router', () => ({ Link: (p: { children?: unknown }) => <a>{p.children as never}</a> }))

import { SharedLinksPage } from './SharedLinksPage'
import { timeLeftText, whatText } from './words'

const DAY = 86_400_000
const now = Date.now()
const share = (over: Partial<Share>): Share => ({
  id: 'S'.repeat(22),
  kind: 'file',
  root: 'f1'.padEnd(22, 'x'),
  title: 't',
  owner_wrap: 'w',
  has_password: false,
  created_at: now - DAY,
  files: 1,
  opens: 0,
  sent: 0,
  ...over,
})

beforeEach(() => {
  queryClient.clear()
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 0 } })
  useLibraryStore.setState({
    status: 'ready',
    folders: new Map([['d1'.padEnd(22, 'x'), { id: 'd1'.padEnd(22, 'x'), parent: '', name: 'Summer 2026', rev: 1 }]]),
    files: new Map([['f1'.padEnd(22, 'x'), makeFile({ id: 'f1'.padEnd(22, 'x'), name: 'Beach.jpg' })]]),
    rev: 1,
    userId: '1',
  })
})
afterEach(() => {
  setFetch(null)
  __resetLibraryForTests()
})

describe('Shared links', () => {
  it('lists each link: name, what it is, time left, opens; ended ones below, dimmed; Stop asks first', async () => {
    const user = userEvent.setup()
    const list: Share[] = [
      share({ id: 'A'.repeat(22), expires_at: now + 6.5 * DAY, opens: 3, last_open: { at: now - 2 * 3600_000, device: 'Safari on iPhone', ip: '1.2.3.4' } }),
      share({ id: 'B'.repeat(22), kind: 'folder', root: 'd1'.padEnd(22, 'x'), files: 23 }),
      share({ id: 'C'.repeat(22), root: 'gone'.padEnd(22, 'x'), stopped_at: now - DAY }),
    ]
    const calls = mockFetch((c) => {
      if (c.url === '/api/shares' && c.method === 'GET') return { body: list }
      if (c.url === `/api/shares/${'A'.repeat(22)}` && c.method === 'DELETE') {
        list[0] = { ...list[0]!, stopped_at: Date.now() }
        return { status: 204 }
      }
      return undefined
    })
    renderApp(<SharedLinksPage />)
    const live = await screen.findByRole('list', { name: 'Shared links' })
    const rows = within(live).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('Beach.jpg')
    expect(rows[0]!.textContent).toContain('File')
    expect(rows[0]!.textContent).toContain('7 days left')
    expect(rows[0]!.textContent).toContain('Opened 3 times · last 2 h ago, Safari on iPhone')
    expect(rows[1]!.textContent).toContain('Summer 2026')
    expect(rows[1]!.textContent).toContain('Folder · 23 files')
    expect(rows[1]!.textContent).toContain('Never ends')
    expect(rows[1]!.textContent).toContain('Not opened yet')
    const ended = screen.getByRole('list', { name: 'Ended links' })
    expect(ended.textContent).toContain('Deleted') // the item is gone from the member's own index
    expect(ended.textContent).toContain('Ended')
    expect(within(ended).getByRole('listitem').className).toContain('opacity-60')
    expect(within(ended).queryByRole('button', { name: 'Stop' })).toBeNull()

    await user.click(within(rows[0]!).getByRole('button', { name: 'Stop' }))
    const ask = await screen.findByRole('dialog', { name: 'Stop this link?' })
    expect(ask.textContent).toContain('What they already saved stays with them.')
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false) // nothing before the answer
    await user.click(within(ask).getByRole('button', { name: 'Stop the link' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === `/api/shares/${'A'.repeat(22)}`)).toBe(true))
    await waitFor(() => expect(screen.getByRole('list', { name: 'Ended links' }).textContent).toContain('Beach.jpg'))
  })

  it('nothing shared: one icon and "Nothing is shared"', async () => {
    mockFetch((c) => (c.url === '/api/shares' ? { body: [] } : undefined))
    renderApp(<SharedLinksPage />)
    expect(await screen.findByText('Nothing is shared')).toBeTruthy()
  })
})

describe('the words', () => {
  it('time left and what it is', () => {
    expect(timeLeftText({ expires_at: now + 6.5 * DAY }, now)).toBe('7 days left')
    expect(timeLeftText({ expires_at: now + 1.5 * DAY }, now)).toBe('2 days left')
    expect(timeLeftText({ expires_at: now + DAY }, now)).toBe('24 hours left')
    expect(timeLeftText({ expires_at: now + 3600_000 }, now)).toBe('1 hour left')
    expect(timeLeftText({ expires_at: now + 5 * 3600_000 - 1 }, now)).toBe('5 hours left')
    expect(timeLeftText({}, now)).toBe('Never ends')
    expect(timeLeftText({ expires_at: now }, now)).toBe('Ended')
    expect(timeLeftText({ stopped_at: now - 1 }, now)).toBe('Ended')
    expect(whatText({ kind: 'folder', files: 1 })).toBe('Folder · 1 file')
    expect(whatText({ kind: 'file', files: 1 })).toBe('File')
  })
})
