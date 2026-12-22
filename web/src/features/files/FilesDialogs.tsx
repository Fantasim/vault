import { Check, ChevronDown, ChevronRight, Download, Folder, FolderInput, FolderPlus, Info, Lock, LockOpen, Pencil, Share2, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { messageFor } from '@/lib/api'
import { nameProblem } from '@/lib/names'
import { Button, Dialog, Field, Input, KindIcon, ScrollArea, Sheet, TextField } from '@/components/ui'
import { extOf, kindForExt } from '@/components/ui/kinds'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { pathLabel, isInside, descendantFolders, unlockedRoot } from '@/features/library/derive'
import { NameClashError, createFolder, nameTaken, renameFile, renameFolder } from '@/features/library/ops'
import { getIndex, useLibraryStore } from '@/features/library/store'
import { useAllFolders } from '@/features/library/hooks'
import { openDetails } from '@/features/details/store'
import type { LibFolder } from '@/features/library/types'
import { useUi } from '@/lib/state'
import { openShare } from '@/features/share/store'
import { askClash, closeDialog, openDialog, useDialogs, type Item } from './dialogs-store'
import { describeCount, downloadItems, moveWithUndo, trashWithUndo } from './actions'
import { FileChip } from './ItemViews'
import { splitName } from './shared'
import { LockChoice, LockDialog, UnlockDialog, UnlockMoveDialog, useUnlockedRoot } from './Unlocked'

/** Mounted once; every menu, sheet and key shortcut opens its dialogs through the store. */
export function FilesDialogs() {
  const main = useDialogs((s) => s.main)
  const clash = useDialogs((s) => s.clash)
  const unlock = useDialogs((s) => s.unlock)
  return (
    <>
      {main?.type === 'new-folder' ? <NewFolderDialog parent={main.parent} onCreated={main.onCreated} /> : null}
      {main?.type === 'rename' ? <RenameDialog item={main.item} /> : null}
      {main?.type === 'move' ? <MoveDialog files={main.files} folders={main.folders} /> : null}
      {main?.type === 'delete' ? <DeleteDialog files={main.files} folders={main.folders} /> : null}
      {main?.type === 'actions' ? <ActionsSheet item={main.item} /> : null}
      {main?.type === 'unlock' ? <UnlockDialog folder={main.folder} /> : null}
      {main?.type === 'lock' ? <LockDialog folder={main.folder} /> : null}
      {clash ? <ClashDialog /> : null}
      {unlock ? <UnlockMoveDialog /> : null}
    </>
  )
}

// The dialogs of this screen share one size (docs/mockup/obsidian D-Organize): title on top, the body scrolls if long,
// the buttons stay in the same place.

// ---------------------------------------------------------------- New folder

function NewFolderDialog({ parent, onCreated }: { parent: string; onCreated?: (f: LibFolder) => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const folders = useLibraryStore((s) => s.folders)
  const inside = useUnlockedRoot(parent)
  const where = pathLabel(folders, parent)

  async function submit() {
    const clean = name.trim()
    if (!clean) return setError('Give the folder a name.')
    const problem = nameProblem(clean)
    if (problem) return setError(problem)
    if (nameTaken(parent, clean)) return setError(`A folder called "${clean}" is already here.`)
    setBusy(true)
    try {
      const f = await createFolder(parent, clean, unlocked && !inside)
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
      fixed
      actions={
        <>
          <Button variant="glass" onClick={closeDialog}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            Create
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <TextField
          label="Name"
          value={name}
          autoFocus
          autoComplete="off"
          onChange={(e) => (setName(e.target.value), setError(undefined))}
          error={error}
          hint={
            <span className="flex items-center gap-2">
              <Folder className="size-[18px] shrink-0" aria-hidden="true" />
              <span className="v-clip">In {where}</span>
            </span>
          }
        />
        {inside ? (
          <p className="flex items-center gap-3">
            <span aria-hidden="true" className="v-chip shrink-0">
              <LockOpen size={22} />
            </span>
            Unlocked, like {inside.name}
          </p>
        ) : (
          <LockChoice unlocked={unlocked} onChange={setUnlocked} />
        )}
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Rename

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
      fixed
      actions={
        <>
          <Button variant="glass" onClick={closeDialog}>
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
      >
        <Field label="Name" error={error} hint={ext ? 'The ending stays the same, so the file keeps opening.' : undefined}>
          {(p) => (
            <Input
              id={p.id}
              value={value}
              autoFocus
              autoComplete="off"
              aria-describedby={p.describedBy}
              aria-invalid={p.invalid || undefined}
              onChange={(e) => (setValue(e.target.value), setError(undefined))}
              onFocus={(e) => e.currentTarget.select()}
              trailing={
                ext ? (
                  <span className="v-chip h-10 w-auto px-3.5 font-medium" aria-label={`Ending ${ext} stays`}>
                    {ext}
                  </span>
                ) : undefined
              }
            />
          )}
        </Field>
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

  const rows: { id: string; name: string; depth: number; hasKids: boolean; count: number }[] = []
  const walk = (parent: string, depth: number) => {
    for (const f of children.get(parent)?.folders ?? []) {
      const kids = children.get(f.id)
      rows.push({ id: f.id, name: f.name, depth, hasKids: (kids?.folders.length ?? 0) > 0, count: (kids?.files.length ?? 0) + (kids?.folders.length ?? 0) })
      if (open.has(f.id)) walk(f.id, depth + 1)
    }
  }
  walk('', 1)

  const trail = target
    ? [
        { id: '', name: 'My files' },
        ...pathLabel(lib.folders, target)
          .split(' › ')
          .map((name, i) => ({ id: `${i}`, name })),
      ]
    : [{ id: '', name: 'My files' }]

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && closeDialog()}
      title={movedName ? `Move ${movedName}` : `Move ${describeCount(files.length, folders.length)}`}
      persistent
      fixed
      actions={
        <>
          <Button variant="glass" onClick={closeDialog}>
            Cancel
          </Button>
          <Button onClick={() => void go()} loading={busy} disabled={invalid || nothingToDo} icon={<FolderInput className="size-5" aria-hidden="true" />}>
            {count === 1 ? 'Move here' : `Move ${count} items here`}
          </Button>
        </>
      }
    >
      <span id="move-choose" className="sr-only">
        Choose a folder
      </span>
      <div className="flex items-center gap-2">
        <p aria-live="polite" className="t-small flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 !text-text-muted">
          {trail.map((c, i) => (
            <span key={c.id + c.name} className="flex items-center gap-1.5">
              {i > 0 ? <ChevronRight className="size-4" aria-hidden="true" /> : null}
              <span className={i === trail.length - 1 ? 'text-text' : undefined}>{c.name}</span>
            </span>
          ))}
        </p>
        {adding === null ? (
          <Button variant="quiet" size="sm" className="shrink-0" icon={<FolderPlus className="size-5" aria-hidden="true" />} onClick={() => setAdding(target)}>
            New folder
          </Button>
        ) : null}
      </div>
      <ScrollArea role="tree" aria-labelledby="move-choose" className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 px-1 py-1">
        <TreeRow id="" name="My files" depth={0} selected={target === ''} here={hereNow === ''} hasKids expanded onSelect={() => setTarget('')} onToggle={() => undefined} />
        {rows.map((r) => (
          <TreeRow
            key={r.id}
            id={r.id}
            name={r.name}
            depth={r.depth}
            count={r.count}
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
          />
        ))}
      </ScrollArea>
      {invalid ? (
        <p role="alert" className="t-small !text-danger">
          A folder can&apos;t go inside itself.{movedName ? ` Pick a folder outside ${movedName}.` : ''}
        </p>
      ) : null}
      {adding === null ? null : (
        <form
          className="flex items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void createHere()
          }}
        >
          <TextField
            label={`New folder inside ${pathLabel(lib.folders, adding)}`}
            value={newName}
            autoFocus
            autoComplete="off"
            onChange={(e) => (setNewName(e.target.value), setNewError(undefined))}
            error={newError}
            fieldClassName="min-w-0 flex-1"
          />
          <Button type="submit" variant="glass" className="mt-[1.9rem]">
            Create
          </Button>
        </form>
      )}
    </Dialog>
  )
}

function TreeRow({
  id,
  name,
  depth,
  count,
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
  count?: number
  selected: boolean
  here: boolean
  hasKids: boolean
  expanded: boolean
  moving?: boolean
  onSelect: () => void
  onToggle: () => void
}) {
  return (
    <div
      role="treeitem"
      aria-selected={selected}
      aria-expanded={hasKids ? expanded : undefined}
      data-folder={id}
      className={cn('flex min-h-12 flex-none items-center rounded-chip border pr-1', selected ? 'border-gold-line bg-gold-wash' : 'border-transparent hover:bg-glass')}
      style={{ paddingLeft: `${depth * 16 + 8}px` }}
    >
      <button type="button" onClick={onSelect} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-chip text-left">
        <KindIcon kind="folder" size={22} className="shrink-0 text-gold" />
        <span className={cn('v-clip text-[17px]', selected ? 'font-medium' : 'font-normal')}>{name}</span>
        {moving ? <span className="t-small text-text-muted">Moving</span> : null}
        {here ? <span className="ml-auto rounded-full border border-hairline-strong px-2.5 text-caption whitespace-nowrap text-text-muted">Here now</span> : null}
        {selected && !here ? <Check className="ml-auto size-5 shrink-0 text-gold" aria-hidden="true" /> : null}
        {!selected && !here && count !== undefined ? (
          <span aria-hidden="true" className="v-row-meta ml-auto">
            {count}
          </span>
        ) : null}
      </button>
      {hasKids && id ? (
        <button
          type="button"
          aria-label={expanded ? `Close ${name}` : `Open ${name}`}
          onClick={onToggle}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-text-muted hover:text-text"
        >
          {expanded ? <ChevronDown className="size-5" aria-hidden="true" /> : <ChevronRight className="size-5" aria-hidden="true" />}
        </button>
      ) : (
        <span className="size-10 shrink-0" aria-hidden="true" />
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Delete

function DeleteDialog({ files, folders }: { files: string[]; folders: string[] }) {
  const lib = useLibraryStore.getState()
  const rows = [
    ...folders.map((id) => ({ id, name: lib.folders.get(id)?.name ?? '', size: '', file: undefined })),
    ...files.map((id) => {
      const f = lib.files.get(id)
      return { id, name: f?.name ?? '', size: formatBytes(f?.size ?? 0), file: f }
    }),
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
      fixed
      actions={
        <>
          <Button variant="glass" onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void go()} loading={busy} icon={<Trash2 className="size-5" aria-hidden="true" />}>
            Delete
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-0.5">
        {rows.slice(0, 5).map((r) => (
          <li key={r.id} className="v-row grid-cols-[44px_minmax(0,1fr)_auto] gap-3 !h-[52px] !px-0">
            {r.file ? (
              <FileChip file={r.file} />
            ) : (
              <span aria-hidden="true" className="v-chip v-chip--gold">
                <KindIcon kind="folder" />
              </span>
            )}
            <span className="v-row-name">{r.name}</span>
            <span className="v-row-meta">{r.size}</span>
          </li>
        ))}
        {rows.length > 5 ? <li className="v-row-meta px-1 pt-2">and {rows.length - 5} more</li> : null}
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
  const name = first ?? 'file'
  const kind = kindForExt(extOf(name))
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && settle(false)}
      title="Same name"
      persistent
      fixed
      actions={
        <>
          <Button variant="glass" onClick={() => settle(false)}>
            Cancel
          </Button>
          <Button onClick={() => settle(true)}>Keep both</Button>
        </>
      }
    >
      <p>{rest.length ? `${clash.names.length} files have names that are already taken here.` : `There is already a ${first} here.`}</p>
      <div className="flex items-center justify-center gap-3 pt-2">
        <span aria-hidden="true" className="v-chip">
          <KindIcon kind={kind} />
        </span>
        <ChevronRight className="size-5 text-text-muted" aria-hidden="true" />
        <div className="v-fact !text-base">
          <span aria-hidden="true" className="v-chip">
            <KindIcon kind={kind} />
          </span>
          <span className="v-clip">{numbered(name)}</span>
        </div>
      </div>
      <p className="t-small flex items-center justify-center gap-2 text-center">
        <Folder className="size-[18px] shrink-0" aria-hidden="true" />
        <span className="v-clip">In {clash.where}</span>
      </p>
    </Dialog>
  )
}

function numbered(name: string): string {
  const { base, ext } = splitName(name)
  return `${base} (2)${ext}`
}

// ---------------------------------------------------------------- Phone actions sheet

/** What a phone offers for one item (the same list as the computer's item menu), as big rows in a sheet. */
function ActionsSheet({ item }: { item: Item }) {
  const isFile = item.kind === 'file'
  const name = isFile ? item.file.name : item.folder.name
  const sub = isFile ? formatBytes(item.file.size) : 'Folder'
  const act = (fn: () => void) => () => {
    closeDialog()
    fn()
  }
  const ids = { files: isFile ? [item.file.id] : [], folders: isFile ? [] : [item.folder.id] }
  const rows: { label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean }[] = []
  if (isFile) rows.push({ label: 'Details', icon: <Info size={24} aria-hidden="true" />, onClick: act(() => openDetails(item.file)) })
  rows.push({ label: 'Download', icon: <Download size={24} aria-hidden="true" />, onClick: act(() => void downloadItems(isFile ? [item.file] : [], isFile ? [] : [item.folder])) })
  rows.push({
    label: 'Share',
    icon: <Share2 size={24} aria-hidden="true" />,
    onClick: act(() => openShare(isFile ? { kind: 'file', id: item.file.id } : { kind: 'folder', id: item.folder.id })),
  })
  rows.push({ label: 'Move to…', icon: <FolderInput size={24} aria-hidden="true" />, onClick: act(() => openDialog({ type: 'move', ...ids })) })
  rows.push({ label: 'Rename', icon: <Pencil size={24} aria-hidden="true" />, onClick: act(() => openDialog({ type: 'rename', item })) })
  const root = isFile ? undefined : unlockedRoot(useLibraryStore.getState().folders, item.folder.id)
  if (!isFile && !root) rows.push({ label: 'Unlock…', icon: <LockOpen size={24} aria-hidden="true" />, onClick: act(() => openDialog({ type: 'unlock', folder: item.folder })) })
  if (!isFile && root?.id === item.folder.id) rows.push({ label: 'Lock…', icon: <Lock size={24} aria-hidden="true" />, onClick: act(() => openDialog({ type: 'lock', folder: item.folder })) })
  rows.push({ label: 'Delete', danger: true, icon: <Trash2 size={24} aria-hidden="true" />, onClick: act(() => openDialog({ type: 'delete', ...ids })) })
  return (
    <Sheet open onOpenChange={(o) => !o && closeDialog()} title={name} description={sub}>
      <div className="flex flex-col">
        {rows.map((r) => (
          <button
            key={r.label}
            type="button"
            onClick={r.onClick}
            className={cn('t-label flex min-h-14 items-center gap-4 rounded-control px-2 text-left hover:bg-glass-hover', r.danger ? 'text-danger' : 'text-text')}
          >
            {r.icon}
            {r.label}
          </button>
        ))}
      </div>
    </Sheet>
  )
}
