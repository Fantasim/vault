// CONTRACT between the files/upload feature (which implements the library), the viewers, the photos/music
// views, compression and admin screens (which consume it). Implemented in src/features/library/*.
// Everything here is already decrypted on this device; the server never sees names.
import type { Kind } from '@/components/ui/kinds'

export interface LibFolder {
  id: string
  parent: string // '' = top level
  name: string
  rev: number
  open?: boolean // unlocked by the member (PROTOCOL 4.8), and so is everything below it: see unlockedRoot() in derive.ts
  deletedAt?: number // ms; present while in Recently deleted
}

export interface LibFile {
  id: string
  folder: string // '' = top level
  name: string // decrypted, full name with extension
  ext: string // lower case, no dot, '' if none
  kind: Kind
  type: string // MIME from meta
  size: number // plain bytes (meta.size)
  sizeCt: number // stored bytes (server size)
  chunks: number
  created: number // ms, server created_at
  taken?: number // ms, date taken if known (Photos view sorts by taken ?? mtime ?? created)
  mtime?: number
  w?: number
  h?: number
  dur?: number // seconds, audio/video
  smaller?: boolean // made smaller before adding
  title?: string // music: from the song's tags; '' = read, it has none; undefined = never read
  artist?: string
  album?: string
  thumb: boolean // server holds a thumbnail
  light?: { id: string; size: number } // its light copy (features/light): id and plain bytes
  open?: boolean // in an unlocked folder: the server has its key and sends songs and videos ready to play
  keyWrap: string // key_wrap as stored; unwrap with getFileKey()
  rev?: number // the server's change counter of this row (a shared folder resends a file's row when it moved on)
  deletedAt?: number
}

export type LibStatus = 'loading' | 'ready' | 'offline-cache' | 'error'

export interface LibrarySnapshot {
  status: LibStatus
  folders: ReadonlyMap<string, LibFolder>
  files: ReadonlyMap<string, LibFile>
}

// Hooks (src/features/library/hooks.ts), all re-render on change:
//   useLibrary(): LibrarySnapshot
//   useFolderContents(folderId: string): { folders: LibFolder[]; files: LibFile[] }  // not in the bin, sorted by name
//   useFolderPath(folderId: string): LibFolder[]                                    // root-to-leaf, for breadcrumbs
//   useBin(): { folders: LibFolder[]; files: LibFile[] }                            // trash roots only (folders carry their files count via binFolderFiles(id))
//   usePhotos(): LibFile[]                                                          // photos+videos not in the bin, newest first by taken ?? mtime ?? created
//   useMusicFolders(): { folder: LibFolder; tracks: LibFile[] }[]                   // every folder holding audio files (direct children)
// Actions (src/features/library/ops.ts), all optimistic with rollback and plain-words toast on failure:
//   createFolder(parent, name, unlocked?): Promise<LibFolder>
//   unlockFolder(id, password) / lockFolder(id)
//   renameFile(id, name) / renameFolder(id, name)
//   saveTrackTags(id, tags)                                                         // silent: a song's tags into its details
//   moveItems({ files, folders, to })
//   trashItems({ files, folders }) / restoreItems(...) / purgeItems(...) / purgeAll()
// File access (src/features/library/access.ts):
//   getFileKey(file: LibFile): Promise<CryptoKey>                       // unwraps key_wrap with metaKey
//   openStream(file: LibFile): Promise<{ url: string; forget(): void }> // service-worker URL, supports Range
//   loadThumbUrl(file: LibFile): Promise<string | undefined>            // decrypted blob: URL, cached; undefined if none
//   downloadFile(file: LibFile) / downloadMany(files: LibFile[], folders?: LibFolder[], zipName?: string)
