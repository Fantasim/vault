// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AbortedError, decodeImage, encodedSize, encodeJpeg, parseExifDate, readTaken, shrinkPhoto } from './photo'

const exifLoad = vi.fn()
vi.mock('exifreader', () => ({ load: (...a: unknown[]) => exifLoad(...a) }))
const heicTo = vi.fn()
vi.mock('heic-to/csp', () => ({ heicTo: (...a: unknown[]) => heicTo(...a) }))

interface FakeBitmap {
  width: number
  height: number
  close: () => void
}
const bitmap = (width: number, height: number): FakeBitmap => ({ width, height, close: vi.fn() })

/** A canvas whose JPEG weighs width × height × quality × 0.06 bytes: enough to test the rules. */
class FakeCanvas {
  draws: unknown[][] = []
  constructor(
    public w: number,
    public h: number,
  ) {}
  getContext() {
    const draws = this.draws
    return {
      fillStyle: '',
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      fillRect: vi.fn(),
      drawImage: (...a: unknown[]) => draws.push(a),
    }
  }
  convertToBlob({ type, quality }: { type: string; quality: number }) {
    return Promise.resolve(new Blob([new Uint8Array(Math.round(this.w * this.h * quality * 0.06))], { type }))
  }
}

let created: FakeCanvas[] = []
beforeEach(() => {
  created = []
  vi.stubGlobal(
    'OffscreenCanvas',
    class extends FakeCanvas {
      constructor(w: number, h: number) {
        super(w, h)
        created.push(this)
      }
    },
  )
  exifLoad.mockReset()
  heicTo.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

const file = (name: string, size: number, type = '') => new File([new Uint8Array(size)], name, { type, lastModified: 1_700_000_000_000 })

describe('parseExifDate', () => {
  it('reads the camera date', () => {
    expect(parseExifDate('2026:07:14 18:42:00')).toBe(new Date(2026, 6, 14, 18, 42, 0).getTime())
  })
  it('honours a time zone offset', () => {
    expect(parseExifDate('2026:07:14 18:42:00', '+02:00')).toBe(Date.UTC(2026, 6, 14, 16, 42, 0))
    expect(parseExifDate('2026:07:14 18:42:00', '-0330')).toBe(Date.UTC(2026, 6, 14, 22, 12, 0))
  })
  it('refuses nonsense', () => {
    expect(parseExifDate(undefined)).toBeUndefined()
    expect(parseExifDate('')).toBeUndefined()
    expect(parseExifDate('0000:00:00 00:00:00')).toBeUndefined()
    expect(parseExifDate('yesterday')).toBeUndefined()
  })
})

describe('readTaken', () => {
  it('uses DateTimeOriginal and its offset', async () => {
    exifLoad.mockReturnValue({ exif: { DateTimeOriginal: { description: '2026:07:14 18:42:00' }, OffsetTimeOriginal: { description: '+02:00' } } })
    expect(await readTaken(file('a.jpg', 100))).toBe(Date.UTC(2026, 6, 14, 16, 42, 0))
  })
  it('falls back to the other date tags', () => {
    exifLoad.mockReturnValue({ exif: { DateTime: { description: '2025:01:02 03:04:05' } } })
    return expect(readTaken(file('a.jpg', 100))).resolves.toBe(new Date(2025, 0, 2, 3, 4, 5).getTime())
  })
  it('returns nothing for a photo without metadata', async () => {
    exifLoad.mockImplementation(() => {
      throw new Error('No Exif data')
    })
    expect(await readTaken(file('a.jpg', 100))).toBeUndefined()
  })
})

describe('decodeImage', () => {
  it('uses the browser first, with the rotation applied', async () => {
    const b = bitmap(10, 10)
    const cib = vi.fn().mockResolvedValue(b)
    vi.stubGlobal('createImageBitmap', cib)
    const f = file('a.jpg', 10)
    expect(await decodeImage(f)).toBe(b)
    expect(cib).toHaveBeenCalledWith(f, { imageOrientation: 'from-image' })
    expect(heicTo).not.toHaveBeenCalled()
  })
  it('converts HEIC with heic-to when the browser cannot read it', async () => {
    const b = bitmap(4032, 3024)
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('unsupported')))
    heicTo.mockResolvedValue(b)
    expect(await decodeImage(file('IMG_1.HEIC', 10))).toBe(b)
    expect(heicTo).toHaveBeenCalledWith({ blob: expect.any(File), type: 'bitmap' })
  })
  it('does not hide a real error for other formats', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad image')))
    await expect(decodeImage(file('a.jpg', 10))).rejects.toThrow('bad image')
  })
  it('stops when told to', async () => {
    const ctl = new AbortController()
    ctl.abort()
    await expect(decodeImage(file('a.jpg', 10), ctl.signal)).rejects.toBeInstanceOf(AbortedError)
  })
})

describe('encodeJpeg', () => {
  it('scales to the level and draws on white', async () => {
    const r = await encodeJpeg(bitmap(4032, 3024) as unknown as ImageBitmap, 'high')
    expect(r.w).toBe(3840)
    expect(r.h).toBe(2880)
    expect(r.blob.type).toBe('image/jpeg')
    expect(created[0]?.w).toBe(3840)
    expect(created[0]?.draws[0]?.slice(1)).toEqual([0, 0, 3840, 2880])
  })
  it('does not enlarge small photos', async () => {
    const r = await encodeJpeg(bitmap(1000, 500) as unknown as ImageBitmap, 'small')
    expect([r.w, r.h]).toEqual([1000, 500])
  })
  it('reports the raw size for the list of before and after sizes', async () => {
    const r = await encodedSize(bitmap(1000, 1000) as unknown as ImageBitmap, 'medium')
    expect(r.bytes).toBe(Math.round(1000 * 1000 * 0.8 * 0.06))
  })
})

describe('shrinkPhoto', () => {
  it('makes a smaller JPEG that keeps the date, name and modified time', async () => {
    exifLoad.mockReturnValue({ exif: { DateTimeOriginal: { description: '2026:07:14 18:42:00' } } })
    const b = bitmap(4032, 3024)
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(b))
    const original = file('IMG_4821.JPG', 4_200_000, 'image/jpeg') // the copy weighs about 0.85 × 3840 × 2880 × 0.06 = 564 KB
    const r = await shrinkPhoto(original, 'high')
    expect(r.kind).toBe('smaller')
    if (r.kind !== 'smaller') return
    expect(r.file.name).toBe('IMG_4821.jpg')
    expect(r.file.type).toBe('image/jpeg')
    expect(r.file.lastModified).toBe(original.lastModified)
    expect([r.w, r.h, r.origW, r.origH]).toEqual([3840, 2880, 4032, 3024])
    expect(r.taken).toBe(new Date(2026, 6, 14, 18, 42, 0).getTime())
    expect(b.close).toHaveBeenCalled()
  })
  it('keeps the original when the copy is not at least 20 % smaller', async () => {
    exifLoad.mockImplementation(() => {
      throw new Error('none')
    })
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(4032, 3024)))
    const original = file('IMG_4822.heic', 600_000) // already smaller than the JPEG would be
    const r = await shrinkPhoto(original, 'high')
    expect(r).toMatchObject({ kind: 'kept', reason: 'no-gain', origW: 4032, origH: 3024 })
  })
  it('keeps the original when the photo cannot be read', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('corrupt')))
    const r = await shrinkPhoto(file('broken.jpg', 1000), 'high')
    expect(r).toMatchObject({ kind: 'kept', reason: 'failed' })
  })
  it('passes a stop through instead of keeping the original quietly', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap(100, 100)))
    const ctl = new AbortController()
    ctl.abort()
    await expect(shrinkPhoto(file('a.jpg', 1000), 'high', ctl.signal)).rejects.toBeInstanceOf(AbortedError)
  })
})
