import { Camera, FilePlus2, FolderPlus, Image as ImageIcon, Plus } from 'lucide-react'
import { useRef, type ChangeEvent } from 'react'
import { Sheet } from '@/components/ui'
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

/** The phone's Add sheet (docs/mockup M-Adding). */
export function AddSheet({ folderId, openPickers }: { folderId: string; openPickers: ReturnType<typeof useAddPickers>['open'] }) {
  const main = useDialogs((s) => s.main)
  if (main?.type !== 'add') return null
  const row = (label: string, icon: React.ReactNode, onClick: () => void, note?: string) => (
    <button
      key={label}
      type="button"
      className="flex min-h-14 items-center gap-4 rounded-control px-2 text-left text-base hover:bg-white/5"
      onClick={() => {
        closeDialog()
        onClick()
      }}
    >
      {icon}
      <span className="flex flex-col">
        {label}
        {note ? <span className="text-small text-muted">{note}</span> : null}
      </span>
    </button>
  )
  return (
    <Sheet open onOpenChange={(o) => !o && closeDialog()} title="Add to this folder">
      <div className="flex flex-col">
        {row('Photos and videos', <ImageIcon className="size-6 text-mint" aria-hidden="true" />, openPickers.photos)}
        {row('Take a photo or video', <Camera className="size-6 text-mint" aria-hidden="true" />, openPickers.camera)}
        {row('Files', <FilePlus2 className="size-6 text-mint" aria-hidden="true" />, openPickers.files)}
        {row('New folder', <FolderPlus className="size-6 text-mint" aria-hidden="true" />, () => openDialog({ type: 'new-folder', parent: folderId }))}
      </div>
      <p className="text-small text-muted">Whole folders can be added from a computer.</p>
    </Sheet>
  )
}

/** The round Add button floating over the phone's tab bar. */
export function AddFab({ onClick, disabled, raised }: { onClick: () => void; disabled?: boolean; raised?: boolean }) {
  return (
    <button
      type="button"
      aria-label="Add files"
      disabled={disabled}
      onClick={onClick}
      className={`fixed right-5 z-30 inline-flex size-14 items-center justify-center rounded-full bg-mint text-ink shadow-float hover:bg-mint-hover disabled:bg-track disabled:text-muted md:hidden ${raised ? 'bottom-44' : 'bottom-28'}`}
    >
      <Plus className="size-7" strokeWidth={2.4} aria-hidden="true" />
    </button>
  )
}
