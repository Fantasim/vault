import { ArrowDown, ArrowUp } from 'lucide-react'
import { useMemo, useState } from 'react'
import { EmptyState } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { pathLabel } from '@/features/library/derive'
import { useLibrary } from '@/features/library/hooks'
import type { LibFile, LibFolder } from '@/features/library/types'
import { FileRow, FolderRow, type ItemCtx } from './ItemViews'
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

export function SearchView({ query, ctxBase }: { query: string; ctxBase: Omit<ItemCtx, 'siblings' | 'query'> }) {
  const lib = useLibrary()
  const [filter, setFilter] = useState<Filter>('all')
  const [col, setCol] = useState<Col>('name')
  const [desc, setDesc] = useState(false)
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

  const siblings = rows.files
  const ctx: ItemCtx = { ...ctxBase, siblings, query }
  const total = rows.files.length + rows.folders.length

  const head = (id: Col, label: string, cls: string) => (
    <button type="button" onClick={() => (col === id ? setDesc(!desc) : (setCol(id), setDesc(false)))} className={cn('inline-flex items-center gap-1 text-left font-semibold hover:text-text', col === id ? 'text-text' : 'text-muted', cls)} aria-label={`Sort by ${label}`}>
      {label}
      {col === id ? desc ? <ArrowDown className="size-4" aria-hidden="true" /> : <ArrowUp className="size-4" aria-hidden="true" /> : null}
    </button>
  )

  return (
    <section aria-label="Search results" className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Kinds of files" className="flex flex-wrap gap-2">
        {FILTERS.filter((f) => f.id === 'all' || counts[f.id] > 0 || f.id === filter).map((f) => (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={cn('inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-[0.9375rem] font-semibold', filter === f.id ? 'border-mint-line bg-mint-deep text-text' : 'border-border-strong text-text-2 hover:bg-white/5')}
          >
            {f.label}
            <span className="text-small text-muted tabular-nums">{counts[f.id]}</span>
          </button>
        ))}
      </div>
      {total === 0 ? (
        <EmptyState title={`Nothing called "${query.trim()}"`}>Check the spelling, or try fewer letters.</EmptyState>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="hidden items-center gap-3 px-3 text-small md:flex">
            <span className="w-7" />
            <span className="w-9" />
            {head('name', 'Name', 'min-w-0 flex-1')}
            {head('folder', 'Folder', 'w-[14rem]')}
            {head('size', 'Size', 'w-24 justify-end')}
            {head('added', 'Date added', 'w-24 justify-end')}
            <span className="w-9" />
          </div>
          <ItemGrid
            label="Results"
            minWidth={0}
            items={[...rows.folders.map((f) => ({ k: 'd' as const, f })), ...rows.files.map((f) => ({ k: 'f' as const, f }))]}
            keyOf={(r) => r.f.id}
            render={(r) =>
              r.k === 'd' ? (
                <FolderRow folder={r.f} ctx={ctx} pathText={pathLabel(lib.folders, r.f.parent)} />
              ) : (
                <FileRow file={r.f} ctx={ctx} pathText={pathLabel(lib.folders, r.f.folder)} />
              )
            }
          />
        </div>
      )}
      <p className="text-small text-muted">Searching happens on this device: Vault&apos;s server can&apos;t read your file names.</p>
    </section>
  )
}
