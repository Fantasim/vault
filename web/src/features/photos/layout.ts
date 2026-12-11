import type { LibFile } from '@/features/library/types'

export type PhotoFilter = 'all' | 'photos' | 'videos'

/** The date a photo or video is filed under: taken, else the file's own date, else when it was added. */
export function dateOf(f: Pick<LibFile, 'taken' | 'mtime' | 'created'>): number {
  return f.taken ?? f.mtime ?? f.created
}

export function applyFilter<T extends Pick<LibFile, 'kind'>>(files: T[], filter: PhotoFilter): T[] {
  if (filter === 'photos') return files.filter((f) => f.kind === 'photo')
  if (filter === 'videos') return files.filter((f) => f.kind === 'video')
  return files
}

export interface MonthGroup {
  key: string // "2026-07"
  label: string // "July 2026"
  files: LibFile[]
}

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' })

/** Groups files (already newest first) by month; keeps their order. */
export function groupByMonth(files: LibFile[]): MonthGroup[] {
  const groups: MonthGroup[] = []
  for (const f of files) {
    const d = new Date(dateOf(f))
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.files.push(f)
    else groups.push({ key, label: MONTH.format(d), files: [f] })
  }
  return groups
}

export type Row =
  | { type: 'header'; key: string; label: string; count: number }
  | { type: 'cells'; key: string; files: LibFile[] }

/** Flattens groups into virtualizable rows: a header row, then rows of `cols` thumbnails. */
export function toRows(groups: MonthGroup[], cols: number): Row[] {
  const rows: Row[] = []
  const n = Math.max(1, cols)
  for (const g of groups) {
    rows.push({ type: 'header', key: `h-${g.key}`, label: g.label, count: g.files.length })
    for (let i = 0; i < g.files.length; i += n) {
      rows.push({ type: 'cells', key: `c-${g.key}-${i}`, files: g.files.slice(i, i + n) })
    }
  }
  return rows
}

/** How many square thumbnails fit a width: at least 3 on a phone, each at least `min` wide. */
export function columnsFor(width: number, gap = 4, min = 132): number {
  if (width <= 0) return 3
  return Math.max(3, Math.floor((width + gap) / (min + gap)))
}
