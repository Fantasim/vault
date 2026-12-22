import type { LibFile, LibFolder } from './types'

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
/** Stands in for the top level in the Music view: loose songs there still make a playlist. */
export const ROOT_MUSIC: LibFolder = { id: '~root', parent: '', name: 'My files', rev: 0 }

export const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name)

export interface LibIndex {
  /** Live (not in the bin) folders and files by parent folder id ("" = top level), each list sorted by name */
  children: Map<string, { folders: LibFolder[]; files: LibFile[] }>
  /** What shows in Recently deleted: items whose parent is not itself deleted */
  binFolders: LibFolder[]
  binFiles: LibFile[]
  /** Files inside each deleted root folder (all depths) */
  binFolderFiles: Map<string, number>
  /** Photos and videos, newest first by taken, then mtime, then added */
  photos: LibFile[]
  /** Folders holding audio files directly, with their tracks */
  music: { folder: LibFolder; tracks: LibFile[] }[]
}

const EMPTY = { folders: [] as LibFolder[], files: [] as LibFile[] }
export const emptyChildren = () => EMPTY

export function whenOf(f: LibFile): number {
  return f.taken ?? f.mtime ?? f.created
}

export function buildIndex(folders: ReadonlyMap<string, LibFolder>, files: ReadonlyMap<string, LibFile>): LibIndex {
  const children = new Map<string, { folders: LibFolder[]; files: LibFile[] }>()
  const slot = (id: string) => {
    let s = children.get(id)
    if (!s) {
      s = { folders: [], files: [] }
      children.set(id, s)
    }
    return s
  }
  const binFolders: LibFolder[] = []
  const binFiles: LibFile[] = []
  const deletedKids = new Map<string, { folders: LibFolder[]; files: LibFile[] }>()
  const deletedSlot = (id: string) => {
    let s = deletedKids.get(id)
    if (!s) {
      s = { folders: [], files: [] }
      deletedKids.set(id, s)
    }
    return s
  }
  const photos: LibFile[] = []
  const audioBy = new Map<string, LibFile[]>()

  for (const f of folders.values()) {
    if (!f.deletedAt) slot(f.parent).folders.push(f)
    else {
      const p = f.parent ? folders.get(f.parent) : undefined
      // Part of the parent's trashing only when both went to the bin in the same moment; an item deleted earlier
      // stays a bin item of its own (otherwise it would vanish from the list but keep counting toward the space)
      if (!p || !p.deletedAt || p.deletedAt !== f.deletedAt) binFolders.push(f)
      else deletedSlot(f.parent).folders.push(f)
    }
  }
  for (const f of files.values()) {
    if (!f.deletedAt) {
      slot(f.folder).files.push(f)
      if (f.kind === 'photo' || f.kind === 'video') photos.push(f)
      else if (f.kind === 'music') {
        const l = audioBy.get(f.folder)
        if (l) l.push(f)
        else audioBy.set(f.folder, [f])
      }
    } else {
      const p = f.folder ? folders.get(f.folder) : undefined
      if (!p || !p.deletedAt || p.deletedAt !== f.deletedAt) binFiles.push(f)
      else deletedSlot(f.folder).files.push(f)
    }
  }
  for (const s of children.values()) {
    s.folders.sort(byName)
    s.files.sort(byName)
  }
  binFolders.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
  binFiles.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
  photos.sort((a, b) => whenOf(b) - whenOf(a))

  const binFolderFiles = new Map<string, number>()
  const count = (id: string): number => {
    const s = deletedKids.get(id)
    if (!s) return 0
    let n = s.files.length
    for (const k of s.folders) n += count(k.id)
    return n
  }
  for (const f of binFolders) binFolderFiles.set(f.id, count(f.id))

  const music: LibIndex['music'] = []
  for (const [fid, tracks] of audioBy) {
    // Music kept loose at the top level is a playlist too, called "My files" (its id can never be a real folder id)
    const folder = fid === '' ? ROOT_MUSIC : folders.get(fid)
    if (!folder || folder.deletedAt) continue
    tracks.sort(byName)
    music.push({ folder, tracks })
  }
  music.sort((a, b) => byName(a.folder, b.folder))
  return { children, binFolders, binFiles, binFolderFiles, photos, music }
}

/** Root-to-leaf folders for a folder id ("" gives an empty list). Stops if a folder is missing. */
export function folderPath(folders: ReadonlyMap<string, LibFolder>, id: string): LibFolder[] {
  const out: LibFolder[] = []
  let cur = id
  const seen = new Set<string>()
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const f = folders.get(cur)
    if (!f) break
    out.unshift(f)
    cur = f.parent
  }
  return out
}

/** The highest unlocked folder at or above `id`: everything in it is unlocked (PROTOCOL 4.8). Undefined = locked. */
export function unlockedRoot(folders: ReadonlyMap<string, LibFolder>, id: string): LibFolder | undefined {
  return folderPath(folders, id).find((f) => f.open)
}

/** "Family › Summer 2026", or "My files" for the top level. */
export function pathLabel(folders: ReadonlyMap<string, LibFolder>, id: string): string {
  const p = folderPath(folders, id)
  return p.length ? p.map((f) => f.name).join(' › ') : 'My files'
}

/** True when `candidate` is `id` itself or sits anywhere below it. */
export function isInside(folders: ReadonlyMap<string, LibFolder>, candidate: string, id: string): boolean {
  let cur = candidate
  const seen = new Set<string>()
  while (cur && !seen.has(cur)) {
    if (cur === id) return true
    seen.add(cur)
    cur = folders.get(cur)?.parent ?? ''
  }
  return false
}

/** Every folder id at or below `id` (live or not). */
export function descendantFolders(folders: ReadonlyMap<string, LibFolder>, id: string): string[] {
  const kids = new Map<string, string[]>()
  for (const f of folders.values()) {
    const l = kids.get(f.parent)
    if (l) l.push(f.id)
    else kids.set(f.parent, [f.id])
  }
  const out: string[] = []
  const stack = [id]
  while (stack.length) {
    const cur = stack.pop()!
    out.push(cur)
    for (const k of kids.get(cur) ?? []) stack.push(k)
  }
  return out
}

/** "Budget.csv" -> "Budget (2).csv" until it is not in `taken` (lower-cased names). */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name.toLowerCase())) return name
  const dot = name.lastIndexOf('.')
  const hasExt = dot > 0 && name.length - dot <= 11
  const base = hasExt ? name.slice(0, dot) : name
  const ext = hasExt ? name.slice(dot) : ''
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${base} (${i})${ext}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${base} (${Date.now()})${ext}`
}
