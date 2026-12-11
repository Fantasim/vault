import { describe, expect, it } from 'vitest'
import { parseExifDate } from './exifDate'
import { encodeUnder, fitWithin, THUMB_MAX_BYTES, type Encoder } from './size'

describe('thumbnail size', () => {
  it('fits the long side to 320 and never enlarges', () => {
    expect(fitWithin(4032, 3024)).toEqual({ w: 320, h: 240 })
    expect(fitWithin(3024, 4032)).toEqual({ w: 240, h: 320 })
    expect(fitWithin(100, 50)).toEqual({ w: 100, h: 50 })
    expect(fitWithin(0, 0)).toEqual({ w: 1, h: 1 })
  })

  it('lowers the quality until it fits 64 KiB', async () => {
    const calls: number[] = []
    const enc: Encoder = async (_w, _h, q, type) => {
      calls.push(q)
      return new Blob([new Uint8Array(q > 0.6 ? 100_000 : 30_000)], { type })
    }
    const b = await encodeUnder(320, 240, enc)
    expect(b!.size).toBeLessThanOrEqual(THUMB_MAX_BYTES)
    expect(calls).toEqual([0.82, 0.7, 0.58])
  })

  it('shrinks the picture when quality alone is not enough', async () => {
    const sizes: number[] = []
    const enc: Encoder = async (w, _h, _q, type) => {
      sizes.push(w)
      return new Blob([new Uint8Array(w > 260 ? 200_000 : 10_000)], { type })
    }
    const b = await encodeUnder(320, 240, enc)
    expect(b).not.toBeNull()
    expect(sizes.at(-1)).toBeLessThanOrEqual(260)
  })

  it('falls back to JPEG when the browser answers a WebP request with something else', async () => {
    const types: string[] = []
    const enc: Encoder = async (_w, _h, _q, type) => {
      types.push(type)
      return new Blob([new Uint8Array(1000)], { type: type === 'image/webp' ? 'image/png' : type })
    }
    const b = await encodeUnder(320, 240, enc)
    expect(b!.type).toBe('image/jpeg')
    expect(types).toEqual(['image/webp', 'image/jpeg'])
  })

  it('gives up (no thumbnail) when nothing fits or nothing is supported', async () => {
    expect(await encodeUnder(320, 240, async (_w, _h, _q, type) => new Blob([new Uint8Array(500_000)], { type }))).toBeNull()
    expect(await encodeUnder(320, 240, async () => null)).toBeNull()
  })
})

describe('date taken', () => {
  it('reads the camera format as local time', () => {
    const t = parseExifDate('2026:07:14 18:42:00')!
    const d = new Date(t)
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 7, 14, 18, 42])
  })
  it('refuses nonsense and far-future dates', () => {
    expect(parseExifDate('0000:00:00 00:00:00')).toBeUndefined()
    expect(parseExifDate('not a date')).toBeUndefined()
    expect(parseExifDate(undefined)).toBeUndefined()
    expect(parseExifDate('2999:01:01 00:00:00')).toBeUndefined()
  })
})
