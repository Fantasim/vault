import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePrefs } from '@/lib/state'
import type { AddEntry } from '@/features/upload/pre-add'

const MB = 1e6
const state = { encoding: true as boolean, applyChoice: vi.fn() }

vi.mock('./usePreviews', () => ({
  usePhotoTotals: () => ({ high: 41 * MB, medium: 27 * MB, small: 17 * MB }),
  usePhotoRows: () => ({ 0: { after: 1.6 * MB, noGain: false }, 1: { after: 2.3 * MB, noGain: true } }),
  usePhotoPreview: () => ({
    state: 'ready',
    value: { beforeUrl: 'blob:b', afterUrl: 'blob:a', origW: 4032, origH: 3024, w: 3840, h: 2880, afterBytes: 1.6 * MB, urls: [] },
  }),
  useVideoPreview: () => ({
    state: 'ready',
    value: { probe: { duration: 348, w: 3840, h: 2160 }, beforeUrl: 'blob:vb', afterUrl: 'blob:va', bytes: 380 * MB, duration: 'about 3 minutes' },
  }),
}))
vi.mock('./video', () => ({
  videoEncodingAvailable: async () => state.encoding,
  shrinkVideo: vi.fn(),
  cleanupScratch: vi.fn(),
}))
vi.mock('./compare', () => ({
  PhotoCompare: ({ labelBefore, labelAfter }: { labelBefore: string; labelAfter: string }) => (
    <div data-testid="photo-compare">
      {labelBefore} | {labelAfter}
    </div>
  ),
  VideoCompare: () => <div data-testid="video-compare" />,
}))
vi.mock('./run', async (orig) => {
  const real = await orig<typeof import('./run')>()
  return { ...real, applyChoice: (...a: unknown[]) => state.applyChoice(...a) }
})

import { CompressDialog } from './CompressDialog'

const file = (name: string) => new File([new Uint8Array(8)], name, { lastModified: 1 })
// File.size is the byte length; give the fake files the sizes of the mockup.
function sized(name: string, size: number): File {
  const f = file(name)
  Object.defineProperty(f, 'size', { value: size })
  return f
}
const photos = (n: number): AddEntry[] => Array.from({ length: n }, (_, i) => ({ file: sized(`IMG_${i}.jpg`, 4 * MB), path: [] }))
const videos: AddEntry[] = [
  { file: sized('Boat trip.mov', 2100 * MB), path: [] },
  { file: sized('Kids pool.mov', 400 * MB), path: [] },
]

beforeEach(() => {
  state.encoding = true
  state.applyChoice = vi.fn(async (entries: AddEntry[]) => entries.map((e) => ({ ...e, smaller: true })))
  localStorage.clear()
  usePrefs.setState({ smaller: 'ask' })
})
afterEach(cleanup)

describe('CompressDialog: the question', () => {
  it('summarises the batch and recommends High', async () => {
    render(<CompressDialog entries={[...photos(24), ...videos]} onResult={() => undefined} target="Summer 2026" />)
    expect(await screen.findByRole('heading', { name: 'Make smaller?' })).toBeTruthy()
    expect(screen.getByText('24 photos · 2 videos · going to Summer 2026')).toBeTruthy()
    const high = screen.getByRole('radio', { name: /High.*Recommended/ })
    expect(high.getAttribute('aria-checked')).toBe('true')
    // the size of the whole batch at each level
    for (const size of ['96 MB', '41 MB', '27 MB', '17 MB']) expect(screen.getAllByText(size).length).toBeGreaterThan(0)
  })

  it('keeps the explanations behind an (i) button instead of in the view', async () => {
    const user = userEvent.setup()
    render(<CompressDialog entries={photos(2)} onResult={() => undefined} />)
    await screen.findByRole('radio', { name: /High/ })
    expect(screen.queryByText(/Smaller photos keep their date/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'About smaller photos' }))
    expect(await screen.findByText(/Smaller photos keep their date\. Location and camera details are removed\./)).toBeTruthy()
    expect(screen.getByText(/Your originals stay on this device; only the smaller copies are added\./)).toBeTruthy()
  })

  it('shows before and after for the selected photo, and the no-gain note', async () => {
    render(<CompressDialog entries={photos(3)} onResult={() => undefined} />)
    expect(await screen.findByTestId('photo-compare')).toBeTruthy()
    expect(screen.getByTestId('photo-compare').textContent).toBe('Original · 4 MB | High · 1.6 MB')
    const strip = screen.getByRole('list', { name: 'Photos' })
    expect(strip.textContent).toContain('No real gain, keeping the original')
  })

  it('a photo that would not get smaller shows both sizes instead of the comparison', async () => {
    const user = userEvent.setup()
    render(<CompressDialog entries={photos(3)} onResult={() => undefined} />)
    const strip = await screen.findByRole('list', { name: 'Photos' })
    await user.click(strip.querySelectorAll('button')[1]!)
    expect(screen.queryByTestId('photo-compare')).toBeNull()
    expect(screen.getByText('Smaller copy')).toBeTruthy()
    expect(screen.getAllByText('No real gain, keeping the original').length).toBeGreaterThan(0)
  })

  it('says that an iPhone photo becomes a JPEG', async () => {
    const entries = [{ file: sized('IMG_4822.heic', 3 * MB), path: [] }]
    render(<CompressDialog entries={entries} onResult={() => undefined} />)
    expect(await screen.findByText('iPhone photos become JPEG when made smaller')).toBeTruthy()
  })

  it('moves between the files with the arrow keys', async () => {
    const user = userEvent.setup()
    render(<CompressDialog entries={photos(3)} onResult={() => undefined} />)
    const strip = await screen.findByRole('list', { name: 'Photos' })
    const buttons = () => Array.from(strip.querySelectorAll('button'))
    expect(buttons()[0]?.getAttribute('aria-pressed')).toBe('true')
    buttons()[0]?.focus()
    await user.keyboard('{ArrowRight}')
    expect(buttons()[1]?.getAttribute('aria-pressed')).toBe('true')
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(buttons()[2]?.getAttribute('aria-pressed')).toBe('true')
    await user.keyboard('{ArrowLeft}')
    expect(buttons()[1]?.getAttribute('aria-pressed')).toBe('true')
  })

  it('hands over the chosen level when making smaller', async () => {
    const entries = photos(2)
    const onResult = vi.fn()
    const user = userEvent.setup()
    render(<CompressDialog entries={entries} onResult={onResult} />)
    await user.click(await screen.findByRole('radio', { name: /Medium/ }))
    await user.click(screen.getByRole('button', { name: 'Make smaller' }))
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1))
    expect(state.applyChoice).toHaveBeenCalledWith(entries, { photo: 'medium', video: '1080', remember: false }, expect.any(AbortSignal))
    expect(onResult.mock.calls[0]?.[0]).toEqual(entries.map((e) => ({ ...e, smaller: true })))
  })

  it('keeps the originals untouched', async () => {
    const entries = photos(2)
    const onResult = vi.fn()
    const user = userEvent.setup()
    render(<CompressDialog entries={entries} onResult={onResult} />)
    await user.click(await screen.findByRole('button', { name: 'Keep originals' }))
    expect(onResult).toHaveBeenCalledWith(entries)
    expect(state.applyChoice).not.toHaveBeenCalled()
    expect(usePrefs.getState().smaller).toBe('ask')
  })

  it('remembers "keep originals" when asked to', async () => {
    const user = userEvent.setup()
    render(<CompressDialog entries={photos(1)} onResult={() => undefined} />)
    await user.click(await screen.findByRole('checkbox', { name: /Remember my choice/ }))
    await user.click(screen.getByRole('button', { name: 'Keep originals' }))
    expect(usePrefs.getState().smaller).toBe('keep')
    expect(localStorage.getItem('vault.smallerPref')).toBe('keep')
  })

  it('remembers "always make smaller" when asked to', async () => {
    const user = userEvent.setup()
    render(<CompressDialog entries={photos(1)} onResult={() => undefined} />)
    await user.click(await screen.findByRole('checkbox', { name: /Remember my choice/ }))
    await user.click(screen.getByRole('button', { name: 'Make smaller' }))
    await waitFor(() => expect(usePrefs.getState().smaller).toBe('smaller'))
  })

  it('cancels the whole batch when the member closes the question', async () => {
    const onResult = vi.fn()
    const user = userEvent.setup()
    render(<CompressDialog entries={photos(1)} onResult={onResult} />)
    await screen.findByRole('heading', { name: 'Make smaller?' })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(null))
    expect(state.applyChoice).not.toHaveBeenCalled()
  })

  it('states the saving for the whole batch', async () => {
    render(<CompressDialog entries={photos(24)} onResult={() => undefined} />)
    await screen.findByRole('radio', { name: /Original/ })
    // 96 MB of photos at High = 41 MB
    expect(screen.getByText(/Saves about 55 MB/)).toBeTruthy()
  })
})

describe('CompressDialog: videos', () => {
  it('has a Videos tab with the sample comparison and sizes per level', async () => {
    const user = userEvent.setup()
    render(<CompressDialog entries={[...photos(2), ...videos]} onResult={() => undefined} />)
    await user.click(await screen.findByRole('radio', { name: /Videos 2/ }))
    expect(await screen.findByTestId('video-compare')).toBeTruthy()
    expect(screen.getByText('Boat trip.mov')).toBeTruthy()
    expect(screen.getByText(/5:48 · 3840×2160 · 2\.1 GB/)).toBeTruthy()
    expect(screen.getByRole('radio', { name: /1080p.*Recommended/ }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(/≈ 380 MB/)).toBeTruthy() // 1080p, from the sample
    // the sample range and the time it takes are details, on hover
    await user.hover(screen.getByText('5-second sample from the middle'))
    expect(await screen.findByText(/Sample 2:51 – 2:56 · About 3 minutes on this device/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'About smaller videos' }))
    expect(await screen.findByText(/Sound and date are kept/)).toBeTruthy()
  })

  it('says plainly when this browser cannot make videos smaller', async () => {
    state.encoding = false
    const user = userEvent.setup()
    render(<CompressDialog entries={[...photos(1), ...videos]} onResult={() => undefined} />)
    await user.click(await screen.findByRole('radio', { name: /Videos 2/ }))
    expect(await screen.findByText(/This browser can't make videos smaller\. They will be added as they are\. Photos still can be\./)).toBeTruthy()
    expect(screen.queryByTestId('video-compare')).toBeNull()
  })
})

describe('CompressDialog: working', () => {
  it('shows progress and lets the member keep the originals instead', async () => {
    const entries = photos(2)
    const onResult = vi.fn()
    let rejectRun!: (e: Error) => void
    state.applyChoice = vi.fn(
      (_e: AddEntry[], _c: unknown, signal: AbortSignal) =>
        new Promise((_res, rej) => {
          rejectRun = rej
          signal.addEventListener('abort', () => rej(new Error('stopped')))
        }),
    )
    const user = userEvent.setup()
    render(<CompressDialog entries={entries} onResult={onResult} />)
    await user.click(await screen.findByRole('button', { name: 'Make smaller' }))
    expect(await screen.findByRole('heading', { name: 'Making smaller' })).toBeTruthy()
    expect(screen.getByText(/0 of 2 done\. Nothing leaves this device yet\./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Keep originals instead' }))
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(entries))
    void rejectRun
  })

  it('goes straight to work in auto mode (the "always make smaller" setting)', async () => {
    const entries = photos(1)
    const onResult = vi.fn()
    render(<CompressDialog entries={entries} auto onResult={onResult} />)
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1))
    expect(state.applyChoice).toHaveBeenCalledWith(entries, { photo: 'high', video: '1080', remember: false }, expect.any(AbortSignal))
    expect(screen.queryByRole('heading', { name: 'Make smaller?' })).toBeNull()
  })

  it('falls back to the originals when something unexpected goes wrong', async () => {
    const entries = photos(1)
    const onResult = vi.fn()
    state.applyChoice = vi.fn(async () => {
      throw new Error('boom')
    })
    render(<CompressDialog entries={entries} auto onResult={onResult} />)
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(entries))
  })
})
