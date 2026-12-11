// Pure helpers behind the admin page: space units, invite states, links, "last seen" wording, totals by kind and extension.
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

/** "Storage Box BX21" for a Hetzner box; anything else ("Server disk") is used as it is. */
export function boxLabel(o: Pick<AdminOverview, 'box'>): string {
  return /^BX\d+$/i.test(o.box.kind) ? `Storage Box ${o.box.kind}` : o.box.kind
}

/** True when files sit on a Hetzner box (snapshots, nightly copy "to the box" and box sizes make sense). */
export function isBox(o: Pick<AdminOverview, 'box'>): boolean {
  return /^BX\d+$/i.test(o.box.kind)
}

export interface MemberBar {
  id: number
  name: string
  used: number
  quota: number | null
  /** 0 to 1 of the member's own space, null when there is no limit */
  fillOfQuota: number | null
  share: number
}

/** Members ranked by what they store, with each one's own space limit, for the "storage by member" chart. */
export function memberBars(users: AdminUser[]): MemberBar[] {
  const total = users.reduce((n, u) => n + u.used, 0)
  return users
    .map((u) => ({
      id: u.id,
      name: u.username,
      used: u.used,
      quota: u.quota,
      fillOfQuota: u.quota ? u.used / u.quota : null,
      share: total > 0 ? u.used / total : 0,
    }))
    .sort((a, b) => b.used - a.used)
}
