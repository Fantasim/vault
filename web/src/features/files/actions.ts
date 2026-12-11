import { ApiError } from '@/lib/api'
import { toast } from '@/components/ui/feedback'
import { downloadFile, downloadMany } from '@/features/library/access'
import { pathLabel } from '@/features/library/derive'
import { NameClashError, moveItems, restoreItems, trashItems } from '@/features/library/ops'
import { useLibraryStore } from '@/features/library/store'
import type { LibFile, LibFolder } from '@/features/library/types'
import { useViewer } from '@/features/viewer/store'
import { useUi } from '@/lib/state'
import { askClash } from './dialogs-store'

/** Opens a file in the viewer, stepping through `siblings` (the folder's files, or search results). */
export function openFile(file: LibFile, siblings: LibFile[]): void {
  const i = siblings.findIndex((f) => f.id === file.id)
  useViewer.getState().open(siblings.map((f) => f.id), Math.max(0, i))
}

export function selectedItems(): { files: LibFile[]; folders: LibFolder[] } {
  const s = useLibraryStore.getState()
  const sel = useUi.getState().selected
  const files: LibFile[] = []
  const folders: LibFolder[] = []
  for (const id of sel) {
    const f = s.files.get(id)
    if (f) files.push(f)
    else {
      const d = s.folders.get(id)
      if (d) folders.push(d)
    }
  }
  return { files, folders }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function describeCount(files: number, folders: number): string {
  if (files && folders) return plural(files + folders, 'item', 'items')
  if (folders) return plural(folders, 'folder', 'folders')
  return plural(files, 'file', 'files')
}

/** Move with "Keep both / Cancel" on a same-name clash, and an Undo that puts everything back where it was. */
export async function moveWithUndo(fileIds: string[], folderIds: string[], to: string): Promise<boolean> {
  const s = useLibraryStore.getState()
  const origin = new Map<string, string>()
  for (const id of fileIds) origin.set(id, s.files.get(id)?.folder ?? '')
  for (const id of folderIds) origin.set(id, s.folders.get(id)?.parent ?? '')
  const dest = pathLabel(s.folders, to)
  try {
    try {
      await moveItems({ files: fileIds, folders: folderIds, to })
    } catch (e) {
      if (!(e instanceof NameClashError)) throw e
      const keep = await askClash(e.clashes.map((c) => c.name), dest)
      if (!keep) return false
      await moveItems({ files: fileIds, folders: folderIds, to }, { keepBoth: true })
    }
  } catch (e) {
    if (e instanceof ApiError && e.code === 'cycle') {
      toast.error("A folder can't go inside itself.")
      return false
    }
    return false // ops already showed the reason
  }
  const moved = describeCount(fileIds.length, folderIds.length)
  toast(`Moved ${moved} to ${dest}`, {
    action: {
      label: 'Undo',
      onClick: () => {
        const byParent = new Map<string, { files: string[]; folders: string[] }>()
        for (const [id, parent] of origin) {
          const g = byParent.get(parent) ?? { files: [], folders: [] }
          if (fileIds.includes(id)) g.files.push(id)
          else g.folders.push(id)
          byParent.set(parent, g)
        }
        for (const [parent, g] of byParent) void moveItems({ files: g.files, folders: g.folders, to: parent }, { keepBoth: true }).catch(() => undefined)
      },
    },
  })
  return true
}

export async function trashWithUndo(fileIds: string[], folderIds: string[]): Promise<void> {
  try {
    await trashItems({ files: fileIds, folders: folderIds })
  } catch {
    return
  }
  toast(`${describeCount(fileIds.length, folderIds.length)} moved to Recently deleted`, {
    action: { label: 'Undo', onClick: () => void restoreItems({ files: fileIds, folders: folderIds }).catch(() => undefined) },
  })
}

/** One file goes straight to disk; several files or folders become one .zip. */
export async function downloadItems(files: LibFile[], folders: LibFolder[]): Promise<void> {
  if (files.length === 1 && folders.length === 0) return downloadFile(files[0]!)
  await downloadMany(files, folders)
}
