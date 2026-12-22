// Videos: re-encode to MP4 at 1080p or 720p with Mediabunny (the browser's own hardware video encoder through
// WebCodecs). Mediabunny is imported only when a video is actually looked at. Long videos are written to the browser's
// private file space (OPFS) instead of memory where that is possible.
import {
  SAMPLE_SECONDS,
  VIDEO_LEVELS,
  fitVideo,
  sampleStart,
  smallerVideoName,
  worthKeeping,
  type VideoLevel,
} from './levels'
import { AbortedError, throwIfAborted } from './photo'

type Mediabunny = typeof import('mediabunny')

export interface VideoProbe {
  duration: number // seconds
  w: number // as shown (rotation applied)
  h: number
  taken?: number // ms, from the file's own date tag
}

const CODECS = ['avc', 'vp9', 'av1', 'hevc'] as const

/** Can this browser encode video at all? False in browsers without WebCodecs (and some phones). Cached for the page. */
let encodingAvailable: Promise<boolean> | undefined
export function videoEncodingAvailable(): Promise<boolean> {
  encodingAvailable ??= (async () => {
    if (typeof VideoEncoder === 'undefined') return false
    try {
      const mb: Mediabunny = await import('mediabunny')
      for (const codec of CODECS) if (await mb.canEncodeVideo(codec, { width: 1280, height: 720 })) return true
      return false
    } catch {
      return false
    }
  })()
  return encodingAvailable
}

/** Length, size and date of a video, or null when it cannot be read as a video. */
export async function probeVideo(file: File): Promise<VideoProbe | null> {
  const mb: Mediabunny = await import('mediabunny')
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(file) })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) return null
    const [duration, w, h] = await Promise.all([input.computeDuration(), track.getDisplayWidth(), track.getDisplayHeight()])
    let taken: number | undefined
    try {
      const tags = await input.getMetadataTags()
      const t = tags.date?.getTime()
      taken = t !== undefined && Number.isFinite(t) && t > 0 ? t : undefined
    } catch {
      taken = undefined
    }
    return { duration, w, h, taken }
  } catch {
    return null
  } finally {
    input.dispose()
  }
}

const SCRATCH_PREFIX = 'vault-smaller-'

export interface Scratch {
  handle: FileSystemFileHandle
  /** Deletes the file (it is also cleaned up by a later page when this tab is closed first) */
  remove(): Promise<void>
}

/** A new file in the browser's private space for a long video, or null where there is none. */
export async function newScratch(): Promise<Scratch | null> {
  const dir = await scratchDir()
  if (!dir) return null
  try {
    const name = `${SCRATCH_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.mp4`
    holdScratch(name)
    const handle = await dir.getFileHandle(name, { create: true })
    return { handle, remove: () => dir.removeEntry(name).catch(() => undefined) }
  } catch {
    return null
  }
}

async function scratchDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await navigator.storage?.getDirectory?.()) ?? null
  } catch {
    return null
  }
}

// A smaller video written to disk is read again while it is sent, long after the conversion: it must not be removed
// while any tab may still read it. Each tab holds a Web Lock per scratch file it made, for as long as the tab lives (the
// browser lets go of it when the tab closes), and the clean-up leaves every file whose lock is held.
const LOCK_PREFIX = 'vault-scratch:'
const mine = new Set<string>()
/** Without Web Locks, only files older than this are taken as left behind. */
const UNLOCKED_STALE_MS = 7 * 24 * 60 * 60 * 1000

function holdScratch(name: string): void {
  mine.add(name)
  // The callback never settles: the lock stays held until the tab goes away.
  void navigator.locks?.request(LOCK_PREFIX + name, () => new Promise<void>(() => undefined)).catch(() => undefined)
}

async function heldScratch(): Promise<Set<string> | null> {
  if (!navigator.locks?.query) return null
  try {
    const q = await navigator.locks.query()
    return new Set([...(q.held ?? []), ...(q.pending ?? [])].map((l) => l.name ?? '').filter((n) => n.startsWith(LOCK_PREFIX)).map((n) => n.slice(LOCK_PREFIX.length)))
  } catch {
    return null
  }
}

let cleaned: Promise<void> | null = null

/** Removes, once per page, the scratch files left by tabs that are gone (a closed tab cannot clean up after itself). */
export function cleanupScratch(): Promise<void> {
  cleaned ??= (async () => {
    const dir = await scratchDir()
    if (!dir) return
    try {
      const held = await heldScratch()
      const gone: string[] = []
      for await (const [name, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (!name.startsWith(SCRATCH_PREFIX) || mine.has(name)) continue
        if (held) {
          if (!held.has(name)) gone.push(name)
        } else if (handle.kind === 'file') {
          const f = await (handle as FileSystemFileHandle).getFile().catch(() => null)
          if (f && Date.now() - f.lastModified > UNLOCKED_STALE_MS) gone.push(name)
        }
      }
      await Promise.all(gone.map((n) => dir.removeEntry(n).catch(() => undefined)))
    } catch {
      // nothing to clean
    }
  })()
  return cleaned
}

/** Tests: run the clean-up again and forget this tab's files. */
export function __resetScratchForTests(): void {
  cleaned = null
  mine.clear()
}

export interface ConvertOptions {
  level: Exclude<VideoLevel, 'original'> | 'copy'
  probe: VideoProbe
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
  trim?: { start: number; end: number }
  /** Write to OPFS when available (for long videos); otherwise in memory */
  preferDisk?: boolean
  name: string
}

export interface Converted {
  file: File
  /** Wall-clock seconds the work took (for time estimates) */
  wallSeconds: number
}

/** Re-encodes (or, for level 'copy', only trims and repackages) one video to an MP4 File. */
export async function convertVideo(src: File, o: ConvertOptions): Promise<Converted> {
  throwIfAborted(o.signal)
  const mb: Mediabunny = await import('mediabunny')
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(src) })

  let disk = o.preferDisk ? await newScratch() : null
  let target: InstanceType<Mediabunny['BufferTarget']> | InstanceType<Mediabunny['StreamTarget']>
  if (disk) {
    try {
      const writable = await disk.handle.createWritable()
      target = new mb.StreamTarget(writable as unknown as WritableStream<import('mediabunny').StreamTargetChunk>, { chunked: true })
    } catch {
      target = new mb.BufferTarget()
      disk = null
    }
  } else target = new mb.BufferTarget()
  const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target })

  const started = performance.now()
  let conversion: Awaited<ReturnType<Mediabunny['Conversion']['init']>> | undefined
  const onAbort = () => void conversion?.cancel()
  o.signal?.addEventListener('abort', onAbort)
  try {
    const video =
      o.level === 'copy'
        ? undefined
        : (() => {
            const spec = VIDEO_LEVELS[o.level]
            const { w, h } = fitVideo(o.probe.w, o.probe.h, spec.shortSide)
            return { width: w, height: h, fit: 'fill' as const, quality: new mb.Quality({ bitrate: spec.bitrate }) }
          })()
    conversion = await mb.Conversion.init({ input, output, video, trim: o.trim })
    if (!conversion.isValid) throw new Error('This video cannot be made smaller here')
    if (o.onProgress) conversion.onProgress = (p) => o.onProgress?.(Math.min(1, Math.max(0, p)))
    throwIfAborted(o.signal)
    await conversion.execute()
    let file: File
    if (disk) {
      file = await disk.handle.getFile()
      file = new File([file], o.name, { type: 'video/mp4', lastModified: src.lastModified })
    } else {
      const buffer = (target as InstanceType<Mediabunny['BufferTarget']>).buffer
      if (!buffer) throw new Error('No result')
      file = new File([buffer], o.name, { type: 'video/mp4', lastModified: src.lastModified })
    }
    return { file, wallSeconds: (performance.now() - started) / 1000 }
  } catch (err) {
    if (o.signal?.aborted || (err as Error)?.name === 'ConversionCanceledError') {
      await disk?.remove()
      throw new AbortedError()
    }
    await disk?.remove()
    throw err
  } finally {
    o.signal?.removeEventListener('abort', onAbort)
    input.dispose()
  }
}

export type ShrinkVideoResult =
  | { kind: 'smaller'; file: File; w: number; h: number; dur: number; taken?: number }
  | { kind: 'kept'; reason: 'no-gain' | 'failed' | 'unsupported'; w?: number; h?: number; dur?: number; taken?: number }

/** Makes one video smaller at `level`; keeps the original when there is no real gain or it cannot be read. */
export async function shrinkVideo(
  file: File,
  level: Exclude<VideoLevel, 'original'>,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<ShrinkVideoResult> {
  let probe: VideoProbe | null
  try {
    probe = await probeVideo(file)
  } catch {
    probe = null
  }
  if (!probe) return { kind: 'kept', reason: 'unsupported' }
  const base = { w: probe.w, h: probe.h, dur: probe.duration, taken: probe.taken }
  try {
    const { file: out } = await convertVideo(file, {
      level,
      probe,
      signal,
      onProgress,
      name: smallerVideoName(file.name),
      preferDisk: file.size > 256 * 1024 * 1024,
    })
    if (!worthKeeping(file.size, out.size)) return { kind: 'kept', reason: 'no-gain', ...base }
    const spec = fitVideo(probe.w, probe.h, VIDEO_LEVELS[level].shortSide)
    return { kind: 'smaller', file: out, w: spec.w, h: spec.h, dur: probe.duration, taken: probe.taken }
  } catch (err) {
    if (err instanceof AbortedError) throw err
    return { kind: 'kept', reason: 'failed', ...base }
  }
}

export interface VideoSample {
  file: File
  bytes: number
  wallSeconds: number
  seconds: number
}

/** The 5-second sample from the middle of a video, at `level` (or just repackaged for 'original'). */
export async function makeSample(
  file: File,
  probe: VideoProbe,
  level: VideoLevel,
  signal?: AbortSignal,
): Promise<VideoSample> {
  const start = sampleStart(probe.duration)
  const end = Math.min(probe.duration, start + SAMPLE_SECONDS)
  const { file: out, wallSeconds } = await convertVideo(file, {
    level: level === 'original' ? 'copy' : level,
    probe,
    signal,
    trim: { start, end },
    name: `sample-${level}.mp4`,
  })
  return { file: out, bytes: out.size, wallSeconds, seconds: end - start }
}
