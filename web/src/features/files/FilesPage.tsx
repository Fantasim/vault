import { Link } from '@tanstack/react-router'
import { ArrowDownUp, ChevronLeft, Download, FolderInput, FolderPlus, LayoutGrid, List, Search, Trash2, Upload, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useDropzone } from 'react-dropzone'
import { Breadcrumb, Button, EmptyState, Help, IconButton, Menu, Segmented, Skeleton, Tip, type Crumb } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { useFolderContents, useFolderPath, useLibrary } from '@/features/library/hooks'
import { syncNow } from '@/features/library/store'
import { addFiles } from '@/features/upload/engine'
import { entriesFromFiles } from '@/features/upload/entries'
import { useMe } from '@/lib/api'
import { useUi } from '@/lib/state'
import { AddFab, AddSheet, useAddPickers } from './AddControls'
import { downloadItems, selectedItems } from './actions'
import { openDialog } from './dialogs-store'
import { FileCard, FileRow, FolderCard, FolderRow, useMoveDrop, type ItemCtx } from './ItemViews'
import { SearchView } from './Search'
import { SORT_LABEL, sortFiles, sortFolders, useIsPhone, useSort, type SortKey } from './shared'
import { useMusicBarOffset } from './useMusicBarOffset'
import { ItemGrid } from './Virtual'

/** My files (folderId "") and any folder: the heart of the app (docs/mockup D-Files, D-Search, D-FilesStates, M-Files). */
export function FilesPage({ folderId }: { folderId: string }) {
  const lib = useLibrary()
  const phone = useIsPhone()
  const me = useMe().data
  const contents = useFolderContents(folderId)
  const path = useFolderPath(folderId)
  const sort = useSort()
  const view = useUi((s) => s.viewMode)
  const setView = useUi((s) => s.setViewMode)
  const selected = useUi((s) => s.selected)
  const clearSelection = useUi((s) => s.clearSelection)
  const [query, setQuery] = useState('')
  const [dragCount, setDragCount] = useState(0)
  const anchor = useRef<string | null>(null)
  const pickers = useAddPickers(folderId)
  const paused = Boolean(me?.disabled)
  const offset = useMusicBarOffset()

  const folders = useMemo(() => sortFolders(contents.folders, sort.key, sort.desc), [contents.folders, sort.key, sort.desc])
  const files = useMemo(() => sortFiles(contents.files, sort.key, sort.desc), [contents.files, sort.key, sort.desc])
  const order = useMemo(() => [...folders.map((f) => f.id), ...files.map((f) => f.id)], [folders, files])
  const folderName = folderId ? (path.at(-1)?.name ?? '') : 'My files'
  const missing = Boolean(folderId) && lib.status === 'ready' && path.length === 0
  const selecting = selected.size > 0
  const searching = query.trim().length > 0
  const total = files.reduce((n, f) => n + f.size, 0)

  useEffect(() => {
    clearSelection()
    anchor.current = null
    setQuery('')
  }, [folderId, clearSelection])

  const toggle = (id: string, e?: { shiftKey?: boolean }) => {
    const st = useUi.getState()
    if (e?.shiftKey && anchor.current && anchor.current !== id) {
      const a = order.indexOf(anchor.current)
      const b = order.indexOf(id)
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a]
        st.selectMany([...st.selected, ...order.slice(from, to + 1)])
        return
      }
    }
    st.toggleSelected(id)
    anchor.current = id
  }

  const ctxBase = { selected, selecting, phone, toggle }
  const ctx: ItemCtx = { ...ctxBase, siblings: files }

  const dz = useDropzone({
    noClick: true,
    noKeyboard: true,
    useFsAccessApi: false,
    onDragEnter: (e) => setDragCount((e as unknown as DragEvent).dataTransfer?.items?.length ?? 0),
    onDrop: (accepted) => {
      setDragCount(0)
      if (accepted.length) void addFiles(entriesFromFiles(accepted as (File & { path?: string })[]), { folderId })
    },
  })

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (t.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return
    if (document.querySelector('[role="dialog"]')) return
    if (e.key === 'Escape' && selecting) clearSelection()
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selecting) {
      e.preventDefault()
      const s = selectedItems()
      openDialog({ type: 'delete', files: s.files.map((f) => f.id), folders: s.folders.map((f) => f.id) })
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      useUi.getState().selectMany(order)
    } else if (e.key.startsWith('Arrow')) {
      const mains = [...document.querySelectorAll<HTMLElement>('[data-item] [data-main]')]
      const i = mains.indexOf(document.activeElement as HTMLElement)
      if (i < 0) return
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1
      const next = mains[i + step]
      if (next) {
        e.preventDefault()
        next.focus()
      }
    }
  }

  // Keys work from anywhere on the page, also after the focused button went away (for example "Select all" hides itself).
  const keyHandler = useRef(onKeyDown)
  keyHandler.current = onKeyDown
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e)
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  }, [])

  const crumbs: Crumb[] = [{ label: 'My files', to: '/' }, ...path.map((f, i) => ({ label: f.name, to: i === path.length - 1 ? undefined : `/f/${f.id}` }))]
  const parentTo = path.length > 1 ? `/f/${path[path.length - 2]!.id}` : '/'

  return (
    <div {...dz.getRootProps()} className="relative flex min-h-full flex-col gap-4 px-4 py-4 md:gap-5 md:px-8 md:py-5" data-testid="files-page">
      <input {...dz.getInputProps()} />
      {pickers.inputs}

      {phone && folderId ? (
        <div className="flex items-center gap-1">
          <Link to={parentTo} aria-label="Back" className="inline-flex size-11 items-center justify-center rounded-full text-text hover:bg-white/10">
            <ChevronLeft className="size-6" aria-hidden="true" />
          </Link>
          <h1 className="min-w-0 truncate text-2xl font-bold">{folderName || 'My files'}</h1>
        </div>
      ) : (
        <h1 className={phone ? 'text-2xl font-bold' : 'sr-only'}>{folderName || 'My files'}</h1>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-h-12 min-w-0 flex-1 basis-64 items-center gap-2.5 rounded-control border border-border-strong bg-surface px-4 text-muted focus-within:border-mint">
          <Search className="size-[18px] shrink-0" aria-hidden="true" />
          <label htmlFor="files-search" className="sr-only">
            Search your files
          </label>
          <input
            id="files-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="Search your files"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-muted"
          />
          {query ? (
            <Tip label="Clear search">
              <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="inline-flex size-8 items-center justify-center rounded-full text-text-2 hover:bg-white/10">
                <X className="size-4" aria-hidden="true" />
              </button>
            </Tip>
          ) : null}
        </div>
        <IconButton aria-label="New folder" className={phone ? 'border border-border-strong' : 'size-12 rounded-control border border-border-strong bg-surface'} onClick={() => openDialog({ type: 'new-folder', parent: folderId })}>
          <FolderPlus className="size-5" aria-hidden="true" />
        </IconButton>
        {phone ? null : (
          <>
            <Button icon={<Upload className="size-[18px]" aria-hidden="true" />} disabled={paused} onClick={pickers.open.files}>
              Add files
            </Button>
          </>
        )}
      </div>

      {searching ? (
        <SearchView query={query} ctxBase={ctxBase} />
      ) : (
        <>
          {!phone || !folderId ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {/* On a phone the page title above already says "My files" at the top level */}
              {phone ? null : (
                <Breadcrumb
                  items={crumbs}
                  className="min-w-0 flex-1"
                  renderLink={(c, children) => <CrumbLink to={c.to!}>{children}</CrumbLink>}
                />
              )}
              <span className={phone ? 'min-w-0 flex-1 text-small text-muted' : 'text-small text-muted'} data-testid="counts">
                {counts(folders.length, files.length, total)}
              </span>
              <div className="flex items-center gap-2">
                <Menu
                  trigger={
                    <IconButton aria-label={`Sort: ${SORT_LABEL[sort.key]}`} className="size-12 rounded-control border border-border-strong bg-surface text-text-2">
                      <ArrowDownUp className="size-5" aria-hidden="true" />
                    </IconButton>
                  }
                  items={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ label: SORT_LABEL[k] + (sort.key === k ? (sort.desc ? ' (high to low)' : ' (low to high)') : ''), onSelect: () => sort.set(k) }))}
                  label="Sort by"
                />
                <Segmented
                  aria-label="View"
                  value={view}
                  onValueChange={setView}
                  options={[
                    { value: 'grid', label: <LayoutGrid className="size-5" aria-hidden="true" />, 'aria-label': 'Grid', tip: 'Grid' },
                    { value: 'list', label: <List className="size-5" aria-hidden="true" />, 'aria-label': 'List', tip: 'List' },
                  ]}
                />
              </div>
            </div>
          ) : (
            <p className="text-small text-muted" data-testid="counts">
              {counts(folders.length, files.length, total)}
            </p>
          )}

          <SelectionBar ctxFolderId={folderId} order={order} />

          {missing ? (
            <EmptyState title="This folder isn't here any more" action={<Link to="/" className="text-mint">Go to My files</Link>}>
              It may have been moved to Recently deleted, or deleted on another device.
            </EmptyState>
          ) : lib.status === 'loading' && order.length === 0 ? (
            <Loading />
          ) : lib.status === 'error' && order.length === 0 ? (
            <EmptyState title="Couldn't load your files" action={<Button onClick={() => void syncNow()}>Try again</Button>}>
              Check your connection. Nothing was lost.
            </EmptyState>
          ) : order.length === 0 ? (
            folderId ? (
              <EmptyState icon={<FolderPlus className="size-8" aria-hidden="true" />} title="This folder is empty" action={<Button disabled={paused} icon={<Upload className="size-[18px]" aria-hidden="true" />} onClick={pickers.open.files}>Add files</Button>}>
                Drag files here, or use Add files.
              </EmptyState>
            ) : (
              <EmptyState
                icon={<Upload className="size-8" aria-hidden="true" />}
                title="Add your first files"
                action={
                  <div className="flex flex-wrap justify-center gap-3">
                    <Button disabled={paused} icon={<Upload className="size-[18px]" aria-hidden="true" />} onClick={pickers.open.files}>
                      Add files
                    </Button>
                    <Button variant="secondary" icon={<FolderPlus className="size-[18px]" aria-hidden="true" />} onClick={() => openDialog({ type: 'new-folder', parent: '' })}>
                      New folder
                    </Button>
                  </div>
                }
              >
                Drag files here, or use Add files.
                <Help label="About adding files">Everything is locked on this device before it leaves. Folders keep their structure; files already here are skipped.</Help>
              </EmptyState>
            )
          ) : (
            <div className="flex flex-col gap-5">
              {view === 'grid' ? (
                <>
                  {folders.length ? <ItemGrid label="Folders" items={folders} keyOf={(f) => f.id} minWidth={220} render={(f) => <FolderCard folder={f} ctx={ctx} />} /> : null}
                  {files.length ? <ItemGrid label="Files" items={files} keyOf={(f) => f.id} minWidth={phone ? 150 : 180} render={(f) => <FileCard file={f} ctx={ctx} />} /> : null}
                </>
              ) : (
                <ItemGrid
                  label="Folders and files"
                  minWidth={0}
                  items={[...folders.map((f) => ({ k: 'd' as const, f })), ...files.map((f) => ({ k: 'f' as const, f }))]}
                  keyOf={(r) => r.f.id}
                  render={(r) => (r.k === 'd' ? <FolderRow folder={r.f} ctx={ctx} /> : <FileRow file={r.f} ctx={ctx} />)}
                />
              )}
            </div>
          )}
        </>
      )}

      {dz.isDragActive ? (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-2 rounded-panel border-2 border-dashed border-mint bg-bg/85 text-center">
          <Upload className="size-10 text-mint" aria-hidden="true" />
          <p className="text-xl font-bold">
            {paused
              ? "Your account is paused: you can't add files right now."
              : `Drop to add ${dragCount > 1 ? `${dragCount} files` : dragCount === 1 ? '1 file' : 'files'} to ${folderId ? folderName : 'My files'}`}
          </p>
        </div>
      ) : null}

      <AddFab onClick={() => openDialog({ type: 'add' })} disabled={paused} raised={offset} />
      <AddSheet folderId={folderId} openPickers={pickers.open} />
    </div>
  )
}

function counts(folders: number, files: number, bytes: number): string {
  const f = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return [f(folders, 'folder', 'folders'), f(files, 'file', 'files'), formatBytes(bytes)].join(' · ')
}

function CrumbLink({ to, children }: { to: string; children: React.ReactNode }) {
  const id = to.startsWith('/f/') ? to.slice(3) : ''
  const drop = useMoveDrop(id, '')
  return (
    <Link to={to} className={cn('rounded-sm px-1 no-underline', drop.over && 'bg-mint-deep ring-2 ring-mint')} {...drop.props}>
      {children}
    </Link>
  )
}

function Loading() {
  return (
    <div role="status" aria-label="Opening your list of files" className="flex flex-col gap-4">
      <p className="text-text-2">Opening your list of files…</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3.5">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="aspect-[4/3]" />
        ))}
      </div>
    </div>
  )
}

/** "2 selected · Move to… · Download · Delete · Clear". On phones it replaces the tab bar at the bottom. */
function SelectionBar({ ctxFolderId, order }: { ctxFolderId: string; order: string[] }) {
  const selected = useUi((s) => s.selected)
  const clear = useUi((s) => s.clearSelection)
  const select = useUi((s) => s.selectMany)
  const phone = useIsPhone()
  const paused = false
  void ctxFolderId
  if (selected.size === 0) return null
  const act = () => selectedItems()
  const ids = () => {
    const s = act()
    return { files: s.files.map((f) => f.id), folders: s.folders.map((f) => f.id), raw: s }
  }
  const buttons = (
    <>
      <Button variant="secondary" size="sm" icon={<FolderInput className="size-4" aria-hidden="true" />} onClick={() => openDialog({ type: 'move', files: ids().files, folders: ids().folders })}>
        Move to…
      </Button>
      <Button variant="secondary" size="sm" icon={<Download className="size-4" aria-hidden="true" />} onClick={() => void downloadItems(ids().raw.files, ids().raw.folders)}>
        Download
      </Button>
      <Button variant="danger" size="sm" disabled={paused} icon={<Trash2 className="size-4" aria-hidden="true" />} onClick={() => openDialog({ type: 'delete', files: ids().files, folders: ids().folders })}>
        Delete
      </Button>
    </>
  )
  return (
    <>
      <div role="toolbar" aria-label="Selected items" className="sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-control border border-mint-line bg-mint-deep px-4 py-2.5">
        <strong aria-live="polite">{selected.size} selected</strong>
        {phone ? null : buttons}
        <span className="ml-auto flex items-center gap-1">
          {selected.size < order.length ? (
            <Button variant="ghost" size="sm" onClick={() => select(order)}>
              Select all
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={clear}>
            {phone ? 'Cancel' : 'Clear'}
          </Button>
        </span>
        {phone ? null : <span className="hidden w-full text-small text-text-2 lg:block lg:w-auto">Drag files onto a folder to move them</span>}
      </div>
      {phone ? (
        <div role="toolbar" aria-label="Actions for selected items" className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around gap-2 border-t border-border bg-surface px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {buttons}
        </div>
      ) : null}
    </>
  )
}

