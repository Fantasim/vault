import { useVirtualizer } from '@tanstack/react-virtual'
import { Check, Download, FolderInput, Image as ImageIcon, Play, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, EmptyState, FileTile, HoverTip, IconButton, ScrollArea, Sealed, Segmented, Skeleton, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { Page, PageHeader } from '@/components/page'
import { openDialog } from '@/features/files/dialogs-store'
import { useIsPhone } from '@/features/files/shared'
import type { LibFile } from '@/features/library/types'
import { useMe } from '@/lib/api'
import { usePlayerActive } from '@/features/music/store'
import * as lib from '@/features/viewer/lib'
import { useViewer } from '@/features/viewer/store'
import { useThumb } from '@/features/viewer/useThumb'
import { applyFilter, columnsFor, groupByMonth, toRows, type PhotoFilter } from './layout'
import { MonthScrubber } from './MonthScrubber'

const GAP = 8
/** A month heading row: the heading, 12 px under it, and 22 px above it (none above the first one). */
const HEADER_H = 62
const HEADER_FIRST_H = 40

const headerHeight = (index: number) => (index === 0 ? HEADER_FIRST_H : HEADER_H)

function clock(sec: number): string {
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Cell({
  file,
  size,
  phone,
  selecting,
  selected,
  onOpen,
  onToggle,
}: {
  file: LibFile
  size: number
  phone: boolean
  selecting: boolean
  selected: boolean
  onOpen: () => void
  onToggle: () => void
}) {
  const url = useThumb(file)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const longPressed = useRef(false)
  return (
    <div
      className={cn('v-tile group shrink-0 rounded-control md:rounded-chip', selected && 'outline-2 outline-offset-3 outline-gold')}
      style={{ width: size, height: size }}
    >
      {/* Tiles carry no text: the name shows on hover (a phone has no hover), a video shows its length. */}
      <HoverTip content={file.name} disabled={phone}>
        <button
          type="button"
          aria-label={`${file.kind === 'video' ? 'Video' : 'Photo'} ${file.name}${selecting ? (selected ? ', selected' : '') : ''}`}
          className="absolute inset-0 rounded-[inherit] focus-visible:outline-offset-[-3px]"
          onClick={() => {
            if (longPressed.current) {
              longPressed.current = false
              return
            }
            if (selecting) onToggle()
            else onOpen()
          }}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse') return
            longPressed.current = false
            timer.current = setTimeout(() => {
              longPressed.current = true
              onToggle()
            }, 450)
          }}
          onPointerUp={() => clearTimeout(timer.current)}
          onPointerLeave={() => clearTimeout(timer.current)}
          onPointerCancel={() => clearTimeout(timer.current)}
          onContextMenu={(e) => {
            if (longPressed.current) e.preventDefault()
          }}
        >
          {url ? <img src={url} alt="" className="size-full object-cover" draggable={false} loading="lazy" /> : <FileTile kind={file.kind} ext={file.ext} size="fill" />}
          {file.kind === 'video' ? (
            <span className="v-badge">
              <Play size={14} className="fill-current" aria-hidden="true" />
              {file.dur ? clock(file.dur) : 'Video'}
            </span>
          ) : null}
        </button>
      </HoverTip>
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={`Select ${file.name}`}
        onClick={onToggle}
        className={cn(
          'absolute top-1.5 right-1.5 flex size-9 items-center justify-center rounded-full',
          !selecting && !selected && 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:hidden',
        )}
      >
        <span
          aria-hidden="true"
          className={cn('flex size-7 items-center justify-center rounded-full', selected ? 'bg-gold text-bg' : 'border-2 border-text/70 bg-bg/40')}
        >
          {selected ? <Check size={16} strokeWidth={2.5} /> : null}
        </span>
      </button>
    </div>
  )
}

/** What the member can do with the tiles they ticked: a floating bar over the grid (icons and tooltips on a computer, icon over a word on a phone). */
function SelectionBar({
  count,
  phone,
  onDownload,
  onMove,
  onDelete,
  onClear,
}: {
  count: number
  phone: boolean
  onDownload: () => void
  onMove: () => void
  onDelete: () => void
  onClear: () => void
}) {
  const label = <strong className="t-label whitespace-nowrap pr-2 tabular-nums">{count} selected</strong>
  if (phone) {
    return (
      <div role="toolbar" aria-label="Selected photos" className="v-float absolute inset-x-0 bottom-3 z-10 flex h-[76px] items-center gap-1 rounded-panel pr-2 pl-4">
        {label}
        <button type="button" className="v-act" onClick={onDownload}>
          <Download size={22} aria-hidden="true" />
          Download
        </button>
        <button type="button" className="v-act" aria-label="Move to…" onClick={onMove}>
          <FolderInput size={22} aria-hidden="true" />
          Move
        </button>
        <button type="button" className="v-act" onClick={onDelete}>
          <Trash2 size={22} aria-hidden="true" />
          Delete
        </button>
        <IconButton variant="quiet" size="phone" aria-label="Clear selection" onClick={onClear}>
          <X size={22} aria-hidden="true" />
        </IconButton>
      </div>
    )
  }
  return (
    <div role="toolbar" aria-label="Selected photos" className="v-viewerbar v-float absolute bottom-5 left-1/2 z-10 -translate-x-1/2 gap-1 pr-3 pl-5">
      {label}
      <span className="v-sep" />
      <IconButton variant="quiet" aria-label="Download" tipSide="top" onClick={onDownload}>
        <Download size={24} aria-hidden="true" />
      </IconButton>
      <IconButton variant="quiet" aria-label="Move to…" tipSide="top" onClick={onMove}>
        <FolderInput size={24} aria-hidden="true" />
      </IconButton>
      <IconButton variant="quiet" aria-label="Delete" tipSide="top" onClick={onDelete}>
        <Trash2 size={24} aria-hidden="true" />
      </IconButton>
      <span className="v-sep" />
      <IconButton variant="quiet" aria-label="Clear selection" tipSide="top" onClick={onClear}>
        <X size={24} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

/** Photos: every photo and video of every folder by date, in a virtualized grid under month headings. */
export function PhotosView() {
  const library = lib.useLibrary()
  const all = lib.usePhotos()
  const phone = useIsPhone()
  const paused = Boolean(useMe().data?.disabled)
  const playerOn = usePlayerActive()
  const [filter, setFilter] = useState<PhotoFilter>('all')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const host = useRef<HTMLDivElement>(null)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  // The All / Photos / Videos switch only means something when there are both kinds.
  const mixed = useMemo(() => {
    let p = false
    let v = false
    for (const f of all) {
      if (f.kind === 'video') v = true
      else p = true
      if (p && v) return true
    }
    return false
  }, [all])
  const shownFilter: PhotoFilter = mixed ? filter : 'all'
  const files = useMemo(() => applyFilter(all, shownFilter), [all, shownFilter])
  const ids = useMemo(() => files.map((f) => f.id), [files])
  const cols = columnsFor(width, GAP)
  const size = width > 0 ? Math.floor((width - GAP * (cols - 1)) / cols) : 120
  const groups = useMemo(() => groupByMonth(files), [files])
  const rows = useMemo(() => toRows(groups, cols), [groups, cols])
  // For the scrubber: the row of each month heading, and the month each row belongs to.
  const { headRows, monthOfRow } = useMemo(() => {
    const heads: number[] = []
    const of: number[] = []
    rows.forEach((r, i) => {
      if (r.type === 'header') heads.push(i)
      of.push(heads.length - 1)
    })
    return { headRows: heads, monthOfRow: of }
  }, [rows])

  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [files.length === 0])

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    estimateSize: (i) => (rows[i]?.type === 'header' ? headerHeight(i) : size + GAP),
    overscan: 6,
    getItemKey: (i) => rows[i]!.key,
  })
  useEffect(() => virt.measure(), [size, cols, virt])
  const month = Math.max(0, monthOfRow[virt.range?.startIndex ?? 0] ?? 0)

  const selecting = selected.size > 0
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const picked = files.filter((f) => selected.has(f.id))

  async function remove() {
    const list = picked.map((f) => f.id)
    try {
      await lib.trashItems({ files: list, folders: [] })
      setSelected(new Set())
      toast(`Moved ${list.length} ${list.length === 1 ? 'item' : 'items'} to Recently deleted`, {
        action: { label: 'Undo', onClick: () => void lib.restoreItems({ files: list, folders: [] }) },
      })
    } catch {
      toast("Couldn't delete. Try again.")
    }
  }

  const filterSwitch = (className: string) => (
    <Segmented
      aria-label="Show"
      className={className}
      value={shownFilter}
      onValueChange={(v) => {
        setFilter(v)
        setSelected(new Set())
      }}
      options={[
        { value: 'all', label: 'All' },
        { value: 'photos', label: 'Photos' },
        { value: 'videos', label: 'Videos' },
      ]}
    />
  )

  return (
    // flex-1 + size containment: the shell's content column has no min-height of 0 yet, so without them a long grid would stretch the page instead of scrolling inside
    <Page fill className="flex-1 [contain:size]">
      <PageHeader
        title="Photos"
        aside={phone || !mixed ? null : filterSwitch('ml-4')}
        actions={
          <>
            <Sealed variant={phone ? 'icon' : 'badge'} />
            {phone ? null : (
              <Button icon={<Plus size={20} strokeWidth={2.25} aria-hidden="true" />} disabled={paused} onClick={() => openDialog({ type: 'add' })}>
                Add files
              </Button>
            )}
          </>
        }
      />
      {phone && mixed ? filterSwitch('w-full [&>*]:flex-1') : null}
      <div className={cn('relative flex min-h-0 flex-1 gap-5 md:mt-4', playerOn && 'md:mb-3')}>
        {library.status === 'loading' && all.length === 0 ? (
          <div className="grid w-full grid-cols-3 content-start gap-2 md:grid-cols-8" aria-hidden="true">
            {Array.from({ length: 24 }, (_, i) => (
              <Skeleton key={i} className="aspect-square rounded-control md:rounded-chip" />
            ))}
          </div>
        ) : files.length === 0 ? (
          <EmptyState
            className="w-full"
            icon={<ImageIcon size={44} strokeWidth={1.25} aria-hidden="true" />}
            title={all.length === 0 ? 'No photos yet' : shownFilter === 'photos' ? 'No photos' : 'No videos'}
          >
            {all.length === 0 ? 'Photos and videos from all your folders appear here, newest first.' : 'Nothing of this kind yet.'}
          </EmptyState>
        ) : (
          <>
            {/* Room around the grid (undone by the negative margins) for the selection outline and the tile shadows, which the scroll area would cut */}
            <ScrollArea ref={setScroller} className="-mr-4 -ml-8 min-w-0 flex-1 pr-4 pb-24 pl-8">
              <div ref={host} className="relative w-full" style={{ height: virt.getTotalSize() }} data-testid="photos-grid">
                {virt.getVirtualItems().map((v) => {
                  const row = rows[v.index]!
                  return row.type === 'header' ? (
                    <h2 key={v.key} className="absolute left-0 flex w-full items-end pb-3" style={{ top: v.start, height: headerHeight(v.index) }}>
                      <span className="flex w-full items-baseline justify-between gap-3 md:justify-start">
                        <span className="t-heading">{row.label}</span>
                        <span className="text-small text-text-muted tabular-nums">{row.count}</span>
                      </span>
                    </h2>
) : (
                    <div key={v.key} className="absolute left-0 flex w-full" style={{ top: v.start, height: size + GAP, gap: GAP }}>
                      {row.files.map((f) => (
                        <Cell
                          key={f.id}
                          file={f}
                          size={size}
                          phone={phone}
                          selecting={selecting}
                          selected={selected.has(f.id)}
                          onToggle={() => toggle(f.id)}
                          onOpen={() => useViewer.getState().open(ids, ids.indexOf(f.id))}
                        />
                      ))}
                    </div>
                  )
                })}
              </div>
            </ScrollArea>
            {phone ? null : (
              <MonthScrubber
                months={groups}
                active={month}
                onJump={(i) => {
                  const row = headRows[i]
                  if (row !== undefined) virt.scrollToIndex(row, { align: 'start' })
                }}
              />
            )}
          </>
        )}
        {selecting ? (
          <SelectionBar
            count={selected.size}
            phone={phone}
            onDownload={() => void lib.downloadMany(picked)}
            onMove={() => lib.requestMove(picked.map((f) => f.id))}
            onDelete={() => void remove()}
            onClear={() => setSelected(new Set())}
          />
        ) : null}
      </div>
    </Page>
  )
}
