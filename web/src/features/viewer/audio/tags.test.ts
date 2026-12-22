import { describe, expect, it } from 'vitest'
import { wholeDuration, wholeBoxes } from './tags'

const HEAD = 1536 * 1024

describe('the length of a track read from the start of its file', () => {
  it('a constant-bitrate MP3 longer than the part read gets its length from the whole file', () => {
    // 4 minutes at 128 kbps is 3.84 MB; from the first 1.5 MB the reader says 98 s
    const d = wholeDuration({ duration: 98.3, bitrate: 128_000, container: 'MPEG', codecProfile: 'CBR' }, HEAD, 3_840_670)
    expect(Math.round(d!)).toBe(240)
  })

  it('leaves out the tags and the cover picture at the start', () => {
    // 500 KB of cover first: the reader counted only the sound after it
    const sound = HEAD - 500_000
    const d = wholeDuration({ duration: sound / 16_000, bitrate: 128_000, container: 'MPEG', codecProfile: 'CBR' }, HEAD, 500_000 + 240 * 16_000)
    expect(Math.round(d!)).toBe(240)
  })

  it('keeps the length a file says itself, and of a file read whole', () => {
    expect(wholeDuration({ duration: 240, bitrate: 32_000, container: 'MPEG', codecProfile: 'V10' }, HEAD, 3_000_000)).toBe(240)
    expect(wholeDuration({ duration: 240, container: 'FLAC' }, HEAD, 30_000_000)).toBe(240)
    expect(wholeDuration({ duration: 3, bitrate: 128_000, container: 'MPEG', codecProfile: 'CBR' }, 48_000, 48_000)).toBe(3)
    expect(wholeDuration({}, HEAD, 3_000_000)).toBeUndefined()
  })
})

describe('an M4A read from its start only', () => {
  const box = (type: string, body: number) => {
    const b = new Uint8Array(8 + body).fill(type.charCodeAt(0))
    new DataView(b.buffer).setUint32(0, b.length)
    b.set([...type].map((c) => c.charCodeAt(0)), 4)
    return b
  }
  const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]))
  const ftyp = box('ftyp', 16)
  const moov = box('moov', 300)
  const mdat = box('mdat', 5000)

  it('the sound, cut in the middle, is left out: the reader refuses a cut box', async () => {
    const f = join(ftyp, moov, mdat)
    expect(await wholeBoxes(f.slice(0, 1000), f.length)).toEqual(join(ftyp, moov))
  })

  it('details after the sound are fetched, and only them', async () => {
    const f = join(ftyp, box('free', 0), mdat, moov)
    const asked: [number, number][] = []
    const read = async (a: number, b: number) => {
      asked.push([a, b])
      return f.slice(a, b)
    }
    expect(await wholeBoxes(f.slice(0, 1000), f.length, read)).toEqual(join(ftyp, moov))
    expect(asked.every(([a]) => a >= f.length - moov.length)).toBe(true)
  })

  it('a whole file, and anything that is not an MP4, stay as they are', async () => {
    const f = join(ftyp, moov, mdat)
    expect(await wholeBoxes(f, f.length)).toBe(f)
    const mp3 = new Uint8Array(1000).fill(7)
    expect(await wholeBoxes(mp3, 9000)).toBe(mp3)
  })
})
