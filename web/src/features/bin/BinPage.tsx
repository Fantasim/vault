import { Link } from '@tanstack/react-router'
import { Clock, Ellipsis, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button, Dialog, EmptyState, Help, HoverTip, IconButton, KindIcon, Ring, ScrollArea, Sealed, Sheet } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, formatDuration } from '@/components/format'
import { BackButton, Page, PageHeader } from '@/components/page'
import { FileChip } from '@/features/files/ItemViews'
import { HOW_IT_WORKS } from '@/features/files/SidePanels'
import { useIsPhone, useMinWidth } from '@/features/files/shared'
import { isInside, pathLabel } from '@/features/library/derive'
import { binFolderFiles, useBin } from '@/features/library/hooks'
import { purgeAll, purgeItems, restoreItems } from '@/features/library/ops'
import { useLibraryStore } from '@/features/library/store'
import type { LibFile, LibFolder } from '@/features/library/types'

/** Items stay in Recently deleted for 12 hours (PROTOCOL 6.2). */
export const BIN_TTL_MS = 12 * 60 * 60 * 1000

export function goneIn(deletedAt: number, now: number): { text: string; soon: boolean } {
  const left = deletedAt + BIN_TTL_MS - now
  if (left <= 0) return { text: 'Going now', soon: true }
  return { text: `Gone in ${formatDuration(left)}`, soon: left < 60 * 60 * 1000 }
}

type Confirm = { kind: 'one'; file?: LibFile; folder?: LibFolder } | { kind: 'all' } | null

/** One deleted thing as a row: a file, or a folder with what it held. */
interface Entry {
  id: string
  name: string
  file?: LibFile
  folder?: LibFolder
  /** "Summer 2026 · 3.9 MB" or "31 files · Documents · 84 MB" */
  meta: string
  deletedAt: number
}

/** Recently deleted (docs/mockup/obsidian D-Bin, M-More). */
export function BinPage() {
  const bin = useBin()
  const libFolders = useLibraryStore((s) => s.folders)
  const libFiles = useLibraryStore((s) => s.files)
  const phone = useIsPhone()
  const wide = useMinWidth(1024)
  const [now, setNow] = useState(() => Date.now())
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [more, setMore] = useState<Entry | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const empty = bin.files.length === 0 && bin.folders.length === 0

  const entries = useMemo<Entry[]>(() => {
    const where = (id: string) => pathLabel(libFolders, id).split(' › ').at(-1)!
    const folders = bin.folders.map((f): Entry => {
      const n = binFolderFiles(f.id)
      let size = 0
      for (const file of libFiles.values()) if (file.deletedAt && isInside(libFolders, file.folder, f.id)) size += file.size
      return { id: f.id, name: f.name, folder: f, deletedAt: f.deletedAt ?? 0, meta: `${n} ${n === 1 ? 'file' : 'files'} · ${where(f.parent)} · ${formatBytes(size)}` }
    })
    const files = bin.files.map((f): Entry => ({ id: f.id, name: f.name, file: f, deletedAt: f.deletedAt ?? 0, meta: `${where(f.folder)} · ${formatBytes(f.size)}` }))
    return [...folders, ...files]
  }, [bin, libFolders, libFiles])

  async function doConfirm() {
    if (!confirm) return
    setBusy(true)
    try {
      if (confirm.kind === 'all') await purgeAll()
      else await purgeItems({ files: confirm.file ? [confirm.file.id] : [], folders: confirm.folder ? [confirm.folder.id] : [] })
      setConfirm(null)
    } catch {
      // the reason was shown by the operation
    } finally {
      setBusy(false)
    }
  }

  const restore = (e: Entry) => void restoreItems({ files: e.file ? [e.file.id] : [], folders: e.folder ? [e.folder.id] : [] }).catch(() => undefined)
  const askDelete = (e: Entry) => setConfirm({ kind: 'one', file: e.file, folder: e.folder })

  return (
    // contain-size: the shell's content column must not grow with the list, the list scrolls inside
    <div className="flex min-h-0 flex-1 contain-size flex-col max-md:-mb-[var(--dock-clear)]">
      <Page fill className="gap-4 md:gap-8">
        <PageHeader
          title="Recently deleted"
          back={phone ? <BackButton label="Back" render={<Link to="/more" />} /> : undefined}
          description={
            phone ? (
              <>
                Gone for good after 12 hours.
                <BinHelp />
              </>
            ) : undefined
          }
          actions={
            <>
              {phone ? null : <Sealed variant="badge" render={<Link to={HOW_IT_WORKS} />} />}
              {empty ? null : phone ? (
                <IconButton variant="danger" size="phone" aria-label="Empty now" tip={false} onClick={() => setConfirm({ kind: 'all' })}>
                  <Trash2 size={22} aria-hidden="true" />
                </IconButton>
              ) : (
                <Button variant="danger" icon={<Trash2 className="size-5" aria-hidden="true" />} onClick={() => setConfirm({ kind: 'all' })}>
                  Empty now
                </Button>
              )}
            </>
          }
        />
        {empty ? (
          <EmptyState icon={<Trash2 size={44} strokeWidth={1.25} />} title="Nothing here" className="flex-1">
            Deleted files wait here for 12 hours.
          </EmptyState>
        ) : (
          <div className={cn('grid min-h-0 flex-1 gap-6', wide ? 'grid-cols-[minmax(0,1fr)_336px]' : 'grid-cols-[minmax(0,1fr)]')}>
            <ScrollArea className="-mt-2 -mr-3 -ml-2 min-h-0 pt-2 pr-3 pb-6 pl-2 md:-mt-4 md:-mr-6 md:-ml-6 md:pt-4 md:pr-6 md:pl-6 max-md:pb-[calc(var(--dock-clear)+1rem)]">
              <ul aria-label="Recently deleted items" className="flex flex-col gap-3 md:gap-4">
                {entries.map((e) => {
                  const g = goneIn(e.deletedAt || now, now)
                  const left = Math.max(0, e.deletedAt + BIN_TTL_MS - now)
                  return phone ? (
                    <PhoneRow key={e.id} e={e} g={g} left={left} onRestore={() => restore(e)} onMore={() => setMore(e)} />
                  ) : (
                    <DesktopRow key={e.id} e={e} g={g} left={left} onRestore={() => restore(e)} onDelete={() => askDelete(e)} />
                  )
                })}
              </ul>
            </ScrollArea>
            {wide ? (
              <aside aria-label="How long things stay" className="flex min-h-0 flex-col">
                <section className="v-glass v-panel flex flex-col items-start gap-5">
                  <span aria-hidden="true" className="d-msg-icon !mb-0">
                    <Clock size={44} strokeWidth={1.25} />
                  </span>
                  <p className="t-numeral flex items-center gap-1">
                    12 h
                    <BinHelp />
                  </p>
                  <p className="t-body-lg text-text-muted">Things stay here for 12 hours, then they are gone for good.</p>
                </section>
              </aside>
            ) : null}
          </div>
        )}

        {more ? (
          <Sheet open onOpenChange={(o) => !o && setMore(null)} title={more.name} description={more.meta}>
            <Button
              variant="danger"
              block
              icon={<Trash2 className="size-5" aria-hidden="true" />}
              onClick={() => {
                askDelete(more)
                setMore(null)
              }}
            >
              Delete now
            </Button>
          </Sheet>
        ) : null}

        {confirm ? (
          <Dialog
            open
            onOpenChange={(o) => !o && setConfirm(null)}
            title="Delete for good?"
            description={confirm.kind === 'all' ? "Everything in Recently deleted will be gone for good. This can't be undone." : "This can't be undone."}
            actions={
              <>
                <Button variant="glass" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button variant="danger" loading={busy} icon={<Trash2 className="size-5" aria-hidden="true" />} onClick={() => void doConfirm()}>
                  Delete for good
                </Button>
              </>
            }
          >
            {confirm.kind === 'one' ? (
              <div className="v-row grid-cols-[44px_minmax(0,1fr)_auto] gap-3 !h-[52px] !px-0">
                {confirm.file ? (
                  <FileChip file={confirm.file} />
                ) : (
                  <span aria-hidden="true" className="v-chip v-chip--gold">
                    <KindIcon kind="folder" />
                  </span>
                )}
                <span className="v-row-name">{confirm.file?.name ?? confirm.folder?.name}</span>
                <span className="v-row-meta">{confirm.file ? formatBytes(confirm.file.size) : ''}</span>
              </div>
            ) : null}
          </Dialog>
        ) : null}
      </Page>
    </div>
  )
}

function BinHelp() {
  return (
    <Help label="About Recently deleted">
      <p>They still count toward your space until they are gone.</p>
      <p>Restore puts things back where they were. If that folder is gone too, they go to My files.</p>
    </Help>
  )
}

interface RowProps {
  e: Entry
  g: { text: string; soon: boolean }
  /** Milliseconds left of the 12 hours */
  left: number
  onRestore: () => void
}

/** The time left as a ring (no number: the words next to it say it, the exact figure is in a tooltip). */
function TimeRing({ left, soon, size }: { left: number; soon: boolean; size: number }) {
  const pct = Math.min(100, (left / BIN_TTL_MS) * 100)
  return (
    <Ring
      value={pct}
      tone={soon ? 'warn' : 'neutral'}
      size={size}
      center={<span />}
      label={left <= 0 ? 'Going now' : `${formatDuration(left)} of 12 h left`}
      amount={left <= 0 ? 'Going now' : `${formatDuration(left)} of 12 h left`}
    />
  )
}

function DesktopRow({ e, g, left, onRestore, onDelete }: RowProps & { onDelete: () => void }) {
  return (
    <li className="v-glass grid grid-cols-[52px_minmax(0,1fr)_232px_auto] items-center gap-5 rounded-tile px-5 py-[18px]">
      <span aria-hidden="true" className={cn('v-chip size-[52px]', e.folder && 'v-chip--gold')}>
        <KindIcon kind={e.folder ? 'folder' : e.file!.kind} />
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <HoverTip content={e.name} side="top">
          <span tabIndex={0} className="t-label v-clip rounded-chip text-[18px]">
            {e.name}
          </span>
        </HoverTip>
        <span className="v-row-meta v-clip">{e.meta}</span>
      </div>
      <div className="flex items-center gap-3.5">
        <TimeRing left={left} soon={g.soon} size={52} />
        <span className={cn('t-label', g.soon && 'text-warn')}>{g.text}</span>
      </div>
      <div className="flex items-center gap-3">
        <Button variant="glass" icon={<RotateCcw className="size-5" aria-hidden="true" />} onClick={onRestore} aria-label={`Restore ${e.name}`}>
          Restore
        </Button>
        <Button variant="danger" icon={<Trash2 className="size-5" aria-hidden="true" />} onClick={onDelete} aria-label={`Delete ${e.name} now`}>
          Delete now
        </Button>
      </div>
    </li>
  )
}

function PhoneRow({ e, g, left, onRestore, onMore }: RowProps & { onMore: () => void }) {
  return (
    <li className="v-glass flex flex-col gap-3 rounded-tile p-3">
      <div className="flex items-center gap-3">
        {e.file ? (
          <FileChip file={e.file} className="size-[52px] rounded-[14px]" />
        ) : (
          <span aria-hidden="true" className="v-chip v-chip--gold size-[52px]">
            <KindIcon kind="folder" />
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="t-label v-clip text-[17px]">{e.name}</span>
          <span className={cn('v-row-meta v-clip', g.soon && '!text-warn')}>
            {e.folder ? `${binFolderFiles(e.folder.id)} ${binFolderFiles(e.folder.id) === 1 ? 'file' : 'files'} · ` : ''}
            {g.text}
          </span>
        </div>
        <TimeRing left={left} soon={g.soon} size={40} />
      </div>
      <div className="flex items-center gap-2">
        <Button variant="glass" className="h-12 flex-1" icon={<RotateCcw className="size-5" aria-hidden="true" />} onClick={onRestore} aria-label={`Restore ${e.name}`}>
          Restore
        </Button>
        <IconButton size="phone" tip={false} aria-label={`More for ${e.name}`} onClick={onMore}>
          <Ellipsis size={22} aria-hidden="true" />
        </IconButton>
      </div>
    </li>
  )
}
