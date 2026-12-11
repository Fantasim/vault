import { act, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { queryClient } from '@/app/query'
import { mockFetch, renderApp } from '@/app/test-utils'
import { setFetch, type DownloadEntry } from '@/lib/api'
import { __resetLibraryForTests, useLibraryStore } from '@/features/library/store'
import type { LibFile } from '@/features/library/types'
import { DetailsHost } from './DetailsHost'
import { ago, entryText, howText, monthBuckets, outcome } from './lib'
import { openDetails, useDetails } from './store'

const file: LibFile = {
  id: 'f1',
  folder: 'sum',
  name: 'Itinerary.pdf',
  ext: 'pdf',
  kind: 'pdf',
  type: 'application/pdf',
  size: 310 * 1000,
  sizeCt: 310 * 1000 + 28,
  chunks: 1,
  created: Date.UTC(2026, 6, 2),
  thumb: false,
  keyWrap: 'k',
}

const entry = (over: Partial<DownloadEntry>): DownloadEntry => ({
  at: Date.UTC(2026, 6, 20, 14, 2),
  device: 'Chrome on Windows',
  ip: '82.64.12.34',
  how: 'single',
  sent: 100,
  size: 100,
  complete: true,
  this_device: false,
  ...over,
})

beforeEach(() => {
  queryClient.clear()
  useLibraryStore.setState({
    status: 'ready',
    folders: new Map([
      ['fam', { id: 'fam', name: 'Family', parent: '', rev: 1 }],
      ['sum', { id: 'sum', name: 'Summer 2026', parent: 'fam', rev: 1 }],
    ]),
    files: new Map([['f1', file]]),
    rev: 1,
    userId: '1',
  })
})
afterEach(() => {
  setFetch(null)
  useDetails.getState().close()
  __resetLibraryForTests()
})

describe('Details: the last downloads of a file', () => {
  it('lists when, from which device, how, and whether it was complete', async () => {
    mockFetch((c) =>
      c.url === '/api/files/f1/downloads'
        ? {
            body: [
              entry({ this_device: true, device: 'Safari on iPhone', how: 'folder' }),
              entry({ at: Date.UTC(2026, 6, 18, 9, 15), sent: 38, complete: false }),
            ],
          }
        : undefined,
    )
    renderApp(<DetailsHost />)
    act(() => openDetails(file))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Itinerary.pdf').isConnected).toBe(true)
    expect(within(dialog).getByLabelText('Folder: Family › Summer 2026').isConnected).toBe(true)
    expect(dialog.textContent).toContain('Summer 2026')
    expect(dialog.textContent).toContain('PDF document')
    expect(dialog.textContent).toContain('Sealed, only you')
    expect(await within(dialog).findByText('Complete')).toBeTruthy()
    expect(within(dialog).getByText('Partial, 38 %').isConnected).toBe(true)
    expect(within(dialog).getByText('This device').isConnected).toBe(true)
    expect(within(dialog).getByText('In a folder download').isConnected).toBe(true)
    expect(within(dialog).getByRole('group', { name: /Downloaded 2 times in the last 6 months/ }).isConnected).toBe(true)
    // the download from another device has the gold dot, this device's does not
    expect(within(dialog).getAllByRole('img', { name: 'From another device' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'About the download list' })).toBeTruthy()
  })

  it('says plainly when it was never downloaded', async () => {
    mockFetch((c) => (c.url === '/api/files/f1/downloads' ? { body: [] } : undefined))
    renderApp(<DetailsHost />)
    act(() => openDetails(file))
    expect((await screen.findByText('Never downloaded')).isConnected).toBe(true)
    expect(screen.queryByRole('group', { name: /Downloaded/ })).toBeNull()
  })

  it('outcome and how-words follow the protocol', () => {
    expect(outcome(entry({ complete: true }))).toEqual({ label: 'Complete', tone: 'ok' })
    expect(outcome(entry({ complete: false, sent: 38, size: 100 }))).toEqual({ label: 'Partial, 38 %', tone: 'warn' })
    expect(outcome(entry({ complete: false, sent: 0, size: 100 })).label).toBe('Partial, 1 %')
    expect(howText('page')).toBe('Whole file read in the page')
    expect(howText('single')).toBe('Single file')
  })

  it('counts the downloads of the last six months, month by month, with their entries', () => {
    const now = Date.UTC(2026, 11, 11, 12)
    const rows = [entry({ at: Date.UTC(2026, 11, 9) }), entry({ at: Date.UTC(2026, 11, 2) }), entry({ at: Date.UTC(2026, 6, 20) }), entry({ at: Date.UTC(2026, 0, 3) })]
    const m = monthBuckets(rows, now)
    expect(m.buckets.map((b) => b.entries.length)).toEqual([1, 0, 0, 0, 0, 2])
    expect(m.buckets[5]!.name).toBe('December 2026')
    expect(m.total).toBe(3)
    expect(m.axis).toEqual(['Jul', 'Dec'])
  })

  it('every bar says its month, its count and its entries, and a month with a download from another device is flagged', async () => {
    mockFetch((c) =>
      c.url === '/api/files/f1/downloads'
        ? { body: [entry({ at: Date.now() - 3600_000, this_device: true }), entry({ at: Date.now() - 7200_000, device: 'Firefox on Linux', sent: 38, complete: false })] }
        : undefined,
    )
    renderApp(<DetailsHost />)
    act(() => openDetails(file))
    const dialog = await screen.findByRole('dialog')
    const bars = await within(dialog).findAllByRole('img', { name: /downloads?(\.|$)|no downloads/ })
    expect(bars).toHaveLength(6)
    const last = bars[5]!
    expect(last.getAttribute('aria-label')).toMatch(/2 downloads\. .*Chrome on Windows, this device, Complete\. .*Firefox on Linux, Partial, 38 %/)
    expect(bars[4]!.getAttribute('aria-label')).toMatch(/no downloads/)
    last.focus()
    expect((await screen.findByText(/Firefox on Linux · Partial, 38 %/)).isConnected).toBe(true)
  })

  it('writes an entry as one plain line and the time as "2 h ago"', () => {
    const now = Date.UTC(2026, 6, 20, 16, 0)
    expect(entryText(entry({ this_device: true }), now)).toMatch(/^20 Jul, \d\d:\d\d, Chrome on Windows, this device, Complete$/)
    expect(ago(now - 30_000, now)).toBe('just now')
    expect(ago(now - 12 * 60_000, now)).toBe('12 min ago')
    expect(ago(now - 2 * 3600_000, now)).toBe('2 h ago')
    expect(ago(now - 3 * 24 * 3600_000, now)).toBe('3 days ago')
  })
})
