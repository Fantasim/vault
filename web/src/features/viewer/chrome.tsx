import { Download, FolderInput, Info, Trash2, X } from 'lucide-react'
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import { createContext, forwardRef, useContext, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode, type Ref } from 'react'
import { Bars, Button, Fact, IconButton, ScrollArea, Sheet, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import type { LibFile } from '@/features/library/types'
import type { BarAction } from './extras'
import { fileFacts, type Extra } from './facts'
import * as lib from './lib'
import { useThumb } from './useThumb'

// The pieces both windows share: the gallery (photos and videos, on yet-another-react-lightbox) and the frame around
// every other file. Layout and looks live in viewer.css (.vw-*); the boards are D-ViewPhoto and M-Files.

const PHONE = '(max-width: 47.99rem)'

/** True on a phone-width screen (the layout with the sheet and the icon-over-word bar). */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const m = window.matchMedia(PHONE)
    const on = () => setPhone(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return phone
}

/** The window itself: tooltips and menus are drawn inside it, so they are dark in both themes like the rest of it. */
export const ViewerRoot = createContext<HTMLElement | null>(null)

type Side = 'top' | 'bottom' | 'left' | 'right'

/** The name of an icon in a tooltip (the look of components/ui Tip), drawn inside the viewer. */
export function ViewerTip({ label, side = 'top', children }: { label: string; side?: Side; children: ReactElement }) {
  const root = useContext(ViewerRoot)
  return (
    <BaseTooltip.Root
      onOpenChange={(_open, details) => {
        // A name bubble must never swallow Escape: it closes the bubble and the window at once.
        if (details.reason === 'escape-key') details.allowPropagation()
      }}
    >
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal container={root}>
        <BaseTooltip.Positioner side={side} sideOffset={10} collisionPadding={8} className="z-[10000]">
          <BaseTooltip.Popup aria-hidden="true" className="v-tip v-float v-tip-pop">
            {label}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}

/** Download, Move to…, Delete on the open file. Delete can be undone from the toast. */
export function useFileActions(file: LibFile) {
  return useMemo(
    () => ({
      download: () => void lib.downloadFile(file),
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
    <ViewerTip label="Close" side="bottom">
      <IconButton ref={ref} {...rest} aria-label="Close" tip={false} size={phone ? 'phone' : 'md'} className={cn('vw-close v-float', className)}>
        <X size={phone ? 22 : 24} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
    </ViewerTip>
  )
})

/** The round arrow beside the picture; it is not drawn at the ends of the list. */
export function StepButton({ dir, label, onClick }: { dir: -1 | 1; label: string; onClick: () => void }) {
  return (
    <ViewerTip label={label} side={dir < 0 ? 'right' : 'left'}>
      <IconButton aria-label={label} tip={false} className={cn('v-float', dir < 0 ? 'vw-prev' : 'vw-next')} onClick={onClick}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={dir < 0 ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
        </svg>
      </IconButton>
    </ViewerTip>
  )
}

/** One icon of the floating bar, with its name in a tooltip. */
export function BarIcon({ action }: { action: BarAction }) {
  return (
    <ViewerTip label={action.label}>
      <IconButton aria-label={action.label} aria-pressed={action.pressed} aria-expanded={action.expanded} variant="quiet" tip={false} disabled={action.disabled} onClick={action.onClick}>
        {action.icon}
      </IconButton>
    </ViewerTip>
  )
}

export const ICON = { size: 24, strokeWidth: 1.75 } as const

/** Move to…, Delete, Details: the actions every file has, as the end of the floating bar. */
export function standardActions(
  file: { move: () => void; remove: () => void },
  details: { open: boolean; toggle: () => void },
): BarAction[] {
  return [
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

/** The phone's bar: an icon over a 13 px word, because a phone has no tooltips. */
export function PhoneDock({ onDownload, onMove, onDelete, details }: { onDownload: () => void; onMove: () => void; onDelete: () => void; details: { open: boolean; toggle: () => void } }) {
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

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short' })

/** How many times the file was downloaded in each of the last six months (from the list of its last downloads). */
export function downloadsByMonth(times: number[], now = Date.now()): { values: number[]; first: string; last: string; total: number } {
  const end = new Date(now)
  const starts: number[] = []
  for (let k = 5; k >= 0; k--) starts.push(new Date(end.getFullYear(), end.getMonth() - k, 1).getTime())
  const values = starts.map(() => 0)
  for (const t of times) {
    for (let i = starts.length - 1; i >= 0; i--) {
      if (t >= starts[i]!) {
        values[i] = (values[i] ?? 0) + 1
        break
      }
    }
  }
  return {
    values,
    first: MONTH.format(starts[0]),
    last: MONTH.format(starts[starts.length - 1]),
    total: values.reduce((a, b) => a + b, 0),
  }
}

function DownloadsChart({ file }: { file: LibFile }) {
  const q = lib.useDownloads(file.id)
  const chart = useMemo(() => downloadsByMonth((q.data ?? []).map((e) => e.at)), [q.data])
  const label = q.isError
    ? 'Downloads are not available right now'
    : `Downloaded ${chart.total} ${chart.total === 1 ? 'time' : 'times'} in the last 6 months`
  return (
    <div className="flex flex-col gap-2.5">
      <span className="v-hint">Downloads</span>
      <ViewerTip label={label}>
        <div tabIndex={0} className="rounded-tip outline-offset-4">
          <Bars values={chart.values} label={label} axis={[chart.first, chart.last]} height={56} />
        </div>
      </ViewerTip>
    </div>
  )
}

function FactList({ file, extra }: { file: LibFile; extra: Extra | null }) {
  const path = lib.useFolderPath(file.folder)
  const rows = fileFacts(
    file,
    path.map((f) => f.name),
    extra,
  )
  return (
    <div className="flex flex-col gap-3.5">
      {rows.map((r) => (
        <Fact key={r.key} icon={<r.icon size={22} strokeWidth={1.75} />} label={r.label}>
          {r.title ? <span title={r.title}>{r.value}</span> : r.value}
        </Fact>
      ))}
    </div>
  )
}

function Body({ file, extra }: { file: LibFile; extra: Extra | null }) {
  return (
    <>
      <FactList file={file} extra={extra} />
      <DownloadsChart file={file} />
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
