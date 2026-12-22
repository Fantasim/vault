import { Link } from '@tanstack/react-router'
import { ArrowDownUp, ChevronLeft, CloudUpload, Folder, FolderPlus, LayoutGrid, List, Plus, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useDropzone } from 'react-dropzone'
import { Button, EmptyState, Help, HoverTip, IconButton, Input, Menu, Ring, ScrollArea, Segmented, Skeleton, Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, percent } from '@/components/format'
import { Page, SealedLink } from '@/components/page'
import { DetailsPanel } from '@/features/details/DetailsPanel'
import { useDetails } from '@/features/details/store'
import { useFile, useFolderContents, useFolderPath, useLibrary } from '@/features/library/hooks'
import { syncNow } from '@/features/library/store'
import { addFiles } from '@/features/upload/engine'
import { entriesFromFiles } from '@/features/upload/entries'
import { useViewer } from '@/features/viewer/store'
import { useMe, type Me } from '@/lib/api'
import { useUi } from '@/lib/state'
import { AddSheet, useAddPickers } from './AddControls'
import { selectedItems } from './actions'
import { openDialog } from './dialogs-store'
import { FileCard, FileRow, FolderCard, FolderRow, useMoveDrop, type ItemCtx } from './ItemViews'
import { SearchView } from './Search'
import { PhoneSelectionBar, PhoneSelectionHeader, SelectionBar } from './SelectionBar'
import { SidePanels } from './SidePanels'
import { useIsPhone, useMinWidth } from '@/lib/viewport'
import { UnlockedLink, useUnlockedRoot } from './Unlocked'
import { SORT_LABEL, sortFiles, sortFolders, useSort, type SortKey } from './shared'
import { ItemGrid } from './Virtual'

/** My files (folderId "") and any folder: the heart of the app (docs/mockup/obsidian Main, M-Files, D-FilesStates, D-Search, D-Details). */
export function FilesPage({ folderId }: { folderId: string }) {
  const lib = useLibrary()
  const phone = useIsPhone()
  const wide = useMinWidth(1024)
  const me = useMe().data
  const contents = useFolderContents(folderId)
  const path = useFolderPath(folderId)
  const unlocked = useUnlockedRoot(folderId)
  const sort = useSort()
  const view = useUi((s) => s.viewMode)
  const setView = useUi((s) => s.setViewMode)
  const selected = useUi((s) => s.selected)
  const clearSelection = useUi((s) => s.clearSelection)
  const reveal = useUi((s) => s.reveal)
  const detailsId = useDetails((s) => s.fileId)
  const viewerOpen = useViewer((s) => s.index >= 0)
  const detailsFile = useFile(detailsId ?? undefined)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [dragCount, setDragCount] = useState(0)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const anchor = useRef<string | null>(null)
  const pickers = useAddPickers(folderId)
  const paused = Boolean(me?.disabled)
  const spaceFull = me?.quota != null && me.used >= me.quota
  const cannotAdd = paused || spaceFull

  const folders = useMemo(() => sortFolders(contents.folders, sort.key, sort.desc), [contents.folders, sort.key, sort.desc])
  const files = useMemo(() => sortFiles(contents.files, sort.key, sort.desc), [contents.files, sort.key, sort.desc])
  const order = useMemo(() => [...folders.map((f) => f.id), ...files.map((f) => f.id)], [folders, files])
  const folderName = folderId ? (path.at(-1)?.name ?? '') : 'My files'
  const parent = path.length > 1 ? path[path.length - 2]! : null
  const missing = Boolean(folderId) && lib.status === 'ready' && path.length === 0
  const selecting = selected.size > 0
  const searching = query.trim().length > 0
  const searchMode = searching || (phone && searchOpen)
  const total = files.reduce((n, f) => n + f.size, 0)
  const showDetailsHere = wide && !viewerOpen && !searching && detailsId !== null && detailsFile !== undefined

  useEffect(() => {
    clearSelection()
    anchor.current = null
    setQuery('')
    setSearchOpen(false)
  }, [folderId, clearSelection])

  // "Show in folder" from the viewer: the folder shows that file selected and in view (after the reset above)
  useEffect(() => {
    if (!reveal) return
    useUi.getState().setReveal(null)
    useUi.getState().selectMany([reveal])
    requestAnimationFrame(() => document.querySelector(`[data-item="${reveal}"]`)?.scrollIntoView({ block: 'center' }))
  }, [reveal, folderId])

  useEffect(() => {
    useDetails.getState().setInline(wide && !viewerOpen && !searching)
    return () => useDetails.getState().setInline(false)
  }, [wide, viewerOpen, searching])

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

  const closeSearch = () => {
    setQuery('')
    setSearchOpen(false)
  }
  const where = path.length ? ['My files', ...path.map((f) => f.name)].join(' › ') : 'My files'
  const counted = counts(folders.length, files.length, total)

  const searchBox = (
    <Input
      search
      icon={<Search className="size-5" aria-hidden="true" />}
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => e.key === 'Escape' && closeSearch()}
      placeholder="Search"
      aria-label="Search your files"
      autoComplete="off"
      autoFocus={phone && searchOpen}
      className={cn(searchMode ? 'min-w-0 flex-1 md:max-w-[630px]' : 'hidden w-80 shrink md:flex')}
      inputClassName="min-w-0"
      trailing={
        query ? (
          <IconButton variant="quiet" aria-label="Clear search" tip="Clear search" className="-mr-2.5 size-10 rounded-full" onClick={() => setQuery('')}>
            <X className="size-5" aria-hidden="true" />
          </IconButton>
        ) : undefined
      }
    />
  )

  const newFolder = (
    <IconButton aria-label="New folder" size="auto" onClick={() => openDialog({ type: 'new-folder', parent: folderId })}>
      <FolderPlus className="size-6" aria-hidden="true" />
    </IconButton>
  )
  const sortMenu = (
    <Menu
      trigger={
        <IconButton aria-label={`Sort: ${SORT_LABEL[sort.key]}`} size="auto" tip="Sort">
          <ArrowDownUp className="size-6" aria-hidden="true" />
        </IconButton>
      }
      items={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ label: SORT_LABEL[k] + (sort.key === k ? (sort.desc ? ' (high to low)' : ' (low to high)') : ''), onSelect: () => sort.set(k) }))}
      label="Sort by"
    />
  )
  const viewSwitch = (
    <Segmented
      aria-label="View"
      value={view}
      onValueChange={setView}
      options={[
        { value: 'grid', label: <LayoutGrid className="size-5" aria-hidden="true" />, 'aria-label': 'Grid', tip: 'Grid' },
        { value: 'list', label: <List className="size-5" aria-hidden="true" />, 'aria-label': 'List', tip: 'List' },
      ]}
    />
  )

  const title = (
    <HoverTip
      side="bottom"
      content={
        <span className="flex flex-col gap-0.5">
          <span>{where}</span>
          <span className="text-text-muted">{counted}</span>
        </span>
      }
    >
      <h1 tabIndex={0} className={cn('v-page-title -mx-1 rounded-icon px-1', searchMode && 'sr-only')}>
        {folderName || 'My files'}
      </h1>
    </HoverTip>
  )

  const header =
    phone && selecting ? (
      <PhoneSelectionHeader order={order} />
    ) : (
      <header className="flex h-12 items-center gap-3 md:h-[52px] md:gap-3.5">
        {searchMode ? (
          <IconButton aria-label={`Back to ${folderName || 'My files'}`} size="auto" onClick={closeSearch}>
            <ChevronLeft size={24} aria-hidden="true" />
          </IconButton>
        ) : folderId ? (
          <BackLink to={parent ? `/f/${parent.id}` : '/'} parentId={parent?.id ?? ''} name={parent?.name ?? 'My files'} />
        ) : null}
        {title}
        {searchMode ? null : <span className="flex-1" />}
        {searchBox}
        {searchMode ? <span className="hidden flex-1 md:block" /> : null}
        {searchMode ? null : (
          <>
            <span className="hidden md:inline-flex">{viewSwitch}</span>
            <span className="hidden md:inline-flex">{sortMenu}</span>
            <span className="hidden md:inline-flex">{newFolder}</span>
            <IconButton aria-label="Search" size="phone" tip={false} className="md:hidden" onClick={() => setSearchOpen(true)}>
              <Search className="size-[22px]" aria-hidden="true" />
            </IconButton>
          </>
        )}
        {unlocked ? <UnlockedLink /> : <SealedLink />}
        <Button className="hidden md:inline-flex" icon={<Plus className="size-5" strokeWidth={2.25} aria-hidden="true" />} disabled={cannotAdd} onClick={pickers.open.files}>
          Add files
        </Button>
      </header>
    )

  const body = searching ? (
    <SearchView query={query} ctxBase={ctxBase} phone={phone} />
  ) : missing ? (
    <EmptyState
      className="flex-1"
      icon={<Folder size={44} strokeWidth={1.25} />}
      title="This folder isn't here any more"
      action={
        <Button variant="glass" render={<Link to="/" />}>
          Go to My files
        </Button>
      }
    >
      It may have been moved to Recently deleted, or deleted on another device.
    </EmptyState>
  ) : lib.status === 'loading' && order.length === 0 ? (
    <Loading />
  ) : lib.status === 'error' && order.length === 0 ? (
    <EmptyState className="flex-1" title="Couldn't load your files" action={<Button onClick={() => void syncNow()}>Try again</Button>}>
      Check your connection. Nothing was lost.
    </EmptyState>
  ) : order.length === 0 ? (
    folderId ? (
      <EmptyState
        className="flex-1"
        icon={<Folder size={44} strokeWidth={1.25} />}
        title="Nothing here yet"
        action={
          <Button disabled={cannotAdd} icon={<Plus className="size-5" strokeWidth={2.25} aria-hidden="true" />} onClick={pickers.open.files}>
            Add files
          </Button>
        }
      />
    ) : (
      <EmptyState
        className="flex-1"
        icon={<CloudUpload size={44} strokeWidth={1.25} />}
        title="Add your first files"
        action={
          <>
            <Button disabled={cannotAdd} icon={<Plus className="size-5" strokeWidth={2.25} aria-hidden="true" />} onClick={pickers.open.files}>
              Add files
            </Button>
            <Button variant="glass" icon={<FolderPlus className="size-5" aria-hidden="true" />} onClick={() => openDialog({ type: 'new-folder', parent: '' })}>
              New folder
            </Button>
          </>
        }
      >
        <Help label="About adding files">A dropped folder keeps its structure. Files that are already here are skipped.</Help>
      </EmptyState>
    )
  ) : (
    <ScrollArea
      ref={setScroller}
      className={cn(
        // the scrollbar sits in the middle of the gap to the right column and shows only while the list is pointed at or scrolled
        'v-scroll--quiet -mx-4 -mt-2 min-h-0 flex-1 px-4 pt-2 md:mx-0 md:-mt-4 md:-mr-4 md:-ml-6 md:pt-4 md:pr-4 md:pl-6',
        selecting ? 'pb-28' : 'pb-6',
        selecting ? 'max-md:pb-[calc(var(--dock-clear)+6rem)]' : 'max-md:pb-[calc(var(--dock-clear)+1rem)]',
      )}
    >
      <div className="flex flex-col gap-3 md:gap-4">
        {view === 'grid' ? (
          <>
            {/* phone: with files under them the folders are one row that is swiped, so the files stay in view;
                a screen that holds only folders shows them all, two to a row */}
            {folders.length && phone && files.length === 0 ? (
              <div role="list" aria-label="Folders" className="grid grid-cols-2 gap-3 [&_.v-folder]:!w-full">
                {folders.map((f) => (
                  <div role="listitem" key={f.id} className="min-w-0">
                    <FolderCard folder={f} ctx={ctx} />
                  </div>
                ))}
              </div>
            ) : folders.length && phone ? (
              <div role="list" aria-label="Folders" className="-mx-4 -my-16 flex gap-3 overflow-x-auto px-4 py-16 [scrollbar-width:none]">
                {folders.map((f) => (
                  <div role="listitem" key={f.id} className="shrink-0">
                    <FolderCard folder={f} ctx={ctx} />
                  </div>
                ))}
              </div>
            ) : null}
            {folders.length && !phone ? (
              <ItemGrid label="Folders" items={folders} keyOf={(f) => f.id} minWidth={180} rowHeight={124} scroller={scroller} render={(f) => <FolderCard folder={f} ctx={ctx} />} />
            ) : null}
            {files.length ? (
              <ItemGrid
                label="Files"
                items={files}
                keyOf={(f) => f.id}
                minWidth={phone ? 100 : 168}
                gap={phone ? 12 : 16}
                rowHeight="square"
                scroller={scroller}
                render={(f) => <FileCard file={f} ctx={ctx} />}
              />
            ) : null}
          </>
        ) : (
          <ItemGrid
            label="Folders and files"
            minWidth={0}
            gap={4}
            rowHeight={64}
            scroller={scroller}
            items={[...folders.map((f) => ({ k: 'd' as const, f })), ...files.map((f) => ({ k: 'f' as const, f }))]}
            keyOf={(r) => r.f.id}
            render={(r) => (r.k === 'd' ? <FolderRow folder={r.f} ctx={ctx} /> : <FileRow file={r.f} ctx={ctx} />)}
          />
        )}
      </div>
    </ScrollArea>
  )

  return (
    <div {...dz.getRootProps()} className="relative flex min-h-0 flex-1 flex-col max-md:-mb-[var(--dock-clear)]" data-testid="files-page">
      <input {...dz.getInputProps()} />
      {pickers.inputs}
      <Page fill>
        {header}
        {/* phone: your space and the three tools share ONE row, so the files start higher */}
        {phone && !searchMode ? (
          <div className="flex items-center gap-2">
            {me ? <PhoneStrip me={me} /> : <span className="flex-1" />}
            {viewSwitch}
            {sortMenu}
            {newFolder}
          </div>
        ) : null}
        <div className={cn('grid min-h-0 flex-1 gap-6', wide && !searching ? (showDetailsHere ? 'grid-cols-[minmax(0,1fr)_480px]' : 'grid-cols-[minmax(0,1fr)_336px]') : 'grid-cols-[minmax(0,1fr)]')}>
          <main className="relative flex min-h-0 min-w-0 flex-col gap-4">
            <p data-testid="counts" className="sr-only">
              {counted}
            </p>
            {body}
            {searching ? null : <SelectionBar order={order} />}
          </main>
          {wide && !searching ? (
            <aside aria-label={showDetailsHere ? 'Details' : 'Your space and downloads'} className="flex min-h-0 flex-col gap-4">
              {showDetailsHere ? <DetailsPanel fileId={detailsId} /> : me ? <SidePanels me={me} /> : null}
            </aside>
          ) : null}
        </div>
      </Page>

      {dz.isDragActive ? (
        <div className="v-float pointer-events-none absolute inset-3 z-[var(--z-inline)] flex flex-col items-center justify-center gap-3.5 rounded-[20px] border-2 border-gold p-6 text-center">
          <CloudUpload size={48} strokeWidth={1.5} className="text-gold" aria-hidden="true" />
          <p className="t-heading">
            {paused
              ? "Your account is paused: you can't add files right now."
              : `Drop to add ${dragCount > 1 ? `${dragCount} files` : dragCount === 1 ? '1 file' : 'files'} to ${folderId ? folderName : 'My files'}`}
          </p>
        </div>
      ) : null}

      <PhoneSelectionBar />
      <AddSheet folderId={folderId} title={`Add to ${folderName || 'My files'}`} openPickers={pickers.open} />
    </div>
  )
}

function counts(folders: number, files: number, bytes: number): string {
  const f = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return [f(folders, 'folder', 'folders'), f(files, 'file', 'files'), formatBytes(bytes)].join(' · ')
}

/** The back arrow of a folder: to the folder it sits in. Dropping items on it moves them there. */
function BackLink({ to, parentId, name }: { to: string; parentId: string; name: string }) {
  const drop = useMoveDrop(parentId, name)
  return (
    <Tip label={`Back to ${name}`}>
      <IconButton aria-label={`Back to ${name}`} size="auto" tip={false} className={cn(drop.over && 'bg-gold-wash outline-2 outline-gold')} render={<Link to={to} {...drop.props} />}>
        <ChevronLeft size={24} aria-hidden="true" />
      </IconButton>
    </Tip>
  )
}

/** Phone: your space as a small glass pill next to the tools: a ring when there is a limit, and what is used. It opens Settings. */
function PhoneStrip({ me }: { me: Me }) {
  const pct = percent(me.used, me.quota)
  const label = me.quota === null ? `Your space: ${formatBytes(me.used)} used, no limit` : `Your space: ${formatBytes(me.used)} used of ${formatBytes(me.quota)}`
  return (
    <Link to="/settings" aria-label={label} className="v-glass flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-control px-2 text-text no-underline">
      {me.quota === null ? null : (
        <Ring value={pct} tone={pct >= 90 ? 'warn' : 'neutral'} parts={pct < 90 ? [{ tone: 2, value: pct }] : undefined} size={26} label={label} center={<span />} />
      )}
      {/* next to three tools there is room for one short figure: what is used, or how full with a limit */}
      <b className="font-display text-[15px] leading-none font-medium whitespace-nowrap tabular-nums">{me.quota === null ? formatBytes(me.used) : `${pct}%`}</b>
    </Link>
  )
}

function Loading() {
  return (
    <div role="status" aria-label="Opening your list of files" className="flex flex-col gap-4">
      <p className="text-text-muted">Opening your list of files…</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(100px,1fr))] gap-3 md:grid-cols-[repeat(auto-fill,minmax(168px,1fr))] md:gap-4">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-tile" />
        ))}
      </div>
    </div>
  )
}
