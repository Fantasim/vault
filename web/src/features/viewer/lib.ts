// The ONLY place the viewers, Photos and Music import the library from. The FILES fork implements these modules
// (see src/features/library/types.ts); tests mock this file.
export { useLibrary, useFolderPath, usePhotos, useMusicFolders } from '@/features/library/hooks'
export { openStream, loadThumbUrl, getFileKey, downloadFile, downloadMany, backfillThumb } from '@/features/library/access'
export { trashItems, restoreItems } from '@/features/library/ops'

import type { LibFile } from '@/features/library/types'
import { useLibraryStore } from '@/features/library/store'

/** A file by id, outside React (the music engine). */
export function getFile(id: string): LibFile | undefined {
  return useLibraryStore.getState().files.get(id)
}

/** The files fork listens for this and shows its Details panel (last downloads). */
export function openDetails(file: Pick<LibFile, 'id'>): void {
  window.dispatchEvent(new CustomEvent('vault:details', { detail: { fileId: file.id } }))
}

/** The files fork listens for this and shows its "Move to…" dialog. */
export function requestMove(files: string[], folders: string[] = []): void {
  window.dispatchEvent(new CustomEvent('vault:move', { detail: { files, folders } }))
}
