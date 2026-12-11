import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFile } from '@/features/viewer/fixtures'
import type { LibFile } from '@/features/library/types'

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime()
const photos: LibFile[] = [
  makeFile({ id: 'a'.repeat(22), name: 'IMG_4901.jpg', taken: at(2026, 7, 20) }),
  makeFile({ id: 'b'.repeat(22), name: 'Sunset dance.mp4', taken: at(2026, 7, 15), dur: 252 }),
  makeFile({ id: 'c'.repeat(22), name: 'IMG_4822.heic', taken: at(2026, 7, 14) }),
  makeFile({ id: 'd'.repeat(22), name: 'IMG_3000.jpg', taken: at(2026, 6, 2) }),
]

const h = vi.hoisted(() => ({ list: [] as unknown[], trashed: [] as unknown[], moved: [] as unknown[] }))
vi.mock('@/features/viewer/lib', () => ({
  useLibrary: () => ({ status: 'ready', folders: new Map(), files: new Map() }),
  usePhotos: () => h.list,
  loadThumbUrl: () => Promise.resolve(undefined),
  downloadMany: vi.fn(),
  requestMove: (ids: string[]) => h.moved.push(ids),
  trashItems: async (x: unknown) => void h.trashed.push(x),
  restoreItems: vi.fn(),
}))

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  useMe: () => ({ data: { disabled: false } }),
}))

// The screen header's Sealed badge links to "How it works": a plain anchor stands in for the router's Link here.
vi.mock('@tanstack/react-router', async (orig) => {
  const { createElement } = await import('react')
  return {
    ...(await orig<typeof import('@tanstack/react-router')>()),
    Link: ({ to, children, ...rest }: { to: string; children?: React.ReactNode }) => createElement('a', { href: to, ...rest }, children),
  }
})

import { PhotosView } from './PhotosView'
import { useViewer } from '@/features/viewer/store'

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get: () => 900 })
  Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get: () => 900 })
  // jsdom has neither pointer capture nor hit testing (the scrubber's drag uses both)
  Element.prototype.setPointerCapture = () => undefined
  document.elementFromPoint = () => null
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
beforeEach(() => {
  h.list = photos
  h.trashed.length = 0
  h.moved.length = 0
  useViewer.getState().close()
})
afterEach(cleanup)

function renderView() {
  // The page scrolls inside the shell's #content box, which the grid measures against.
  return render(
    <div id="content">
      <PhotosView />
    </div>,
  )
}

describe('Photos view', () => {
  it('groups everything by month, newest first', () => {
    renderView()
    expect(screen.getByRole('heading', { name: /July 2026/ }).textContent).toContain('3')
    expect(screen.getByRole('heading', { name: /June 2026/ }).textContent).toContain('1')
  })

  it('opens the viewer on the clicked photo, with the whole list to step through', async () => {
    renderView()
    await userEvent.click(screen.getByRole('button', { name: 'Photo IMG_4822.heic' }))
    const v = useViewer.getState()
    expect(v.fileIds).toEqual(photos.map((p) => p.id))
    expect(v.index).toBe(2)
  })

  it('filters to videos only, and the viewer then steps through videos only', async () => {
    renderView()
    await userEvent.click(screen.getByRole('radio', { name: 'Videos' }))
    expect(screen.queryByRole('button', { name: 'Photo IMG_4901.jpg' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Video Sunset dance.mp4' }))
    expect(useViewer.getState().fileIds).toEqual([photos[1]!.id])
  })

  it('selects with the tick, then offers Download, Move and Delete for the selection', async () => {
    renderView()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select IMG_4901.jpg' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select IMG_3000.jpg' }))
    const bar = screen.getByRole('toolbar', { name: 'Selected photos' })
    expect(within(bar).getByText('2 selected')).toBeTruthy()
    await userEvent.click(within(bar).getByRole('button', { name: /Move to/ }))
    expect(h.moved).toEqual([[photos[0]!.id, photos[3]!.id]])
    await userEvent.click(within(bar).getByRole('button', { name: /Delete/ }))
    expect(h.trashed).toEqual([{ files: [photos[0]!.id, photos[3]!.id], folders: [] }])
    expect(screen.queryByRole('toolbar', { name: 'Selected photos' })).toBeNull()
  })

  it('clears the selection', async () => {
    renderView()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select IMG_4901.jpg' }))
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Selected photos' })).getByRole('button', { name: 'Clear selection' }))
    expect(screen.queryByRole('toolbar', { name: 'Selected photos' })).toBeNull()
  })

  it('has a scrubber with a tick for every month that jumps to it', async () => {
    renderView()
    const nav = screen.getByRole('navigation', { name: 'Jump to a month' })
    const months = within(nav).getAllByRole('button')
    expect(months.map((b) => b.getAttribute('aria-label'))).toEqual(['July 2026', 'June 2026'])
    expect(months[0]!.getAttribute('aria-current')).toBe('true')
    await userEvent.click(months[1]!)
    expect(screen.getByRole('heading', { name: /June 2026/ })).toBeTruthy()
  })

  it('while selecting, a click selects instead of opening', async () => {
    renderView()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select IMG_4901.jpg' }))
    await userEvent.click(screen.getByRole('button', { name: /^Photo IMG_3000.jpg/ }))
    expect(useViewer.getState().index).toBe(-1)
    expect(screen.getByText('2 selected')).toBeTruthy()
  })

  it('says what is missing when there is nothing yet', () => {
    h.list = []
    renderView()
    expect(screen.getByText('No photos yet')).toBeTruthy()
    expect(screen.getByText('Photos and videos from all your folders appear here, newest first.')).toBeTruthy()
  })
})
