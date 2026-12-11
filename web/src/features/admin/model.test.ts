// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { AdminOverview, AdminUser } from '@/lib/api'
import {
  GB,
  MIN_QUOTA,
  boxUse,
  formatCost,
  formatMoney,
  formatShare,
  hitRate,
  inviteState,
  inviteStatus,
  joinLink,
  kindShares,
  lastSeen,
  ofAmount,
  spaceState,
  splitBytes,
  storedParts,
  toBytes,
  topExtensions,
  whoFor,
} from './model'

const TB = 1000 * GB
const user = (over: Partial<AdminUser>): AdminUser => ({
  id: 0,
  username: 'u',
  admin: false,
  created_at: 0,
  last_seen: null,
  quota: 100 * GB,
  used: 0,
  bin: 0,
  files: 0,
  disabled: false,
  cost_month: 0,
  kinds: [],
  exts: [],
  ...over,
})

describe('space amounts', () => {
  it('turns what people type into bytes', () => {
    expect(toBytes('100', 'GB')).toBe(100 * GB)
    expect(toBytes('1.5', 'TB')).toBe(1.5 * TB)
    expect(toBytes('250', 'MB')).toBe(250 * 1e6)
    expect(toBytes(' 2,5 ', 'GB')).toBe(2.5 * GB)
  })
  it('refuses empty, zero, negative and words', () => {
    for (const bad of ['', ' ', '0', '-3', 'abc', '1e999']) expect(toBytes(bad, 'GB')).toBeNull()
  })
  it('has the 100 MB minimum', () => {
    expect(MIN_QUOTA).toBe(100 * 1e6)
    expect(toBytes('99', 'MB')! < MIN_QUOTA).toBe(true)
    expect(toBytes('100', 'MB')).toBe(MIN_QUOTA)
  })
  it('shows bytes in the unit people would type', () => {
    expect(splitBytes(100 * GB)).toEqual({ value: '100', unit: 'GB' })
    expect(splitBytes(1.5 * TB)).toEqual({ value: '1.5', unit: 'TB' })
    expect(splitBytes(500 * 1e6)).toEqual({ value: '500', unit: 'MB' })
    expect(splitBytes(300 * GB)).toEqual({ value: '300', unit: 'GB' })
  })
})

describe('invites', () => {
  const now = 1_000_000
  it('knows waiting, used and expired', () => {
    expect(inviteState({ used_by: null, used_at: null, expires_at: now + 1 }, now)).toBe('waiting')
    expect(inviteState({ used_by: null, used_at: null, expires_at: now }, now)).toBe('expired')
    expect(inviteState({ used_by: 'u2', used_at: now - 5, expires_at: now - 1000 }, now)).toBe('used')
  })
  it('makes the link with the code in the fragment, which never reaches the server', () => {
    expect(joinLink('k3P9-wQ7d', 'https://files.arysociety.com')).toBe('https://files.arysociety.com/#join=k3P9-wQ7d')
    expect(joinLink('x', 'https://files.arysociety.com/')).toBe('https://files.arysociety.com/#join=x')
  })
})

describe('lastSeen', () => {
  const now = new Date(2026, 11, 9, 15, 0, 0).getTime() // 9 Dec 2026, 15:00
  const ago = (ms: number) => now - ms
  it('says it in plain words', () => {
    expect(lastSeen(null, now)).toBe('Never')
    expect(lastSeen(ago(60_000), now)).toBe('Now')
    expect(lastSeen(new Date(2026, 11, 9, 9, 0).getTime(), now)).toBe('Today')
    expect(lastSeen(new Date(2026, 11, 8, 22, 0).getTime(), now)).toBe('Yesterday')
    expect(lastSeen(new Date(2026, 11, 6, 12, 0).getTime(), now)).toBe('3 days ago')
    expect(lastSeen(new Date(2026, 10, 25, 12, 0).getTime(), now)).toBe('2 weeks ago')
    expect(lastSeen(new Date(2026, 8, 1, 12, 0).getTime(), now)).toBe('3 months ago')
  })
})

describe('money', () => {
  it('formats euros', () => {
    expect(formatMoney(10.9, 'EUR')).toBe('€10.90')
    expect(formatMoney(0.02, 'EUR')).toBe('€0.02')
  })
  it('survives an unknown currency code', () => {
    expect(formatMoney(1, 'nope')).toContain('1.00')
  })
})

describe('what uses the space', () => {
  const users = [
    user({
      kinds: [
        { kind: 'video', files: 3, bytes: 600 },
        { kind: 'photo', files: 10, bytes: 300 },
      ],
      exts: [
        { ext: 'mov', files: 3, bytes: 600 },
        { ext: 'heic', files: 8, bytes: 250 },
        { ext: 'jpg', files: 2, bytes: 50 },
      ],
    }),
    user({
      kinds: [
        { kind: 'photo', files: 5, bytes: 100 },
        { kind: 'archive', files: 1, bytes: 0 },
      ],
      exts: [{ ext: 'jpg', files: 5, bytes: 100 }, { ext: '', files: 1, bytes: 5 }],
    }),
  ]
  it('adds kinds across members, largest first, with shares', () => {
    const s = kindShares(users)
    expect(s.map((k) => k.kind)).toEqual(['video', 'photo', 'archive'])
    expect(s[0]).toMatchObject({ bytes: 600, files: 3 })
    expect(s[1]).toMatchObject({ bytes: 400, files: 15 })
    expect(s[0]!.share).toBeCloseTo(0.6)
    expect(s[1]!.share).toBeCloseTo(0.4)
    expect(s.reduce((n, k) => n + k.share, 0)).toBeCloseTo(1)
  })
  it('adds extensions across members and keeps the biggest', () => {
    const e = topExtensions(users, 3)
    expect(e.map((x) => x.ext)).toEqual(['mov', 'heic', 'jpg'])
    expect(e[2]).toEqual({ ext: 'jpg', files: 7, bytes: 150 })
    expect(topExtensions(users, 10)).toHaveLength(4)
  })
  it('copes with nobody storing anything', () => {
    expect(kindShares([])).toEqual([])
    expect(kindShares([user({})])).toEqual([])
  })
  it('writes shares the way the page shows them', () => {
    expect(formatShare(0.57)).toBe('57 %')
    expect(formatShare(0.004)).toBe('< 1 %')
    expect(formatShare(0)).toBe('0 %')
  })
})

describe('boxUse', () => {
  const o = (stored: number, used: number, cap = 4.5 * TB): AdminOverview => ({
    members: 5,
    paused: 1,
    stored,
    service_cap: cap,
    box: { kind: 'BX21', total: 5 * TB, used, price_month: 10.9, currency: 'EUR' },
    files: 91_626,
    snapshots_note: '',
    vps: { thumbs: 0, db: 0, free_disk: 0 },
    last_backup: null,
  })
  it('splits the box into files, snapshots and free space', () => {
    const b = boxUse(o(2.83 * TB, 2.92 * TB))
    expect(b.files).toBeCloseTo(2.83 * TB)
    expect(b.snapshots).toBeCloseTo(0.09 * TB)
    expect(b.free).toBeCloseTo(2.08 * TB)
    expect(b.capMark).toBeCloseTo(0.9)
    expect(b.usedShare).toBeCloseTo(0.584)
    expect(b.full).toBe(false)
  })
  it('is full when the files reach the Vault limit', () => {
    expect(boxUse(o(4.5 * TB, 4.62 * TB)).full).toBe(true)
    expect(boxUse(o(4.49 * TB, 4.6 * TB)).full).toBe(false)
  })
  it('never goes negative', () => {
    const b = boxUse(o(6 * TB, 1 * TB))
    expect(b.snapshots).toBe(0)
    expect(b.free).toBe(0)
  })
})

describe('hitRate', () => {
  it('is hits over reads, and unknown before the first read', () => {
    expect(hitRate({ hits: 87, misses: 13 })).toBeCloseTo(0.87)
    expect(hitRate({ hits: 0, misses: 0 })).toBeNull()
  })
})

describe('what the cards write', () => {
  it('says "< €0.01" for a share too small to count, not "€0.00"', () => {
    expect(formatCost(0.004, 'EUR')).toBe('< €0.01')
    expect(formatCost(0, 'EUR')).toBe('€0.00')
    expect(formatCost(8.9, 'EUR')).toBe('€8.90')
  })
  it('says the unit once when both sides share it', () => {
    expect(ofAmount('312 GB', '500 GB')).toEqual({ lead: '312', rest: 'of 500 GB' })
    expect(ofAmount('800 MB', '100 GB')).toEqual({ lead: '800 MB', rest: 'of 100 GB' })
  })
  it('warns from 90 % and raises the alarm when a space is full', () => {
    expect(spaceState({ used: 62, quota: 100 })).toEqual({ pct: 62, tone: 'neutral' })
    expect(spaceState({ used: 94, quota: 100 })?.tone).toBe('warn')
    expect(spaceState({ used: 100, quota: 100 })?.tone).toBe('danger')
    expect(spaceState({ used: 120, quota: 100 })?.pct).toBe(100)
    expect(spaceState({ used: 5, quota: null })).toBeNull()
  })
  it('names who an invite is for', () => {
    expect(whoFor('For Hugo')).toBe('Hugo')
    expect(whoFor('  for marie ')).toBe('marie')
    expect(whoFor('Léa')).toBe('Léa')
    expect(whoFor('')).toBe('')
  })
  it('writes the one line under an invite', () => {
    const now = new Date(2026, 11, 11).getTime()
    const base = { used_by: null, used_at: null, expires_at: new Date(2026, 11, 16).getTime() }
    expect(inviteStatus(base, now)).toBe('Waiting · expires 16 Dec')
    expect(inviteStatus({ ...base, expires_at: new Date(2026, 10, 28).getTime() }, now)).toBe('Expired 28 Nov')
    expect(inviteStatus({ ...base, used_by: 'u1', used_at: new Date(2026, 11, 2).getTime() }, now)).toBe('Used 2 Dec')
  })
})

describe('storedParts', () => {
  const heavy = user({
    kinds: [
      { kind: 'video', files: 1, bytes: 570 },
      { kind: 'photo', files: 1, bytes: 350 },
      { kind: 'archive', files: 1, bytes: 50 },
      { kind: 'music', files: 1, bytes: 20 },
      { kind: 'pdf', files: 2, bytes: 6 },
      { kind: 'other', files: 3, bytes: 4 },
    ],
  })
  it('gives the four biggest kinds a data colour and folds the rest into one grey part', () => {
    const p = storedParts([heavy])
    expect(p.map((x) => [x.label, x.tone])).toEqual([['Videos', 1], ['Photos', 2], ['Archives', 4], ['Music', 5], ['Other', 3]])
    expect(p[4]).toMatchObject({ bytes: 10, files: 5 })
    expect(p.reduce((n, x) => n + x.share, 0)).toBeCloseTo(1)
  })
  it('has no grey part when four kinds say it all', () => {
    expect(storedParts([user({ kinds: [{ kind: 'video', files: 1, bytes: 5 }] })]).map((x) => x.tone)).toEqual([1])
    expect(storedParts([user({})])).toEqual([])
  })
})
