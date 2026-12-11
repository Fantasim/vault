import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { STILL_WORKING_MS, UploadRow } from './UploadRow'
import type { UploadItem } from './store'

vi.mock('./engine', () => ({
  canShrink: () => true,
  cancelItem: vi.fn(),
  restoreDuplicate: vi.fn(),
  retryItem: vi.fn(),
  shrinkItem: vi.fn(),
}))

const item = (over: Partial<UploadItem> = {}): UploadItem => ({
  id: 'a',
  batch: 'b',
  name: 'Screencast.mp4',
  size: 10_000,
  kind: 'video',
  folderId: '',
  where: 'My files',
  state: 'sending',
  sent: 2_500,
  checked: 1,
  continued: false,
  smaller: false,
  progressAt: Date.now(),
  ...over,
})

afterEach(cleanup)

describe('an adding row', () => {
  test('shows the stage in words, a big percentage and a Cancel button', () => {
    render(<ul><UploadRow item={item()} paused={false} /></ul>)
    expect(screen.getByText('Locking and sending')).toBeTruthy()
    expect(screen.getByText('25 %')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel Screencast.mp4' })).toBeTruthy()
    expect(screen.getByRole('img', { name: /Step 2 of 3: Locking and sending/ })).toBeTruthy()
  })

  test('a file that was made smaller has a fourth step', () => {
    render(<ul><UploadRow item={item({ smaller: true })} paused={false} /></ul>)
    expect(screen.getByRole('img', { name: /Step 3 of 4: Locking and sending/ })).toBeTruthy()
  })

  test('no progress for 30 s: "Still working…" and a plain sentence; not while paused', () => {
    const stuck = item({ progressAt: Date.now() - STILL_WORKING_MS - 5_000 })
    const { rerender } = render(<ul><UploadRow item={stuck} paused={false} /></ul>)
    expect(screen.getByText('Still working…')).toBeTruthy()
    expect(screen.getByText(/taking longer than usual/)).toBeTruthy()
    rerender(<ul><UploadRow item={stuck} paused={true} /></ul>)
    expect(screen.queryByText('Still working…')).toBeNull()
  })

  test('the words the rest of the app and the tests rely on', () => {
    const { rerender } = render(<ul><UploadRow item={item({ state: 'paused' })} paused={false} /></ul>)
    expect(screen.getByText('Paused: no connection')).toBeTruthy()
    rerender(<ul><UploadRow item={item({ state: 'checking', checked: 0.27 })} paused={false} /></ul>)
    expect(screen.getByText('Checking')).toBeTruthy()
    expect(screen.getByText('27 %')).toBeTruthy()
    rerender(<ul><UploadRow item={item({ state: 'ready' })} paused={false} /></ul>)
    expect(screen.getByText('Waiting')).toBeTruthy()
  })

  test('a problem is one short sentence with a button', () => {
    const { rerender } = render(<ul><UploadRow item={item({ state: 'error', message: "Couldn't reach Vault. Try again." })} paused={false} /></ul>)
    expect(screen.getByText("Couldn't reach Vault. Try again.")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    rerender(<ul><UploadRow item={item({ state: 'too-big', canShrink: true, message: 'Holiday raw.mov is 24.3 GB: the limit is 20 GB.' })} paused={false} /></ul>)
    expect(screen.getByRole('button', { name: 'Make it smaller' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy()
    rerender(<ul><UploadRow item={item({ state: 'duplicate', message: 'Already in My files' })} paused={false} /></ul>)
    expect(screen.getByText('Already in My files')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Cancel/ })).toBeNull()
  })
})
