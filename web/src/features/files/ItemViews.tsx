import { Link } from '@tanstack/react-router'
import { Check, Download, EllipsisVertical, Folder as FolderIcon, FolderInput, Info, Lock, LockOpen, Pencil, Play, Share2, Trash2 } from 'lucide-react'
import { useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { HoverTip, IconButton, KindIcon, Menu, type MenuEntry } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, formatDate } from '@/components/format'
import { openDetails, useDetails } from '@/features/details/store'
import { unlockedRoot } from '@/features/library/derive'
import { getIndex, useLibraryStore } from '@/features/library/store'
import type { LibFile, LibFolder } from '@/features/library/types'
import { downloadItems, moveWithUndo, openFile, selectedItems } from './actions'
import { openDialog, type Item } from './dialogs-store'
import { clock, drawsPicture, metaLine, splitMatch, splitName, useThumbUrl } from './shared'
import { openShare } from '@/features/share/store'
import { SharedMark } from '@/features/share/SharedMark'
import { UnlockedMark } from './Unlocked'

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

/** The item menu (right click, or the ⋯ button that shows on hover): Details, Download, Share, Move to…, Rename, Unlock… or Lock… (folders), Delete. */
export function menuEntries(item: Item): MenuEntry[] {
  const isFile = item.kind === 'file'
  const files = isFile ? [item.file] : []
  const folders = isFile ? [] : [item.folder]
  const ids = { files: files.map((f) => f.id), folders: folders.map((f) => f.id) }
  const out: MenuEntry[] = []
  if (isFile) out.push({ label: 'Details', icon: <Info size={22} />, onSelect: () => openDetails(item.file) })
  out.push({ label: 'Download', icon: <Download size={22} />, onSelect: () => void downloadItems(files, folders) })
  out.push({
    label: 'Share',
    icon: <Share2 size={22} />,
    onSelect: () => openShare(isFile ? { kind: 'file', id: item.file.id } : { kind: 'folder', id: item.folder.id }),
  })
  out.push({ label: 'Move to…', icon: <FolderInput size={22} />, onSelect: () => openDialog({ type: 'move', ...ids }) })
  out.push({ label: 'Rename', icon: <Pencil size={22} />, onSelect: () => openDialog({ type: 'rename', item }) })
  if (!isFile) {
    // Below an unlocked folder there is nothing to choose: the folder on top decides.
    const root = unlockedRoot(useLibraryStore.getState().folders, item.folder.id)
    if (!root) out.push({ label: 'Unlock…', icon: <LockOpen size={22} />, onSelect: () => openDialog({ type: 'unlock', folder: item.folder }) })
    else if (root.id === item.folder.id) out.push({ label: 'Lock…', icon: <Lock size={22} />, onSelect: () => openDialog({ type: 'lock', folder: item.folder }) })
  }
  out.push({ type: 'separator' })
  out.push({ label: 'Delete', tone: 'danger', icon: <Trash2 size={22} />, onSelect: () => openDialog({ type: 'delete', ...ids }) })
  return out
}

/** The ⋯ button of a tile or row: a menu on a computer (it shows on hover and keyboard focus). */
function MoreButton({ item, ctx, label, row, className }: { item: Item; ctx: ItemCtx; label: string; row?: boolean; className?: string }) {
  if (ctx.phone) return null
  return (
    <Menu
      trigger={
        <IconButton aria-label={`More for ${label}`} tip="More" className={cn('size-9 rounded-full', !row && 'v-badge left-auto justify-center p-0', className)}>
          <EllipsisVertical className="size-5" aria-hidden="true" />
        </IconButton>
      }
      items={menuEntries(item)}
      label={`Actions for ${label}`}
    />
  )
}

/** Right-click on a computer opens the same menu. */
function WithContextMenu({ item, ctx, children }: { item: Item; ctx: ItemCtx; children: ReactNode }) {
  if (ctx.phone) return <>{children}</>
  const entries = menuEntries(item)
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div className="contents" />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-[var(--z-overlay)]">
          <ContextMenu.Popup className="v-menu v-float">
            {entries.map((it, i) =>
              it.type === 'separator' ? (
                <ContextMenu.Separator key={`s${i}`} className="v-menu-sep" />
              ) : (
                <ContextMenu.Item key={it.label} onClick={it.onSelect} className={cn('v-menu-item', it.tone === 'danger' && 'v-menu-danger')}>
                  <span aria-hidden="true" className="flex size-6 items-center justify-center">
                    {it.icon}
                  </span>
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
            fired.current = false
            if (e.pointerType === 'mouse') return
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
          void moveWithUndo(
            p.files,
            p.folders.filter((f) => f !== folderId),
            folderId,
          )
        } catch {
          // not ours
        }
      },
    },
    label,
  }
}

// ---------------------------------------------------------------- selection circle

/** The outline of a selected tile, and of the tile that has the keyboard focus. */
const TILE_RING = 'outline-offset-[3px] outline-gold has-[[data-main]:focus-visible]:outline-2'
const TILE_ON = 'outline-2'

/**
 * The round tick of a tile or row (a checkbox): empty on hover or focus, gold with a tick once selected, and always
 * drawn while something is selected. The tap area is 48 px. In a row it covers the picture of the file.
 */
function SelectDot({ id, name, ctx, row }: { id: string; name: string; ctx: ItemCtx; row?: boolean }) {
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
        'z-[var(--z-raised)] inline-flex items-center justify-center transition-opacity duration-150 ease-out after:absolute after:-inset-2.5 after:content-[""]',
        row ? 'absolute inset-0 rounded-chip' : 'absolute top-2.5 right-2.5 size-7 rounded-full max-md:top-2 max-md:right-2 max-md:size-6',
        on ? 'bg-gold text-bg' : row ? 'bg-glass-float text-text-muted' : 'v-badge top-2.5 right-2.5 bottom-auto left-auto size-7 justify-center p-0 max-md:top-2 max-md:right-2 max-md:size-6',
        !on && !ctx.selecting && 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
      )}
    >
      <Check className={row ? 'size-6' : 'size-[18px]'} strokeWidth={on ? 3 : 2} aria-hidden="true" />
    </button>
  )
}

/** The ⋯ button sits bottom right of a tile and shows on hover or focus. */
const TILE_MORE = 'absolute right-2 bottom-2 z-[var(--z-raised)] opacity-0 transition-opacity duration-150 ease-out group-focus-within:opacity-100 group-hover:opacity-100'

// ---------------------------------------------------------------- folder tile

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
        className={cn(
          'v-folder v-glass group relative outline-0',
          TILE_RING,
          ctx.phone && 'h-[84px] w-[132px] shrink-0 rounded-[20px] px-3.5 py-3',
          on && TILE_ON,
          drop.over && 'bg-gold-wash outline-2',
        )}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, folder.id, 'folder', ctx)}
        {...drop.props}
        {...press.handlers}
        data-item={folder.id}
      >
        <span className="v-folder-top pointer-events-none">
          <span className="flex items-center gap-2">
            <KindIcon kind="folder" size={ctx.phone ? 24 : 34} />
            <SharedMark id={folder.id} />
            <UnlockedMark id={folder.id} />
          </span>
          <span className={cn('v-folder-count transition-opacity duration-150', drop.over ? 'text-gold' : ctx.selecting ? 'opacity-0' : 'group-focus-within:opacity-0 group-hover:opacity-0')}>
            {drop.over ? `Move ${drop.count}` : n}
          </span>
        </span>
        <span className="v-folder-name pointer-events-none">{folder.name}</span>
        {ctx.selecting ? (
          <button
            type="button"
            data-main
            className="absolute inset-0 rounded-[inherit] outline-0"
            aria-label={`${on ? 'Unselect' : 'Select'} folder ${folder.name}`}
            // the finger that long-pressed lifts onto this button (it replaces the link once selecting): that click must not undo the selection
            onClick={(e) => !press.fired.current && ctx.toggle(folder.id, e)}
          />
        ) : (
          <Link
            data-main
            to="/f/$folderId"
            params={{ folderId: folder.id }}
            className="absolute inset-0 rounded-[inherit] outline-0"
            aria-label={`Open folder ${folder.name}`}
            onClick={(e) => press.fired.current && e.preventDefault()}
          />
        )}
        <SelectDot id={folder.id} name={folder.name} ctx={ctx} />
        {ctx.selecting ? null : <MoreButton item={item} ctx={ctx} label={folder.name} className={TILE_MORE} />}
      </div>
    </WithContextMenu>
  )
}

// ---------------------------------------------------------------- file tile (grid)

/** A file as a square tile: a picture carries no text, any other file shows its icon and its name (docs/mockup/obsidian Main). */
export function FileCard({ file, ctx }: { file: LibFile; ctx: ItemCtx }) {
  const thumb = useThumbUrl(file)
  const on = ctx.selected.has(file.id)
  const shown = useDetails((s) => s.fileId === file.id)
  const item: Item = { kind: 'file', file }
  const press = useLongPress(() => ctx.toggle(file.id), ctx.phone)
  const picture = drawsPicture(file)
  const activate = (e: React.MouseEvent) => {
    if (press.fired.current) return
    if (ctx.selecting || e.shiftKey || e.metaKey || e.ctrlKey) ctx.toggle(file.id, e)
    else openFile(file, ctx.siblings)
  }
  return (
    <WithContextMenu item={item} ctx={ctx}>
      <div
        className={cn('v-tile group outline-0', picture ? 'bg-track' : 'v-tile--file', TILE_RING, (on || shown) && TILE_ON)}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, file.id, 'file', ctx)}
        data-item={file.id}
        {...press.handlers}
      >
        <SharedMark id={file.id} over />
        {picture ? (
          <>
            {thumb ? (
              <img src={thumb} alt="" loading="lazy" draggable={false} className="absolute inset-0 size-full object-cover" />
            ) : (
              <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-text-muted">
                <KindIcon kind={file.kind} size={44} />
              </span>
            )}
            {file.kind === 'video' ? (
              <span className="v-badge pointer-events-none">
                <Play className="size-3.5 fill-current" aria-hidden="true" />
                {file.dur ? clock(file.dur) : 'Video'}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <KindIcon kind={file.kind} size={44} />
            <HighlightedName name={splitName(file.name).base} query={ctx.query} className="v-tile-name pointer-events-none" />
          </>
        )}
        <HoverTip
          disabled={ctx.phone}
          side="bottom"
          content={
            <span className="flex flex-col gap-0.5">
              <span>{file.name}</span>
              <span className="text-text-muted">{metaLine(file)}</span>
            </span>
          }
        >
          <button type="button" data-main onClick={activate} aria-label={`${ctx.selecting ? 'Select' : 'Open'} ${file.name}`} className="absolute inset-0 rounded-[inherit] outline-0" />
        </HoverTip>
        <SelectDot id={file.id} name={file.name} ctx={ctx} />
        {ctx.selecting ? null : <MoreButton item={item} ctx={ctx} label={file.name} className={TILE_MORE} />}
      </div>
    </WithContextMenu>
  )
}

/** The name with the part that was searched for in full colour and the rest quiet (plain when nothing was searched). */
export function HighlightedName({ name, query, className }: { name: string; query?: string; className?: string }) {
  const [a, m, b] = splitMatch(name, query ?? '')
  return (
    <span className={className} title={name}>
      {m ? (
        <>
          <span className="text-text-muted">{a}</span>
          <b className="font-semibold text-text">{m}</b>
          <span className="text-text-muted">{b}</span>
        </>
      ) : (
        name
      )}
    </span>
  )
}

// ---------------------------------------------------------------- list rows

/** The picture of a file as a 44 px chip: its thumbnail, or the icon of its kind. */
export function FileChip({ file, className }: { file: LibFile; className?: string }) {
  const thumb = useThumbUrl(file)
  return thumb && drawsPicture(file) ? (
    <img src={thumb} alt="" draggable={false} className={cn('size-11 shrink-0 rounded-chip border border-hairline-strong object-cover', className)} />
  ) : (
    <span aria-hidden="true" className={cn('v-chip', className)}>
      <KindIcon kind={file.kind} />
    </span>
  )
}

const ROW = 'v-row group relative grid-cols-[44px_minmax(0,1fr)_auto] gap-3 px-2.5 outline-gold -outline-offset-2 has-[[data-main]:focus-visible]:outline-2 md:gap-4'
const ROW_COLS = 'md:grid-cols-[44px_minmax(0,1fr)_104px_88px_36px]'
const ROW_COLS_FOUND = 'md:grid-cols-[44px_minmax(0,1fr)_minmax(0,320px)_88px_36px]'

function PathText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn('v-row-meta v-clip flex items-center gap-2', className)}>
      <FolderIcon className="size-[18px] shrink-0" aria-hidden="true" />
      <span className="v-clip">{text}</span>
    </span>
  )
}

export function FolderRow({ folder, ctx, pathText }: { folder: LibFolder; ctx: ItemCtx; pathText?: string }) {
  const item: Item = { kind: 'folder', folder }
  const on = ctx.selected.has(folder.id)
  const drop = useMoveDrop(folder.id, folder.name)
  const kids = getIndex().children.get(folder.id)
  const n = (kids?.files.length ?? 0) + (kids?.folders.length ?? 0)
  return (
    <WithContextMenu item={item} ctx={ctx}>
      <div
        className={cn(ROW, pathText ? ROW_COLS_FOUND : ROW_COLS, on && 'bg-glass-active', drop.over && 'bg-gold-wash outline-2 outline-gold')}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, folder.id, 'folder', ctx)}
        {...drop.props}
        data-item={folder.id}
      >
        <span className="v-chip v-chip--gold relative">
          <KindIcon kind="folder" />
          <SelectDot id={folder.id} name={folder.name} ctx={ctx} row />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <Link
            data-main
            to="/f/$folderId"
            params={{ folderId: folder.id }}
            className="v-row-name text-text no-underline outline-0 after:absolute after:inset-0 after:content-['']"
            aria-label={`Open folder ${folder.name}`}
            onClick={(e) => ctx.selecting && (e.preventDefault(), ctx.toggle(folder.id, e))}
          >
            <HighlightedName name={folder.name} query={ctx.query} />
            <SharedMark id={folder.id} className="ml-2 inline-flex size-6 align-middle" />
            <UnlockedMark id={folder.id} className="ml-2 inline-flex size-6 align-middle" />
          </Link>
          {pathText ? <PathText text={pathText} className="md:hidden" /> : null}
        </span>
        {pathText ? <PathText text={pathText} className="hidden md:flex" /> : <span className="v-row-meta hidden md:block" />}
        <span className="v-row-meta text-right">{n}</span>
        <span className="relative z-[var(--z-raised)] hidden md:block">
          <MoreButton item={item} ctx={ctx} label={folder.name} row className="opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100" />
        </span>
      </div>
    </WithContextMenu>
  )
}

export function FileRow({ file, ctx, pathText }: { file: LibFile; ctx: ItemCtx; pathText?: string }) {
  const on = ctx.selected.has(file.id)
  const shown = useDetails((s) => s.fileId === file.id)
  const item: Item = { kind: 'file', file }
  const press = useLongPress(() => ctx.toggle(file.id), ctx.phone)
  return (
    <WithContextMenu item={item} ctx={ctx}>
      <div
        className={cn(ROW, pathText ? ROW_COLS_FOUND : ROW_COLS, (on || shown) && 'bg-glass-active')}
        draggable={!ctx.phone}
        onDragStart={(e) => startDrag(e, file.id, 'file', ctx)}
        data-item={file.id}
        {...press.handlers}
      >
        <span className="relative flex">
          <FileChip file={file} />
          <SelectDot id={file.id} name={file.name} ctx={ctx} row />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <button
            type="button"
            data-main
            className="v-row-name text-left outline-0 after:absolute after:inset-0 after:content-['']"
            aria-label={`${ctx.selecting ? 'Select' : 'Open'} ${file.name}`}
            onClick={(e) => {
              if (press.fired.current) return
              if (ctx.selecting || e.shiftKey || e.metaKey || e.ctrlKey) ctx.toggle(file.id, e)
              else openFile(file, ctx.siblings)
            }}
          >
            <HighlightedName name={file.name} query={ctx.query} />
            <SharedMark id={file.id} className="ml-2 inline-flex size-6 align-middle" />
          </button>
          {pathText ? <PathText text={pathText} className="md:hidden" /> : null}
        </span>
        {pathText ? <PathText text={pathText} className="hidden md:flex" /> : <span className="v-row-meta hidden whitespace-nowrap md:block">{formatDate(file.taken ?? file.created)}</span>}
        <span className="v-row-meta text-right">{formatBytes(file.size)}</span>
        <span className="relative z-[var(--z-raised)] hidden md:block">
          <MoreButton item={item} ctx={ctx} label={file.name} row className="opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100" />
        </span>
      </div>
    </WithContextMenu>
  )
}
