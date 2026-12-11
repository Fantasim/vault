import { describe, expect, it } from 'vitest'
import { formatBytes, formatDate, formatDuration, percent } from './format'

describe('formatBytes', () => {
  it('writes sizes the way people read them', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1000)).toBe('1 KB')
    expect(formatBytes(100 * 1e6)).toBe('100 MB')
    expect(formatBytes(100 * 1e9)).toBe('100 GB')
    expect(formatBytes(1.5 * 1e9)).toBe('1.5 GB')
    expect(formatBytes(312 * 1e9)).toBe('312 GB')
    expect(formatBytes(4.2 * 1e6)).toBe('4.2 MB')
    expect(formatBytes(20 * 1e9)).toBe('20 GB')
    expect(formatBytes(2.31 * 1e12)).toBe('2.31 TB')
  })
  it('never shows nonsense', () => {
    expect(formatBytes(-1)).toBe('0 B')
    expect(formatBytes(NaN)).toBe('0 B')
  })
})

describe('other formats', () => {
  it('counts down in hours and minutes', () => {
    expect(formatDuration(18 * 60_000)).toBe('18 min')
    expect(formatDuration(9 * 3_600_000 + 12 * 60_000)).toBe('9 h 12 min')
    expect(formatDuration(4 * 3_600_000)).toBe('4 h')
    expect(formatDuration(-5)).toBe('0 min')
  })
  it('shortens dates of this year', () => {
    const now = new Date('2026-12-09T10:00:00Z').getTime()
    expect(formatDate(new Date('2026-07-14T12:00:00Z').getTime(), now)).toBe('14 Jul')
    expect(formatDate(new Date('2025-07-14T12:00:00Z').getTime(), now)).toBe('14 Jul 2025')
  })
  it('rounds percent and caps it', () => {
    expect(percent(312, 500)).toBe(62)
    expect(percent(600, 500)).toBe(100)
    expect(percent(5, null)).toBe(0)
  })
})
