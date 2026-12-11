import type { AddEntry } from './pre-add'

const JUNK = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])

/**
 * Turns picked or dropped files into entries. Dropped folders arrive from react-dropzone with a `path` such as
 * "/Italy 2025/Rome/forum.jpg" (a folder picker gives `webkitRelativePath`): every folder name above the file becomes
 * part of `path`, so the structure is kept. Operating-system litter files are left out.
 */
export function entriesFromFiles(files: (File & { path?: string })[]): AddEntry[] {
  const out: AddEntry[] = []
  for (const f of files) {
    if (JUNK.has(f.name.toLowerCase())) continue
    const raw = f.path && f.path.includes('/') ? f.path : f.webkitRelativePath || ''
    // react-dropzone gives a plain dropped file the path "./name": the "." is not a folder
    const parts = raw.split('/').filter((p) => p && p !== '.' && p !== '..')
    parts.pop() // the file's own name
    out.push({ file: f, path: parts })
  }
  return out
}
