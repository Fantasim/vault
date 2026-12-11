import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { formatBytes, formatDate } from '@/components/format'
import type { LibFile, LibFolder } from '@/features/library/types'
import { loadThumbUrl } from '@/features/library/access'

/** True on phones: the layout switches to bottom sheets and tabs below 768 px (Tailwind `md`). */
export function useIsPhone(): boolean {
  const q = '(max-width: 767px)'
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(q).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const m = window.matchMedia(q)
    const on = () => setPhone(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return phone
}

/** True while the window is at least `px` wide (the folder screen shows its right column from 1024). */
export function useMinWidth(px: number): boolean {
  const q = `(min-width: ${px}px)`
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(q).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [q])
  return wide
}

// ---- sorting, remembered on this device ----
export type SortKey = 'name' | 'added' | 'size' | 'kind'
export const SORT_LABEL: Record<SortKey, string> = { name: 'Name', added: 'Date added', size: 'Size', kind: 'Type' }

interface SortState {
  key: SortKey
  desc: boolean
  set: (key: SortKey, desc?: boolean) => void
}
const SORT_KEY = 'vault.sort'
function readSort(): { key: SortKey; desc: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as { key?: string; desc?: boolean } | null
    if (v && (v.key === 'name' || v.key === 'added' || v.key === 'size' || v.key === 'kind')) return { key: v.key, desc: Boolean(v.desc) }
  } catch {
    // fall through
  }
  return { key: 'name', desc: false }
}
export const useSort = create<SortState>((set) => ({
  ...readSort(),
  set: (key, desc) =>
    set((s) => {
      const next = { key, desc: desc ?? (key === s.key ? !s.desc : key === 'added' || key === 'size') }
      try {
        localStorage.setItem(SORT_KEY, JSON.stringify(next))
      } catch {
        // storage unavailable
      }
      return next
    }),
}))

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function sortFiles(files: LibFile[], key: SortKey, desc: boolean): LibFile[] {
  const dir = desc ? -1 : 1
  const out = [...files]
  out.sort((a, b) => {
    let c = 0
    if (key === 'name') c = collator.compare(a.name, b.name)
    else if (key === 'added') c = a.created - b.created
    else if (key === 'size') c = a.size - b.size
    else c = a.kind.localeCompare(b.kind) || collator.compare(a.name, b.name)
    return c * dir || collator.compare(a.name, b.name)
  })
  return out
}

export function sortFolders(folders: LibFolder[], key: SortKey, desc: boolean): LibFolder[] {
  const out = [...folders]
  out.sort((a, b) => (key === 'added' || key === 'size' ? 0 : collator.compare(a.name, b.name) * (key === 'name' && desc ? -1 : 1)) || collator.compare(a.name, b.name))
  return out
}

// ---- small formatters ----
/** 4:12 or 1:02:30 */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}

/** "4.2 MB · 14 Jul": what a tile tells on hover. */
export function metaLine(f: LibFile): string {
  return `${formatBytes(f.size)} · ${formatDate(f.taken ?? f.created)}`
}

/** "Itinerary.pdf" is "Itinerary" + ".pdf" (a trailing part up to 10 characters counts as the ending). */
export function splitName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot > 0 && name.length - dot <= 11) return { base: name.slice(0, dot), ext: name.slice(dot) }
  return { base: name, ext: '' }
}

/** Pictures and videos are drawn as their picture (no name); any other file, even one with a preview, is its icon and name. */
export function drawsPicture(f: LibFile): boolean {
  return f.thumb && (f.kind === 'photo' || f.kind === 'video')
}

/** Decrypted thumbnail URL for a file ("" while loading or when it has none). */
export function useThumbUrl(file: LibFile): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined)
  useEffect(() => {
    let alive = true
    if (!file.thumb) {
      setUrl(undefined)
      return
    }
    void loadThumbUrl(file).then((u) => {
      if (alive) setUrl(u)
    })
    return () => {
      alive = false
    }
  }, [file.id, file.thumb])
  return url
}

/** Splits `text` around the first match of `query` (case-insensitive) for highlighting. */
export function splitMatch(text: string, query: string): [string, string, string] {
  const q = query.trim().toLowerCase()
  if (!q) return [text, '', '']
  const i = text.toLowerCase().indexOf(q)
  if (i < 0) return [text, '', '']
  return [text.slice(0, i), text.slice(i, i + q.length), text.slice(i + q.length)]
}
