import { ChevronLeft, ChevronRight, CircleCheck, Laptop, Smartphone, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Help, IconButton, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { messageFor, type DownloadEntry } from '@/lib/api'
import { entryText, howText, outcome, TIME } from './lib'

/** The picture of a device: a phone or a computer. */
export function DeviceChip({ device }: { device: string }) {
  const Icon = /iphone|ipad|android|phone|mobile/i.test(device) ? Smartphone : Laptop
  return (
    <span aria-hidden="true" className="v-chip flex-none">
      <Icon size={22} />
    </span>
  )
}

/** The gold dot of a download that did not come from this device: the one thing a member must notice. */
export function OtherDeviceDot({ className }: { className?: string }) {
  return <i role="img" aria-label="From another device" title="From another device" className={cn('v-flag', className)} />
}

/**
 * One download as a card: when, whether it was this device (gold, with a dot, when it was not), the device, the address
 * it came from, how, and how far it got. Every fact has its own line, so nothing is cut or sits on top of another.
 */
export function DownloadCard({ e, className }: { e: DownloadEntry; className?: string }) {
  const o = outcome(e)
  const Status = o.tone === 'ok' ? CircleCheck : TriangleAlert
  return (
    <li aria-label={entryText(e)} className={cn('flex flex-none snap-start flex-col gap-3 rounded-control border border-hairline bg-glass p-4', className)}>
      <div className="flex items-center gap-3">
        <DeviceChip device={e.device} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="t-label v-clip tabular-nums">{TIME(e.at)}</span>
          {e.this_device ? (
            <span className="v-row-meta">This device</span>
          ) : (
            <span className="flex items-center gap-2 text-[15px] leading-none text-gold">
              <OtherDeviceDot />
              Another device
            </span>
          )}
        </div>
      </div>
      <dl className="flex flex-col gap-1.5 text-small">
        {(
          [
            ['Device', <>{e.device}</>],
            ['From', <span className="font-mono tabular-nums select-all">{e.ip}</span>],
            ['How', <>{howText(e.how)}</>],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt className="flex-none text-text-muted">{k}</dt>
            <dd className="v-clip min-w-0 text-right">{v}</dd>
          </div>
        ))}
      </dl>
      <span className={cn('t-small flex items-center gap-1.5', o.tone === 'ok' ? 'text-ok' : 'text-warn')}>
        <Status className="size-4 flex-none" aria-hidden="true" />
        {o.label}
      </span>
    </li>
  )
}

/**
 * Cards side by side in one row that is swiped (or moved with the two arrows, the wheel or the arrow keys): the newest
 * first, the next one peeking in so it is clear there is more, and the far edge fading out instead of being cut.
 * One card alone takes the whole width.
 */
/**
 * A row of cards that is swiped sideways: the element to put on the row (`ref`, `onScroll`, `style` for the fading
 * edges), which ends it is at, and `step` for the two arrows. `count` is how many cards it holds.
 */
export function useStrip(count: number) {
  const [el, setEl] = useState<HTMLUListElement | null>(null)
  const [edge, setEdge] = useState({ start: true, end: true })
  const measure = useCallback(() => {
    if (!el) return
    const start = el.scrollLeft <= 1
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    setEdge((p) => (p.start === start && p.end === end ? p : { start, end }))
  }, [el])
  useEffect(() => {
    if (!el) return
    measure()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el, measure, count])
  const step = (dir: 1 | -1) => {
    if (!el) return
    const card = el.firstElementChild as HTMLElement | null
    el.scrollBy({ left: dir * ((card?.offsetWidth ?? el.clientWidth) + 12), behavior: 'smooth' })
  }
  const many = count > 1
  const fade = many
    ? `linear-gradient(to right, ${edge.start ? '#000' : 'transparent'} 0, #000 40px, #000 calc(100% - 40px), ${edge.end ? '#000' : 'transparent'} 100%)`
    : undefined
  return {
    many,
    edge,
    step,
    row: {
      ref: setEl,
      onScroll: measure,
      tabIndex: many ? 0 : undefined,
      style: { maskImage: fade, WebkitMaskImage: fade },
      className:
        '-mx-1 flex snap-x snap-mandatory scroll-px-1 gap-3 overflow-x-auto overscroll-x-contain rounded-control px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
    },
  }
}

/** The two arrows of a strip (for a mouse, which cannot swipe): to the newer cards, to the older ones. */
export function StripArrows({ strip, what = 'downloads' }: { strip: ReturnType<typeof useStrip>; what?: string }) {
  return (
    <span className="flex flex-none gap-1">
      <IconButton variant="quiet" size="phone" aria-label={`Newer ${what}`} tipSide="top" className="size-10" disabled={strip.edge.start} onClick={() => strip.step(-1)}>
        <ChevronLeft className="size-5" aria-hidden="true" />
      </IconButton>
      <IconButton variant="quiet" size="phone" aria-label={`Older ${what}`} tipSide="top" className="size-10" disabled={strip.edge.end} onClick={() => strip.step(1)}>
        <ChevronRight className="size-5" aria-hidden="true" />
      </IconButton>
    </span>
  )
}

export function DownloadsStrip({ rows, label }: { rows: DownloadEntry[]; label: string }) {
  const strip = useStrip(rows.length)
  const { many } = strip
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={label} {...strip.row}>
        {rows.map((e, i) => (
          <DownloadCard key={`${e.at}-${i}`} e={e} className={many ? 'w-[min(19rem,88%)]' : 'w-full'} />
        ))}
      </ul>
      {many ? (
        <div className="flex items-center justify-between">
          <span className="v-hint tabular-nums">{rows.length} downloads, newest first</span>
          <StripArrows strip={strip} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * The downloads of one file: its newest entries as cards in a row that is swiped sideways, each with everything about
 * it (when, the device, the address, how, how far). Nothing downloaded: one quiet line.
 */
export function DownloadsSection({ rows, loading, error, className }: { rows: DownloadEntry[]; loading: boolean; error: unknown; className?: string }) {
  return (
    <section aria-labelledby="dl-title" className={cn('flex min-h-0 flex-col gap-3', className)}>
      <h3 id="dl-title" className="t-label flex items-center gap-1 text-[18px]">
        Last downloads
        <Help label="About the download list">
          <p>Only you see this list, not even Louis. It shows the last 10 downloads, the newest first.</p>
          <p>A download from another device has a gold dot. If it wasn&apos;t you, change your password.</p>
          <p>Someone who opened a link you shared shows as &quot;Through a shared link&quot;.</p>
          <p>Opening it in the page doesn&apos;t count.</p>
        </Help>
      </h3>
      {loading ? (
        <Skeleton className="h-40" />
      ) : error ? (
        <p role="alert" className="t-small text-danger">
          {messageFor(error)}
        </p>
      ) : rows.length === 0 ? (
        <p className="v-hint">Never downloaded</p>
      ) : (
        <DownloadsStrip rows={rows} label="Last downloads" />
      )}
    </section>
  )
}
