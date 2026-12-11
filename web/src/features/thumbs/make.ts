// The real work of making thumbnails. Loaded on demand (see index.ts): it pulls in the picture, music-tag and PDF code,
// which the rest of the app should not carry until a file is actually added or opened.
import { kindForExt, extOf } from '@/components/ui/kinds'
import { imageThumb } from './image'
import { audioDuration, audioThumb, imgElementThumb, pdfThumb, readTaken, videoThumb } from './media'
import type { MadeThumb } from './index'
import { THUMB_READ_LIMIT } from './limits'

export async function makeThumbnailNow(file: Blob, name: string, opts: { signal?: AbortSignal } = {}): Promise<MadeThumb | null> {
  try {
    const ext = extOf(name)
    const kind = kindForExt(ext)
    if (opts.signal?.aborted) return null
    if (kind === 'photo') {
      if (ext === 'ico') return null
      if (file.size > THUMB_READ_LIMIT) return null
      const [t, taken] = await Promise.all([
        ext === 'svg' ? imgElementThumb(file) : imageThumb(file, ext).then((r) => r ?? imgElementThumb(file)),
        ext === 'jpg' || ext === 'jpeg' || ext === 'heic' || ext === 'heif' || ext === 'avif' ? readTaken(file) : undefined,
      ])
      return t ? { ...t, taken } : null
    }
    if (kind === 'video') {
      const t = await videoThumb(file, opts.signal)
      return t ? { ...t } : null
    }
    if (kind === 'music') {
      const t = await audioThumb(file)
      return t && t.blob.size > 0 ? { ...t } : null
    }
    if (kind === 'pdf') {
      if (file.size > THUMB_READ_LIMIT) return null
      const t = await pdfThumb(file)
      return t ? { ...t } : null
    }
    return null
  } catch {
    return null
  }
}

export async function readMediaInfoNow(file: Blob, name: string): Promise<{ w?: number; h?: number; dur?: number; taken?: number }> {
  if (kindForExt(extOf(name)) === 'music') return { dur: await audioDuration(file) }
  const t = await makeThumbnailNow(file, name)
  return t ? { w: t.w || undefined, h: t.h || undefined, dur: t.dur, taken: t.taken } : {}
}
