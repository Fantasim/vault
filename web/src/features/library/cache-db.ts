import { openDB, type IDBPDatabase } from 'idb'
import type { FileRow, Folder, IndexResponse } from '@/lib/api'
import { onSignOut } from './cleanup'

// The index as the server sent it (names and details still locked): a copy on this device so the list opens at once
// and works offline. Decrypted names are never written to disk.
const DB = 'vault-library'

let dbp: Promise<IDBPDatabase> | null = null
function db(): Promise<IDBPDatabase> {
  dbp ??= openDB(DB, 1, {
    upgrade(d) {
      d.createObjectStore('folders', { keyPath: 'id' })
      d.createObjectStore('files', { keyPath: 'id' })
      d.createObjectStore('state')
    },
  })
  return dbp
}

export interface CachedIndex {
  rev: number
  folders: Folder[]
  files: FileRow[]
}

export async function loadCache(userId: string): Promise<CachedIndex | null> {
  try {
    const d = await db()
    const owner = await d.get('state', 'user')
    if (owner !== userId) return null
    const rev = (await d.get('state', 'rev')) as number | undefined
    if (typeof rev !== 'number') return null
    const [folders, files] = await Promise.all([d.getAll('folders'), d.getAll('files')])
    return { rev, folders: folders as Folder[], files: files as FileRow[] }
  } catch {
    return null
  }
}

/** Stores one sync answer. `full` replaces everything (first sync, or a different member). */
export async function saveDelta(userId: string, resp: IndexResponse, full: boolean): Promise<void> {
  try {
    const d = await db()
    const tx = d.transaction(['folders', 'files', 'state'], 'readwrite')
    const folders = tx.objectStore('folders')
    const files = tx.objectStore('files')
    const state = tx.objectStore('state')
    // Requests on one transaction run in the order they are made, so they are all queued at once and awaited
    // together: a first sync of tens of thousands of files no longer waits a round trip per row.
    const ops: Promise<unknown>[] = []
    if (full) ops.push(folders.clear(), files.clear())
    for (const f of resp.folders) ops.push(folders.put(f))
    for (const f of resp.files) ops.push(files.put(f))
    for (const id of resp.removed.folders) ops.push(folders.delete(id))
    for (const id of resp.removed.files) ops.push(files.delete(id))
    ops.push(state.put(userId, 'user'), state.put(resp.rev, 'rev'))
    await Promise.all([...ops, tx.done])
  } catch {
    // The copy is only a speed-up; a failed write must never break the screen.
  }
}

export async function clearCache(): Promise<void> {
  try {
    const d = await db()
    const tx = d.transaction(['folders', 'files', 'state'], 'readwrite')
    await Promise.all([tx.objectStore('folders').clear(), tx.objectStore('files').clear(), tx.objectStore('state').clear()])
    await tx.done
  } catch {
    // nothing to clear
  }
}

onSignOut(clearCache)
