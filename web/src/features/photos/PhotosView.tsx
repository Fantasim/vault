import { useVirtualizer } from '@tanstack/react-virtual'
import { Check, Download, FolderInput, Image as ImageIcon, Play, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, EmptyState, FileTile, Segmented, Skeleton, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { Page, PageHeader } from '@/components/page'
import type { LibFile } from '@/features/library/types'
import * as lib from '@/features/viewer/lib'
import { useViewer } from '@/features/viewer/store'
import { useThumb } from '@/features/viewer/useThumb'
import { applyFilter, columnsFor, groupByMonth, toRows, type PhotoFilter } from './layout'

const GAP = 4
const HEADER_H = 64

function clock(sec: number): string {
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Cell({
  file,
  size,
  selecting,
  selected,
  onOpen,
  onToggle,
}: {
  file: LibFile
  size: number
  selecting: boolean
  selected: boolean
  onOpen: () => void
  onToggle: () => void
}) {
  const url = useThumb(file)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const longPressed = useRef(false)
  return (
    <div className="group relative overflow-hidden rounded-chip bg-raise" style={{ width: size, height: size }}>
      <button
        type="button"
        aria-label={`${file.kind === 'video' ? 'Video' : 'Photo'} ${file.name}${selecting ? (selected ? ', selected' : '') : ''}`}
        className="absolute inset-0"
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
        {url ? (
          <img src={url} alt="" className={cn('size-full object-cover transition-transform', selected && 'scale-90 rounded-sm')} draggable={false} loading="lazy" />
        ) : (
          <FileTile kind={file.kind} ext={file.ext} size="fill" />
        )}
        {file.kind === 'video' ? (
          <span className="absolute bottom-1 left-1 flex items-center gap-1 rounded-chip bg-bg/80 px-1.5 text-caption font-semibold tabular-nums">
            <Play className="size-3 fill-current" aria-hidden="true" />
            {file.dur ? clock(file.dur) : 'Video'}
          </span>
        ) : file.ext === 'heic' || file.ext === 'heif' ? (
          <span className="absolute bottom-1 left-1 rounded-chip bg-bg/80 px-1.5 text-caption font-semibold">HEIC</span>
        ) : null}
      </button>
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={`Select ${file.name}`}
        onClick={onToggle}
        className={cn(
          'absolute top-1 right-1 flex size-8 items-center justify-center rounded-full border-2 border-text/70 bg-bg/50',
          selected && 'border-mint bg-mint text-ink',
          !selecting && !selected && 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:hidden',
        )}
      >
        {selected ? <Check className="size-4" strokeWidth={3} aria-hidden="true" /> : null}
      </button>
    </div>
  )
}

/** Photos: every photo and video of every folder by date, in a virtualized grid under month headings. */
export function PhotosView() {
  const library = lib.useLibrary()
  const all = lib.usePhotos()
  const [filter, setFilter] = useState<PhotoFilter>('all')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const host = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [margin, setMargin] = useState(0)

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
  const rows = useMemo(() => toRows(groupByMonth(files), cols), [files, cols])
  const scroller = useCallback(() => document.getElementById('content'), [])

  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const measure = () => {
      setWidth(el.clientWidth)
      const sc = document.getElementById('content')
      if (sc) setMargin(el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [files.length === 0])

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: scroller,
    estimateSize: (i) => (rows[i]?.type === 'header' ? HEADER_H : size + GAP),
    overscan: 6,
    scrollMargin: margin,
    getItemKey: (i) => rows[i]!.key,
  })
  useEffect(() => virt.measure(), [size, cols, virt])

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

  return (
    <Page className="max-w-[88rem]">
      <PageHeader
        title="Photos"
        description="Newest first, from all your folders."
        actions={
          !mixed ? null : (
          <Segmented
            aria-label="Show"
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
        }
      />
      {selecting ? (
        <div role="toolbar" aria-label="Selected photos" className="sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-control border border-mint-line bg-mint-deep px-4 py-2.5">
          <strong className="tabular-nums">{selected.size} selected</strong>
          <Button size="sm" variant="secondary" icon={<Download className="size-4" aria-hidden="true" />} onClick={() => void lib.downloadMany(picked)}>
            Download
          </Button>
          <Button size="sm" variant="secondary" icon={<FolderInput className="size-4" aria-hidden="true" />} onClick={() => lib.requestMove(picked.map((f) => f.id))}>
            Move to…
          </Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="size-4" aria-hidden="true" />} onClick={() => void remove()}>
            Delete
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" icon={<X className="size-4" aria-hidden="true" />} onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      ) : null}

      {library.status === 'loading' && all.length === 0 ? (
        <div className="grid grid-cols-3 gap-1 md:grid-cols-6" aria-hidden="true">
          {Array.from({ length: 18 }, (_, i) => (
            <Skeleton key={i} className="aspect-square" />
          ))}
        </div>
      ) : files.length === 0 ? (
        <EmptyState icon={<ImageIcon className="size-8" aria-hidden="true" />} title={all.length === 0 ? 'No photos yet' : shownFilter === 'photos' ? 'No photos' : 'No videos'}>
          {all.length === 0 ? 'Photos and videos from all your folders appear here, newest first.' : 'Nothing of this kind yet.'}
        </EmptyState>
      ) : (
        <div ref={host} className="relative w-full" style={{ height: virt.getTotalSize() }} data-testid="photos-grid">
          {virt.getVirtualItems().map((v) => {
            const row = rows[v.index]!
            const top = v.start - virt.options.scrollMargin
            return row.type === 'header' ? (
              <h2
                key={v.key}
                className="absolute left-0 flex w-full items-end gap-2 pb-2 text-xl font-bold"
                style={{ top, height: HEADER_H }}
              >
                {row.label}
                <span className="text-base font-normal text-muted tabular-nums">· {row.count}</span>
              </h2>
            ) : (
              <div key={v.key} className="absolute left-0 flex w-full" style={{ top, height: size + GAP, gap: GAP }}>
                {row.files.map((f) => (
                  <Cell
                    key={f.id}
                    file={f}
                    size={size}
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
      )}
    </Page>
  )
}
