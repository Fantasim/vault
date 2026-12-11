import { Calendar, CircleCheck, Database, Folder, Laptop, Shrink, ShieldCheck, Smartphone, Timer, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Bars, Chip, Fact, Help, HoverTip, IconButton, KindIcon, ScrollArea, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { pathLabel } from '@/features/library/derive'
import { useFile } from '@/features/library/hooks'
import { useLibraryStore } from '@/features/library/store'
import type { LibFile } from '@/features/library/types'
import { messageFor, useDownloads, type DownloadEntry } from '@/lib/api'
import { clockOf, howText, kindLine, outcome, sixMonths, TIME } from './lib'
import { useDetails } from './store'

function DeviceChip({ device }: { device: string }) {
  const Icon = /iphone|ipad|android|phone|mobile/i.test(device) ? Smartphone : Laptop
  return (
    <span aria-hidden="true" className="v-chip">
      <Icon size={22} />
    </span>
  )
}

function DownloadRow({ e, last }: { e: DownloadEntry; last: boolean }) {
  const o = outcome(e)
  const Status = o.tone === 'ok' ? CircleCheck : TriangleAlert
  return (
    <li className={cn('flex flex-none items-center gap-3 py-2', !last && 'border-b border-hairline')}>
      <DeviceChip device={e.device} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="t-label whitespace-nowrap tabular-nums">{TIME(e.at)}</span>
          {e.this_device ? <Chip>This device</Chip> : null}
        </span>
        <span className="v-row-meta v-clip">
          {e.device} · <span className="font-mono">{e.ip}</span>
        </span>
      </div>
      <div className="flex flex-none flex-col items-end gap-0.5">
        <span className={cn('t-small flex items-center gap-1.5', o.tone === 'ok' ? 'text-ok' : 'text-warn')}>
          <Status className="size-4" aria-hidden="true" />
          {o.label}
        </span>
        <span className="v-row-meta">{howText(e.how)}</span>
      </div>
    </li>
  )
}

/** The facts of a file as icon and value, the last 10 downloads, and a bar chart of the months (docs/mockup/obsidian D-Details). */
function DetailsFacts({ file }: { file: LibFile }) {
  const folders = useLibraryStore((s) => s.folders)
  const q = useDownloads(file.id)
  const rows = q.data ?? []
  const where = pathLabel(folders, file.folder)
  const here = where.split(' › ').at(-1)!
  const added = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(file.created))
  const months = sixMonths(rows)
  return (
    <>
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @min-[400px]:grid-cols-2">
          <Fact icon={<KindIcon kind={file.kind} />} label="Kind">
            {kindLine(file.ext, file.kind)}
          </Fact>
          <Fact icon={<Database size={22} />} label="Size">
            {formatBytes(file.size)}
          </Fact>
          <Fact icon={<Calendar size={22} />} label="Added">
            {added}
          </Fact>
          <HoverTip content={where} side="top">
            <div tabIndex={0} aria-label={`Folder: ${where}`} className="min-w-0 rounded-chip">
              <Fact icon={<Folder size={22} />} label="Folder">
                {here}
              </Fact>
            </div>
          </HoverTip>
          {file.dur ? (
            <Fact icon={<Timer size={22} />} label="Length">
              {clockOf(file.dur)}
            </Fact>
          ) : null}
          {file.smaller ? (
            <Fact icon={<Shrink size={22} />} label="Size">
              Made smaller before adding
            </Fact>
          ) : null}
          <Fact className="@min-[400px]:col-span-2" icon={<ShieldCheck size={22} />} label="Protection">
            Sealed, only you
          </Fact>
        </div>
      </div>
      <section aria-labelledby="dl-title" className="flex min-h-0 flex-1 flex-col gap-0.5">
        <h3 id="dl-title" className="t-label flex items-center gap-1 pb-1 text-[18px]">
          Last downloads
          <Help label="About the download list">
            <p>Only you see this list, not even Louis. It shows the last 10 downloads.</p>
            <p>A download from a device you don&apos;t recognise is listed like any other: if it wasn&apos;t you, change your password.</p>
          </Help>
        </h3>
        {q.isLoading ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <p role="alert" className="t-small text-danger">
            {messageFor(q.error)}
          </p>
        ) : rows.length === 0 ? (
          <div className="flex flex-col gap-0.5 py-2">
            <p className="t-label">Never downloaded.</p>
            <p className="v-hint">Opening it in the page doesn&apos;t count.</p>
          </div>
        ) : (
          <ScrollArea className="min-h-0 flex-1 max-md:max-h-72">
            <ul aria-label="Last downloads" className="flex flex-col">
              {rows.map((e, i) => (
                <DownloadRow key={`${e.at}-${i}`} e={e} last={i === rows.length - 1} />
              ))}
            </ul>
          </ScrollArea>
        )}
      </section>
      {rows.length ? (
        <div className="flex flex-none flex-col gap-2">
          <HoverTip content={`${months.total} ${months.total === 1 ? 'download' : 'downloads'} in 6 months`} side="top">
            <div tabIndex={0} className="rounded-chip">
              <Bars values={months.values} label={`Downloaded ${months.total} ${months.total === 1 ? 'time' : 'times'} in the last 6 months`} axis={months.axis} />
            </div>
          </HoverTip>
        </div>
      ) : null}
    </>
  )
}

/** The Details panel in the right column of the folder screen: it takes the place of Your space and the trust panel. */
export function DetailsPanel({ fileId }: { fileId: string }) {
  const file = useFile(fileId)
  const close = useDetails((s) => s.close)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
  }, [fileId])
  if (!file) return null
  return (
    <section
      aria-label="Details"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
      className="v-glass v-panel flex min-h-0 flex-1 flex-col gap-5 overflow-hidden p-6"
    >
      <div className="flex items-center gap-3.5">
        <span aria-hidden="true" className="v-chip v-chip--gold size-[52px]">
          <KindIcon kind={file.kind} size={26} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="v-hint">Details</span>
          <h2 className="t-title v-clip" title={file.name}>
            {file.name}
          </h2>
        </div>
        <IconButton ref={closeRef} variant="quiet" size="phone" aria-label="Close details" onClick={close}>
          <X size={22} aria-hidden="true" />
        </IconButton>
      </div>
      <DetailsFacts file={file} />
    </section>
  )
}

/** The same facts inside a dialog (a sheet on a phone): used where the folder screen is not showing its column (over a viewer, on a phone). */
export function DetailsBody({ fileId }: { fileId: string }) {
  const file = useFile(fileId)
  if (!file) return null
  return (
    <div className="flex min-h-0 flex-col gap-5">
      <div className="flex items-center gap-3.5">
        <span aria-hidden="true" className="v-chip v-chip--gold size-[52px]">
          <KindIcon kind={file.kind} size={26} />
        </span>
        <h2 className="v-clip min-w-0 flex-1" title={file.name}>
          {file.name}
        </h2>
      </div>
      <DetailsFacts file={file} />
    </div>
  )
}
