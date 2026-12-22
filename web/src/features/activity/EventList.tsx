import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowDownToLine,
  Eye,
  KeyRound,
  Link2,
  Link2Off,
  Lock,
  LockOpen,
  LogIn,
  MousePointerClick,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { HoverTip, ScrollArea, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { OtherDeviceDot } from '@/features/details/Downloads'
import { useLibraryStore } from '@/features/library/store'
import { messageFor, type ActivityEvent, type ActivityKind } from '@/lib/api'
import { clockAt, dayName, dayOf, fileWords, KIND } from './model'
import { useActivityEvents } from './queries'

const ICON: Record<ActivityKind, LucideIcon> = {
  signin: LogIn,
  signin_failed: ShieldAlert,
  password: KeyRound,
  added: Plus,
  opened: Eye,
  downloaded: ArrowDownToLine,
  deleted: Trash2,
  restored: RotateCcw,
  purged: Trash2,
  share_made: Link2,
  share_stopped: Link2Off,
  share_opened: MousePointerClick,
  unlocked: LockOpen,
  locked: Lock,
}

/** A line is gold when it has to be checked: a device not confirmed (and not this one), or a wrong password. */
const toCheck = (e: ActivityEvent) => e.kind === 'signin_failed' || (e.device_id !== 0 && !e.this_device && !e.known)

function Line({ e }: { e: ActivityEvent }) {
  const name = useLibraryStore((s) => s.files)
  const Icon = ICON[e.kind] ?? Eye
  const words = KIND[e.kind] ?? { title: () => e.kind, about: '' }
  const title = words.title(e.n)
  const names = fileWords(e, (id) => name.get(id)?.name)
  const who = e.this_device ? 'This device' : e.device
  const gold = toCheck(e)
  return (
    <div role="listitem" className="grid min-h-16 grid-cols-[44px_minmax(0,1fr)_auto_8px] items-center gap-3 px-1 py-2 md:h-16 md:gap-4 md:px-2.5 md:py-0">
      <HoverTip
        side="right"
        content={
          <span className="flex max-w-[280px] flex-col gap-1 text-left">
            <b>{title}</b>
            <span className="font-normal text-text-muted">{words.about}</span>
          </span>
        }
      >
        <span tabIndex={0} aria-label={`${title}. ${words.about}`} className={cn('v-chip', gold && 'v-chip--gold')}>
          <Icon size={22} aria-hidden="true" />
        </span>
      </HoverTip>
      <span className="flex min-w-0 flex-col gap-1.5">
        <span className="v-row-name">{title}</span>
        {/* a computer has room for one line; a phone gives the files their own line so the device and its address are never cut */}
        {names ? <span className="v-row-meta v-clip md:hidden">{names}</span> : null}
        <span className="v-row-meta v-clip">
          {names ? <span className="max-md:hidden">{names} · </span> : null}
          {who} · <span className="font-mono text-[14px]">{e.ip}</span>
        </span>
      </span>
      <span className="v-row-meta whitespace-nowrap">{clockAt(e.at)}</span>
      {e.this_device ? <span /> : <OtherDeviceDot />}
    </div>
  )
}

type Item = { k: 'day'; day: number; key: string } | { k: 'line'; e: ActivityEvent; key: string }

/**
 * Everything that was done, newest first, under the name of its day. Only the lines on screen are in the page, and the
 * next ones are fetched as the end comes near, so the whole year can be scrolled. `from`/`to` keep one day.
 */
export function EventList({ from, to, today, className }: { from?: number; to?: number; today: number; className?: string }) {
  const q = useActivityEvents(from, to)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const items = useMemo(() => {
    const out: Item[] = []
    let last = NaN
    for (const e of q.data?.pages.flat() ?? []) {
      const day = dayOf(e.at)
      if (day !== last) {
        out.push({ k: 'day', day, key: `d${day}` })
        last = day
      }
      out.push({ k: 'line', e, key: `e${e.id}` })
    }
    return out
  }, [q.data])
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller,
    getItemKey: (i) => items[i]!.key,
    estimateSize: (i) => (items[i]!.k === 'day' ? 44 : 64),
    overscan: 8,
    paddingEnd: 24,
  })
  const rows = v.getVirtualItems()
  const lastShown = rows.length ? rows[rows.length - 1]!.index : -1
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q
  useEffect(() => {
    if (lastShown >= items.length - 10 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [lastShown, items.length, hasNextPage, isFetchingNextPage, fetchNextPage])

  if (q.isLoading) {
    return (
      <div role="status" aria-label="Opening your activity" className={cn('flex flex-col gap-2', className)}>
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
  if (items.length === 0) return <p className={cn('v-hint py-6 text-center', className)}>Nothing was done{from ? ' that day' : ' yet'}</p>
  // Without a measured scroll box (the first paint, a test page) every line is drawn; with one, only those on screen.
  const windowed = scroller !== null && typeof ResizeObserver !== 'undefined' && rows.length > 0
  const draw = (it: Item) =>
    it.k === 'day' ? (
      <h3 role="presentation" className="t-label flex h-11 items-end px-1 pb-2 text-[18px] md:px-2.5">
        {dayName(it.day, today)}
      </h3>
    ) : (
      <Line e={it.e} />
    )
  return (
    <ScrollArea ref={setScroller} className={cn('min-h-0 flex-1', className)}>
      <div role="list" aria-label="What was done" className="relative" style={windowed ? { height: v.getTotalSize() } : undefined}>
        {windowed
          ? rows.map((r) => (
              <div key={r.key} ref={v.measureElement} data-index={r.index} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${r.start}px)` }}>
                {draw(items[r.index]!)}
              </div>
            ))
          : items.map((it) => <div key={it.key}>{draw(it)}</div>)}
      </div>
    </ScrollArea>
  )
}
