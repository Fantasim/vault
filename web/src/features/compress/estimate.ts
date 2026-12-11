// Estimates shown before anything is made smaller: sizes for the whole batch from a few sample photos, and the
// before/after pictures of the photo the member is looking at.
import { extrapolate, type PhotoLevel } from './levels'
import { decodeImage, encodeJpeg, encodeJpegCustom, measurePhoto, throwIfAborted } from './photo'

type Shrinking = Exclude<PhotoLevel, 'original'>
export const SHRINK_LEVELS: Shrinking[] = ['high', 'medium', 'small']

/** Up to three photos spread over the batch (first, middle, last). */
export function pickSamples<T>(items: T[], n = 3): T[] {
  if (items.length <= n) return items
  const out: T[] = []
  for (let k = 0; k < n; k++) out.push(items[Math.round((k * (items.length - 1)) / (n - 1))] as T)
  return out
}

export interface EstimateDeps {
  decode: (file: File, signal?: AbortSignal) => Promise<ImageBitmap>
  measure: (bitmap: ImageBitmap, originalBytes: number, level: Shrinking, signal?: AbortSignal) => Promise<number>
}
const defaultDeps: EstimateDeps = { decode: decodeImage, measure: measurePhoto }

/** Size of the whole batch of photos at each level, from a few samples (the 20 % rule applied to each sample). */
export async function estimatePhotoTotals(
  photos: File[],
  signal?: AbortSignal,
  deps: EstimateDeps = defaultDeps,
): Promise<Record<Shrinking, number>> {
  const total = photos.reduce((n, f) => n + f.size, 0)
  const out: Record<Shrinking, number> = { high: total, medium: total, small: total }
  const samples = pickSamples(photos)
  const before = samples.reduce((n, f) => n + f.size, 0)
  const after: Record<Shrinking, number> = { high: 0, medium: 0, small: 0 }
  let usable = 0
  for (const f of samples) {
    throwIfAborted(signal)
    let bitmap: ImageBitmap
    try {
      bitmap = await deps.decode(f, signal)
    } catch {
      after.high += f.size
      after.medium += f.size
      after.small += f.size
      usable += f.size
      continue
    }
    try {
      for (const level of SHRINK_LEVELS) after[level] += await deps.measure(bitmap, f.size, level, signal)
      usable += f.size
    } finally {
      bitmap.close?.()
    }
  }
  if (usable === 0) return out
  for (const level of SHRINK_LEVELS) out[level] = extrapolate(total, before, after[level])
  return out
}

export interface PhotoPreview {
  beforeUrl: string
  afterUrl: string
  origW: number
  origH: number
  w: number
  h: number
  afterBytes: number
  /** All object URLs made here, to revoke when the dialog closes */
  urls: string[]
}

/** The picture before and after, as addresses an <img> can show. HEIC is shown through a full-size JPEG copy. */
export async function previewPhoto(file: File, level: Shrinking, signal?: AbortSignal): Promise<PhotoPreview> {
  const bitmap = await decodeImage(file, signal)
  const urls: string[] = []
  try {
    const after = await encodeJpeg(bitmap, level, signal)
    const afterUrl = URL.createObjectURL(after.blob)
    urls.push(afterUrl)
    let beforeUrl: string
    if (/\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf]$/.test(file.type)) {
      // Chrome and Firefox cannot show HEIC: draw it as a near-lossless JPEG at its own size.
      const full = await encodeJpegAtOwnSize(bitmap, signal)
      beforeUrl = URL.createObjectURL(full)
    } else beforeUrl = URL.createObjectURL(file)
    urls.push(beforeUrl)
    return { beforeUrl, afterUrl, origW: bitmap.width, origH: bitmap.height, w: after.w, h: after.h, afterBytes: after.blob.size, urls }
  } finally {
    bitmap.close?.()
  }
}

async function encodeJpegAtOwnSize(bitmap: ImageBitmap, signal?: AbortSignal): Promise<Blob> {
  // No size limit (nothing is scaled) and a high quality: a faithful stand-in for the HEIC original.
  const { blob } = await encodeJpegCustom(bitmap, Number.MAX_SAFE_INTEGER, 0.92, signal)
  return blob
}
