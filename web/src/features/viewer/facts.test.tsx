import { describe, expect, it } from 'vitest'
import { downloadsByMonth } from './chrome'
import { clock, fileFacts, formatCount, kindLine } from './facts'
import { makeFile } from './fixtures'

describe('the facts of the details panel', () => {
  it('lists the date, the size of the picture, its weight, its folder and that it is sealed', () => {
    const f = makeFile({ name: 'IMG_4821.jpg', size: 4_200_000, w: 4032, h: 3024, taken: new Date(2026, 6, 14, 18, 42).getTime() })
    const rows = fileFacts(f, ['Summer 2026'], null)
    expect(rows.map((r) => r.value)).toEqual(['14 July 2026, 18:42', '4032 × 3024', '4.2 MB', 'Summer 2026', 'Sealed, only you'])
  })

  it('names the kind when a photo has neither a date nor a size, and says what the viewer found in a document', () => {
    const rows = fileFacts(makeFile({ name: 'IMG_4822.heic', size: 2_900_000 }), [], { icon: 'pages', text: '3 pages' })
    expect(rows.map((r) => r.value)).toEqual(['Photo (HEIC)', '2.9 MB', '3 pages', 'My files', 'Sealed, only you'])
  })

  it('tells a video by its length and a smaller copy by its own fact', () => {
    const rows = fileFacts(makeFile({ name: 'Boat trip.mov', dur: 348, w: 3840, h: 2160, mtime: Date.UTC(2026, 6, 1), smaller: true }), ['Summer 2026'], null)
    expect(rows.map((r) => r.key)).toEqual(['date', 'length', 'dims', 'size', 'smaller', 'folder', 'sealed'])
    expect(rows[1]!.value).toBe('5:48')
  })

  it('writes the kind of a file in one short line', () => {
    expect(kindLine({ kind: 'code', ext: 'go', name: 'main.go' })).toBe('Code (Go)')
    expect(kindLine({ kind: 'text', ext: 'md', name: 'a.md' })).toBe('Text (Markdown)')
    expect(kindLine({ kind: 'data', ext: 'json', name: 'a.json' })).toBe('Data (JSON)')
    expect(kindLine({ kind: 'pdf', ext: 'pdf', name: 'a.pdf' })).toBe('PDF')
    expect(kindLine({ kind: 'photo', ext: 'jpg', name: 'a.jpg' })).toBe('Photo (JPEG)')
  })

  it('writes counts and times the way the screens do', () => {
    expect(formatCount(1482)).toBe('1 482')
    expect(clock(348)).toBe('5:48')
    expect(clock(3723)).toBe('1:02:03')
  })
})

describe('downloads per month', () => {
  it('counts the last six months, oldest first, and ignores older downloads', () => {
    const now = new Date(2026, 11, 11).getTime()
    const d = (y: number, m: number, day = 5) => new Date(y, m, day).getTime()
    const r = downloadsByMonth([d(2026, 11), d(2026, 11, 2), d(2026, 7), d(2026, 0)], now)
    expect(r.values).toEqual([0, 1, 0, 0, 0, 2])
    expect(r.total).toBe(3)
    expect([r.first, r.last]).toEqual(['Jul', 'Dec'])
  })
})
