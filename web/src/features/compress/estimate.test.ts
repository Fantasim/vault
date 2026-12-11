// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { estimatePhotoTotals, pickSamples } from './estimate'
import { progressKey, useMakeSmaller } from './progress'

const MB = 1e6
function sized(name: string, size: number): File {
  const f = new File([new Uint8Array(1)], name)
  Object.defineProperty(f, 'size', { value: size })
  return f
}
const bitmap = () => ({ width: 10, height: 10, close: vi.fn() }) as unknown as ImageBitmap

describe('pickSamples', () => {
  it('takes first, middle and last of a long batch', () => {
    expect(pickSamples([1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([1, 5, 9])
    expect(pickSamples([1, 2, 3, 4])).toEqual([1, 3, 4])
  })
  it('takes all of a short batch', () => {
    expect(pickSamples([1, 2])).toEqual([1, 2])
    expect(pickSamples([])).toEqual([])
  })
})

describe('estimatePhotoTotals', () => {
  it('extrapolates each level from the samples', async () => {
    const photos = Array.from({ length: 24 }, (_, i) => sized(`IMG_${i}.jpg`, 4 * MB))
    const ratio = { high: 0.4, medium: 0.3, small: 0.2 } as const
    const measure = vi.fn(async (_b: ImageBitmap, original: number, level: 'high' | 'medium' | 'small') => Math.round(original * ratio[level]))
    const r = await estimatePhotoTotals(photos, undefined, { decode: async () => bitmap(), measure })
    // each sample is rounded to whole bytes first, so allow a few bytes of drift
    expect(Math.abs(r.high - 96 * MB * 0.4)).toBeLessThan(64)
    expect(Math.abs(r.medium - 96 * MB * 0.3)).toBeLessThan(64)
    expect(Math.abs(r.small - 96 * MB * 0.2)).toBeLessThan(64)
    expect(measure).toHaveBeenCalledTimes(9) // 3 samples × 3 levels
  })

  it('counts a photo that cannot be read as unchanged', async () => {
    const photos = [sized('a.jpg', 10 * MB), sized('b.jpg', 10 * MB)]
    let n = 0
    const r = await estimatePhotoTotals(photos, undefined, {
      decode: async () => {
        if (n++ === 0) throw new Error('corrupt')
        return bitmap()
      },
      measure: async (_b, original) => original / 2,
    })
    // one sample unchanged (10 MB), one halved (5 MB): 15 of 20 MB
    expect(r.high).toBe(15 * MB)
  })

  it('returns the originals when nothing could be measured', async () => {
    const r = await estimatePhotoTotals([], undefined, { decode: async () => bitmap(), measure: async () => 0 })
    expect(r).toEqual({ high: 0, medium: 0, small: 0 })
  })

  it('stops when told to', async () => {
    const ctl = new AbortController()
    ctl.abort()
    await expect(
      estimatePhotoTotals([sized('a.jpg', 1)], ctl.signal, { decode: async () => bitmap(), measure: async () => 1 }),
    ).rejects.toThrow()
  })
})

describe('progress store', () => {
  it('keys a picked file by name, size and modified time', () => {
    const a = progressKey({ name: 'a.jpg', size: 1, lastModified: 2 })
    expect(a).toBe(progressKey({ name: 'a.jpg', size: 1, lastModified: 2 }))
    expect(a).not.toBe(progressKey({ name: 'a.jpg', size: 1, lastModified: 3 }))
  })
  it('creates and updates rows, and clears them', () => {
    const { set, clear } = useMakeSmaller.getState()
    set('k', { name: 'a.jpg', from: 100, stage: 'making', pct: 10 })
    set('k', { pct: 60 })
    expect(useMakeSmaller.getState().items.k).toEqual({ name: 'a.jpg', from: 100, stage: 'making', pct: 60 })
    set('k', { stage: 'done', to: 40 })
    expect(useMakeSmaller.getState().items.k).toMatchObject({ stage: 'done', to: 40, name: 'a.jpg' })
    clear()
    expect(useMakeSmaller.getState().items).toEqual({})
  })
})
