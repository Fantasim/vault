// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AddEntry } from '@/features/upload/pre-add'
import { AbortedError } from './photo'
import { progressKey, useMakeSmaller } from './progress'
import { NOTE_FAILED, NOTE_NO_ENCODER, NOTE_NO_GAIN, applyChoice, deferChoice, mapPool, type RunDeps } from './run'

const file = (name: string, size: number) => new File([new Uint8Array(size)], name, { lastModified: 42 })
const entry = (name: string, size: number): AddEntry => ({ file: file(name, size), path: ['Summer'] })

function deps(over: Partial<RunDeps> = {}): RunDeps {
  return {
    shrinkPhoto: vi.fn(async (f: File) => ({
      kind: 'smaller' as const,
      file: file(f.name.replace(/\.\w+$/, '.jpg'), Math.round(f.size / 3)),
      w: 3840,
      h: 2880,
      origW: 4032,
      origH: 3024,
      taken: 1_700_000_000_000,
    })),
    shrinkVideo: vi.fn(async (f: File, _l, _s, onProgress) => {
      onProgress?.(0.5)
      return { kind: 'smaller' as const, file: file(f.name.replace(/\.\w+$/, '.mp4'), Math.round(f.size / 5)), w: 1920, h: 1080, dur: 348, taken: 1_700_000_001_000 }
    }),
    videoEncodingAvailable: vi.fn(async () => true),
    ...over,
  }
}
const choice = (over = {}) => ({ photo: 'high' as const, video: '1080' as const, remember: false, ...over })

beforeEach(() => useMakeSmaller.getState().clear())

describe('mapPool', () => {
  it('keeps order and never runs more than the limit at once', async () => {
    let live = 0
    let peak = 0
    const out = await mapPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
      live++
      peak = Math.max(peak, live)
      await new Promise((r) => setTimeout(r, 5))
      live--
      return n * 10
    })
    expect(out).toEqual([10, 20, 30, 40, 50, 60])
    expect(peak).toBe(2)
  })
  it('stops starting work once aborted', async () => {
    const ctl = new AbortController()
    const started: number[] = []
    await expect(
      mapPool(
        [1, 2, 3, 4],
        1,
        async (n) => {
          started.push(n)
          if (n === 2) ctl.abort()
        },
        ctl.signal,
      ),
    ).rejects.toBeInstanceOf(AbortedError)
    expect(started).toEqual([1, 2])
  })
})

describe('applyChoice', () => {
  it('swaps in the smaller copy and remembers the original', async () => {
    const e = entry('IMG_1.heic', 3000)
    const out = await applyChoice([e], choice(), new AbortController().signal, deps())
    expect(out).toHaveLength(1)
    const r = out[0] as AddEntry
    expect(r.file.name).toBe('IMG_1.jpg')
    expect(r.source).toBe(e.file)
    expect(r.smaller).toBe(true)
    expect([r.w, r.h]).toEqual([3840, 2880])
    expect(r.taken).toBe(1_700_000_000_000)
    expect(r.path).toEqual(['Summer'])
    expect(useMakeSmaller.getState().items[progressKey(e.file)]).toMatchObject({ stage: 'done', pct: 100, to: 1000, from: 3000 })
  })

  it('keeps the original, with a plain note, when there is no real gain', async () => {
    const e = entry('IMG_2.heic', 3000)
    const d = deps({ shrinkPhoto: vi.fn(async () => ({ kind: 'kept' as const, reason: 'no-gain' as const, origW: 4032, origH: 3024, taken: 5 })) })
    const out = await applyChoice([e], choice(), new AbortController().signal, d)
    expect(out[0]?.file).toBe(e.file)
    expect(out[0]?.source).toBeUndefined()
    expect(out[0]?.smaller).toBeUndefined()
    expect(out[0]).toMatchObject({ w: 4032, h: 3024, taken: 5 })
    expect(useMakeSmaller.getState().items[progressKey(e.file)]).toMatchObject({ stage: 'kept', note: NOTE_NO_GAIN })
  })

  it('keeps the original when a photo cannot be read', async () => {
    const e = entry('broken.jpg', 100)
    const d = deps({ shrinkPhoto: vi.fn(async () => ({ kind: 'kept' as const, reason: 'failed' as const })) })
    const out = await applyChoice([e], choice(), new AbortController().signal, d)
    expect(out[0]?.file).toBe(e.file)
    expect(useMakeSmaller.getState().items[progressKey(e.file)]?.note).toBe(NOTE_FAILED)
  })

  it('handles videos one at a time, with progress and the video facts', async () => {
    const e = entry('Boat trip.mov', 5000)
    const seen: number[] = []
    const unsub = useMakeSmaller.subscribe((s) => {
      const it = s.items[progressKey(e.file)]
      if (it?.stage === 'making') seen.push(it.pct)
    })
    const out = await applyChoice([e], choice(), new AbortController().signal, deps())
    unsub()
    expect(out[0]).toMatchObject({ smaller: true, dur: 348, w: 1920, h: 1080, taken: 1_700_000_001_000 })
    expect(out[0]?.file.name).toBe('Boat trip.mp4')
    expect(seen).toContain(50)
  })

  it('leaves videos alone, saying why, when the browser cannot encode', async () => {
    const e = entry('a.mov', 5000)
    const d = deps({ videoEncodingAvailable: vi.fn(async () => false) })
    const out = await applyChoice([e], choice(), new AbortController().signal, d)
    expect(out[0]?.file).toBe(e.file)
    expect(d.shrinkVideo).not.toHaveBeenCalled()
    expect(useMakeSmaller.getState().items[progressKey(e.file)]?.note).toBe(NOTE_NO_ENCODER)
  })

  it('does nothing for a level of "original"', async () => {
    const photo = entry('a.jpg', 100)
    const video = entry('b.mov', 100)
    const d = deps()
    const out = await applyChoice([photo, video], choice({ photo: 'original', video: 'original' }), new AbortController().signal, d)
    expect(out).toEqual([photo, video])
    expect(d.shrinkPhoto).not.toHaveBeenCalled()
    expect(d.shrinkVideo).not.toHaveBeenCalled()
    expect(useMakeSmaller.getState().items).toEqual({})
  })

  it('passes other files through untouched and keeps the order', async () => {
    const a = entry('a.jpg', 300)
    const pdf = entry('doc.pdf', 50)
    const png = entry('shot.png', 50)
    const b = entry('b.heic', 300)
    const out = await applyChoice([a, pdf, png, b], choice(), new AbortController().signal, deps())
    expect(out.map((e) => e.file.name)).toEqual(['a.jpg', 'doc.pdf', 'shot.png', 'b.jpg'])
    expect(out[1]).toBe(pdf)
    expect(out[2]).toBe(png)
  })

  it('does not touch entries that already carry a smaller copy', async () => {
    const e: AddEntry = { ...entry('a.jpg', 300), smaller: true, source: file('x.heic', 900) }
    const d = deps()
    const out = await applyChoice([e], choice(), new AbortController().signal, d)
    expect(out[0]).toBe(e)
    expect(d.shrinkPhoto).not.toHaveBeenCalled()
  })

  it('lists everything as waiting first, then fills in', async () => {
    const a = entry('a.jpg', 300)
    const b = entry('b.jpg', 300)
    let waitingAtFirstCall = 0
    const d = deps({
      shrinkPhoto: vi.fn(async () => {
        waitingAtFirstCall ||= Object.values(useMakeSmaller.getState().items).length
        return { kind: 'kept' as const, reason: 'no-gain' as const }
      }),
    })
    await applyChoice([a, b], choice(), new AbortController().signal, d)
    expect(waitingAtFirstCall).toBe(2)
  })

  it('stops with an AbortedError when the member stops it', async () => {
    const ctl = new AbortController()
    const d = deps({
      shrinkPhoto: vi.fn(async () => {
        ctl.abort()
        throw new AbortedError()
      }),
    })
    await expect(applyChoice([entry('a.jpg', 300), entry('b.jpg', 300)], choice(), ctl.signal, d)).rejects.toBeInstanceOf(AbortedError)
  })
})

describe('deferChoice', () => {
  it('hands the work over as a prepare step per photo and video; other files and "original" go as they are', async () => {
    const d = deps()
    const [photo, video, pdf] = [entry('a.jpg', 3000), entry('b.mov', 5000), entry('c.pdf', 100)]
    const out = deferChoice([photo, video, pdf], choice(), d)
    expect(out.map((e) => e.prepareKind)).toEqual(['photo', 'video', undefined])
    expect(d.shrinkPhoto).not.toHaveBeenCalled() // nothing runs until the panel asks
    const progress: number[] = []
    const v = await out[1]!.prepare!(new AbortController().signal, (f) => progress.push(f))
    expect(v).toMatchObject({ smaller: true, source: video.file, dur: 348 })
    expect(v.file.name).toBe('b.mp4')
    expect(progress).toEqual([0.5])
    const p = await out[0]!.prepare!(new AbortController().signal, () => undefined)
    expect(p).toMatchObject({ smaller: true, source: photo.file, w: 3840 })
    expect(deferChoice([photo, video], choice({ photo: 'original', video: 'original' }), d).every((e) => !e.prepare)).toBe(true)
  })

  it('keeps the original video when this browser cannot encode, or there is no gain', async () => {
    const e = entry('b.mov', 5000)
    const noEnc = deferChoice([e], choice(), deps({ videoEncodingAvailable: vi.fn(async () => false) }))[0]!
    expect(await noEnc.prepare!(new AbortController().signal, () => undefined)).toBe(e)
    const noGain = deferChoice([e], choice(), deps({ shrinkVideo: vi.fn(async () => ({ kind: 'kept' as const, reason: 'no-gain' as const })) }))[0]!
    expect((await noGain.prepare!(new AbortController().signal, () => undefined)).file).toBe(e.file)
  })
})
