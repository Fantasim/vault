import { formatBytes } from '@/components/format'
import { Chip, Dialog, FileTile, Help, Skeleton } from '@/components/ui'
import { KIND_LABEL } from '@/components/ui/kinds'
import { pathLabel } from '@/features/library/derive'
import { useFile } from '@/features/library/hooks'
import { useLibraryStore } from '@/features/library/store'
import { useIsPhone } from '@/features/files/shared'
import { messageFor, useDownloads, type DownloadEntry } from '@/lib/api'
import { useDetails } from './store'

const KIND_ONE: Record<string, string> = {
  photo: 'Photo',
  video: 'Video',
  music: 'Music',
  pdf: 'PDF document',
  text: 'Text',
  data: 'Data file',
  code: 'Code',
  archive: 'ZIP archive',
  other: 'File',
}

export function kindLine(ext: string, kind: string): string {
  const base = KIND_ONE[kind] ?? KIND_LABEL[kind as keyof typeof KIND_LABEL] ?? 'File'
  return ext && kind !== 'pdf' ? `${base} (${ext.toUpperCase()})` : base
}

const TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function howText(how: DownloadEntry['how']): string {
  return how === 'folder' ? 'In a folder download' : how === 'page' ? 'Whole file read in the page' : 'Single file'
}

export function outcome(e: DownloadEntry): { label: string; tone: 'mint' | 'amber' } {
  if (e.complete) return { label: 'Complete', tone: 'mint' }
  const pct = e.size > 0 ? Math.max(1, Math.min(99, Math.round((e.sent / e.size) * 100))) : 0
  return { label: `Partial, ${pct} %`, tone: 'amber' }
}

/** The Details panel: facts about the file and its last 10 downloads (only the owner sees this). */
export function DetailsHost() {
  const id = useDetails((s) => s.fileId)
  const close = useDetails((s) => s.close)
  const file = useFile(id ?? undefined)
  if (!id || !file) return null
  return <DetailsDialog fileId={id} onClose={close} />
}

function DetailsDialog({ fileId, onClose }: { fileId: string; onClose: () => void }) {
  const file = useFile(fileId)!
  const folders = useLibraryStore((s) => s.folders)
  const phone = useIsPhone()
  const q = useDownloads(fileId)
  const rows = q.data ?? []
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Details" size="md" variant={phone ? 'sheet' : 'dialog'}>
      <div className="flex items-center gap-4">
        <FileTile kind={file.kind} ext={file.ext} />
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{file.name}</p>
          <p className="text-small text-muted">
            {formatBytes(file.size)} · {kindLine(file.ext, file.kind)}
            {file.dur ? ` · ${Math.floor(file.dur / 60)}:${String(Math.round(file.dur % 60)).padStart(2, '0')}` : ''}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[0.9375rem]">
        <dt className="text-muted">Added</dt>
        <dd>{new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(file.created))}</dd>
        <dt className="text-muted">Folder</dt>
        <dd className="min-w-0 break-words">{pathLabel(folders, file.folder)}</dd>
        {file.smaller ? (
          <>
            <dt className="text-muted">Size</dt>
            <dd>Made smaller before adding</dd>
          </>
        ) : null}
      </dl>
      <section aria-labelledby="dl-title" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 id="dl-title" className="flex items-center gap-1 text-lg font-bold">
            Last downloads
            <Help label="About the download list">
              <p>Only you see this list, not even Louis.</p>
              <p>A download from a device you don&apos;t recognise is listed like any other: if it wasn&apos;t you, change your password.</p>
            </Help>
          </h3>
          <span className="text-small text-muted">{q.isLoading ? '' : rows.length ? `${rows.length} of up to 10` : 'none yet'}</span>
        </div>
        {q.isLoading ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <p role="alert" className="text-small text-danger">
            {messageFor(q.error)}
          </p>
        ) : rows.length === 0 ? (
          <div className="rounded-control border border-border bg-surface p-4">
            <p className="font-semibold">Never downloaded.</p>
            <p className="text-small text-muted">Opening it in the page doesn&apos;t count.</p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-control border border-border bg-surface">
            {rows.map((e, i) => {
              const o = outcome(e)
              return (
                <li key={`${e.at}-${i}`} className="flex flex-col gap-1 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold tabular-nums">{TIME.format(new Date(e.at))}</span>
                    {e.this_device ? <Chip tone="info">{phone ? 'This phone' : 'This device'}</Chip> : null}
                    <Chip tone={o.tone} className="ml-auto">
                      {o.label}
                    </Chip>
                  </div>
                  <p className="text-small text-text-2">
                    {e.device} · <span className="font-mono">{e.ip}</span>
                  </p>
                  <p className="text-small text-muted">{howText(e.how)}</p>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </Dialog>
  )
}
