import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFile, MB } from './fixtures'
import { OpenError } from './errors'

const h = vi.hoisted(() => {
  // A plain function, not a spy: the runner would otherwise report the deliberate rejections as unhandled.
  const state = {
    calls: 0,
    queue: [] as (() => Promise<unknown>)[],
    fallback: (() => Promise.resolve({ url: '/stream/t/a.txt', forget: () => undefined })) as () => Promise<unknown>,
  }
  return {
    state,
    openStream: (): Promise<unknown> => {
      state.calls++
      return (state.queue.shift() ?? state.fallback)()
    },
  }
})
vi.mock('./lib', () => ({
  openStream: h.openStream,
  useFolderPath: () => [],
  useLibrary: () => ({ status: 'ready', folders: new Map(), files: new Map() }),
  downloadFile: vi.fn(),
  openDetails: vi.fn(),
  loadThumbUrl: vi.fn(),
  backfillThumb: vi.fn(),
  getFile: vi.fn(),
}))

import { DocContent } from './DocContent'

beforeEach(() => {
  h.state.calls = 0
  h.state.queue = []
  h.state.fallback = () => Promise.resolve({ url: '/stream/t/a.txt', forget: () => undefined })
})
afterEach(cleanup)

describe('DocContent: what a file shows', () => {
  it('a 1.2 GB CSV says to download it, without opening it at all', () => {
    const onDownload = vi.fn()
    render(<DocContent file={makeFile({ name: 'Orders 2019-2026.csv', size: 1200 * MB })} onDownload={onDownload} />)
    expect(screen.getByTestId('too-large')).toBeTruthy()
    expect(screen.getByText(/too large to scroll through here \(1\.2 GB\)/)).toBeTruthy()
    expect(screen.getByText(/spreadsheet app/)).toBeTruthy()
    expect(screen.getByText(/Vault keeps no copy on its server/)).toBeTruthy()
    expect(h.state.calls).toBe(0)
    screen.getByRole('button', { name: /Download 1\.2 GB/ }).click()
    expect(onDownload).toHaveBeenCalled()
  })

  it('a Word file is download only, with the agreed words', () => {
    render(<DocContent file={makeFile({ name: 'Tax return.docx', size: 40_000 })} onDownload={() => undefined} />)
    expect(screen.getByText("Vault can't show this kind of file yet")).toBeTruthy()
    expect(h.state.calls).toBe(0)
  })

  it('a text file just under the limit is opened', async () => {
    render(<DocContent file={makeFile({ name: 'a.txt', size: 50 * MB })} onDownload={() => undefined} />)
    await waitFor(() => expect(h.state.calls).toBe(1))
    expect(screen.queryByTestId('too-large')).toBeNull()
  })

  it('when storage cannot be reached it says so and tries again on request', async () => {
    h.state.queue.push(() => Promise.reject(new OpenError('unreachable')))
    render(<DocContent file={makeFile({ name: 'a.txt' })} onDownload={() => undefined} />)
    expect(await screen.findByText("Couldn't reach where your files are kept. Check your connection and try again.")).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(h.state.calls).toBe(2))
  })

  it('a damaged file offers to download it anyway and does not offer a retry', async () => {
    h.state.fallback = () => Promise.reject(new OpenError('damaged'))
    render(<DocContent file={makeFile({ name: 'a.pdf' })} onDownload={() => undefined} />)
    expect(await screen.findByText(/failed its check: part of it was changed or damaged/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download anyway' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('lets go of the stream when the viewer closes', async () => {
    const forget = vi.fn()
    h.state.fallback = () => Promise.resolve({ url: '/stream/t/a.txt', forget })
    const { unmount } = render(<DocContent file={makeFile({ name: 'a.txt' })} onDownload={() => undefined} />)
    await waitFor(() => expect(h.state.calls).toBe(1))
    await Promise.resolve()
    unmount()
    await waitFor(() => expect(forget).toHaveBeenCalled())
  })
})
