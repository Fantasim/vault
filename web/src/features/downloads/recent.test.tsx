import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { queryClient } from '@/app/query'
import { mockFetch, renderApp } from '@/app/test-utils'
import { DetailsHost } from '@/features/details/DetailsHost'
import { __resetLibraryForTests, useLibraryStore } from '@/features/library/store'
import type { LibFile } from '@/features/library/types'
import { setFetch, type RecentDownload } from '@/lib/api'
import { RecentDownloadsPanel } from './RecentDownloads'

const file = (id: string, name: string): LibFile => ({
  id,
  folder: '',
  name,
  ext: 'txt',
  kind: 'text',
  type: 'text/plain',
  size: 10,
  sizeCt: 38,
  chunks: 1,
  created: Date.UTC(2026, 6, 2),
  thumb: false,
  keyWrap: 'k',
})

const dl = (over: Partial<RecentDownload>): RecentDownload => ({
  file: 'a',
  at: Date.now() - 5 * 60_000,
  device: 'Chrome on Windows',
  ip: '1.2.3.4',
  how: 'single',
  sent: 10,
  size: 10,
  complete: true,
  this_device: true,
  ...over,
})

beforeEach(() => {
  queryClient.clear()
  useLibraryStore.setState({
    status: 'ready',
    folders: new Map(),
    files: new Map([
      ['a', file('a', 'Épique gjpqy.txt')],
      ['b', file('b', 'Budget.csv')],
    ]),
    rev: 1,
    userId: '1',
  })
})
afterEach(() => {
  setFetch(null)
  __resetLibraryForTests()
})

describe('Downloads panel', () => {
  it('says plainly when nothing was downloaded', async () => {
    mockFetch((c) => (c.url.startsWith('/api/downloads') ? { body: [] } : undefined))
    renderApp(<RecentDownloadsPanel />)
    expect((await screen.findByText('Nothing downloaded yet')).isConnected).toBe(true)
  })

  it('lists the newest downloads with the file, the time and the device, marks another device, and a row opens Details', async () => {
    mockFetch((c) =>
      c.url.startsWith('/api/downloads')
        ? { body: [dl({}), dl({ file: 'b', this_device: false, device: 'Firefox on Linux', at: Date.now() - 3 * 3600_000 }), dl({ file: 'gone' })] }
        : undefined,
    )
    renderApp(
      <>
        <RecentDownloadsPanel />
        <DetailsHost />
      </>,
    )
    const list = await screen.findByRole('list', { name: 'Recent downloads' })
    const rows = within(list).getAllByRole('button')
    expect(rows).toHaveLength(2) // the file the index does not hold is left out
    expect(rows[0]!.getAttribute('aria-label')).toBe('Épique gjpqy.txt, 5 min ago, Chrome on Windows, this device')
    expect(rows[1]!.getAttribute('aria-label')).toBe('Budget.csv, 3 h ago, Firefox on Linux, from another device')
    expect(within(list).getAllByRole('img', { name: 'From another device' })).toHaveLength(1)
    await userEvent.click(rows[1]!)
    const details = await screen.findByRole('dialog')
    expect(within(details).getByText('Budget.csv').isConnected).toBe(true)
  })
})
