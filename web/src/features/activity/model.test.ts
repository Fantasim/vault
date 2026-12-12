import { describe, expect, it } from 'vitest'
import type { ActivityEvent, ActivitySummary, Device } from '@/lib/api'
import { calendar, dayLines, dayName, dayOf, dayStart, fileWords, KIND, toCheck, verdict, weekdayOf } from './model'

// Saturday 12 December 2026
const TODAY = Math.floor(Date.UTC(2026, 11, 12) / 86_400_000)

const device = (over: Partial<Device>): Device => ({
  id: 1,
  label: 'Chrome on Linux',
  ip: '82.64.12.34',
  first_seen: Date.UTC(2026, 10, 1),
  last_seen: Date.UTC(2026, 11, 12),
  this_device: true,
  known: true,
  signed_in: true,
  ...over,
})

describe('activity: days', () => {
  it('a day is counted at the browser offset, and Monday is the first day of a week', () => {
    expect(dayOf(Date.UTC(2026, 11, 12, 23, 30), 0)).toBe(TODAY)
    expect(dayOf(Date.UTC(2026, 11, 12, 23, 30), 60)).toBe(TODAY + 1) // already Sunday in Paris
    expect(dayStart(TODAY, 60)).toBe(Date.UTC(2026, 11, 11, 23))
    expect(weekdayOf(TODAY)).toBe(5) // Saturday
    expect(weekdayOf(TODAY - 5)).toBe(0) // Monday
  })

  it('the calendar ends on today, leaves the days after it empty and shades by how much was done', () => {
    const grid = calendar(
      [
        { day: TODAY, n: 40, other: 0, alert: 0 },
        { day: TODAY - 1, n: 2, other: 2, alert: 1 },
        { day: TODAY - 400, n: 99, other: 0, alert: 0 }, // older than what is shown: does not set the scale
      ],
      20,
      TODAY,
    )
    expect(grid).toHaveLength(20)
    const last = grid[19]!
    expect(last[5]).toMatchObject({ day: TODAY, n: 40, level: 4 })
    expect(last[6]).toBeNull() // Sunday has not come
    expect(last[4]).toMatchObject({ n: 2, alert: 1, level: 1 })
    expect(last[0]).toMatchObject({ n: 0, level: 0 })
    expect(grid[0]![0]!.day).toBe(TODAY - 5 - 19 * 7)
  })

  it('a day says what was done, and what is to check in gold', () => {
    const [col] = calendar([{ day: TODAY, n: 12, other: 5, alert: 2 }], 1, TODAY)
    const lines = dayLines(col![5]!)
    expect(lines.map((l) => l.text)).toEqual(['12 things done', '3 not from this device', '2 to check: a new device or a wrong password'])
    expect(lines[2]!.gold).toBe(true)
    expect(dayLines(col![0]!)).toEqual([{ text: 'Nothing done' }])
    expect(dayName(TODAY, TODAY)).toBe('Today')
    expect(dayName(TODAY - 1, TODAY)).toBe('Yesterday')
    expect(dayName(TODAY - 4, TODAY)).toBe('Tuesday 8 December')
  })
})

describe('activity: the verdict', () => {
  const base: ActivitySummary = { days: [], devices: [device({})], failed: null }

  it('is calm when every device is confirmed and no wrong password waits', () => {
    const v = verdict({ ...base, devices: [device({}), device({ id: 2, this_device: false, label: 'Safari on iPhone' })] }, TODAY)
    expect(v).toMatchObject({ tone: 'ok', title: 'Only your devices', unknown: [], failed: false })
    expect(toCheck(base)).toBe(0)
  })

  it('names a device that was never confirmed, for as long as it is not', () => {
    const stranger = device({ id: 3, this_device: false, known: false, label: 'Firefox on Windows', first_seen: Date.UTC(2026, 11, 8, 12) })
    const s = { ...base, devices: [device({}), stranger], failed: { n: 2, last_at: Date.UTC(2026, 11, 9), device: 'Firefox on Windows', ip: '91.207.57.12' } }
    const v = verdict(s, TODAY)
    expect(v.tone).toBe('alert')
    expect(v.title).toBe('A new device signed in')
    expect(v.detail).toBe('Tuesday 8 December · Firefox on Windows')
    expect(v.unknown).toEqual([stranger])
    expect(v.failed).toBe(true)
    expect(toCheck(s)).toBe(2)
  })

  it('this device is never the stranger, even when nobody confirmed it', () => {
    expect(verdict({ ...base, devices: [device({ known: false })] }, TODAY).tone).toBe('ok')
  })

  it('says wrong passwords when no device is new', () => {
    const v = verdict({ ...base, failed: { n: 3, last_at: Date.UTC(2026, 11, 12, 9), device: 'Chrome on Windows', ip: '203.0.113.9' } }, TODAY)
    expect(v.title).toBe('3 wrong passwords were tried')
    expect(v.detail).toBe('Today · Chrome on Windows')
  })
})

describe('activity: the words of a line', () => {
  const ev = (over: Partial<ActivityEvent>): ActivityEvent => ({
    id: 1,
    at: 0,
    last_at: 0,
    kind: 'opened',
    n: 1,
    files: [],
    device_id: 1,
    device: 'Chrome on Linux',
    ip: '82.64.12.34',
    this_device: true,
    known: true,
    ...over,
  })

  it('counts in plain words', () => {
    expect(KIND.added.title(1)).toBe('1 file added')
    expect(KIND.opened.title(14)).toBe('14 files opened')
    expect(KIND.signin.title(1)).toBe('Signed in')
    expect(KIND.signin.title(3)).toBe('Signed in 3 times')
    expect(KIND.signin_failed.title(2)).toBe('2 wrong passwords')
    expect(KIND.deleted.title(2)).toBe('2 things moved to Recently deleted')
  })

  it('names up to three files and counts the rest; a file that is gone has no name', () => {
    const names: Record<string, string> = { a: 'Passport.pdf', b: 'Tax 2025.pdf', c: 'IMG_0189.JPG', d: 'Notes.txt' }
    const name = (id: string) => names[id]
    expect(fileWords(ev({ n: 2, files: ['a', 'b'] }), name)).toBe('Passport.pdf, Tax 2025.pdf')
    expect(fileWords(ev({ n: 42, files: ['a', 'b', 'c', 'd'] }), name)).toBe('Passport.pdf, Tax 2025.pdf, IMG_0189.JPG and 39 more')
    expect(fileWords(ev({ n: 1, files: ['gone'] }), name)).toBe('')
    expect(fileWords(ev({ kind: 'signin' }), name)).toBe('')
  })
})
