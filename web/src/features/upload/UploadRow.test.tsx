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
  test('shows the stage and the percentage in one line, a bar, and a Cancel button', () => {
    render(<ul><UploadRow item={item()} paused={false} /></ul>)
    expect(screen.getByText('Locking and sending · 25 %')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: /Screencast\.mp4/ }).getAttribute('aria-valuenow')).toBe('25')
    expect(screen.getByRole('button', { name: 'Cancel Screencast.mp4' })).toBeTruthy()
  })

  test('a file that is done only has its state icon: no Cancel', () => {
    render(<ul><UploadRow item={item({ state: 'done', sent: 10_000 })} paused={false} /></ul>)
    expect(screen.getByText('Done')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Cancel/ })).toBeNull()
  })

  test('a file that continues says how much was already sent', () => {
    render(<ul><UploadRow item={item({ continued: true, message: 'Continuing · 48 % already sent' })} paused={false} /></ul>)
    expect(screen.getByText('Continuing · 48 % already sent')).toBeTruthy()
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
    // the row says "Paused"; the reason is read out, and the panel's banner says it in full
    expect(screen.getByText('Paused')).toBeTruthy()
    expect(screen.getByRole('listitem').textContent).toContain('Paused: no connection')
    rerender(<ul><UploadRow item={item({ state: 'checking', checked: 0.27 })} paused={false} /></ul>)
    expect(screen.getByText('Checking')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('27')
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
