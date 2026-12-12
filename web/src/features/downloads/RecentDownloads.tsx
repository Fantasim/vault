import { ArrowDownToLine } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Help, HoverTip, KindIcon, ScrollArea, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { OtherDeviceDot, StripArrows, useStrip } from '@/features/details/Downloads'
import { openDetails } from '@/features/details'
import { ago, entryText } from '@/features/details/lib'
import { useLibraryStore } from '@/features/library/store'
import { messageFor, useRecentDownloads, type RecentDownload } from '@/lib/api'

/** Now, moved on every minute, so "2 h ago" stays true on a screen left open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  return now
}

function Row({ e, name, kind, now }: { e: RecentDownload; name: string; kind: Parameters<typeof KindIcon>[0]['kind']; now: number }) {
  return (
    <li>
      <HoverTip content={entryText(e, now)} side="top">
        <button
          type="button"
          aria-label={`${name}, ${ago(e.at, now)}, ${e.how === 'link' ? 'through a shared link, ' : ''}${e.device}${e.this_device ? ', this device' : ', from another device'}`}
          onClick={() => openDetails({ id: e.file })}
          className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-control px-1 py-2 text-left text-text transition-colors duration-150 ease-out hover:bg-glass-hover"
        >
          <span aria-hidden="true" className="v-chip flex-none">
            <KindIcon kind={kind} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="t-label v-clip">{name}</span>
            <span className="v-row-meta v-clip">
              {ago(e.at, now)} · {e.how === 'link' ? 'Shared link · ' : ''}
              {e.device}
            </span>
          </span>
          {e.this_device ? null : <OtherDeviceDot className="mr-2" />}
        </button>
      </HoverTip>
    </li>
  )
}

/** The member's newest downloads across all their files: the file, when (the exact time on hover), the device, and a gold dot when it was not this device. A row opens the file's Details. */
export function RecentDownloadsList({ className }: { className?: string }) {
  const q = useRecentDownloads()
  const files = useLibraryStore((s) => s.files)
  const now = useNow()
  // the names are in this page's own index (the server has none); a file the index does not hold (yet) is left out
  const rows = useMemo(() => (q.data ?? []).filter((e) => files.has(e.file)), [q.data, files])
  if (q.isLoading) {
    return (
      <div role="status" aria-label="Opening your downloads" className={cn('flex flex-col gap-2', className)}>
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    )
  }
  if (q.isError) {
    return (
      <p role="alert" className={cn('t-small text-danger', className)}>
        {messageFor(q.error)}
      </p>
    )
  }
  if (rows.length === 0) {
    return (
      <div className={cn('flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center', className)}>
        <span aria-hidden="true" className="v-chip size-14 rounded-icon">
          <ArrowDownToLine size={24} strokeWidth={1.75} />
        </span>
        <p className="t-label text-text-muted">Nothing downloaded yet</p>
      </div>
    )
  }
  return (
    <ScrollArea className={cn('min-h-0 flex-1', className)}>
      <ul aria-label="Recent downloads" className="flex flex-col">
        {rows.map((e, i) => {
          const f = files.get(e.file)!
          return <Row key={`${e.file}-${e.at}-${i}`} e={e} name={f.name} kind={f.kind} now={now} />
        })}
      </ul>
    </ScrollArea>
  )
}

/** One download of the home strip: the file, when and from which device, a gold dot when it was not this one. It opens the file's Details. */
function Card({ e, name, kind, now, wide }: { e: RecentDownload; name: string; kind: Parameters<typeof KindIcon>[0]['kind']; now: number; wide: boolean }) {
  return (
    <li className={cn('flex-none snap-start', wide ? 'w-full' : 'w-[min(14rem,82%)]')}>
      <HoverTip content={entryText(e, now)} side="top">
        <button
          type="button"
          aria-label={`${name}, ${ago(e.at, now)}, ${e.how === 'link' ? 'through a shared link, ' : ''}${e.device}${e.this_device ? ', this device' : ', from another device'}`}
          onClick={() => openDetails({ id: e.file })}
          className="flex h-16 w-full cursor-pointer items-center gap-2.5 rounded-control border border-hairline bg-glass py-2 pr-3.5 pl-2.5 text-left text-text transition-colors duration-150 ease-out hover:bg-glass-hover"
        >
          <span aria-hidden="true" className="v-chip flex-none">
            <KindIcon kind={kind} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="t-label v-clip text-[15px]">{name}</span>
            <span className="v-row-meta v-clip text-small leading-tight">
              {ago(e.at, now)} · {e.how === 'link' ? 'Shared link' : e.device.split(' on ').pop()}
            </span>
          </span>
          {e.this_device ? null : <OtherDeviceDot />}
        </button>
      </HoverTip>
    </li>
  )
}

/**
 * The Downloads panel in the right column of the folder screen (computer): the newest downloads as one row of cards
 * that is swiped (or moved with the two arrows), so the panel stays small whatever it holds.
 */
export function RecentDownloadsPanel() {
  const q = useRecentDownloads()
  const files = useLibraryStore((s) => s.files)
  const now = useNow()
  const rows = useMemo(() => (q.data ?? []).filter((e) => files.has(e.file)), [q.data, files])
  const strip = useStrip(rows.length)
  return (
    <section aria-label="Recent downloads" className="v-glass v-panel flex flex-none flex-col gap-3 !p-5">
      <h2 className="t-heading flex items-center gap-1">
        Downloads
        <Help label="About recent downloads">
          <p>Your newest downloads, from every device. Only you see this list, not even Louis.</p>
          <p>A gold dot means it was not this device. If it wasn&apos;t you, change your password.</p>
        </Help>
        <span className="flex-1" />
        {strip.many ? <StripArrows strip={strip} /> : null}
      </h2>
      {q.isLoading ? (
        <Skeleton className="h-16" />
      ) : q.isError ? (
        <p role="alert" className="t-small text-danger">
          {messageFor(q.error)}
        </p>
      ) : rows.length === 0 ? (
        <p className="v-hint flex h-16 items-center">Nothing downloaded yet</p>
      ) : (
        <ul aria-label="Recent downloads" {...strip.row}>
          {rows.map((e, i) => {
            const f = files.get(e.file)!
            return <Card key={`${e.file}-${e.at}-${i}`} e={e} name={f.name} kind={f.kind} now={now} wide={!strip.many} />
          })}
        </ul>
      )}
    </section>
  )
}
