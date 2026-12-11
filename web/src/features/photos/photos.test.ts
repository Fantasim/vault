import { describe, expect, it } from 'vitest'
import { makeFile } from '@/features/viewer/fixtures'
import { applyFilter, columnsFor, dateOf, groupByMonth, toRows } from './layout'

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime()

describe('Photos by date', () => {
  const files = [
    makeFile({ id: '1'.repeat(22), name: 'a.jpg', taken: at(2026, 7, 20) }),
    makeFile({ id: '2'.repeat(22), name: 'b.mp4', taken: at(2026, 7, 2), dur: 252 }),
    makeFile({ id: '3'.repeat(22), name: 'c.heic', mtime: at(2026, 6, 28) }),
    makeFile({ id: '4'.repeat(22), name: 'd.png', created: at(2026, 5, 3) }),
  ]

  it('files under the date taken, else the file date, else when it was added', () => {
    expect(dateOf(files[0]!)).toBe(at(2026, 7, 20))
    expect(dateOf(files[2]!)).toBe(at(2026, 6, 28))
    expect(dateOf(files[3]!)).toBe(at(2026, 5, 3))
  })

  it('groups by month in order, with readable headings', () => {
    const g = groupByMonth(files)
    expect(g.map((x) => x.label)).toEqual(['July 2026', 'June 2026', 'May 2026'])
    expect(g.map((x) => x.files.length)).toEqual([2, 1, 1])
  })

  it('filters photos and videos', () => {
    expect(applyFilter(files, 'videos').map((f) => f.name)).toEqual(['b.mp4'])
    expect(applyFilter(files, 'photos').map((f) => f.name)).toEqual(['a.jpg', 'c.heic', 'd.png'])
    expect(applyFilter(files, 'all')).toHaveLength(4)
  })

  it('lays out a header row then rows of the given number of thumbnails', () => {
    const many = Array.from({ length: 7 }, (_, i) => makeFile({ id: String(i).repeat(22), name: `p${i}.jpg`, taken: at(2026, 7, 20 - i) }))
    const rows = toRows(groupByMonth(many), 3)
    expect(rows.map((r) => (r.type === 'header' ? 'H' : r.files.length))).toEqual(['H', 3, 3, 1])
    const first = rows[0]!
    expect(first.type === 'header' && first.count).toBe(7)
  })

  it('picks columns from the width: three on a phone, more on a computer', () => {
    expect(columnsFor(360)).toBe(3)
    expect(columnsFor(1100)).toBe(8)
    expect(columnsFor(0)).toBe(3)
  })
})
