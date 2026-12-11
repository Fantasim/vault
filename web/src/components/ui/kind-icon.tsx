import { Archive, File, FileCode, FileText, Film, Folder, Image, Music, Table, TextAlignStart, type LucideIcon } from 'lucide-react'
import { cn } from './cn'
import type { Kind } from './kinds'

/** One icon per kind of file (docs/mockup/obsidian/ICONS.md): the kind is told by the icon, never by a colour. */
export const KIND_ICON: Record<Kind | 'folder', LucideIcon> = {
  folder: Folder,
  photo: Image,
  video: Film,
  music: Music,
  pdf: FileText,
  text: TextAlignStart,
  data: Table,
  code: FileCode,
  archive: Archive,
  other: File,
}

/** The stroke thins as the icon grows: 24 px at 1.75, 34 px (a folder) at 1.5, 44 px (a file tile) at 1.25. */
export function strokeFor(size: number): number {
  return size >= 40 ? 1.25 : size >= 30 ? 1.5 : 1.75
}

/** The icon of a kind of file (or a folder), drawn in the colour of the text around it. */
export function KindIcon({
  kind,
  size = 24,
  className,
}: {
  kind: Kind | 'folder'
  /** 24 by default; 34 for a folder, 44 inside a file tile */
  size?: number
  className?: string
}) {
  const Icon = KIND_ICON[kind]
  return <Icon size={size} strokeWidth={strokeFor(size)} className={cn(className)} aria-hidden="true" />
}
