import { Link } from '@tanstack/react-router'
import { Check, Download, ExternalLink, Folder as FolderIcon, FolderInput, Info, MoreHorizontal, Music, Pencil, Play, Trash2 } from 'lucide-react'
import { useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { FileBadge, FileTile, IconButton, Menu, type MenuEntry } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, formatDate } from '@/components/format'
import { openDetails } from '@/features/details/store'
import { getIndex } from '@/features/library/store'
import type { LibFile, LibFolder } from '@/features/library/types'
import { downloadItems, moveWithUndo, openFile, selectedItems } from './actions'
import { openDialog, type Item } from './dialogs-store'
import { clock, metaLine, splitMatch, useThumbUrl } from './shared'

export const DRAG_TYPE = 'application/x-vault-items'

/** Everything a card needs from the page, so the cards stay plain. */
export interface ItemCtx {
  selected: ReadonlySet<string>
  selecting: boolean
  phone: boolean
  /** Click on a checkbox or a card while selecting; shift extends the range */
  toggle: (id: string, e?: { shiftKey?: boolean }) => void
  /** The files this card belongs to, in order (the viewer steps through them) */
  siblings: LibFile[]
  query?: string
}

// ---------------------------------------------------------------- menus

export function menuEntries(item: Item, siblings: LibFile[]): MenuEntry[] {
  const isFile = item.kind === 'file'
  const files = isFile ? [item.file] : []
  const folders = isFile ? [] : [item.folder]
  const ids = { files: files.map((f) => f.id), folders: folders.map((f) => f.id) }
  const out: MenuEntry[] = []
  if (isFile) out.push({ label: 'Open', icon: <ExternalLink className="size-5" />, onSelect: () => openFile(item.file, siblings) })
  out.push({ label: 'Download', icon: <Download className="size-5" />, onSelect: () => void downloadItems(files, folders) })
  out.push({ label: 'Rename', icon: <Pencil className="size-5" />, onSelect: () => openDialog({ type: 'rename', item }) })
  out.push({ label: 'Move to…', icon: <FolderInput className="size-5" />, onSelect: () => openDialog({ type: 'move', ...ids }) })
  if (isFile) out.push({ label: 'Details · last downloads', icon: <Info className="size-5" />, onSelect: () => openDetails(item.file) })
  out.push({ type: 'separator' })
  out.push({ label: 'Delete', tone: 'danger', icon: <Trash2 className="size-5" />, onSelect: () => openDialog({ type: 'delete', ...ids }) })
  return out
}

/** The ⋯ button: a menu on a computer, a bottom sheet on a phone. */
function MoreButton({ item, ctx, label }: { item: Item; ctx: ItemCtx; label: string }) {
  const btn = (
    <IconButton aria-label={`More for ${label}`} tip="More" className="size-10 bg-ink/60 hover:bg-ink/80" onClick={ctx.phone ? () => openDialog({ type: 'actions', item }) : undefined}>
      <MoreHorizontal className="size-5" aria-hidden="true" />
    </IconButton>
  )
  if (ctx.phone) return btn
  return <Menu trigger={btn} items={menuEntries(item, ctx.siblings)} label={`Actions for ${label}`} />
}

/** Right-click on a computer opens the same menu. */
function WithContextMenu({ item, ctx, children }: { item: Item; ctx: ItemCtx; children: ReactNode }) {
  if (ctx.phone) return <>{children}</>
  const entries = menuEntries(item, ctx.siblings)
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div className="contents" />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50">
          <ContextMenu.Popup className="vault-menu min-w-52 rounded-control border border-border-strong bg-raise p-1.5 shadow-float outline-none">
            {entries.map((it, i) =>
              it.type === 'separator' ? (
                <ContextMenu.Separator key={`s${i}`} className="my-1.5 h-px bg-border" />
              ) : (
                <ContextMenu.Item
                  key={it.label}
                  onClick={it.onSelect}
                  className={cn('flex min-h-11 cursor-default items-center gap-3 rounded-sm px-3 text-[0.9375rem] outline-none select-none data-[highlighted]:bg-white/10', it.tone === 'danger' ? 'text-danger' : 'text-text')}
                >
                  {it.icon}
                  {it.label}
                </ContextMenu.Item>
              ),
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

// ---------------------------------------------------------------- selection and dragging

/** A press that stays down for half a second selects (phones). */
function useLongPress(onLong: () => void, enabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fired = useRef(false)
  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  return {
    fired,
    handlers: enabled
      ? {
          onPointerDown: (e: PointerEvent) => {
            if (e.pointerType === 'mouse') return
            fired.current = false
            clear()
            timer.current = setTimeout(() => {
              fired.current = true
              onLong()
            }, 500)
          },
          onPointerUp: clear,
          onPointerCancel: clear,
          onPointerLeave: clear,
          onPointerMove: clear,
          onContextMenu: (e: React.MouseEvent) => {
            if (enabled) e.preventDefault()
          },
        }
      : {},
  }
}

/** Dragging a selected card takes the whole selection; any other card goes alone. */
function startDrag(e: DragEvent, id: string, kind: 'file' | 'folder', ctx: ItemCtx) {
  const s = selectedItems()
  const sel = ctx.selected.has(id) ? { files: s.files.map((f) => f.id), folders: s.folders.map((f) => f.id) } : kind === 'file' ? { files: [id], folders: [] } : { files: [], folders: [id] }
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(sel))
  e.dataTransfer.effectAllowed = 'move'
}

/** Make an element accept dragged items and move them into `folderId`. */
export function useMoveDrop(folderId: string, label: string) {
  const [over, setOver] = useState(false)
  const [count, setCount] = useState(0)
  return {
    over,
    count,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
        if (!over) {
          setOver(true)
          const s = selectedItems()
          setCount(s.files.length + s.folders.length || 1)
        }
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        const raw = e.dataTransfer.getData(DRAG_TYPE)
        setOver(false)
        if (!raw) return
        e.preventDefault()
        e.stopPropagation()
        try {
          const p = JSON.parse(raw) as { files: string[]; folders: string[] }
          void moveWithUndo(p.files, p.folders.filter((f) => f !== folderId), folderId)
        } catch {
          // not ours
        }
      },
    },
    label,
  }
}

// ---------------------------------------------------------------- checkbox

function SelectBox({ id, name, ctx, className }: { id: string; name: string; ctx: ItemCtx; className?: string }) {
  const on = ctx.selected.has(id)
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={`Select ${name}`}
      onClick={(e) => {
        e.stopPropagation()
        ctx.toggle(id, e)
      }}
      className={cn(
        'relative inline-flex size-8 items-center justify-center rounded-md border-2 transition-opacity after:absolute after:-inset-2 after:content-[\'\']', // the invisible ring makes the tap area 48 px
        on ? 'border-mint bg-mint text-ink' : 'border-text/45 bg-ink/40 text-transparent',
        !on && !ctx.selecting && 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
        className,
      )}
    >
      <Check className="size-5" strokeWidth={3} aria-hidden="true" />
    </button>
  )
}

// ---------------------------------------------------------------- folder card

export function FolderCard({ folder, ctx }: { folder: LibFolder; ctx: ItemCtx }) {
  const kids = getIndex().children.get(folder.id)
  const n = (kids?.files.length ?? 0) + (kids?.folders.length ?? 0)
  const drop = useMoveDrop(folder.id, folder.name)
  const item: Item = { kind: 'folder', folder }
  const on = ctx.selected.has(folder.id)
  const press = useLongPress(() => ctx.toggle(folder.id), ctx.phone)
  return (
    <WithContextMenu item={item} ctx={ctx}>
      <div
        className={cn('group relative flex items-center gap-3 rounded-control border bg-surface px-4 py-3.5', on ? 'border-mint bg-mint-deep' : 'border-border', drop.over && 'border-mint bg-mint-deep ring-2 ring-mint')}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, folder.id, 'folder', ctx)}
        {...drop.props}
        {...press.handlers}
        data-item={folder.id}
      >
        <FolderIcon className="size-7 shrink-0 fill-mint-deep text-mint" aria-hidden="true" />
        {ctx.selecting ? (
          <button
            type="button"
            data-main
            className="absolute inset-0 rounded-control"
            aria-label={`${on ? 'Unselect' : 'Select'} folder ${folder.name}`}
            onClick={(e) => ctx.toggle(folder.id, e)}
          />
        ) : (
          <Link data-main to="/f/$folderId" params={{ folderId: folder.id }} className="absolute inset-0 rounded-control" aria-label={`Open folder ${folder.name}`} onClick={(e) => press.fired.current && e.preventDefault()} />
        )}
        <span className="pointer-events-none flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold">{folder.name}</span>
          <span className="text-small text-muted">{drop.over ? `Move ${drop.count} ${drop.count === 1 ? 'item' : 'items'} here` : n === 0 ? 'Empty' : `${n} ${n === 1 ? 'item' : 'items'}`}</span>
        </span>
        <span className="relative z-10 flex items-center gap-1">
          <SelectBox id={folder.id} name={folder.name} ctx={ctx} className="size-7" />
          {ctx.selecting ? null : <MoreInline item={item} ctx={ctx} label={folder.name} />}
        </span>
      </div>
    </WithContextMenu>
  )
}

function MoreInline({ item, ctx, label }: { item: Item; ctx: ItemCtx; label: string }) {
  const btn = (
    <IconButton aria-label={`More for ${label}`} tip="More" className="size-9 text-text-2" onClick={ctx.phone ? () => openDialog({ type: 'actions', item }) : undefined}>
      <MoreHorizontal className="size-5" aria-hidden="true" />
    </IconButton>
  )
  return ctx.phone ? btn : <Menu trigger={btn} items={menuEntries(item, ctx.siblings)} label={`Actions for ${label}`} />
}

// ---------------------------------------------------------------- file card (grid)

function Badge({ file }: { file: LibFile }) {
  if (file.kind === 'video')
    return (
      <FileBadge>
        <Play className="size-3 fill-current" aria-hidden="true" />
        {file.dur ? clock(file.dur) : 'Video'}
      </FileBadge>
    )
  if (file.kind === 'music')
    return (
      <FileBadge>
        <Music className="size-3" aria-hidden="true" />
        {file.dur ? clock(file.dur) : 'Music'}
      </FileBadge>
    )
  return <FileBadge>{file.ext ? file.ext.toUpperCase() : file.kind === 'other' ? 'FILE' : file.kind.toUpperCase()}</FileBadge>
}

export function FileCard({ file, ctx }: { file: LibFile; ctx: ItemCtx }) {
  const thumb = useThumbUrl(file)
  const on = ctx.selected.has(file.id)
  const item: Item = { kind: 'file', file }
  const press = useLongPress(() => ctx.toggle(file.id), ctx.phone)
  const activate = (e: React.MouseEvent) => {
    if (press.fired.current) return
    if (ctx.selecting || e.shiftKey || e.metaKey || e.ctrlKey) ctx.toggle(file.id, e)
    else openFile(file, ctx.siblings)
  }
  return (
    <WithContextMenu item={item} ctx={ctx}>
      <div
        className={cn('group relative flex flex-col overflow-hidden rounded-control border bg-surface', on ? 'border-mint ring-2 ring-mint' : 'border-border')}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, file.id, 'file', ctx)}
        data-item={file.id}
        {...press.handlers}
      >
        <div className="relative block aspect-[4/3] w-full overflow-hidden bg-raise">
          {thumb ? (
            <img src={thumb} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
          ) : (
            <FileTile kind={file.kind} ext={file.ext} size="fill" />
          )}
          <span className="absolute bottom-2 left-2 flex gap-1">
            <Badge file={file} />
            {file.smaller ? <FileBadge>Made smaller</FileBadge> : null}
          </span>
        </div>
        {/* The whole card opens the file (picture, name and size); the checkbox and the ⋯ menu sit above it. */}
        <button type="button" data-main onClick={activate} aria-label={`${ctx.selecting ? 'Select' : 'Open'} ${file.name}`} className="absolute inset-0 rounded-control text-left" />
        <span className="absolute top-2 left-2 z-10">
          <SelectBox id={file.id} name={file.name} ctx={ctx} />
        </span>
        {ctx.selecting ? null : (
          <span className="absolute top-2 right-2 z-10 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            <MoreButton item={item} ctx={ctx} label={file.name} />
          </span>
        )}
        <div className="pointer-events-none flex min-w-0 flex-col gap-0.5 px-3 pt-2.5 pb-3">
          <HighlightedName name={file.name} query={ctx.query} className="truncate text-[0.9375rem] font-semibold" />
          <span className="text-small text-muted">{metaLine(file)}</span>
        </div>
      </div>
    </WithContextMenu>
  )
}

export function HighlightedName({ name, query, className }: { name: string; query?: string; className?: string }) {
  const [a, m, b] = splitMatch(name, query ?? '')
  return (
    <span className={className} title={name}>
      {a}
      {m ? <mark className="rounded-sm bg-transparent font-bold text-mint">{m}</mark> : null}
      {b}
    </span>
  )
}

// ---------------------------------------------------------------- list rows

export function FolderRow({ folder, ctx, pathText }: { folder: LibFolder; ctx: ItemCtx; pathText?: string }) {
  const item: Item = { kind: 'folder', folder }
  const on = ctx.selected.has(folder.id)
  const drop = useMoveDrop(folder.id, folder.name)
  return (
    <WithContextMenu item={item} ctx={ctx}>
      <div
        className={cn('group relative flex min-h-14 items-center gap-3 px-3 py-1.5', on ? 'bg-mint-deep' : 'hover:bg-white/5', drop.over && 'bg-mint-deep ring-2 ring-inset ring-mint')}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, folder.id, 'folder', ctx)}
        {...drop.props}
        data-item={folder.id}
      >
        <span className="relative z-10"><SelectBox id={folder.id} name={folder.name} ctx={ctx} className="size-7" /></span>
        <FolderIcon className="size-6 shrink-0 fill-mint-deep text-mint" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col">
          <Link data-main to="/f/$folderId" params={{ folderId: folder.id }} className="min-w-0 truncate font-semibold no-underline text-text after:absolute after:inset-0 after:content-['']" onClick={(e) => ctx.selecting && (e.preventDefault(), ctx.toggle(folder.id, e))}>
            <HighlightedName name={folder.name} query={ctx.query} />
          </Link>
          {pathText ? <span className="truncate text-small text-muted md:hidden">{pathText}</span> : null}
        </div>
        {pathText ? <span className="hidden min-w-0 max-w-[14rem] truncate text-small text-muted md:block">{pathText}</span> : null}
        <span className="relative z-10"><MoreInline item={item} ctx={ctx} label={folder.name} /></span>
      </div>
    </WithContextMenu>
  )
}

export function FileRow({ file, ctx, pathText }: { file: LibFile; ctx: ItemCtx; pathText?: string }) {
  const thumb = useThumbUrl(file)
  const on = ctx.selected.has(file.id)
  const item: Item = { kind: 'file', file }
  const press = useLongPress(() => ctx.toggle(file.id), ctx.phone)
  return (
    <WithContextMenu item={item} ctx={ctx}>
      <div
        className={cn('group relative flex min-h-14 items-center gap-3 px-3 py-1.5', on ? 'bg-mint-deep' : 'hover:bg-white/5')}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, file.id, 'file', ctx)}
        data-item={file.id}
        {...press.handlers}
      >
        <span className="relative z-10"><SelectBox id={file.id} name={file.name} ctx={ctx} className="size-7" /></span>
        <button
          type="button"
          data-main
          className="flex min-w-0 flex-1 items-center gap-3 text-left after:absolute after:inset-0 after:content-['']"
          aria-label={`${ctx.selecting ? 'Select' : 'Open'} ${file.name}`}
          onClick={(e) => {
            if (press.fired.current) return
            if (ctx.selecting || e.shiftKey || e.metaKey || e.ctrlKey) ctx.toggle(file.id, e)
            else openFile(file, ctx.siblings)
          }}
        >
          {thumb ? <img src={thumb} alt="" className="size-9 shrink-0 rounded-sm object-cover" /> : <FileTile kind={file.kind} ext={file.ext} size="sm" />}
          <span className="flex min-w-0 flex-col">
            <HighlightedName name={file.name} query={ctx.query} className="truncate font-semibold" />
            {pathText ? <span className="truncate text-small text-muted md:hidden">{pathText}</span> : <span className="text-small text-muted md:hidden">{formatBytes(file.size)}</span>}
          </span>
        </button>
        {pathText ? <span className="hidden min-w-0 max-w-[14rem] truncate text-small text-muted md:block">{pathText}</span> : null}
        <span className="hidden w-24 shrink-0 text-right text-small tabular-nums text-text-2 md:block">{formatBytes(file.size)}</span>
        <span className="hidden w-24 shrink-0 text-right text-small tabular-nums text-muted md:block">{formatDate(file.created)}</span>
        <span className="relative z-10"><MoreInline item={item} ctx={ctx} label={file.name} /></span>
      </div>
    </WithContextMenu>
  )
}

