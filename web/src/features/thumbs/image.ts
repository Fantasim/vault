import { THUMB_MAX_SIDE, encodeUnder, fitWithin, type Encoder } from './size'

/** Draws a bitmap-like source into a canvas of the given size and encodes it. */
export function canvasEncoder(source: CanvasImageSource): Encoder {
  return async (w, h, quality, type) => {
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(w, h)
      const ctx = c.getContext('2d')
      if (!ctx) return null
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(source, 0, 0, w, h)
      try {
        return await c.convertToBlob({ type, quality })
      } catch {
        return null
      }
    }
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, w, h)
    return new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, quality))
  }
}

/** A thumbnail from anything the browser can draw. `w` and `h` are the source's own size. */
export async function thumbFromDrawable(
  source: CanvasImageSource,
  w: number,
  h: number,
): Promise<{ blob: Blob; w: number; h: number } | null> {
  const fit = fitWithin(w, h, THUMB_MAX_SIDE)
  const blob = await encodeUnder(fit.w, fit.h, canvasEncoder(source))
  return blob ? { blob, w, h } : null
}

/** Decodes a picture file (HEIC through the converter when the browser cannot) and makes its thumbnail. */
export async function imageThumb(file: Blob, ext: string): Promise<{ blob: Blob; w: number; h: number } | null> {
  let bmp: ImageBitmap | undefined
  try {
    bmp = await createImageBitmap(file)
  } catch {
    if (ext === 'heic' || ext === 'heif') {
      const { heicTo } = await import('heic-to/csp')
      bmp = await heicTo({ blob: file, type: 'bitmap' })
    } else {
      return null
    }
  }
  try {
    return await thumbFromDrawable(bmp, bmp.width, bmp.height)
  } finally {
    bmp.close()
  }
}
