import { Folder as FolderIcon, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button, Dialog, EmptyState, FileTile, Help } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, formatDuration } from '@/components/format'
import { Page, PageHeader } from '@/components/page'
import { pathLabel } from '@/features/library/derive'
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

/** Recently deleted (docs/mockup D-Bin, M-More). */
export function BinPage() {
  const bin = useBin()
  const folders = useLibraryStore((s) => s.folders)
  const [now, setNow] = useState(() => Date.now())
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const empty = bin.files.length === 0 && bin.folders.length === 0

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

  return (
    <Page>
      <PageHeader
        title="Recently deleted"
        description={
          <>
            Gone for good after 12 hours.
            <Help label="About Recently deleted">
              <p>They still count toward your space until they are gone.</p>
              <p>Restore puts things back where they were. If that folder is gone too, they go to My files.</p>
            </Help>
          </>
        }
        actions={
          empty ? null : (
            <Button variant="danger" icon={<Trash2 className="size-[18px]" aria-hidden="true" />} onClick={() => setConfirm({ kind: 'all' })}>
              Empty now
            </Button>
          )
        }
      />
      {empty ? (
        <EmptyState icon={<Trash2 className="size-8" aria-hidden="true" />} title="Nothing here">
          Deleted files wait here for 12 hours.
        </EmptyState>
      ) : (
        <>
          <ul aria-label="Recently deleted items" className="flex flex-col divide-y divide-border overflow-hidden rounded-control border border-border bg-surface">
            {bin.folders.map((f) => {
              const g = goneIn(f.deletedAt ?? now, now)
              const n = binFolderFiles(f.id)
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <FolderIcon className="size-8 shrink-0 fill-mint-deep text-mint" aria-hidden="true" />
                  <div className="flex min-w-0 flex-1 basis-48 flex-col">
                    <span className="truncate font-semibold">
                      {f.name} <span className="font-normal text-muted">({n} {n === 1 ? 'file' : 'files'})</span>
                    </span>
                    <span className="truncate text-small text-muted">From {pathLabel(folders, f.parent)}</span>
                  </div>
                  <Countdown {...g} />
                  <Actions label={f.name} onRestore={() => void restoreItems({ files: [], folders: [f.id] }).catch(() => undefined)} onDelete={() => setConfirm({ kind: 'one', folder: f })} />
                </li>
              )
            })}
            {bin.files.map((f) => {
              const g = goneIn(f.deletedAt ?? now, now)
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <FileTile kind={f.kind} ext={f.ext} size="sm" className="size-10" />
                  <div className="flex min-w-0 flex-1 basis-48 flex-col">
                    <span className="truncate font-semibold">{f.name}</span>
                    <span className="truncate text-small text-muted">
                      {formatBytes(f.size)} · From {pathLabel(folders, f.folder)}
                    </span>
                  </div>
                  <Countdown {...g} />
                  <Actions label={f.name} onRestore={() => void restoreItems({ files: [f.id], folders: [] }).catch(() => undefined)} onDelete={() => setConfirm({ kind: 'one', file: f })} />
                </li>
              )
            })}
          </ul>
        </>
      )}

      {confirm ? (
        <Dialog
          open
          onOpenChange={(o) => !o && setConfirm(null)}
          title="Delete for good?"
          description={
            confirm.kind === 'all'
              ? "Everything in Recently deleted will be gone for good. This can't be undone."
              : `${confirm.file?.name ?? confirm.folder?.name} will be gone for good. This can't be undone.`
          }
          actions={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button variant="danger" loading={busy} onClick={() => void doConfirm()}>
                Delete for good
              </Button>
            </>
          }
        />
      ) : null}
    </Page>
  )
}

function Countdown({ text, soon }: { text: string; soon: boolean }) {
  return <span className={cn('shrink-0 text-small tabular-nums', soon ? 'font-semibold text-amber' : 'text-text-2')}>{text}</span>
}

function Actions({ label, onRestore, onDelete }: { label: string; onRestore: () => void; onDelete: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button variant="secondary" size="sm" icon={<RotateCcw className="size-4" aria-hidden="true" />} onClick={onRestore} aria-label={`Restore ${label}`}>
        Restore
      </Button>
      <Button variant="danger" size="sm" onClick={onDelete} aria-label={`Delete ${label} now`}>
        Delete now
      </Button>
    </div>
  )
}
