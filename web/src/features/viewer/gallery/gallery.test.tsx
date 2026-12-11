import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { makeFile } from '../fixtures'

const h = vi.hoisted(() => ({ downloaded: [] as string[], trashed: [] as unknown[], moved: [] as unknown[], details: [] as string[] }))
vi.mock('../lib', () => ({
  useFolderPath: () => [
    { id: 'fam', parent: '', name: 'Family', rev: 1 },
    { id: 'sum', parent: 'fam', name: 'Summer 2026', rev: 1 },
  ],
  useLibrary: () => ({ status: 'ready', folders: new Map(), files: new Map() }),
  // Photos never finish opening here: the slide shows its "Opening…" state, which is what is under test.
  openStream: () => new Promise(() => undefined),
  loadThumbUrl: () => Promise.resolve(undefined),
  backfillThumb: () => Promise.resolve(false),
  downloadFile: (f: { id: string }) => h.downloaded.push(f.id),
  openDetails: (f: { id: string }) => h.details.push(f.id),
  requestMove: (ids: string[]) => h.moved.push(ids),
  trashItems: async (x: unknown) => void h.trashed.push(x),
  restoreItems: vi.fn(),
}))

import { Gallery } from './Gallery'

const files = [
  makeFile({ id: 'a'.repeat(22), name: 'IMG_4821.jpg', size: 4_200_000, w: 4032, h: 3024, taken: new Date(2026, 6, 14, 18, 42).getTime(), folder: 'sum' }),
  makeFile({ id: 'b'.repeat(22), name: 'Sunset dance.mp4', size: 1_800_000_000, dur: 252, folder: 'sum' }),
  makeFile({ id: 'c'.repeat(22), name: 'Huge.jpg', size: 60_000_000, folder: 'sum' }),
]

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get: () => 1000 })
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get: () => 700 })
  HTMLElement.prototype.scrollTo ??= () => undefined
})
afterEach(cleanup)

describe('Gallery', () => {
  it('shows the name, where it lives and the place in the sequence', async () => {
    render(<Gallery files={files} index={0} onIndex={() => undefined} onClose={() => undefined} />)
    const header = await screen.findByTestId('gallery-header')
    expect(header.textContent).toContain('IMG_4821.jpg')
    expect(header.textContent).toContain('My files › Family › Summer 2026')
    expect(header.textContent).toContain('1 of 3')
  })

  it('has Download, Details, Move and Delete, and they act on the open photo', async () => {
    const user = userEvent.setup()
    render(<Gallery files={files} index={0} onIndex={() => undefined} onClose={() => undefined} />)
    await user.click(await screen.findByRole('button', { name: 'Download' }))
    await user.click(screen.getByRole('button', { name: 'Move to…' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(h.downloaded).toEqual([files[0]!.id])
    expect(h.moved).toEqual([[files[0]!.id]])
    expect(h.trashed).toEqual([{ files: [files[0]!.id], folders: [] }])
  })

  it('opens a side panel with the facts about the photo', async () => {
    const user = userEvent.setup()
    render(<Gallery files={files} index={0} onIndex={() => undefined} onClose={() => undefined} />)
    await user.click(await screen.findByRole('button', { name: 'Details' }))
    const panel = screen.getByTestId('gallery-info')
    expect(panel.textContent).toContain('14 July 2026')
    expect(panel.textContent).toContain('4.2 MB · 4032 × 3024')
    expect(panel.textContent).toContain('No, this is the original')
    expect(panel.textContent).toContain('Photo (JPG)')
    await user.click(screen.getByRole('button', { name: 'Last downloads' }))
    expect(h.details).toEqual([files[0]!.id])
  })

  it('shows "Opening · 0 B of 4.2 MB" while the original arrives', async () => {
    render(<Gallery files={files} index={0} onIndex={() => undefined} onClose={() => undefined} />)
    expect(await screen.findByText(/Opening · 0 B of 4\.2 MB/)).toBeTruthy()
  })

  it('a photo over 50 MB says to download it', async () => {
    render(<Gallery files={files} index={2} onIndex={() => undefined} onClose={() => undefined} />)
    expect(await screen.findByText(/too large to show here \(60 MB\)/)).toBeTruthy()
  })

  it('closes with the Close button', async () => {
    const onClose = vi.fn()
    render(<Gallery files={files} index={0} onIndex={() => undefined} onClose={onClose} />)
    await screen.findByTestId('gallery-header')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('closes with Escape', async () => {
    const onClose = vi.fn()
    render(<Gallery files={files} index={0} onIndex={() => undefined} onClose={onClose} />)
    await screen.findByTestId('gallery-header')
    // The lightbox listens on its own container, which takes focus when it opens in a browser.
    document.querySelector<HTMLElement>('.yarl__container')!.focus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})
