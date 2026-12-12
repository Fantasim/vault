import { describe, expect, it } from 'vitest'
import { wholeDuration } from './tags'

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
