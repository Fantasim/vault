// Photos: read the date taken, decode (HEIC too), scale down and save as JPEG with the browser's own encoder.
// Heavy libraries (heic-to's WebAssembly, ExifReader) are imported only when a photo needs them.
import { PHOTO_LEVELS, fitWithin, isHeicName, smallerPhotoName, worthKeeping, type PhotoLevel } from './levels'

export class AbortedError extends Error {
  constructor() {
    super('Stopped')
    this.name = 'AbortedError'
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortedError()
}

/** EXIF "2026:07:14 18:42:00" (+ optional "+02:00") to milliseconds. Without an offset the camera's local time is used. */
export function parseExifDate(value: string | undefined, offset?: string): number | undefined {
  if (!value) return undefined
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value.trim())
  if (!m) return undefined
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number]
  if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31) return undefined
  const off = offset ? /^([+-])(\d{2}):?(\d{2})$/.exec(offset.trim()) : null
  if (off) {
    const sign = off[1] === '-' ? -1 : 1
    const minutes = sign * (Number(off[2]) * 60 + Number(off[3]))
    return Date.UTC(y, mo - 1, d, h, mi, s) - minutes * 60_000
  }
  return new Date(y, mo - 1, d, h, mi, s).getTime()
}

/** Date taken from the photo's EXIF block, if it has one. Reads only the start of the file. */
export async function readTaken(file: Blob): Promise<number | undefined> {
  try {
    const ExifReader = await import('exifreader')
    const head = await file.slice(0, 1024 * 1024).arrayBuffer()
    const tags = ExifReader.load(head, { expanded: true })
    const exif = tags.exif
    const when = exif?.DateTimeOriginal?.description ?? exif?.DateTimeDigitized?.description ?? exif?.DateTime?.description
    const offset = exif?.OffsetTimeOriginal?.description ?? exif?.OffsetTime?.description
    return parseExifDate(when, offset)
  } catch {
    return undefined // no metadata, or a format ExifReader does not read: the file's own date is used elsewhere
  }
}

/** Decodes a photo to a bitmap with its rotation applied. HEIC is converted by heic-to where the browser cannot read it. */
export async function decodeImage(file: File, signal?: AbortSignal): Promise<ImageBitmap> {
  throwIfAborted(signal)
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch (err) {
    if (!isHeicName(file.name) && !/^image\/hei[cf]$/.test(file.type)) throw err
  }
  throwIfAborted(signal)
  const { heicTo } = await import('heic-to/csp')
  const bitmap = await heicTo({ blob: file, type: 'bitmap' })
  throwIfAborted(signal)
  return bitmap
}

interface Surface {
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
  toBlob(type: string, quality: number): Promise<Blob>
}

function surface(w: number, h: number): Surface {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h)
    const ctx = c.getContext('2d')
    if (!ctx) throw new Error('No canvas')
    return { ctx, toBlob: (type, quality) => c.convertToBlob({ type, quality }) }
  }
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('No canvas')
  return {
    ctx,
    toBlob: (type, quality) =>
      new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not save the photo'))), type, quality)),
  }
}

/** Scales a bitmap down to `maxSide` (never up) and saves it as JPEG. Returns the bytes and the new pixel size. */
export async function encodeJpegCustom(
  bitmap: ImageBitmap,
  maxSide: number,
  quality: number,
  signal?: AbortSignal,
): Promise<{ blob: Blob; w: number; h: number }> {
  const { w, h } = fitWithin(bitmap.width, bitmap.height, maxSide)
  const s = surface(w, h)
  throwIfAborted(signal)
  // JPEG has no transparency: put the picture on white, as a viewer would show it.
  s.ctx.fillStyle = '#fff'
  s.ctx.fillRect(0, 0, w, h)
  s.ctx.imageSmoothingEnabled = true
  s.ctx.imageSmoothingQuality = 'high'
  s.ctx.drawImage(bitmap, 0, 0, w, h)
  const blob = await s.toBlob('image/jpeg', quality)
  throwIfAborted(signal)
  return { blob, w, h }
}

/** Scales a bitmap to the level's size and saves it as JPEG. */
export function encodeJpeg(
  bitmap: ImageBitmap,
  level: Exclude<PhotoLevel, 'original'>,
  signal?: AbortSignal,
): Promise<{ blob: Blob; w: number; h: number }> {
  const spec = PHOTO_LEVELS[level]
  return encodeJpegCustom(bitmap, spec.maxSide, spec.quality, signal)
}

export type ShrinkResult =
  | { kind: 'smaller'; file: File; w: number; h: number; origW: number; origH: number; taken?: number }
  | { kind: 'kept'; reason: 'no-gain' | 'failed'; origW?: number; origH?: number; taken?: number; bytes?: number }

/**
 * Makes one photo smaller at `level`. Keeps the original (kind: 'kept') when the copy is not at least 20 % smaller,
 * or when the photo cannot be read. The caller keeps the original File either way.
 */
export async function shrinkPhoto(file: File, level: Exclude<PhotoLevel, 'original'>, signal?: AbortSignal): Promise<ShrinkResult> {
  const taken = await readTaken(file)
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await decodeImage(file, signal)
    const { blob, w, h } = await encodeJpeg(bitmap, level, signal)
    const origW = bitmap.width
    const origH = bitmap.height
    if (!worthKeeping(file.size, blob.size)) return { kind: 'kept', reason: 'no-gain', origW, origH, taken, bytes: blob.size }
    const out = new File([blob], smallerPhotoName(file.name), { type: 'image/jpeg', lastModified: file.lastModified })
    return { kind: 'smaller', file: out, w, h, origW, origH, taken }
  } catch (err) {
    if (err instanceof AbortedError) throw err
    return { kind: 'kept', reason: 'failed', taken }
  } finally {
    bitmap?.close?.()
  }
}

/** Bytes a photo would weigh at `level` (the saved copy, or the original when there is no real gain). For estimates. */
export async function measurePhoto(bitmap: ImageBitmap, originalBytes: number, level: Exclude<PhotoLevel, 'original'>, signal?: AbortSignal) {
  const { blob } = await encodeJpeg(bitmap, level, signal)
  return worthKeeping(originalBytes, blob.size) ? blob.size : originalBytes
}

/** The raw size of a photo at `level`, even when it would not be kept (for the list of before and after sizes). */
export async function encodedSize(bitmap: ImageBitmap, level: Exclude<PhotoLevel, 'original'>, signal?: AbortSignal) {
  const { blob, w, h } = await encodeJpeg(bitmap, level, signal)
  return { bytes: blob.size, w, h, origW: bitmap.width, origH: bitmap.height }
}
