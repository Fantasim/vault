import { ChevronDown, ChevronRight, Download, FolderInput, FolderPlus, Info, Pencil, Trash2, ExternalLink } from 'lucide-react'
import { nameProblem } from '@/lib/names'
import { useEffect, useMemo, useState } from 'react'
import { ApiError, messageFor } from '@/lib/api'
import { Button, Dialog, Sheet, TextField } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { FileTile } from '@/components/ui'
import { pathLabel, isInside, descendantFolders } from '@/features/library/derive'
import { NameClashError, createFolder, moveItems, nameTaken, renameFile, renameFolder } from '@/features/library/ops'
import { getIndex, useLibraryStore } from '@/features/library/store'
import { useAllFolders } from '@/features/library/hooks'
import { openDetails } from '@/features/details/store'
import { useUi } from '@/lib/state'
import { askClash, closeDialog, openDialog, useDialogs, type Item } from './dialogs-store'
import { describeCount, downloadItems, moveWithUndo, openFile, trashWithUndo } from './actions'

/** Mounted once; every menu, sheet and key shortcut opens its dialogs through the store. */
export function FilesDialogs() {
  const main = useDialogs((s) => s.main)
  const clash = useDialogs((s) => s.clash)
  return (
    <>
      {main?.type === 'new-folder' ? <NewFolderDialog parent={main.parent} onCreated={main.onCreated} /> : null}
      {main?.type === 'rename' ? <RenameDialog item={main.item} /> : null}
      {main?.type === 'move' ? <MoveDialog files={main.files} folders={main.folders} /> : null}
      {main?.type === 'delete' ? <DeleteDialog files={main.files} folders={main.folders} /> : null}
      {main?.type === 'actions' ? <ActionsSheet item={main.item} /> : null}
      {clash ? <ClashDialog /> : null}
    </>
  )
}

// ---------------------------------------------------------------- New folder

function NewFolderDialog({ parent, onCreated }: { parent: string; onCreated?: (f: import('@/features/library/types').LibFolder) => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const folders = useLibraryStore((s) => s.folders)
  const where = pathLabel(folders, parent)

  async function submit() {
    const clean = name.trim()
    if (!clean) return setError('Give the folder a name.')
    const problem = nameProblem(clean)
    if (problem) return setError(problem)
    if (nameTaken(parent, clean)) return setError(`A folder called "${clean}" is already here.`)
    setBusy(true)
    try {
      const f = await createFolder(parent, clean)
      closeDialog()
      onCreated?.(f)
    } catch (e) {
      setError(e instanceof NameClashError ? `A folder called "${clean}" is already here.` : messageFor(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && closeDialog()}
      title="New folder"
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={closeDialog}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            Create
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <TextField label="Name" value={name} autoFocus autoComplete="off" onChange={(e) => (setName(e.target.value), setError(undefined))} error={error} hint={`Inside ${where}`} />
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Rename

export function splitName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot > 0 && name.length - dot <= 11) return { base: name.slice(0, dot), ext: name.slice(dot) }
  return { base: name, ext: '' }
}

function RenameDialog({ item }: { item: Item }) {
  const isFile = item.kind === 'file'
  const current = isFile ? item.file.name : item.folder.name
  const { base, ext } = isFile ? splitName(current) : { base: current, ext: '' }
  const [value, setValue] = useState(base)
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)

  async function submit() {
    const clean = value.trim()
    if (!clean) return setError('Give it a name.')
    const problem = nameProblem(clean)
    if (problem) return setError(problem)
    const full = clean + ext
    if (full === current) return closeDialog()
    setBusy(true)
    const run = (keepBoth?: boolean) => (isFile ? renameFile(item.file.id, full, { keepBoth }) : renameFolder(item.folder.id, full, { keepBoth }))
    try {
      try {
        await run()
      } catch (e) {
        if (!(e instanceof NameClashError)) throw e
        const keep = await askClash([full], pathLabel(useLibraryStore.getState().folders, isFile ? item.file.folder : item.folder.parent))
        if (!keep) {
          setBusy(false)
          return
        }
        await run(true)
      }
      closeDialog()
    } catch (e) {
      setError(messageFor(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && closeDialog()}
      title="Rename"
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={closeDialog}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            Rename
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex items-start gap-2">
          <TextField
            label="Name"
            value={value}
            autoFocus
            autoComplete="off"
            fieldClassName="min-w-0 flex-1"
            onChange={(e) => (setValue(e.target.value), setError(undefined))}
            onFocus={(e) => e.currentTarget.select()}
            error={error}
          />
          {ext ? (
            <span className="mt-[1.9rem] inline-flex min-h-12 items-center rounded-control border border-border bg-surface px-3 font-mono text-muted" aria-label={`Ending ${ext} stays`}>
              {ext}
            </span>
          ) : null}
        </div>
        {ext ? <p className="text-small text-muted">The ending ({ext}) stays the same so the file keeps opening.</p> : null}
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Move to…

function MoveDialog({ files, folders }: { files: string[]; folders: string[] }) {
  const all = useAllFolders()
  const libFolders = useLibraryStore((s) => s.folders)
  const libFiles = useLibraryStore((s) => s.files)
  const lib = { folders: libFolders, files: libFiles }
  const children = useMemo(() => getIndex({ folders: libFolders, files: libFiles }).children, [all, libFolders, libFiles])
  const [target, setTarget] = useState<string>('')
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [newError, setNewError] = useState<string | undefined>()

  const homes = useMemo(() => {
    const set = new Set<string>()
    for (const id of files) set.add(lib.files.get(id)?.folder ?? '')
    for (const id of folders) set.add(lib.folders.get(id)?.parent ?? '')
    return set
  }, [files, folders, lib.files, lib.folders])
  const hereNow = homes.size === 1 ? [...homes][0]! : undefined
  const blocked = useMemo(() => {
    const s = new Set<string>()
    for (const id of folders) for (const d of descendantFolders(lib.folders, id)) s.add(d)
    return s
  }, [folders, lib.folders])
  const movedName = folders.length === 1 && !files.length ? lib.folders.get(folders[0]!)?.name : undefined
  const invalid = folders.some((id) => isInside(lib.folders, target, id))
  const nothingToDo = hereNow !== undefined && target === hereNow

  // Open the path to where the items are now.
  useEffect(() => {
    if (hereNow === undefined) return
    const o = new Set<string>()
    let cur = hereNow
    while (cur) {
      o.add(cur)
      cur = lib.folders.get(cur)?.parent ?? ''
    }
    setOpen(o)
    setTarget(hereNow)
    // only on first open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const count = files.length + folders.length

  async function go() {
    setBusy(true)
    const ok = await moveWithUndo(files, folders, target)
    if (ok) closeDialog()
    else setBusy(false)
  }

  async function createHere() {
    const parent = adding ?? ''
    const name = newName.trim()
    if (!name) return setNewError('Give the folder a name.')
    const problem = nameProblem(name)
    if (problem) return setNewError(problem)
    if (nameTaken(parent, name)) return setNewError(`A folder called "${name}" is already here.`)
    try {
      const f = await createFolder(parent, name)
      setTarget(f.id)
      setOpen((o) => new Set(o).add(parent))
      setAdding(null)
      setNewName('')
    } catch (e) {
      setNewError(messageFor(e))
    }
  }

  const rows: { id: string; name: string; depth: number; hasKids: boolean }[] = []
  const walk = (parent: string, depth: number) => {
    for (const f of children.get(parent)?.folders ?? []) {
      const hasKids = (children.get(f.id)?.folders.length ?? 0) > 0
      rows.push({ id: f.id, name: f.name, depth, hasKids })
      if (open.has(f.id)) walk(f.id, depth + 1)
    }
  }
  walk('', 1)

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && closeDialog()}
      title={movedName ? `Move ${movedName}` : `Move ${describeCount(files.length, folders.length)}`}
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={closeDialog}>
            Cancel
          </Button>
          <Button onClick={() => void go()} loading={busy} disabled={invalid || nothingToDo}>
            {count === 1 ? 'Move here' : `Move ${count} items here`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <p className="text-[0.9375rem] font-semibold" id="move-choose">
          Choose a folder
        </p>
        <div role="tree" aria-labelledby="move-choose" className="flex max-h-72 flex-col overflow-y-auto rounded-control border border-border bg-surface p-1.5">
          <TreeRow id="" name="My files" depth={0} selected={target === ''} here={hereNow === ''} hasKids expanded onSelect={() => setTarget('')} onToggle={() => undefined} disabled={false} />
          {rows.map((r) => (
            <TreeRow
              key={r.id}
              id={r.id}
              name={r.name}
              depth={r.depth}
              selected={target === r.id}
              here={hereNow === r.id}
              hasKids={r.hasKids}
              expanded={open.has(r.id)}
              moving={blocked.has(r.id)}
              onSelect={() => setTarget(r.id)}
              onToggle={() =>
                setOpen((o) => {
                  const n = new Set(o)
                  if (n.has(r.id)) n.delete(r.id)
                  else n.add(r.id)
                  return n
                })
              }
              disabled={false}
            />
          ))}
        </div>
        {invalid ? (
          <p role="alert" className="text-small text-danger">
            A folder can&apos;t go inside itself.{movedName ? ` Pick a folder outside ${movedName}.` : ''}
          </p>
        ) : null}
        {adding === null ? (
          <button type="button" className="inline-flex min-h-11 items-center gap-2 self-start text-mint hover:text-mint-hover" onClick={() => setAdding(target)}>
            <FolderPlus className="size-5" aria-hidden="true" />
            New folder
          </button>
        ) : (
          <form
            className="flex items-start gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void createHere()
            }}
          >
            <TextField label={`New folder inside ${pathLabel(lib.folders, adding)}`} value={newName} autoFocus autoComplete="off" onChange={(e) => (setNewName(e.target.value), setNewError(undefined))} error={newError} fieldClassName="min-w-0 flex-1" />
            <Button type="submit" variant="secondary" className="mt-[1.9rem]">
              Create
            </Button>
          </form>
        )}
      </div>
    </Dialog>
  )
}

function TreeRow({
  id,
  name,
  depth,
  selected,
  here,
  hasKids,
  expanded,
  moving,
  onSelect,
  onToggle,
}: {
  id: string
  name: string
  depth: number
  selected: boolean
  here: boolean
  hasKids: boolean
  expanded: boolean
  moving?: boolean
  onSelect: () => void
  onToggle: () => void
  disabled: boolean
}) {
  return (
    <div
      role="treeitem"
      aria-selected={selected}
      aria-expanded={hasKids ? expanded : undefined}
      data-folder={id}
      className={cn('flex min-h-11 items-center gap-1 rounded-sm pr-2', selected ? 'bg-mint-deep' : 'hover:bg-white/5')}
      style={{ paddingLeft: `${depth * 18 + 4}px` }}
    >
      {hasKids && id ? (
        <button type="button" aria-label={expanded ? `Close ${name}` : `Open ${name}`} onClick={onToggle} className="inline-flex size-8 items-center justify-center rounded-full text-muted hover:bg-white/10">
          {expanded ? <ChevronDown className="size-4" aria-hidden="true" /> : <ChevronRight className="size-4" aria-hidden="true" />}
        </button>
      ) : (
        <span className="size-8" aria-hidden="true" />
      )}
      <button type="button" onClick={onSelect} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left">
        <span className={cn('truncate', selected && 'font-semibold')}>{name}</span>
        {moving ? <span className="text-caption text-muted">Moving</span> : null}
        {here ? <span className="ml-auto rounded-chip border border-border-strong px-1.5 text-caption text-muted">Here now</span> : null}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- Delete

function DeleteDialog({ files, folders }: { files: string[]; folders: string[] }) {
  const lib = useLibraryStore.getState()
  const names = [
    ...folders.map((id) => ({ id, name: lib.folders.get(id)?.name ?? '', size: '' })),
    ...files.map((id) => ({ id, name: lib.files.get(id)?.name ?? '', size: formatBytes(lib.files.get(id)?.size ?? 0) })),
  ]
  const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true)
    useUi.getState().clearSelection()
    await trashWithUndo(files, folders)
    closeDialog()
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && closeDialog()}
      title={`Delete ${describeCount(files.length, folders.length)}?`}
      description="They stay in Recently deleted for 12 hours, then they are gone for good."
      actions={
        <>
          <Button variant="secondary" onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void go()} loading={busy}>
            Delete
          </Button>
        </>
      }
    >
      <ul className="flex flex-col divide-y divide-border rounded-control border border-border bg-surface">
        {names.slice(0, 5).map((n) => (
          <li key={n.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="truncate">{n.name}</span>
            <span className="shrink-0 text-small text-muted">{n.size}</span>
          </li>
        ))}
        {names.length > 5 ? <li className="px-4 py-2.5 text-small text-muted">and {names.length - 5} more</li> : null}
      </ul>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Same name

function ClashDialog() {
  const clash = useDialogs((s) => s.clash)!
  const settle = (keep: boolean) => {
    useDialogs.getState().setClash(null)
    clash.resolve(keep)
  }
  const [first, ...rest] = clash.names
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && settle(false)}
      title={rest.length ? `${clash.names.length} files have the same name as files already here` : `There is already a ${first} here.`}
      description={
        <>
          Vault never replaces a file. &quot;Keep both&quot; saves the new one with a number added, like <strong>{numbered(first ?? 'file')}</strong>.
        </>
      }
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={() => settle(false)}>
            Cancel
          </Button>
          <Button onClick={() => settle(true)}>Keep both</Button>
        </>
      }
    >
      <p className="text-small text-muted">In {clash.where}</p>
    </Dialog>
  )
}

function numbered(name: string): string {
  const { base, ext } = splitName(name)
  return `${base} (2)${ext}`
}

// ---------------------------------------------------------------- Phone actions sheet

function ActionsSheet({ item }: { item: Item }) {
  const isFile = item.kind === 'file'
  const name = isFile ? item.file.name : item.folder.name
  const sub = isFile ? formatBytes(item.file.size) : 'Folder'
  const act = (fn: () => void) => () => {
    closeDialog()
    fn()
  }
  const rows: { label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean }[] = []
  if (isFile) {
    const siblings = getIndex().children.get(item.file.folder)?.files ?? [item.file]
    rows.push({ label: 'Open', icon: <ExternalLink className="size-5" aria-hidden="true" />, onClick: act(() => openFile(item.file, siblings)) })
  }
  rows.push({ label: 'Download', icon: <Download className="size-5" aria-hidden="true" />, onClick: act(() => void downloadItems(isFile ? [item.file] : [], isFile ? [] : [item.folder])) })
  rows.push({ label: 'Rename', icon: <Pencil className="size-5" aria-hidden="true" />, onClick: act(() => openDialog({ type: 'rename', item })) })
  rows.push({
    label: 'Move to…',
    icon: <FolderInput className="size-5" aria-hidden="true" />,
    onClick: act(() => openDialog({ type: 'move', files: isFile ? [item.file.id] : [], folders: isFile ? [] : [item.folder.id] })),
  })
  if (isFile) rows.push({ label: 'Details · last downloads', icon: <Info className="size-5" aria-hidden="true" />, onClick: act(() => openDetails(item.file)) })
  rows.push({
    label: 'Delete',
    danger: true,
    icon: <Trash2 className="size-5" aria-hidden="true" />,
    onClick: act(() => openDialog({ type: 'delete', files: isFile ? [item.file.id] : [], folders: isFile ? [] : [item.folder.id] })),
  })
  return (
    <Sheet open onOpenChange={(o) => !o && closeDialog()} title={name} description={sub}>
      <div className="flex flex-col">
        {rows.map((r) => (
          <button key={r.label} type="button" onClick={r.onClick} className={cn('flex min-h-14 items-center gap-4 rounded-control px-2 text-left text-base hover:bg-white/5', r.danger ? 'text-danger' : 'text-text')}>
            {r.icon}
            {r.label}
          </button>
        ))}
      </div>
    </Sheet>
  )
}
