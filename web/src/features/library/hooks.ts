import { useMemo } from 'react'
import { useLibraryStore, getIndex } from './store'
import { byName, folderPath } from './derive'
import type { LibFile, LibFolder, LibrarySnapshot } from './types'

export function useLibrary(): LibrarySnapshot {
  const status = useLibraryStore((s) => s.status)
  const folders = useLibraryStore((s) => s.folders)
  const files = useLibraryStore((s) => s.files)
  return useMemo(() => ({ status, folders, files }), [status, folders, files])
}

function useIndex() {
  const folders = useLibraryStore((s) => s.folders)
  const files = useLibraryStore((s) => s.files)
  return useMemo(() => getIndex({ folders, files }), [folders, files])
}

const NONE = { folders: [] as LibFolder[], files: [] as LibFile[] }

/** Folders and files directly inside a folder ("" = top level), not in the bin, sorted by name. */
export function useFolderContents(folderId: string): { folders: LibFolder[]; files: LibFile[] } {
  const idx = useIndex()
  return idx.children.get(folderId) ?? NONE
}

/** Root-to-leaf folders for breadcrumbs. */
export function useFolderPath(folderId: string): LibFolder[] {
  const folders = useLibraryStore((s) => s.folders)
  return useMemo(() => folderPath(folders, folderId), [folders, folderId])
}

/** What Recently deleted shows: items whose parent is not itself deleted. */
export function useBin(): { folders: LibFolder[]; files: LibFile[] } {
  const idx = useIndex()
  return useMemo(() => ({ folders: idx.binFolders, files: idx.binFiles }), [idx])
}

/** Number of files inside a deleted folder (all depths). */
export function binFolderFiles(id: string): number {
  return getIndex().binFolderFiles.get(id) ?? 0
}

export function usePhotos(): LibFile[] {
  return useIndex().photos
}

export function useMusicFolders(): { folder: LibFolder; tracks: LibFile[] }[] {
  return useIndex().music
}

/** All live folders, sorted by name (for the Move to… tree). */
export function useAllFolders(): LibFolder[] {
  const folders = useLibraryStore((s) => s.folders)
  return useMemo(() => [...folders.values()].filter((f) => !f.deletedAt).sort(byName), [folders])
}

export function useFile(id: string | undefined): LibFile | undefined {
  return useLibraryStore((s) => (id ? s.files.get(id) : undefined))
}
