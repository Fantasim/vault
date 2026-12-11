/** A thumbnail is at most this long on its long side and this many bytes (docs/PROTOCOL.md 4.2). */
export const THUMB_MAX_SIDE = 320
export const THUMB_MAX_BYTES = 64 * 1024

/** Size to draw at: the long side becomes `max`, never enlarged. */
export function fitWithin(w: number, h: number, max = THUMB_MAX_SIDE): { w: number; h: number } {
  if (w <= 0 || h <= 0) return { w: 1, h: 1 }
  const k = Math.min(1, max / Math.max(w, h))
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

/** Qualities tried in turn, then smaller sizes, until the picture fits the byte limit. */
export const QUALITY_STEPS = [0.82, 0.7, 0.58, 0.45, 0.32] as const
export const SHRINK_STEPS = [1, 0.8, 0.64] as const

export type Encoder = (w: number, h: number, quality: number, type: string) => Promise<Blob | null>

/**
 * Encodes with the given encoder: WebP first (JPEG when the browser silently falls back to PNG), lowering quality and
 * then size until the result is at most `limit` bytes. Returns null when nothing fits.
 */
export async function encodeUnder(
  w: number,
  h: number,
  encode: Encoder,
  limit = THUMB_MAX_BYTES,
  types: readonly string[] = ['image/webp', 'image/jpeg'],
): Promise<Blob | null> {
  typeLoop: for (const type of types) {
    for (const shrink of SHRINK_STEPS) {
      const tw = Math.max(1, Math.round(w * shrink))
      const th = Math.max(1, Math.round(h * shrink))
      for (const q of QUALITY_STEPS) {
        const blob = await encode(tw, th, q, type)
        if (!blob) continue typeLoop // this type is not supported here
        if (blob.type && blob.type !== type) continue typeLoop // asked for WebP, got PNG: try the next type
        if (blob.size <= limit) return blob
      }
    }
  }
  return null
}
