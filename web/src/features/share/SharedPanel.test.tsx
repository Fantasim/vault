// The Shared panel under Downloads: only the links that still open, a row opens the Share dialog of that item, the
// unlink button opens it on the "Stop this link?" question; nothing shared shows no panel at all.
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { mockFetch, renderApp } from '@/app/test-utils'
import { setFetch, type Share } from '@/lib/api'
import { __resetLibraryForTests, useLibraryStore } from '@/features/library/store'
import { makeFile } from '@/features/viewer/fixtures'

vi.mock('@tanstack/react-router', () => ({ Link: (p: { children?: unknown }) => <a>{p.children as never}</a> }))

import { SharedPanel } from './SharedPanel'
import { useShareDialog } from './store'

const DAY = 86_400_000
const now = Date.now()
const F = 'f1'.padEnd(22, 'x')
const D = 'd1'.padEnd(22, 'x')
const share = (over: Partial<Share>): Share => ({
  id: 'S'.repeat(22),
  kind: 'file',
  root: F,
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
  useShareDialog.setState({ target: null })
  useLibraryStore.setState({
    status: 'ready',
    folders: new Map([[D, { id: D, parent: '', name: 'Summer 2026', rev: 1 }]]),
    files: new Map([[F, makeFile({ id: F, name: 'Beach.jpg' })]]),
    rev: 1,
    userId: '1',
  })
})
afterEach(() => {
  setFetch(null)
  __resetLibraryForTests()
})

describe('Shared panel', () => {
  it('lists the links that still open; a row opens its dialog, unlink asks to stop', async () => {
    const user = userEvent.setup()
    mockFetch((c) =>
      c.url === '/api/shares'
        ? {
            body: [
              share({ id: 'A'.repeat(22), expires_at: now + 6.5 * DAY, opens: 1 }),
              share({ id: 'B'.repeat(22), kind: 'folder', root: D, files: 3 }),
              share({ id: 'C'.repeat(22), root: D, kind: 'folder', stopped_at: now - DAY }),
            ],
          }
        : { status: 404 },
    )
    renderApp(<SharedPanel />)
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(screen.getByText('Beach.jpg')).toBeTruthy()
    expect(screen.getByText('7 days left · Opened once')).toBeTruthy()
    expect(screen.getByText('Never ends · Not opened yet')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /^Beach\.jpg, .*Open its link$/ }))
    expect(useShareDialog.getState().target).toEqual({ kind: 'file', id: F })
    await user.click(screen.getByRole('button', { name: 'Stop sharing Summer 2026' }))
    expect(useShareDialog.getState().target).toEqual({ kind: 'folder', id: D, stop: true })
  })

  it('shows nothing when no link opens', async () => {
    mockFetch(() => ({ body: [share({ stopped_at: now - DAY })] }))
    const { container } = renderApp(<SharedPanel />)
    await new Promise((r) => setTimeout(r, 50))
    expect(container.querySelector('section')).toBeNull()
  })
})
