import { KIND_LABEL } from '@/components/ui/kinds'
import type { DownloadEntry } from '@/lib/api'

const KIND_ONE: Record<string, string> = {
  photo: 'Photo',
  video: 'Video',
  music: 'Music',
  pdf: 'PDF document',
  text: 'Text',
  data: 'Data file',
  code: 'Code',
  archive: 'ZIP archive',
  other: 'File',
}

export function kindLine(ext: string, kind: string): string {
  const base = KIND_ONE[kind] ?? KIND_LABEL[kind as keyof typeof KIND_LABEL] ?? 'File'
  return ext && kind !== 'pdf' ? `${base} (${ext.toUpperCase()})` : base
}

const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
const WHEN_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** "9 Dec, 14:02", with the year when it is not this one. */
export function TIME(ms: number, now = Date.now()): string {
  return (new Date(ms).getFullYear() === new Date(now).getFullYear() ? WHEN : WHEN_YEAR).format(new Date(ms))
}

export function howText(how: DownloadEntry['how']): string {
  return how === 'folder' ? 'In a folder download' : how === 'page' ? 'Whole file read in the page' : 'Single file'
}

export function outcome(e: DownloadEntry): { label: string; tone: 'ok' | 'warn' } {
  if (e.complete) return { label: 'Complete', tone: 'ok' }
  const pct = e.size > 0 ? Math.max(1, Math.min(99, Math.round((e.sent / e.size) * 100))) : 0
  return { label: `Partial, ${pct} %`, tone: 'warn' }
}

/** 4:12 or 1:02:30 */
export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short' })

/** Downloads per month over the last six months (this one included), the first and last month's name, and the total. */
export function sixMonths(rows: DownloadEntry[], now = Date.now()): { values: number[]; axis: [string, string]; total: number } {
  const today = new Date(now)
  const starts = Array.from({ length: 6 }, (_, i) => new Date(today.getFullYear(), today.getMonth() - (5 - i), 1).getTime())
  const values = starts.map(() => 0)
  let total = 0
  for (const e of rows) {
    if (e.at < starts[0]! || e.at > now) continue
    let i = starts.length - 1
    while (i > 0 && e.at < starts[i]!) i--
    values[i]!++
    total++
  }
  return { values, axis: [MONTH.format(new Date(starts[0]!)), MONTH.format(new Date(starts[5]!))], total }
}
