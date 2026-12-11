import { CircleCheck, Laptop, Smartphone, TriangleAlert } from 'lucide-react'
import { useMemo } from 'react'
import { Bars, Chip, Help, ScrollArea, Skeleton, type Bar } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { messageFor, type DownloadEntry } from '@/lib/api'
import { entryText, howText, monthBuckets, outcome, TIME } from './lib'

/** The picture of a device: a phone or a computer. */
export function DeviceChip({ device }: { device: string }) {
  const Icon = /iphone|ipad|android|phone|mobile/i.test(device) ? Smartphone : Laptop
  return (
    <span aria-hidden="true" className="v-chip">
      <Icon size={22} />
    </span>
  )
}

/** The gold dot of a download that did not come from this device: the one thing a member must notice. */
export function OtherDeviceDot({ className }: { className?: string }) {
  return <i role="img" aria-label="From another device" title="From another device" className={cn('v-flag', className)} />
}

/** One download: the device, when, from where, whether this device, and how far it got. A download from another device carries the gold dot. */
export function DownloadRow({ e, last }: { e: DownloadEntry; last: boolean }) {
  const o = outcome(e)
  const Status = o.tone === 'ok' ? CircleCheck : TriangleAlert
  return (
    <li className={cn('flex flex-none items-center gap-3 py-2', !last && 'border-b border-hairline')}>
      <DeviceChip device={e.device} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="t-label whitespace-nowrap tabular-nums">{TIME(e.at)}</span>
          {e.this_device ? <Chip>This device</Chip> : <OtherDeviceDot />}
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

const TIP_ROWS = 6

/** What floats over one month's bar: the month, the count, and the entries (when, device, this device or not, how far). */
function MonthTip({ name, entries }: { name: string; entries: DownloadEntry[] }) {
  return (
    <span className="flex max-w-[400px] flex-col gap-1.5 text-left">
      <b>
        {name}: {entries.length === 0 ? 'no downloads' : `${entries.length} ${entries.length === 1 ? 'download' : 'downloads'}`}
      </b>
      {entries.slice(0, TIP_ROWS).map((e, i) => (
        <span key={i} className="flex items-center gap-2 font-normal">
          {e.this_device ? <span aria-hidden="true" className="size-2 flex-none" /> : <OtherDeviceDot className="flex-none" />}
          <span>
            {[TIME(e.at), e.how === 'link' ? 'Shared link' : '', e.device, e.this_device ? 'This device' : '', outcome(e).label]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      ))}
      {entries.length > TIP_ROWS ? <span className="font-normal text-text-muted">and {entries.length - TIP_ROWS} more</span> : null}
    </span>
  )
}

/** The last six months, one bar each. Every bar says which month it is, how many, and the entries: when, and from which device. */
export function DownloadsChart({ rows }: { rows: DownloadEntry[] }) {
  const m = useMemo(() => monthBuckets(rows), [rows])
  const bars: Bar[] = m.buckets.map((b) => ({
    value: b.entries.length,
    label: `${b.name}: ${b.entries.length === 0 ? 'no downloads' : `${b.entries.length} ${b.entries.length === 1 ? 'download' : 'downloads'}`}${b.entries.length ? `. ${b.entries.slice(0, TIP_ROWS).map((e) => entryText(e)).join('. ')}` : ''}`,
    tip: <MonthTip name={b.name} entries={b.entries} />,
    flag: b.entries.some((e) => !e.this_device),
  }))
  return <Bars bars={bars} label={`Downloaded ${m.total} ${m.total === 1 ? 'time' : 'times'} in the last 6 months`} axis={m.axis} />
}

/**
 * The downloads of one file: the chart of the last six months (each bar explains itself), then its newest entries
 * as rows in a scroll area. Nothing downloaded: one quiet line. `listClassName` sizes the list's scroll area.
 */
export function DownloadsSection({
  rows,
  loading,
  error,
  listClassName,
  className,
}: {
  rows: DownloadEntry[]
  loading: boolean
  error: unknown
  listClassName?: string
  className?: string
}) {
  return (
    <section aria-labelledby="dl-title" className={cn('flex min-h-0 flex-col gap-3', className)}>
      <h3 id="dl-title" className="t-label flex items-center gap-1 text-[18px]">
        Last downloads
        <Help label="About the download list">
          <p>Only you see this list, not even Louis. It shows the last 10 downloads.</p>
          <p>A download from another device has a gold dot. If it wasn&apos;t you, change your password.</p>
          <p>Someone who opened a link you shared shows as &quot;Through a shared link&quot;.</p>
          <p>Opening it in the page doesn&apos;t count.</p>
        </Help>
      </h3>
      {loading ? (
        <Skeleton className="h-24" />
      ) : error ? (
        <p role="alert" className="t-small text-danger">
          {messageFor(error)}
        </p>
      ) : rows.length === 0 ? (
        <p className="v-hint">Never downloaded</p>
      ) : (
        <>
          <DownloadsChart rows={rows} />
          <ScrollArea className={cn('min-h-0 max-h-72', listClassName)}>
            <ul aria-label="Last downloads" className="flex flex-col">
              {rows.map((e, i) => (
                <DownloadRow key={`${e.at}-${i}`} e={e} last={i === rows.length - 1} />
              ))}
            </ul>
          </ScrollArea>
        </>
      )}
    </section>
  )
}
