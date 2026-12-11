// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AbortedError } from './photo'

// A stand-in for Mediabunny: records how it was called and writes a result of a size the test chooses.
const state = {
  initOptions: undefined as Record<string, unknown> | undefined,
  outBytes: 400,
  valid: true,
  encodable: true,
  track: true as boolean,
  executeError: undefined as Error | undefined,
  onExecute: undefined as (() => void) | undefined,
  cancelled: false,
  disposed: 0,
}

vi.mock('mediabunny', () => {
  class Input {
    async getPrimaryVideoTrack() {
      return state.track ? { getDisplayWidth: async () => 3840, getDisplayHeight: async () => 2160 } : null
    }
    async computeDuration() {
      return 348
    }
    async getMetadataTags() {
      return { date: new Date('2026-07-15T10:00:00Z') }
    }
    dispose() {
      state.disposed++
    }
  }
  class BufferTarget {
    buffer: ArrayBuffer | null = null
  }
  class Output {
    constructor(public o: { target: InstanceType<typeof BufferTarget> }) {}
    get target() {
      return this.o.target
    }
  }
  class Quality {
    constructor(public o: unknown) {}
  }
  const Conversion = {
    async init(options: { output: InstanceType<typeof Output> } & Record<string, unknown>) {
      state.initOptions = options
      const conv = {
        isValid: state.valid,
        onProgress: undefined as undefined | ((p: number) => void),
        async execute() {
          state.onExecute?.()
          if (state.executeError) throw state.executeError
          conv.onProgress?.(0.5)
          conv.onProgress?.(1)
          options.output.target.buffer = new ArrayBuffer(state.outBytes)
        },
        async cancel() {
          state.cancelled = true
        },
      }
      return conv
    },
  }
  return {
    ALL_FORMATS: [],
    BlobSource: class {},
    Input,
    Output,
    BufferTarget,
    StreamTarget: class {},
    Mp4OutputFormat: class {},
    Quality,
    Conversion,
    canEncodeVideo: async () => state.encodable,
  }
})

import { convertVideo, makeSample, probeVideo, shrinkVideo, videoEncodingAvailable } from './video'

const file = (name: string, size: number) => new File([new Uint8Array(size)], name, { lastModified: 1_700_000_000_000 })

beforeEach(() => {
  Object.assign(state, {
    initOptions: undefined,
    outBytes: 400,
    valid: true,
    encodable: true,
    track: true,
    executeError: undefined,
    onExecute: undefined,
    cancelled: false,
    disposed: 0,
  })
})

describe('probeVideo', () => {
  it('reads length, size as shown and the date', async () => {
    expect(await probeVideo(file('Boat trip.mov', 10))).toEqual({ duration: 348, w: 3840, h: 2160, taken: new Date('2026-07-15T10:00:00Z').getTime() })
    expect(state.disposed).toBe(1)
  })
  it('says null for something that has no video', async () => {
    state.track = false
    expect(await probeVideo(file('song.m4a', 10))).toBeNull()
  })
})

describe('videoEncodingAvailable', () => {
  it('is false without WebCodecs', async () => {
    vi.resetModules()
    vi.stubGlobal('VideoEncoder', undefined)
    const m = await import('./video')
    expect(await m.videoEncodingAvailable()).toBe(false)
    vi.unstubAllGlobals()
  })
  it('asks Mediabunny when WebCodecs exists', async () => {
    vi.resetModules()
    vi.stubGlobal('VideoEncoder', class {})
    state.encodable = true
    const m = await import('./video')
    expect(await m.videoEncodingAvailable()).toBe(true)
    vi.unstubAllGlobals()
  })
  it('is cached for the page', async () => {
    const a = videoEncodingAvailable()
    expect(videoEncodingAvailable()).toBe(a)
    await a
  })
})

describe('convertVideo', () => {
  const probe = { duration: 348, w: 3840, h: 2160 }

  it('re-encodes to 1080p at the level\'s bitrate', async () => {
    const r = await convertVideo(file('a.mov', 1000), { level: '1080', probe, name: 'a.mp4' })
    expect(r.file.name).toBe('a.mp4')
    expect(r.file.type).toBe('video/mp4')
    expect(r.file.size).toBe(400)
    expect(state.initOptions?.video).toMatchObject({ width: 1920, height: 1080, fit: 'fill' })
    expect((state.initOptions?.video as { quality: { o: { bitrate: number } } }).quality.o.bitrate).toBe(8_000_000)
    expect(state.disposed).toBe(1)
  })
  it('uses 720p for the smallest level', async () => {
    await convertVideo(file('a.mov', 1000), { level: '720', probe, name: 'a.mp4' })
    expect(state.initOptions?.video).toMatchObject({ width: 1280, height: 720 })
  })
  it('only repackages and trims for a copy (the original sample)', async () => {
    await convertVideo(file('a.mov', 1000), { level: 'copy', probe, name: 's.mp4', trim: { start: 171.5, end: 176.5 } })
    expect(state.initOptions?.video).toBeUndefined()
    expect(state.initOptions?.trim).toEqual({ start: 171.5, end: 176.5 })
  })
  it('reports progress from 0 to 1', async () => {
    const seen: number[] = []
    await convertVideo(file('a.mov', 1000), { level: '1080', probe, name: 'a.mp4', onProgress: (f) => seen.push(f) })
    expect(seen).toEqual([0.5, 1])
  })
  it('says so when the conversion is not possible', async () => {
    state.valid = false
    await expect(convertVideo(file('a.mov', 1000), { level: '1080', probe, name: 'a.mp4' })).rejects.toThrow(/cannot be made smaller/)
    expect(state.disposed).toBe(1)
  })
  it('stops when told to and cancels Mediabunny', async () => {
    const ctl = new AbortController()
    state.onExecute = () => {
      ctl.abort()
      state.executeError = Object.assign(new Error('canceled'), { name: 'ConversionCanceledError' })
    }
    await expect(convertVideo(file('a.mov', 1000), { level: '1080', probe, name: 'a.mp4', signal: ctl.signal })).rejects.toBeInstanceOf(AbortedError)
    expect(state.cancelled).toBe(true)
    expect(state.disposed).toBe(1)
  })
  it('does not start when already stopped', async () => {
    const ctl = new AbortController()
    ctl.abort()
    await expect(convertVideo(file('a.mov', 1000), { level: '1080', probe, name: 'a.mp4', signal: ctl.signal })).rejects.toBeInstanceOf(AbortedError)
    expect(state.initOptions).toBeUndefined()
  })
})

describe('shrinkVideo', () => {
  it('returns a smaller MP4 with the video facts', async () => {
    state.outBytes = 300
    const r = await shrinkVideo(file('Boat trip.mov', 1000), '1080')
    expect(r).toMatchObject({ kind: 'smaller', w: 1920, h: 1080, dur: 348 })
    if (r.kind === 'smaller') expect(r.file.name).toBe('Boat trip.mp4')
  })
  it('keeps the original when there is no real gain', async () => {
    state.outBytes = 900
    expect(await shrinkVideo(file('a.mov', 1000), '1080')).toMatchObject({ kind: 'kept', reason: 'no-gain', dur: 348 })
  })
  it('keeps the original when it is not a video', async () => {
    state.track = false
    expect(await shrinkVideo(file('a.mov', 1000), '1080')).toEqual({ kind: 'kept', reason: 'unsupported' })
  })
  it('keeps the original when the conversion fails', async () => {
    state.executeError = new Error('encoder died')
    expect(await shrinkVideo(file('a.mov', 1000), '1080')).toMatchObject({ kind: 'kept', reason: 'failed' })
  })
  it('lets a stop through', async () => {
    const ctl = new AbortController()
    state.onExecute = () => {
      ctl.abort()
      state.executeError = Object.assign(new Error('x'), { name: 'ConversionCanceledError' })
    }
    await expect(shrinkVideo(file('a.mov', 1000), '1080', ctl.signal)).rejects.toBeInstanceOf(AbortedError)
  })
})

describe('makeSample', () => {
  it('takes five seconds from the middle', async () => {
    state.outBytes = 123
    const s = await makeSample(file('a.mov', 1000), { duration: 348, w: 3840, h: 2160 }, '1080')
    expect(state.initOptions?.trim).toEqual({ start: 171.5, end: 176.5 })
    expect(s.bytes).toBe(123)
    expect(s.seconds).toBe(5)
  })
  it('repackages without re-encoding for the original', async () => {
    await makeSample(file('a.mov', 1000), { duration: 348, w: 3840, h: 2160 }, 'original')
    expect(state.initOptions?.video).toBeUndefined()
  })
  it('uses the whole video when it is shorter than the sample', async () => {
    const s = await makeSample(file('a.mov', 1000), { duration: 3, w: 1280, h: 720 }, '720')
    expect(state.initOptions?.trim).toEqual({ start: 0, end: 3 })
    expect(s.seconds).toBe(3)
  })
})

describe('cleanupScratch', () => {
  // A fake private disk (OPFS) and Web Locks: what another live tab holds, and what this tab made, must stay.
  function fakeDisk(files: Record<string, number>) {
    const removed: string[] = []
    const dir = {
      async *entries() {
        for (const [name, at] of Object.entries(files)) yield [name, { kind: 'file', getFile: async () => ({ lastModified: at }) }]
      },
      removeEntry: async (n: string) => void removed.push(n),
    }
    return { dir, removed }
  }
  const realStorage = Object.getOwnPropertyDescriptor(navigator, 'storage')
  const realLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
  afterEach(() => {
    if (realStorage) Object.defineProperty(navigator, 'storage', realStorage)
    else delete (navigator as { storage?: unknown }).storage
    if (realLocks) Object.defineProperty(navigator, 'locks', realLocks)
    else delete (navigator as { locks?: unknown }).locks
  })

  it('keeps the files another tab still holds, removes the ones left behind, once per page', async () => {
    const { __resetScratchForTests, cleanupScratch } = await import('./video')
    __resetScratchForTests()
    const { dir, removed } = fakeDisk({ 'vault-smaller-old.mp4': 0, 'vault-smaller-live.mp4': 0, 'notes.txt': 0 })
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => dir } })
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { query: async () => ({ held: [{ name: 'vault-scratch:vault-smaller-live.mp4' }], pending: [] }), request: () => new Promise(() => undefined) },
    })
    await cleanupScratch()
    expect(removed).toEqual(['vault-smaller-old.mp4'])
    await cleanupScratch()
    expect(removed).toEqual(['vault-smaller-old.mp4'])
  })

  it('without Web Locks, only removes files a week old', async () => {
    const { __resetScratchForTests, cleanupScratch } = await import('./video')
    __resetScratchForTests()
    const { dir, removed } = fakeDisk({ 'vault-smaller-week.mp4': Date.now() - 8 * 86_400_000, 'vault-smaller-new.mp4': Date.now() - 3600_000 })
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => dir } })
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    await cleanupScratch()
    expect(removed).toEqual(['vault-smaller-week.mp4'])
  })
})
