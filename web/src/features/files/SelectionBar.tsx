import { Download, Ellipsis, FolderInput, ListChecks, Share2, Trash2, X } from 'lucide-react'
import { useEffect } from 'react'
import { IconButton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useUi } from '@/lib/state'
import { downloadItems, selectedItems } from './actions'
import { openDialog } from './dialogs-store'
import { openShare } from '@/features/share/store'

function useBulk() {
  const select = useUi((s) => s.selectMany)
  return {
    move: () => {
      const s = selectedItems()
      openDialog({ type: 'move', files: s.files.map((f) => f.id), folders: s.folders.map((f) => f.id) })
    },
    download: () => {
      const s = selectedItems()
      void downloadItems(s.files, s.folders)
    },
    remove: () => {
      const s = selectedItems()
      openDialog({ type: 'delete', files: s.files.map((f) => f.id), folders: s.folders.map((f) => f.id) })
    },
    /** Share is for one item at a time (a link opens one file or one folder). */
    share: () => {
      const s = selectedItems()
      if (s.files.length + s.folders.length !== 1) return
      openShare(s.files[0] ? { kind: 'file', id: s.files[0].id } : { kind: 'folder', id: s.folders[0]!.id })
    },
    more: () => {
      const s = selectedItems()
      const item = s.files[0] ? ({ kind: 'file', file: s.files[0] } as const) : s.folders[0] ? ({ kind: 'folder', folder: s.folders[0] } as const) : null
      if (item) openDialog({ type: 'actions', item })
    },
    select,
  }
}

/**
 * The floating bar of a selection on a computer (docs/mockup/obsidian D-FilesStates): "2 selected", then Download,
 * Move to…, Delete as icons with their names in tooltips, then Select all and Clear. It floats at the bottom of the
 * file area. On a phone the same actions are in the page header and the bar above the dock (`PhoneSelection`).
 */
export function SelectionBar({ order }: { order: string[] }) {
  const selected = useUi((s) => s.selected)
  const clear = useUi((s) => s.clearSelection)
  const bulk = useBulk()
  if (selected.size === 0) return null
  return (
    <div role="toolbar" aria-label="Selected items" className="v-viewerbar v-float absolute bottom-5 max-md:hidden left-1/2 z-[var(--z-inline)] -translate-x-1/2 gap-1 pr-3 pl-5">
      <strong aria-live="polite" className="t-label whitespace-nowrap">
        {selected.size} selected
      </strong>
      <span className="v-sep" />
      <IconButton variant="quiet" aria-label="Download" onClick={bulk.download} tipSide="top">
        <Download size={24} aria-hidden="true" />
      </IconButton>
      {selected.size === 1 ? (
        <IconButton variant="quiet" aria-label="Share" onClick={bulk.share} tipSide="top">
          <Share2 size={24} aria-hidden="true" />
        </IconButton>
      ) : null}
      <IconButton variant="quiet" aria-label="Move to…" onClick={bulk.move} tipSide="top">
        <FolderInput size={24} aria-hidden="true" />
      </IconButton>
      <IconButton variant="quiet" aria-label="Delete" onClick={bulk.remove} tipSide="top">
        <Trash2 size={24} aria-hidden="true" />
      </IconButton>
      <span className="v-sep" />
      {selected.size < order.length ? (
        <IconButton variant="quiet" aria-label="Select all" onClick={() => bulk.select(order)} tipSide="top">
          <ListChecks size={24} aria-hidden="true" />
        </IconButton>
      ) : null}
      <IconButton variant="quiet" aria-label="Clear selection" onClick={clear} tipSide="top">
        <X size={24} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

/** Phone: the header while something is selected: Cancel, "2 selected", Select all. */
export function PhoneSelectionHeader({ order }: { order: string[] }) {
  const selected = useUi((s) => s.selected)
  const clear = useUi((s) => s.clearSelection)
  const select = useUi((s) => s.selectMany)
  return (
    <div role="toolbar" aria-label="Selected items" className="flex min-h-12 items-center gap-3">
      <IconButton aria-label="Cancel" size="phone" tip={false} onClick={clear}>
        <X size={22} aria-hidden="true" />
      </IconButton>
      <strong aria-live="polite" className="v-page-title flex-1">
        {selected.size} selected
      </strong>
      {selected.size < order.length ? (
        <IconButton aria-label="Select all" size="phone" tip={false} onClick={() => select(order)}>
          <ListChecks size={22} aria-hidden="true" />
        </IconButton>
      ) : null}
    </div>
  )
}

/** Phone: the bar above the dock, icon over a 13 px word because a phone has no tooltips. One item also offers More (rename, details). */
export function PhoneSelectionBar() {
  const count = useUi((s) => s.selected.size)
  const bulk = useBulk()
  const showing = count > 0
  // Toasts share this spot above the dock: while the bar is up they stack above it (styles/base.css)
  useEffect(() => {
    if (!showing) return
    document.documentElement.dataset.phoneBar = ''
    return () => {
      delete document.documentElement.dataset.phoneBar
    }
  }, [showing])
  if (!showing) return null
  const act = (label: string, icon: React.ReactNode, onClick: () => void, className?: string) => (
    <button type="button" className={cn('v-act', className)} onClick={onClick}>
      {icon}
      {label}
    </button>
  )
  return (
    <div role="toolbar" aria-label="Actions for selected items" className="v-dock v-tabbar v-float z-[var(--z-panel)] gap-1 px-2 md:hidden" style={{ bottom: 'var(--dock-clear)' }}>
      {act('Download', <Download size={22} aria-hidden="true" />, bulk.download)}
      {count === 1 ? act('Share', <Share2 size={22} aria-hidden="true" />, bulk.share) : null}
      {act('Move to…', <FolderInput size={22} aria-hidden="true" />, bulk.move)}
      {act('Delete', <Trash2 size={22} aria-hidden="true" />, bulk.remove)}
      {count === 1 ? act('More', <Ellipsis size={22} aria-hidden="true" />, bulk.more) : null}
    </div>
  )
}
