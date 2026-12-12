import { ArrowDownUp, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { EmptyState, Help, IconButton, Menu, ScrollArea, Segmented } from '@/components/ui'
import { pathLabel } from '@/features/library/derive'
import { useLibrary } from '@/features/library/hooks'
import type { LibFile, LibFolder } from '@/features/library/types'
import { FileRow, FolderCard, type ItemCtx } from './ItemViews'
import { ItemGrid } from './Virtual'

type Filter = 'all' | 'photos' | 'videos' | 'music' | 'documents' | 'code' | 'archives'
const FILTERS: { id: Filter; label: string; kinds: string[] }[] = [
  { id: 'all', label: 'All', kinds: [] },
  { id: 'photos', label: 'Photos', kinds: ['photo'] },
  { id: 'videos', label: 'Videos', kinds: ['video'] },
  { id: 'music', label: 'Music', kinds: ['music'] },
  { id: 'documents', label: 'Documents', kinds: ['pdf', 'text', 'data'] },
  { id: 'code', label: 'Code', kinds: ['code'] },
  { id: 'archives', label: 'Archives', kinds: ['archive'] },
]

type Col = 'name' | 'folder' | 'size' | 'added'
const COLS: { id: Col; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'folder', label: 'Folder' },
  { id: 'size', label: 'Size' },
  { id: 'added', label: 'Date added' },
]

export interface SearchHit {
  files: LibFile[]
  folders: LibFolder[]
}

/** Every live file and folder whose name holds all the words typed (case does not matter). Searching happens on this device. */
export function searchLibrary(files: Iterable<LibFile>, folders: Iterable<LibFolder>, query: string): SearchHit {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return { files: [], folders: [] }
  const match = (name: string) => {
    const n = name.toLowerCase()
    return words.every((w) => n.includes(w))
  }
  return {
    files: [...files].filter((f) => !f.deletedAt && match(f.name)),
    folders: [...folders].filter((f) => !f.deletedAt && match(f.name)),
  }
}

/** The results of a search (docs/mockup/obsidian D-Search, D-SearchStates): matching folders as tiles, then the files as rows. */
export function SearchView({ query, ctxBase, phone }: { query: string; ctxBase: Omit<ItemCtx, 'siblings' | 'query'>; phone: boolean }) {
  const lib = useLibrary()
  const [filter, setFilter] = useState<Filter>('all')
  const [col, setCol] = useState<Col>('name')
  const [desc, setDesc] = useState(false)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const hits = useMemo(() => searchLibrary(lib.files.values(), lib.folders.values(), query), [lib.files, lib.folders, query])

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: hits.files.length + hits.folders.length, photos: 0, videos: 0, music: 0, documents: 0, code: 0, archives: 0 }
    for (const f of hits.files) for (const flt of FILTERS) if (flt.kinds.includes(f.kind)) c[flt.id]++
    return c
  }, [hits])

  const rows = useMemo(() => {
    const kinds = FILTERS.find((f) => f.id === filter)!.kinds
    const files = kinds.length ? hits.files.filter((f) => kinds.includes(f.kind)) : hits.files
    const folders = kinds.length ? [] : hits.folders
    const dir = desc ? -1 : 1
    const where = (id: string) => pathLabel(lib.folders, id)
    const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    const sortedFiles = [...files].sort((a, b) => {
      const c = col === 'size' ? a.size - b.size : col === 'added' ? a.created - b.created : col === 'folder' ? cmp(where(a.folder), where(b.folder)) : cmp(a.name, b.name)
      return c * dir || cmp(a.name, b.name)
    })
    const sortedFolders = [...folders].sort((a, b) => cmp(a.name, b.name) * (col === 'name' ? dir : 1))
    return { files: sortedFiles, folders: sortedFolders }
  }, [hits, filter, col, desc, lib.folders])

  const ctx: ItemCtx = { ...ctxBase, siblings: rows.files, query }
  const total = rows.files.length + rows.folders.length
  const shown = FILTERS.filter((f) => f.id === 'all' || counts[f.id] > 0 || f.id === filter)
  const found = [
    hits.folders.length ? `${hits.folders.length} ${hits.folders.length === 1 ? 'folder' : 'folders'}` : '',
    hits.files.length ? `${hits.files.length} ${hits.files.length === 1 ? 'file' : 'files'}` : '',
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <section aria-label="Search results" className="flex min-h-0 flex-1 flex-col">
      {total === 0 ? (
        <EmptyState icon={<Search size={44} strokeWidth={1.25} />} title="Nothing found" className="flex-1">
          Nothing called “{query.trim()}”. Check the spelling, or try part of the name.
        </EmptyState>
      ) : (
        <ScrollArea ref={setScroller} className="-mx-4 -mt-2 min-h-0 flex-1 px-4 pt-2 pb-6 md:mx-0 md:-mt-4 md:-mr-6 md:-ml-6 md:pt-4 md:pr-6 md:pl-6 max-md:pb-[calc(var(--dock-clear)+1rem)]">
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-baseline gap-x-4">
              <h2 className="t-heading">Results for “{query.trim()}”</h2>
              <span className="flex items-center gap-1 text-text-muted">
                {found}
                <Help label="About searching">Searching happens on this device: Vault&apos;s server can&apos;t read your file names.</Help>
              </span>
            </div>
            {rows.folders.length ? (
              phone ? (
                <div role="list" aria-label="Folders" className="-mx-4 -my-16 flex gap-3 overflow-x-auto px-4 py-16 [scrollbar-width:none]">
                  {rows.folders.map((f) => (
                    <div role="listitem" key={f.id} className="shrink-0">
                      <FolderCard folder={f} ctx={ctx} />
                    </div>
                  ))}
                </div>
              ) : (
                <ItemGrid label="Folders" items={rows.folders} keyOf={(f) => f.id} minWidth={180} rowHeight={124} scroller={scroller} render={(f) => <FolderCard folder={f} ctx={ctx} />} />
              )
            ) : null}
            {rows.files.length || filter !== 'all' ? (
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="t-heading flex-1">Files</h2>
                {/* phone: the kinds get their own row that is swiped, so the sort button never cuts them */}
                <div className="min-w-0 overflow-x-auto [scrollbar-width:none] max-md:order-3 max-md:-mx-4 max-md:basis-[calc(100%+2rem)] max-md:px-4 [&::-webkit-scrollbar]:hidden">
                  <Segmented
                    aria-label="Kinds of files"
                    value={filter}
                    onValueChange={setFilter}
                    options={shown.map((f) => ({ value: f.id, label: f.label, 'aria-label': `${f.label} ${counts[f.id]}` }))}
                  />
                </div>
                <Menu
                  trigger={
                    <IconButton aria-label={`Sort results: ${COLS.find((c) => c.id === col)!.label}`} size="auto" tip="Sort">
                      <ArrowDownUp className="size-6" aria-hidden="true" />
                    </IconButton>
                  }
                  items={COLS.map((c) => ({
                    label: c.label + (col === c.id ? (desc ? ' (high to low)' : ' (low to high)') : ''),
                    onSelect: () => (col === c.id ? setDesc(!desc) : (setCol(c.id), setDesc(false))),
                  }))}
                  label="Sort results by"
                />
              </div>
            ) : null}
            {rows.files.length ? (
              <div className="v-glass rounded-panel p-3">
                <ItemGrid
                  label="Results"
                  minWidth={0}
                  gap={2}
                  rowHeight={64}
                  scroller={scroller}
                  items={rows.files}
                  keyOf={(f) => f.id}
                  render={(f) => <FileRow file={f} ctx={ctx} pathText={pathLabel(lib.folders, f.folder)} />}
                />
              </div>
            ) : null}
          </div>
        </ScrollArea>
      )}
    </section>
  )
}
