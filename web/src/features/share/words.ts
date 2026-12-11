// Plain words for links (docs/mockup/SPEC.md "Words"): how long a link still works, how often it was opened.
import { formatDate } from '@/components/format'
import type { Share } from '@/lib/api'
import { DAY_MS, standing } from './model'

const HOUR_MS = 60 * 60 * 1000

/** "6 days left", "5 hours left", "Never ends", "Ended". */
export function timeLeftText(s: Pick<Share, 'stopped_at' | 'expires_at'>, now = Date.now()): string {
  if (!standing(s, now)) return 'Ended'
  if (s.expires_at === undefined) return 'Never ends'
  const left = s.expires_at - now
  // Counted up, so a 7-day link made a minute ago says "7 days left" and a 1-day link "24 hours left".
  if (left > DAY_MS) return `${Math.ceil(left / DAY_MS)} days left`
  const h = Math.max(1, Math.ceil(left / HOUR_MS))
  return `${h} ${h === 1 ? 'hour' : 'hours'} left`
}

/** How much of its time a link has left, 0 to 100 (100 for a link with no end). */
export function timeLeftPercent(s: Pick<Share, 'stopped_at' | 'expires_at' | 'created_at'>, now = Date.now()): number {
  if (!standing(s, now)) return 0
  if (s.expires_at === undefined) return 100
  const whole = s.expires_at - s.created_at
  return whole > 0 ? Math.max(2, Math.min(100, ((s.expires_at - now) / whole) * 100)) : 0
}

/** "until 18 Dec" or "no end date". */
export function untilText(s: Pick<Share, 'expires_at'>, now = Date.now()): string {
  return s.expires_at === undefined ? 'no end date' : `until ${formatDate(s.expires_at, now)}`
}

/** "Not opened yet", "Opened once", "Opened 3 times". */
export function opensText(n: number): string {
  if (n <= 0) return 'Not opened yet'
  return n === 1 ? 'Opened once' : `Opened ${n} times`
}

/** "1 204" (a thin space between thousands, as the other figures of the app). */
export function count(n: number): string {
  return new Intl.NumberFormat('en-GB').format(n).replace(/,/g, ' ')
}

/** "File", "Folder · 23 files". */
export function whatText(s: Pick<Share, 'kind' | 'files'>): string {
  return s.kind === 'file' ? 'File' : `Folder · ${count(s.files)} ${s.files === 1 ? 'file' : 'files'}`
}

/** The line under "Shared links" in Settings and More: "2 links work", "Nothing is shared". */
export function linksSub(n: number | undefined): string | undefined {
  if (n === undefined) return undefined
  if (n === 0) return 'Nothing is shared'
  return n === 1 ? '1 link works' : `${count(n)} links work`
}
