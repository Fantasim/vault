import { useRouter } from '@tanstack/react-router'
import { Download, FolderInput, Info, Share2, Trash2, X } from 'lucide-react'
import { forwardRef, useEffect, useMemo, useRef, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react'
import { Button, Fact, IconButton, ScrollArea, Sheet, Tip, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import type { LibFile } from '@/features/library/types'
import type { BarAction } from './extras'
import { fileFacts, type Extra } from './facts'
import * as lib from './lib'
import { DownloadsSection } from '@/features/details/Downloads'
import { formatBytes } from '@/components/format'
import { useUi } from '@/lib/state'
import { useIsPhone } from '@/lib/viewport'
import { useViewer } from './store'
import { openShare } from '@/features/share/store'
import { useCoveringShare } from '@/features/share/queries'
import { useThumb } from './useThumb'

// The pieces both windows share: the gallery (photos and videos, on yet-another-react-lightbox) and the frame around
// every other file. Layout and looks live in viewer.css (.vw-*); the boards are D-ViewPhoto and M-Files.

/** Download, Share, Move to…, Delete on the open file. Delete can be undone from the toast. */
export function useFileActions(file: LibFile) {
  return useMemo(
    () => ({
      download: () => void lib.downloadFile(file),
      share: () => openShare({ kind: 'file', id: file.id }),
      move: () => lib.requestMove([file.id]),
      remove: async () => {
        try {
          await lib.trashItems({ files: [file.id], folders: [] })
          toast('Moved to Recently deleted', {
            action: { label: 'Undo', onClick: () => void lib.restoreItems({ files: [file.id], folders: [] }) },
          })
        } catch {
          toast("Couldn't delete it. Try again.")
        }
      },
    }),
    [file],
  )
}

// ---------------------------------------------------------------- buttons on the picture

export const CloseButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function CloseButton({ className, ...rest }, ref) {
  const phone = useIsPhone()
  return (
    <Tip label="Close" side="bottom">
      <IconButton ref={ref} {...rest} aria-label="Close" tip={false} size={phone ? 'phone' : 'md'} className={cn('vw-close v-float', className)}>
        <X size={phone ? 22 : 24} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
    </Tip>
  )
})

/** The round arrow beside the picture; it is not drawn at the ends of the list. */
export function StepButton({ dir, label, onClick }: { dir: -1 | 1; label: string; onClick: () => void }) {
  return (
    <Tip label={label} side={dir < 0 ? 'right' : 'left'}>
      <IconButton aria-label={label} tip={false} className={cn('v-float', dir < 0 ? 'vw-prev' : 'vw-next')} onClick={onClick}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={dir < 0 ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
        </svg>
      </IconButton>
    </Tip>
  )
}

/** One icon of the floating bar, with its name in a tooltip. */
export function BarIcon({ action }: { action: BarAction }) {
  return (
    <Tip label={action.label} side="top">
      <IconButton aria-label={action.label} aria-pressed={action.pressed} aria-expanded={action.expanded} variant="quiet" tip={false} disabled={action.disabled} onClick={action.onClick}>
        {action.icon}
      </IconButton>
    </Tip>
  )
}

export const ICON = { size: 24, strokeWidth: 1.75 } as const

/** Share, Move to…, Delete, Details: the actions every file of the member has, as the end of the floating bar. */
export function standardActions(
  file: { share: () => void; move: () => void; remove: () => void },
  details: { open: boolean; toggle: () => void },
): BarAction[] {
  return [
    { id: 'share', label: 'Share', icon: <Share2 {...ICON} aria-hidden="true" />, onClick: file.share },
    { id: 'move', label: 'Move to…', icon: <FolderInput {...ICON} aria-hidden="true" />, onClick: file.move },
    { id: 'delete', label: 'Delete', icon: <Trash2 {...ICON} aria-hidden="true" />, onClick: file.remove },
    {
      id: 'details',
      label: 'Details',
      icon: <Info {...ICON} aria-hidden="true" />,
      onClick: details.toggle,
      expanded: details.open,
    },
  ]
}

/** The one floating glass bar at the bottom of the picture. `wide` stretches it over the whole stage (video controls). */
export function FloatingBar({ children, wide, barRef, label = 'Actions' }: { children: ReactNode; wide?: boolean; barRef?: Ref<HTMLDivElement>; label?: string }) {
  return (
    <div className="vw-bar">
      <div ref={barRef} role="toolbar" aria-label={label} className={cn('v-viewerbar v-float', wide && 'vw-bar-wide')}>
        {children}
      </div>
    </div>
  )
}

/** Actions after a separator, the way the boards draw them. */
export function BarActions({ actions, lead }: { actions: BarAction[]; lead?: boolean }) {
  return (
    <>
      {lead ? <span className="v-sep" aria-hidden="true" /> : null}
      {actions.map((a) => (
        <BarIcon key={a.id} action={a} />
      ))}
    </>
  )
}

/** A visitor of a shared link on a computer: the file's name and size, quietly, top left beside Close. */
export function VisitorFileName({ file }: { file: Pick<LibFile, 'name' | 'size'> }) {
  return (
    <div className="vw-file" data-testid="visitor-file">
      <b title={file.name}>{file.name}</b>
      <span>{formatBytes(file.size)}</span>
    </div>
  )
}

/** A visitor's one action in the bar on a computer: Save, as a word and an icon (no riddle of icons). */
export function VisitorSave({ onSave }: { onSave: () => void }) {
  return (
    <Button variant="primary" icon={<Download size={22} strokeWidth={2} aria-hidden="true" />} onClick={onSave}>
      Save
    </Button>
  )
}

/** The visitor's phone bar (a shared link): the one Save, nothing else. */
export function VisitorDock({ onSave }: { onSave: () => void }) {
  return (
    <div className="vw-dock v-float" role="toolbar" aria-label="Actions">
      <button type="button" className="v-act v-act--primary" aria-label="Save" onClick={onSave}>
        <Download size={22} strokeWidth={2} aria-hidden="true" />
        Save
      </button>
    </div>
  )
}

/** The phone's bar: an icon over a 13 px word, because a phone has no tooltips. */
export function PhoneDock({
  onDownload,
  onShare,
  onMove,
  onDelete,
  details,
}: {
  onDownload: () => void
  onShare: () => void
  onMove: () => void
  onDelete: () => void
  details: { open: boolean; toggle: () => void }
}) {
  const item = (label: string, word: string, icon: ReactNode, onClick: () => void, extra?: { primary?: boolean; expanded?: boolean }) => (
    <button
      type="button"
      className={cn('v-act', extra?.primary && 'v-act--primary')}
      aria-label={label}
      aria-expanded={extra?.expanded}
      onClick={onClick}
    >
      {icon}
      {word}
    </button>
  )
  return (
    <div className="vw-dock v-float" role="toolbar" aria-label="Actions">
      {item('Download', 'Download', <Download size={22} strokeWidth={2} aria-hidden="true" />, onDownload, { primary: true })}
      {item('Share', 'Share', <Share2 size={22} strokeWidth={1.75} aria-hidden="true" />, onShare)}
      {item('Move to…', 'Move', <FolderInput size={22} strokeWidth={1.75} aria-hidden="true" />, onMove)}
      {item('Delete', 'Delete', <Trash2 size={22} strokeWidth={1.75} aria-hidden="true" />, onDelete)}
      {item('Details', 'Details', <Info size={22} strokeWidth={1.75} aria-hidden="true" />, details.toggle, { expanded: details.open })}
    </div>
  )
}

// ---------------------------------------------------------------- filmstrip

function Thumb({ file, n, current, onPick }: { file: LibFile; n: number; current: boolean; onPick: () => void }) {
  const url = useThumb(file)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (current) ref.current?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [current])
  return (
    <button
      ref={ref}
      type="button"
      className="v-thumb"
      aria-label={`${file.kind === 'video' ? 'Video' : 'Photo'} ${n}`}
      aria-current={current ? 'true' : undefined}
      onClick={onPick}
    >
      {url ? <img src={url} alt="" draggable={false} /> : <span aria-hidden="true" className="vw-thumb-empty" />}
    </button>
  )
}

/**
 * The little pictures before the actions. Only the ones around the open file exist (a folder can hold thousands),
 * and the strip keeps the open one in the middle.
 */
export function Filmstrip({ files, index, onPick, reach }: { files: LibFile[]; index: number; onPick: (i: number) => void; reach: number }) {
  const from = Math.max(0, index - reach)
  const to = Math.min(files.length, index + reach + 1)
  return (
    <div className="vw-strip" role="group" aria-label="Photos and videos">
      {files.slice(from, to).map((f, k) => (
        <Thumb key={f.id} file={f} n={from + k + 1} current={from + k === index} onPick={() => onPick(from + k)} />
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- details

function Downloads({ file }: { file: LibFile }) {
  const q = lib.useDownloads(file.id)
  return <DownloadsSection rows={q.data ?? []} loading={q.isLoading} error={q.isError ? q.error : null} listClassName="max-h-64" />
}

/** Closes the viewer and opens the file's folder with the file highlighted. */
function useShowInFolder(file: LibFile): () => void {
  const router = useRouter({ warn: false })
  return () => {
    useViewer.getState().close()
    useUi.getState().setReveal(file.id)
    void router?.navigate(file.folder ? { to: '/f/$folderId', params: { folderId: file.folder } } : { to: '/' })
  }
}

function FactList({ file, extra }: { file: LibFile; extra: Extra | null }) {
  const showInFolder = useShowInFolder(file)
  const path = lib.useFolderPath(file.folder)
  const shared = !!useCoveringShare(file)
  const rows = fileFacts(
    file,
    path.map((f) => f.name),
    extra,
    shared,
  )
  return (
    <div className="flex flex-col gap-3.5">
      {rows.map((r) => {
        const fact = (
          <Fact key={r.key} icon={<r.icon size={22} strokeWidth={1.75} />} label={r.label}>
            {r.title ? <span title={r.title}>{r.value}</span> : r.value}
          </Fact>
        )
        // The folder is also the way to it: it closes the viewer and shows the file in its folder
        return r.key === 'folder' ? (
          <button key={r.key} type="button" aria-label={`Show in folder: ${r.value}`} className="-mx-2 rounded-chip px-2 py-1 text-left transition-colors duration-150 ease-out hover:bg-glass-hover" onClick={showInFolder}>
            {fact}
          </button>
        ) : (
          fact
        )
      })}
    </div>
  )
}

function Body({ file, extra }: { file: LibFile; extra: Extra | null }) {
  return (
    <>
      <FactList file={file} extra={extra} />
      <Downloads file={file} />
    </>
  )
}

/** The facts and the downloads, in a floating glass panel on the right (a computer). The one Download button is pinned at its foot. */
export function DetailsPanel({ file, position, extra, onDownload }: { file: LibFile; position?: { n: number; of: number }; extra: Extra | null; onDownload: () => void }) {
  return (
    <aside aria-label="Details" data-testid="gallery-info" className="vw-panel v-float">
      <div className="flex flex-col gap-1.5">
        <span className="v-muted text-[15px]">{position && position.of > 1 ? `${position.n} of ${position.of}` : ''}</span>
        <h2 className="t-title vw-name" title={file.name}>
          {file.name}
        </h2>
      </div>
      <ScrollArea className="flex min-h-0 flex-1 flex-col gap-[26px]">
        <Body file={file} extra={extra} />
      </ScrollArea>
      <Button variant="primary" size="lg" block onClick={onDownload} icon={<Download size={22} strokeWidth={2} aria-hidden="true" />} className="flex-none">
        Download
      </Button>
    </aside>
  )
}

/** The same facts as a bottom sheet (a phone). */
export function DetailsSheet({
  file,
  extra,
  onDownload,
  onClose,
}: {
  file: LibFile
  extra: Extra | null
  onDownload: () => void
  onClose: () => void
}) {
  return (
    // A sheet that is open inside the gallery must not let the arrow keys or Escape reach it.
    <div onKeyDown={(e) => e.stopPropagation()} className="contents">
      <Sheet
        open
        onOpenChange={(o) => (o ? undefined : onClose())}
        title={file.name}
        className="v-viewer vw-sheet"
        actions={
          <Button variant="primary" onClick={onDownload} icon={<Download size={22} strokeWidth={2} aria-hidden="true" />}>
            Download
          </Button>
        }
      >
        <div role="group" aria-label="Details" data-testid="gallery-info" className="flex flex-col gap-[26px]">
          <Body file={file} extra={extra} />
        </div>
      </Sheet>
    </div>
  )
}
