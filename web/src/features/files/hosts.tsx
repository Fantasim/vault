import { useEffect } from 'react'
import { useMe } from '@/lib/api'
import { useSession } from '@/lib/state'
import { DetailsHost } from '@/features/details/DetailsHost'
import { openDetails } from '@/features/details'
import { startLibrary, stopLibrary } from '@/features/library/store'
import { UploadDialogs } from '@/features/upload/UploadDialogs'
import { UploadPanel } from '@/features/upload/UploadPanel'
import { DownloadsPanel } from './DownloadsPanel'
import { moveWithUndo } from './actions'
import { FilesDialogs } from './FilesDialogs'
import { openDialog } from './dialogs-store'
import { DRAG_TYPE } from './ItemViews'
import { ShareHost } from '@/features/share/ShareHost'

/**
 * Mounted once in the app shell: starts the member's file list as soon as the keys are on this device, and holds the
 * things that float above every screen (adding panel, downloads, details, dialogs).
 */
export function FilesHosts() {
  const keys = useSession((s) => s.keys)
  const userId = useMe().data?.user.id
  useSidebarDrop()
  useViewerEvents()
  useEffect(() => {
    if (keys && userId !== undefined) void startLibrary(String(userId), keys.metaKey)
    else if (!keys) stopLibrary()
  }, [keys, userId])
  return (
    <>
      <UploadPanel />
      <UploadDialogs />
      <DownloadsPanel />
      <DetailsHost />
      <FilesDialogs />
      <ShareHost />
    </>
  )
}

/**
 * Dropping dragged items on "My files" in the sidebar moves them to the top level. The sidebar belongs to the app
 * shell, so this listens at the document instead of editing it.
 */
export function useSidebarDrop(): void {
  useEffect(() => {
    const target = (e: DragEvent) => (e.target as HTMLElement | null)?.closest?.('nav[aria-label="Main"] a[href="/"]') as HTMLElement | null
    const mine = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes(DRAG_TYPE))
    const hi = 'bg-gold-wash outline-2 outline-gold'.split(' ')
    const over = (e: DragEvent) => {
      const a = target(e)
      if (!a || !mine(e)) return
      e.preventDefault()
      a.classList.add(...hi)
    }
    const leave = (e: DragEvent) => target(e)?.classList.remove(...hi)
    const drop = (e: DragEvent) => {
      const a = target(e)
      if (!a || !mine(e)) return
      e.preventDefault()
      a.classList.remove(...hi)
      try {
        const p = JSON.parse(e.dataTransfer!.getData(DRAG_TYPE)) as { files: string[]; folders: string[] }
        void moveWithUndo(p.files, p.folders, '')
      } catch {
        // not ours
      }
    }
    document.addEventListener('dragover', over)
    document.addEventListener('dragleave', leave)
    document.addEventListener('drop', drop)
    return () => {
      document.removeEventListener('dragover', over)
      document.removeEventListener('dragleave', leave)
      document.removeEventListener('drop', drop)
    }
  }, [])
}

/**
 * The viewers sit below the files screens, so they ask for Details and Move with window events instead of importing
 * them: `vault:details` {fileId} and `vault:move` {files, folders}.
 */
export function useViewerEvents(): void {
  useEffect(() => {
    const details = (e: Event) => {
      const fileId = (e as CustomEvent<{ fileId?: string }>).detail?.fileId
      if (fileId) openDetails({ id: fileId })
    }
    const move = (e: Event) => {
      const d = (e as CustomEvent<{ files?: string[]; folders?: string[] }>).detail
      openDialog({ type: 'move', files: d?.files ?? [], folders: d?.folders ?? [] })
    }
    window.addEventListener('vault:details', details)
    window.addEventListener('vault:move', move)
    return () => {
      window.removeEventListener('vault:details', details)
      window.removeEventListener('vault:move', move)
    }
  }, [])
}
