import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui'
import { useUploads, type UploadItem, type UploadState } from './store'

const engine = vi.hoisted(() => ({
  cancelItem: vi.fn(),
  clearUnfinished: vi.fn(),
  dismissFinished: vi.fn(),
  isBusy: () => false,
  pauseAll: vi.fn(),
  refreshUnfinished: async () => 0,
  resumeAll: vi.fn(),
  canShrink: () => false,
  restoreDuplicate: vi.fn(),
  retryItem: vi.fn(),
  shrinkItem: vi.fn(),
}))
vi.mock('./engine', () => engine)
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params: _params, ...rest }: { children?: ReactNode; to: string; params?: unknown }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}))

import { UploadPanel } from './UploadPanel'

let n = 0
const item = (state: UploadState, over: Partial<UploadItem> = {}): UploadItem => ({
  id: `i${n++}`,
  batch: 'b',
  name: `file${n}.jpg`,
  size: 1000,
  kind: 'photo',
  folderId: 'f',
  where: 'Family › Summer 2026',
  state,
  sent: 0,
  checked: 0,
  continued: false,
  smaller: false,
  progressAt: Date.now(),
  ...over,
})

const show = () =>
  render(
    <TooltipProvider>
      <UploadPanel />
    </TooltipProvider>,
  )

beforeEach(() => {
  useUploads.getState().reset()
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('the sending panel', () => {
  test('names the stage the files are at, and offers Pause, Hide and Cancel all', async () => {
    const user = userEvent.setup()
    const active = [item('sending', { sent: 500 }), item('queued')]
    useUploads.setState({ items: [...active, item('done', { sent: 1000 })], open: true })
    show()
    expect(screen.getByRole('complementary', { name: 'Adding files' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Locking and sending')
    await user.click(screen.getByRole('button', { name: 'Pause all' }))
    expect(engine.pauseAll).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel all' }))
    // only the files still on their way are cancelled
    expect(engine.cancelItem.mock.calls.map((c) => c[0])).toEqual(active.map((i) => i.id))
    await user.click(screen.getByRole('button', { name: 'Hide the list' }))
    expect(useUploads.getState().open).toBe(false)
  })

  test('folds into a strip that opens the list again', async () => {
    const user = userEvent.setup()
    useUploads.setState({ items: [item('sending', { sent: 500 })], open: false })
    show()
    expect(screen.queryByRole('complementary', { name: 'Adding files' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /Locking and sending.*Show details/ }))
    expect(useUploads.getState().open).toBe(true)
  })

  test('says no connection once, in a banner, and the rows say Paused', () => {
    useUploads.setState({ items: [item('paused', { message: 'Paused: no connection' }), item('queued')], open: true })
    show()
    expect(screen.getByText('Resumes by itself')).toBeTruthy()
    expect(screen.getAllByText('Paused: no connection').length).toBeGreaterThan(0)
  })

  test('when everything is added: the summary, the folder it went to, Show in folder and Close', async () => {
    const user = userEvent.setup()
    useUploads.setState({ items: [item('done', { sent: 1000 }), item('done', { sent: 1000 })], open: true })
    show()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('All 2 files added')
    expect(screen.getByText('Summer 2026')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Show in folder' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(engine.dismissFinished).toHaveBeenCalled()
  })

  test('problems are counted in words, not hidden', () => {
    useUploads.setState({ items: [item('done', { sent: 1000 }), item('duplicate', { message: 'Already in Summer 2026' })], open: true })
    show()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('1 added · 1 already there')
    expect(screen.getByText('Already in Summer 2026')).toBeTruthy()
  })

  test('a notice alone (paused account) has nothing to show in a folder', () => {
    useUploads.setState({ items: [], notice: { kind: 'paused-account' }, open: true })
    show()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe("Can't add files")
    expect(screen.getByText("Your account is paused: you can't add files right now.")).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Show in folder' })).toBeNull()
  })

  test('files only partly sent by an earlier visit are offered to be cleared', async () => {
    const user = userEvent.setup()
    useUploads.setState({ items: [], unfinished: 2 })
    show()
    expect(screen.getByText(/2 files were only partly sent/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(engine.clearUnfinished).toHaveBeenCalled()
  })
})
