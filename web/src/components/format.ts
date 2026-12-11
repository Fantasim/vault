/** Sizes as people read them, decimal like Hetzner, iPhone and disk labels: 1 KB = 1000 bytes, labelled KB, MB, GB, TB. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let v = n
  let i = 0
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000
    i++
  }
  if (i === 0) return `${Math.round(v)} B`
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2
  let s = v.toFixed(digits)
  if (s.includes('.')) s = s.replace(/\.?0+$/, '')
  return `${s} ${units[i]}`
}

/** "4 h", "9 min": for the bin's countdown. */
export function formatDuration(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const DATE_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** "14 Jul" this year, "14 Jul 2025" otherwise. */
export function formatDate(ms: number, now = Date.now()): string {
  const d = new Date(ms)
  return d.getFullYear() === new Date(now).getFullYear() ? DATE.format(d) : DATE_YEAR.format(d)
}

export function percent(used: number, total: number | null): number {
  return total ? Math.min(100, Math.round((used / total) * 100)) : 0
}
