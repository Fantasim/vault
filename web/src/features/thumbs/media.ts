import ExifReader from 'exifreader'
import { parseBlob, selectCover } from 'music-metadata'
import { wholeDuration } from '@/features/viewer/audio/tags'
import { parseExifDate } from './exifDate'
import { thumbFromDrawable } from './image'

export type Made = { blob: Blob; w: number; h: number; dur?: number }

const HEAD = 1536 * 1024

/** Picture through an <img> element: the way for SVG (createImageBitmap does not take it) and odd formats. */
export async function imgElementThumb(file: Blob): Promise<Made | null> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    const w = img.naturalWidth || 320
    const h = img.naturalHeight || 320
    const t = await thumbFromDrawable(img, w, h)
    return t
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** One frame of a video (about a second in, or the middle of a short one), plus its length. */
export async function videoThumb(file: Blob, signal?: AbortSignal): Promise<Made | null> {
  if (typeof document === 'undefined') return null
  const url = URL.createObjectURL(file)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  v.src = url
  try {
    await waitFor(v, 'loadedmetadata', 10_000, signal)
    const dur = Number.isFinite(v.duration) ? v.duration : undefined
    v.currentTime = dur ? Math.min(1, dur / 2) : 0
    await waitFor(v, 'seeked', 10_000, signal)
    const w = v.videoWidth
    const h = v.videoHeight
    if (!w || !h) return null
    const t = await thumbFromDrawable(v, w, h)
    return t ? { ...t, dur } : null
  } catch {
    return null
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

function waitFor(el: HTMLMediaElement, event: string, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer)
      el.removeEventListener(event, ok)
      el.removeEventListener('error', fail)
      signal?.removeEventListener('abort', fail)
      fn()
    }
    const ok = () => done(resolve)
    const fail = () => done(() => reject(new Error(event)))
    const timer = setTimeout(fail, ms)
    el.addEventListener(event, ok, { once: true })
    el.addEventListener('error', fail, { once: true })
    signal?.addEventListener('abort', fail, { once: true })
  })
}

/** Cover art of a music file as a thumbnail, and its length when the tags say. */
export async function audioThumb(file: Blob): Promise<Made | null> {
  try {
    const meta = await parseBlob(file.slice(0, HEAD), { duration: false, skipPostHeaders: true })
    const cover = selectCover(meta.common.picture)
    const dur = wholeDuration(meta.format, Math.min(file.size, HEAD), file.size)
    if (!cover) return dur ? { blob: new Blob(), w: 0, h: 0, dur } : null
    const pic = new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.format })
    const t = await createImageBitmap(pic).then(
      async (bmp) => {
        try {
          return await thumbFromDrawable(bmp, bmp.width, bmp.height)
        } finally {
          bmp.close()
        }
      },
      () => null,
    )
    return t ? { ...t, dur } : dur ? { blob: new Blob(), w: 0, h: 0, dur } : null
  } catch {
    return null
  }
}

/** Length of a music file in seconds, from its tags (read from the start of the file only). */
export async function audioDuration(file: Blob): Promise<number | undefined> {
  try {
    const meta = await parseBlob(file.slice(0, HEAD), { duration: true, skipPostHeaders: true })
    return wholeDuration(meta.format, Math.min(file.size, HEAD), file.size)
  } catch {
    return undefined
  }
}

/** The first page of a PDF. */
export async function pdfThumb(file: Blob): Promise<Made | null> {
  try {
    const { loadPdfjs } = await import('../viewer/pdf/pdfjs')
    const pdfjs = await loadPdfjs()
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
    const doc = await task.promise
    try {
      const page = await doc.getPage(1)
      const v1 = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: 640 / Math.max(v1.width, v1.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, viewport }).promise
      return await thumbFromDrawable(canvas, v1.width, v1.height)
    } finally {
      void task.destroy()
    }
  } catch {
    return null
  }
}

/** Date taken from a photo's EXIF, reading only its first bytes. */
export async function readTaken(file: Blob): Promise<number | undefined> {
  try {
    const buf = await file.slice(0, 512 * 1024).arrayBuffer()
    const tags = ExifReader.load(buf)
    const raw = tags.DateTimeOriginal?.description ?? tags.DateTimeDigitized?.description ?? tags.DateTime?.description
    return parseExifDate(typeof raw === 'string' ? raw : undefined)
  } catch {
    return undefined
  }
}
