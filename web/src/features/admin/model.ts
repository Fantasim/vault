// Pure helpers behind the admin page: space units, invite states, links, "last seen" wording, totals by kind and extension.
import { formatDate } from '@/components/format'
import { KIND_LABEL, type Kind } from '@/components/ui/kinds'
import type { AdminInvite, AdminOverview, AdminUser } from '@/lib/api'

export type Unit = 'MB' | 'GB' | 'TB'
export const UNITS: Unit[] = ['MB', 'GB', 'TB']
export const UNIT_BYTES: Record<Unit, number> = { MB: 1e6, GB: 1e9, TB: 1e12 }
/** An invite or a raise never goes below this (docs/PROTOCOL.md 6.5). */
export const MIN_QUOTA = 100e6
export const GB = UNIT_BYTES.GB

/** "100" and "GB" to bytes; accepts a comma as the decimal mark. Null when it is not a positive number. */
export function toBytes(value: string, unit: Unit): number | null {
  const n = Number(value.trim().replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * UNIT_BYTES[unit])
}

/** Bytes to the unit people would type: 100 GB, 1.5 TB, 500 MB. */
export function splitBytes(bytes: number): { value: string; unit: Unit } {
  const unit: Unit = bytes >= UNIT_BYTES.TB ? 'TB' : bytes >= UNIT_BYTES.GB ? 'GB' : 'MB'
  const v = bytes / UNIT_BYTES[unit]
  return { value: String(Math.round(v * 100) / 100), unit }
}

export type InviteState = 'waiting' | 'used' | 'expired'

export function inviteState(inv: Pick<AdminInvite, 'used_by' | 'used_at' | 'expires_at'>, now = Date.now()): InviteState {
  if (inv.used_by || inv.used_at) return 'used'
  return inv.expires_at <= now ? 'expired' : 'waiting'
}

/** "Hugo" from the note "For Hugo": the name an invite is for, empty when there is no note. */
export function whoFor(note: string): string {
  return note.trim().replace(/^for\s+/i, '')
}

/** "Waiting · expires 16 Dec", "Used 2 Dec", "Expired 28 Nov": the one line under an invite's name. */
export function inviteStatus(inv: Pick<AdminInvite, 'used_by' | 'used_at' | 'expires_at'>, now = Date.now()): string {
  const st = inviteState(inv, now)
  if (st === 'waiting') return `Waiting · expires ${formatDate(inv.expires_at, now)}`
  if (st === 'used') return `Used ${inv.used_at ? formatDate(inv.used_at, now) : ''}`.trim()
  return `Expired ${formatDate(inv.expires_at, now)}`
}

/** The link the admin sends: the fragment never reaches the server (docs/PROTOCOL.md 6.1). */
export function joinLink(code: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/#join=${code}`
}

const DAY = 86_400_000

/** "Now", "Today", "Yesterday", "3 days ago", "2 weeks ago", "Never". */
export function lastSeen(ms: number | null, now = Date.now()): string {
  if (ms === null) return 'Never'
  const diff = Math.max(0, now - ms)
  if (diff < 5 * 60_000) return 'Now'
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  if (ms >= startOfToday.getTime()) return 'Today'
  if (ms >= startOfToday.getTime() - DAY) return 'Yesterday'
  const days = Math.floor((startOfToday.getTime() - ms) / DAY) + 1
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return `${Math.floor(days / 30)} months ago`
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency}`
  }
}

/** A member's share of the price: "< €0.01" instead of a misleading "€0.00" for a few files. */
export function formatCost(amount: number, currency: string): string {
  return amount > 0 && amount < 0.005 ? `< ${formatMoney(0.01, currency)}` : formatMoney(amount, currency)
}

/** "312 of 500 GB": the unit is said once when both sides share it, as in "800 MB of 100 GB" when they do not. */
export function ofAmount(used: string, total: string): { lead: string; rest: string } {
  const [uv, uu] = used.split(' ')
  const [, tu] = total.split(' ')
  return { lead: uu === tu ? (uv ?? used) : used, rest: `of ${total}` }
}

/** A member's space at a glance: how full, and whether that deserves a warning (from 90 %) or an alarm (full). */
export function spaceState(u: Pick<AdminUser, 'quota' | 'used'>): { pct: number; tone: 'neutral' | 'warn' | 'danger' } | null {
  if (u.quota === null || u.quota <= 0) return null
  const ratio = u.used / u.quota
  return { pct: Math.min(100, ratio * 100), tone: ratio >= 1 ? 'danger' : ratio >= 0.9 ? 'warn' : 'neutral' }
}

export interface KindShare {
  kind: Kind
  label: string
  bytes: number
  files: number
  /** 0 to 1 of everything stored */
  share: number
}

/** Size by kind of file across all members, largest first. */
export function kindShares(users: AdminUser[]): KindShare[] {
  const sums = new Map<Kind, { bytes: number; files: number }>()
  for (const u of users)
    for (const k of u.kinds) {
      const prev = sums.get(k.kind) ?? { bytes: 0, files: 0 }
      sums.set(k.kind, { bytes: prev.bytes + k.bytes, files: prev.files + k.files })
    }
  const total = [...sums.values()].reduce((n, v) => n + v.bytes, 0)
  return [...sums.entries()]
    .map(([kind, v]) => ({ kind, label: KIND_LABEL[kind], bytes: v.bytes, files: v.files, share: total > 0 ? v.bytes / total : 0 }))
    .sort((a, b) => b.bytes - a.bytes)
}

export interface StoredPart {
  /** 1 violet, 2 warm gold, 4 teal, 5 pink: the data colours; 3 grey is always "everything else" */
  tone: 1 | 2 | 3 | 4 | 5
  /** The kind of the icon; the grey part is drawn as a plain document */
  kind: Kind
  label: string
  bytes: number
  files: number
  share: number
}

const PART_TONES = [1, 2, 4, 5] as const

/** The four biggest kinds get a data colour each; every other kind (and "other") is one grey part, last. */
export function storedParts(users: AdminUser[]): StoredPart[] {
  const all = kindShares(users).filter((k) => k.bytes > 0)
  const named = all.filter((k) => k.kind !== 'other').slice(0, PART_TONES.length)
  const rest = all.filter((k) => !named.includes(k))
  const parts: StoredPart[] = named.map((k, i) => ({ tone: PART_TONES[i]!, kind: k.kind, label: k.label, bytes: k.bytes, files: k.files, share: k.share }))
  if (rest.length > 0) {
    const bytes = rest.reduce((n, k) => n + k.bytes, 0)
    const total = all.reduce((n, k) => n + k.bytes, 0)
    parts.push({ tone: 3, kind: 'other', label: 'Other', bytes, files: rest.reduce((n, k) => n + k.files, 0), share: total > 0 ? bytes / total : 0 })
  }
  return parts
}

export interface ExtRow {
  ext: string
  files: number
  bytes: number
}

/** The extensions that use the most space, across all members. */
export function topExtensions(users: AdminUser[], limit = 10): ExtRow[] {
  const sums = new Map<string, ExtRow>()
  for (const u of users)
    for (const e of u.exts) {
      const prev = sums.get(e.ext) ?? { ext: e.ext, files: 0, bytes: 0 }
      sums.set(e.ext, { ext: e.ext, files: prev.files + e.files, bytes: prev.bytes + e.bytes })
    }
  return [...sums.values()].sort((a, b) => b.bytes - a.bytes).slice(0, limit)
}

/** "< 1 %" below one per cent, else a whole number. */
export function formatShare(share: number): string {
  const pct = share * 100
  return pct > 0 && pct < 1 ? '< 1 %' : `${Math.round(pct)} %`
}

export interface BoxUse {
  total: number
  files: number
  snapshots: number
  free: number
  /** Where the Vault limit sits on the box, 0 to 1 */
  capMark: number
  usedShare: number
  /** Everything stored has reached the Vault limit */
  full: boolean
}

/** The box as one bar: files, then snapshots (what the box holds beyond the files), then free space. */
export function boxUse(o: AdminOverview): BoxUse {
  const total = Math.max(1, o.box.total)
  const files = Math.min(o.stored, total)
  const snapshots = Math.max(0, Math.min(o.box.used, total) - files)
  const free = Math.max(0, total - files - snapshots)
  return {
    total: o.box.total,
    files,
    snapshots,
    free,
    capMark: Math.min(1, o.service_cap / total),
    usedShare: Math.min(1, o.box.used / total),
    full: o.service_cap > 0 && o.stored >= o.service_cap,
  }
}

/** Hit rate of the cache, 0 to 1; null before anything was read. */
export function hitRate(c: { hits: number; misses: number }): number | null {
  const n = c.hits + c.misses
  return n === 0 ? null : c.hits / n
}

/** True when files sit on a Hetzner box (snapshots, nightly copy "to the box" and box sizes make sense). */
export function isBox(o: Pick<AdminOverview, 'box'>): boolean {
  return /^BX\d+$/i.test(o.box.kind)
}
