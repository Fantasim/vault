import type { FileRow, Folder } from '@/lib/api'
import { decryptFolderName, decryptMeta } from '@/lib/crypto'
import { KINDS, extOf, kindForExt, type Kind } from '@/components/ui/kinds'
import type { LibFile, LibFolder } from './types'

/** Opens one file row (names and details are locked with the member's meta key). Never throws: a row that cannot be read becomes "Unreadable file". */
export async function decodeFile(metaKey: CryptoKey, row: FileRow): Promise<LibFile> {
  try {
    const m = await decryptMeta(metaKey, row.meta, row.id)
    const name = m.name || 'Untitled'
    const kind: Kind = (KINDS as readonly string[]).includes(row.kind) ? row.kind : kindForExt(extOf(name))
    return {
      id: row.id,
      folder: row.folder,
      name,
      ext: row.ext || extOf(name),
      kind,
      type: m.type || 'application/octet-stream',
      size: typeof m.size === 'number' ? m.size : 0,
      sizeCt: row.size,
      chunks: row.chunks,
      created: row.created_at,
      taken: m.taken,
      mtime: m.mtime,
      w: m.w,
      h: m.h,
      dur: m.dur,
      smaller: m.smaller,
      title: m.title,
      artist: m.artist,
      album: m.album,
      thumb: row.thumb,
      light: row.light,
      open: row.open,
      keyWrap: row.key_wrap,
      rev: row.rev,
      deletedAt: row.deleted_at,
    }
  } catch {
    return {
      id: row.id,
      folder: row.folder,
      name: 'Unreadable file',
      ext: row.ext,
      kind: 'other',
      type: 'application/octet-stream',
      size: 0,
      sizeCt: row.size,
      chunks: row.chunks,
      created: row.created_at,
      thumb: false,
      keyWrap: row.key_wrap,
      deletedAt: row.deleted_at,
    }
  }
}

export async function decodeFolder(metaKey: CryptoKey, row: Folder): Promise<LibFolder> {
  let name = 'Unreadable folder'
  let open: boolean | undefined
  // Unlocked only when its name was sealed as an unlocked folder too: the server's word alone is not enough (PROTOCOL 4.8).
  for (const unlocked of row.open ? [true, false] : [false, true]) {
    try {
      name = await decryptFolderName(metaKey, row.name, row.id, unlocked)
      open = (row.open && unlocked) || undefined
      break
    } catch {
      // sealed the other way, or unreadable
    }
  }
  return { id: row.id, parent: row.parent, name, rev: row.rev, open, deletedAt: row.deleted_at }
}

/** Decodes in batches and lets the page breathe between them, so 100 000 files do not freeze the screen. */
export async function decodeMany<I, O>(items: I[], fn: (i: I) => Promise<O>, batch = 250): Promise<O[]> {
  const out: O[] = []
  for (let i = 0; i < items.length; i += batch) {
    const part = await Promise.all(items.slice(i, i + batch).map(fn))
    out.push(...part)
    if (i + batch < items.length) await yieldToMain()
  }
  return out
}

export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
