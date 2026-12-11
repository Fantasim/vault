import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibFile } from '@/features/library/types'
import { makeFile } from './fixtures'

// The dialog and its lazy content can take a while on a busy machine; wait up to 5 s instead of 1 s.
configure({ asyncUtilTimeout: 5000 })

const h = vi.hoisted(() => ({
  files: new Map<string, unknown>(),
  downloads: [] as string[],
  moved: [] as string[][],
  trashed: [] as unknown[],
}))

vi.mock('./lib', () => ({
  useLibrary: () => ({ status: 'ready', folders: new Map(), files: h.files }),
  useFolderPath: () => [{ id: 'fam', parent: '', name: 'Family', rev: 1 }],
  downloadFile: (f: { id: string }) => h.downloads.push(f.id),
  useDownloads: () => ({ data: [], isError: false }),
  openStream: vi.fn(),
  loadThumbUrl: vi.fn(),
  backfillThumb: vi.fn(),
  getFile: (id: string) => h.files.get(id),
  trashItems: async (x: unknown) => void h.trashed.push(x),
  restoreItems: vi.fn(),
  requestMove: (ids: string[]) => void h.moved.push(ids),
}))
vi.mock('./DocContent', () => ({ DocContent: ({ file }: { file: LibFile }) => <div data-testid="doc">{file.name}</div> }))
vi.mock('./gallery/Gallery', () => ({
  Gallery: ({ files, index }: { files: LibFile[]; index: number }) => <div data-testid="gallery">{files.map((f) => f.name).join(',')}@{index}</div>,
}))

import ViewerHost, { neighbourId } from './ViewerHost'
import { useUi } from '@/lib/state'
import { useDetailsPanel, useViewer } from './store'
import { setVisitorViewer } from './mode'

const a = makeFile({ id: 'a'.repeat(22), name: 'notes.txt' })
const b = makeFile({ id: 'b'.repeat(22), name: 'budget.csv' })
const c = makeFile({ id: 'c'.repeat(22), name: 'main.go' })
const p1 = makeFile({ id: 'p'.repeat(22), name: 'IMG_1.jpg' })
const p2 = makeFile({ id: 'q'.repeat(22), name: 'IMG_2.jpg' })
const v1 = makeFile({ id: 'v'.repeat(22), name: 'clip.mp4' })

beforeEach(() => {
  h.files.clear()
  for (const f of [a, b, c, p1, p2, v1]) h.files.set(f.id, f)
  h.downloads.length = 0
  h.moved.length = 0
  h.trashed.length = 0
  useDetailsPanel.setState({ open: true })
  useViewer.getState().close()
})
afterEach(cleanup)

describe('ViewerHost', () => {
  it('for a visitor of a shared link: the name and size top left, one labelled Save, nothing of the owner\'s', async () => {
    const user = userEvent.setup()
    setVisitorViewer(true)
    try {
      render(<ViewerHost />)
      act(() => useViewer.getState().open([a.id], 0))
      expect(screen.getByTestId('visitor-file').textContent).toBe('notes.txt1 KB')
      const save = screen.getByRole('button', { name: 'Save' })
      expect(save.textContent).toBe('Save')
      for (const owner of ['Download', 'Share', 'Move to…', 'Delete', 'Details']) expect(screen.queryByRole('button', { name: owner })).toBeNull()
      expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull()
      expect(screen.getByTestId('viewer-where').textContent).toBe('Shared › Family')
      await user.click(save)
      expect(h.downloads).toEqual([a.id])
    } finally {
      setVisitorViewer(false)
    }
  })

  it('shows nothing until something is opened', () => {
    render(<ViewerHost />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens a document in the frame with its name and place in the sequence', () => {
    render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id, b.id, c.id], 1))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('budget.csv', { selector: '[id]' })).toBeTruthy()
    expect(screen.getByTestId('viewer-where').textContent).toBe('My files › Family · 2 of 3')
    expect(screen.getByTestId('doc').textContent).toBe('budget.csv')
  })

  it('steps with the arrow keys and the buttons, stopping at the ends', async () => {
    const user = userEvent.setup()
    render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id, b.id, c.id], 0))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(screen.getByTestId('doc').textContent).toBe('budget.csv'))
    // One press at a time: each step remounts the frame, so wait for it before the next press.
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(screen.getByTestId('doc').textContent).toBe('main.go'))
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => expect(screen.getByTestId('doc').textContent).toBe('budget.csv'))
    await user.click(screen.getByRole('button', { name: 'Previous file' }))
    await waitFor(() => expect(screen.getByTestId('doc').textContent).toBe('notes.txt'))
    // The first file has no back arrow, as the last has no forward arrow.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Previous file' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Next file' })).toBeTruthy()
  })

  it('leaves the arrow keys alone while typing in a field', async () => {
    render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id, b.id], 0))
    const box = document.createElement('input')
    box.setAttribute('role', 'searchbox')
    screen.getByRole('dialog').appendChild(box)
    box.focus()
    // Sent straight to the field: the dialog's focus guard may move focus on a busy machine, and the point is the field.
    fireEvent.keyDown(box, { key: 'ArrowRight' })
    expect(screen.getByTestId('doc').textContent).toBe('notes.txt')
  })

  it('closes with Escape and with the Close button', async () => {
    const user = userEvent.setup()
    render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id], 0))
    await user.keyboard('{Escape}')
    expect(useViewer.getState().index).toBe(-1)
    act(() => useViewer.getState().open([a.id], 0))
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(useViewer.getState().index).toBe(-1)
  })

  it('Download, Move, Delete and Details act on the open file; Details shows or hides the facts', async () => {
    const user = userEvent.setup()
    render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id, b.id], 1))
    const panel = screen.getByTestId('gallery-info')
    expect(panel.textContent).toContain('Sealed, only you')
    await user.click(screen.getByRole('button', { name: 'Download' }))
    await user.click(screen.getByRole('button', { name: 'Move to…' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(h.downloads).toEqual([b.id])
    expect(h.moved).toEqual([[b.id]])
    expect(h.trashed).toEqual([{ files: [b.id], folders: [] }])
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.queryByTestId('gallery-info')).toBeNull()
    // With the panel hidden the one Download button moves into the floating bar.
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(h.downloads).toEqual([b.id, b.id])
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByTestId('gallery-info')).toBeTruthy()
  })

  it('the folder in the details is a button: it closes the viewer and asks the folder to show the file', async () => {
    const user = userEvent.setup()
    render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id, b.id], 1))
    await user.click(screen.getByRole('button', { name: 'Show in folder: Family' }))
    expect(useViewer.getState().index).toBe(-1)
    expect(useUi.getState().reveal).toBe(b.id)
    useUi.getState().setReveal(null)
  })

  it('opens photos and videos in the gallery, with only the photos and videos of the sequence', async () => {
    render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id, p1.id, v1.id, p2.id], 2))
    expect((await screen.findByTestId('gallery')).textContent).toBe('IMG_1.jpg,clip.mp4,IMG_2.jpg@1')
  })

  it('moves on to a neighbour when the open file is deleted, and closes when none is left', () => {
    const { rerender } = render(<ViewerHost />)
    act(() => useViewer.getState().open([a.id, b.id], 0))
    h.files.set(a.id, { ...a, deletedAt: Date.now() })
    rerender(<ViewerHost />)
    expect(useViewer.getState().fileIds[useViewer.getState().index]).toBe(b.id)
    h.files.set(b.id, { ...b, deletedAt: Date.now() })
    rerender(<ViewerHost />)
    expect(useViewer.getState().index).toBe(-1)
  })
})

describe('neighbourId', () => {
  const ids = ['a', 'b', 'c', 'd']
  it('prefers the next live file, then the previous', () => {
    expect(neighbourId(ids, 1, () => true)).toBe('c')
    expect(neighbourId(ids, 3, () => true)).toBe('c')
    expect(neighbourId(ids, 1, (id) => id !== 'c' && id !== 'd')).toBe('a')
    expect(neighbourId(ids, 1, () => false)).toBeUndefined()
  })
})
