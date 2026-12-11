import { Camera, FilePlus2, FolderPlus, Image as ImageIcon } from 'lucide-react'
import { useRef, type ChangeEvent } from 'react'
import { Button, Sheet } from '@/components/ui'
import { addFiles } from '@/features/upload/engine'
import { entriesFromFiles } from '@/features/upload/entries'
import { closeDialog, openDialog, useDialogs } from './dialogs-store'

/**
 * The hidden file pickers behind "Add files" and the phone's Add sheet. `open.*()` must be called from a click.
 * Photos and videos use the phone's picker (and on iPhone the photo library); the camera input opens the camera.
 */
export function useAddPickers(folderId: string) {
  const files = useRef<HTMLInputElement>(null)
  const photos = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []) as (File & { path?: string })[]
    e.target.value = ''
    if (picked.length) void addFiles(entriesFromFiles(picked), { folderId })
  }
  const hidden = 'sr-only'
  const inputs = (
    <>
      <input ref={files} type="file" multiple tabIndex={-1} aria-hidden="true" className={hidden} onChange={onChange} data-testid="pick-files" />
      <input ref={photos} type="file" multiple accept="image/*,video/*" tabIndex={-1} aria-hidden="true" className={hidden} onChange={onChange} data-testid="pick-photos" />
      <input ref={camera} type="file" accept="image/*,video/*" capture="environment" tabIndex={-1} aria-hidden="true" className={hidden} onChange={onChange} data-testid="pick-camera" />
    </>
  )
  return {
    inputs,
    open: {
      files: () => files.current?.click(),
      photos: () => photos.current?.click(),
      camera: () => camera.current?.click(),
    },
  }
}

/** The phone's Add sheet (docs/mockup/obsidian M-Adding), opened by the Add button of the dock (app/shell/TabBar.tsx) with `openDialog({ type: 'add' })`. */
export function AddSheet({
  folderId,
  title,
  openPickers,
}: {
  folderId: string
  /** "Add to <folder name>" on a folder screen; "Add files" elsewhere, where it adds to the top level */
  title: string
  openPickers: ReturnType<typeof useAddPickers>['open']
}) {
  const main = useDialogs((s) => s.main)
  if (main?.type !== 'add') return null
  const tile = (label: string, icon: React.ReactNode, onClick: () => void) => (
    <button
      key={label}
      type="button"
      className="v-glass t-label flex h-28 flex-col items-center justify-center gap-3 rounded-tile text-text"
      onClick={() => {
        closeDialog()
        onClick()
      }}
    >
      {icon}
      {label}
    </button>
  )
  return (
    <Sheet open onOpenChange={(o) => !o && closeDialog()} title={title}>
      <div className="grid grid-cols-2 gap-3">
        {tile('Photos and videos', <ImageIcon size={28} strokeWidth={1.5} aria-hidden="true" />, openPickers.photos)}
        {tile('Files', <FilePlus2 size={28} strokeWidth={1.5} aria-hidden="true" />, openPickers.files)}
        {tile('Take a photo', <Camera size={28} strokeWidth={1.5} aria-hidden="true" />, openPickers.camera)}
        {tile('New folder', <FolderPlus size={28} strokeWidth={1.5} aria-hidden="true" />, () => openDialog({ type: 'new-folder', parent: folderId }))}
      </div>
      <Button variant="quiet" block onClick={closeDialog}>
        Cancel
      </Button>
    </Sheet>
  )
}
