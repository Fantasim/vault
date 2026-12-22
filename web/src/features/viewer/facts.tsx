import { Calendar, Clock, Database, Folder, List, LockOpen, Maximize2, Minimize2, Shield, type LucideIcon } from 'lucide-react'
import { formatBytes } from '@/components/format'
import { KIND_ICON } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { LANGUAGE_LABEL, languageFor } from './limits'

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const HOUR = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

/** "14 July 2026, 18:42" */
export function formatWhen(ms: number): string {
  const d = new Date(ms)
  return `${DAY.format(d)}, ${HOUR.format(d)}`
}

/** A count the way the screens write it: "1 482" (a no-break space between the thousands). */
export function formatCount(n: number): string {
  return n.toLocaleString('en-US').replace(/,/g, ' ')
}

/** "5:48" or "1:02:03" */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

const KIND_NOUN: Record<LibFile['kind'], string> = {
  photo: 'Photo',
  video: 'Video',
  music: 'Music',
  pdf: 'PDF',
  text: 'Text',
  data: 'Data',
  code: 'Code',
  archive: 'Archive',
  other: 'File',
}

const EXT_WORD: Record<string, string> = { jpg: 'JPEG', jpeg: 'JPEG', md: 'Markdown', markdown: 'Markdown' }

/** "Photo (HEIC)", "Code (Go)", "Data (JSON)", "PDF": what kind of file this is, in one short line. */
export function kindLine(file: Pick<LibFile, 'kind' | 'ext' | 'name'>): string {
  const noun = KIND_NOUN[file.kind]
  if (file.kind === 'pdf') return noun
  if (file.kind === 'code') {
    const lang = LANGUAGE_LABEL[languageFor(file.ext, file.name)]
    return lang ? `${noun} (${lang})` : noun
  }
  const word = EXT_WORD[file.ext] ?? file.ext.toUpperCase()
  return word ? `${noun} (${word})` : noun
}

/** What a viewer learns about the file once it has read it: "3 pages", "214 lines", "42 rows · 5 columns". */
export interface Extra {
  icon: 'pages' | 'lines' | 'rows' | 'items'
  text: string
}

export interface FactRow {
  key: string
  icon: LucideIcon
  label: string
  value: string
  /** The full text when the value is clipped */
  title?: string
}

export const EXTRA_ICON: Record<Extra['icon'], LucideIcon> = {
  pages: KIND_ICON.text,
  lines: List,
  rows: List,
  items: List,
}

/** What protects a file that a link of the member still opens (the file itself, or a folder above it). */
const SHARED_PROTECTION = 'Sealed, you and people with the link'

/** Who can open this file, in one line. */
export function protectionOf(file: LibFile, shared: boolean): string {
  if (file.open) return shared ? 'Unlocked, and shared by link' : 'Unlocked, the server can open it'
  return shared ? SHARED_PROTECTION : 'Sealed, only you'
}

/** The facts of the details panel, as the boards list them: icon plus one value each. */
export function fileFacts(file: LibFile, folderPath: string[], extra: Extra | null, shared = false): FactRow[] {
  const rows: FactRow[] = []
  const date = file.taken ?? file.mtime
  const sized = Boolean(file.w && file.h)
  if (file.kind === 'photo' || file.kind === 'video') {
    if (date) rows.push({ key: 'date', icon: Calendar, label: 'Date', value: formatWhen(date) })
    if (file.dur) rows.push({ key: 'length', icon: Clock, label: 'Length', value: clock(file.dur) })
    if (sized) rows.push({ key: 'dims', icon: Maximize2, label: 'Dimensions', value: `${file.w} × ${file.h}` })
    if (!date && !sized) rows.push({ key: 'kind', icon: KIND_ICON[file.kind], label: 'Kind', value: kindLine(file) })
  } else {
    rows.push({ key: 'kind', icon: KIND_ICON[file.kind], label: 'Kind', value: kindLine(file) })
  }
  rows.push({ key: 'size', icon: Database, label: 'Size', value: formatBytes(file.size) })
  if (file.smaller) rows.push({ key: 'smaller', icon: Minimize2, label: 'Made smaller', value: 'Made smaller' })
  if (extra) rows.push({ key: 'extra', icon: EXTRA_ICON[extra.icon], label: 'Contents', value: extra.text })
  rows.push({
    key: 'folder',
    icon: Folder,
    label: 'Folder',
    value: folderPath[folderPath.length - 1] ?? 'My files',
    title: ['My files', ...folderPath].join(' › '),
  })
  rows.push({ key: 'sealed', icon: file.open ? LockOpen : Shield, label: 'Protection', value: protectionOf(file, shared) })
  return rows
}
