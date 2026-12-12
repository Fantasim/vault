import { Check, Clock, Copy, Eye, Lock, Pause, RotateCcw, Shrink, Trash2, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { memo, useEffect, useState } from 'react'
import { Button, IconButton, KindIcon, Progress, type ProgressTone } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { canShrink, cancelItem, restoreDuplicate, retryItem, shrinkItem } from './engine'
import type { UploadItem, UploadState } from './store'

/** A file that makes no progress for this long says "Still working…" and offers Cancel. */
export const STILL_WORKING_MS = 30_000

const ACTIVE: ReadonlySet<UploadState> = new Set(['queued', 'ready', 'checking', 'smaller', 'sending', 'paused'])
const PROGRESSING: ReadonlySet<UploadState> = new Set(['checking', 'smaller', 'sending'])

/** The time, refreshed every few seconds (for "still working"). */
function useNow(everyMs = 5000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), everyMs)
    return () => window.clearInterval(t)
  }, [everyMs])
  return now
}

function pct(i: UploadItem): number {
  if (i.size === 0) return i.state === 'done' ? 100 : 0
  return Math.min(100, Math.round((i.sent / i.size) * 100))
}

type Tone = 'muted' | 'warn' | 'danger' | 'ok'
type Look = { icon: LucideIcon; label: string; tone: Tone; iconTone?: Tone; bar: number | null; barTone: ProgressTone }

function look(item: UploadItem, stalled: boolean): Look {
  const p = item.state === 'checking' ? Math.round(item.checked * 100) : pct(item)
  const working = (label: string): { label: string; tone: Tone; barTone: ProgressTone } =>
    stalled ? { label: 'Still working…', tone: 'warn', barTone: 'warn' } : { label, tone: 'muted', barTone: 'neutral' }
  switch (item.state) {
    case 'queued':
    case 'ready':
      return { icon: Clock, label: 'Waiting', tone: 'muted', bar: 0, barTone: 'neutral' }
    case 'checking':
      return { icon: Eye, ...working('Checking'), bar: p }
    case 'smaller':
      return { icon: Shrink, ...working(item.message ?? 'Making smaller'), bar: null }
    case 'sending':
      return { icon: Lock, ...working(item.continued && item.message ? item.message : `Locking and sending · ${p} %`), bar: p }
    case 'paused':
      return { icon: Pause, label: 'Paused', tone: 'muted', bar: p, barTone: 'neutral' }
    case 'done':
      return { icon: Check, label: 'Done', tone: 'muted', iconTone: 'ok', bar: 100, barTone: 'done' }
    case 'duplicate':
      return { icon: Copy, label: item.message ?? 'Already there', tone: 'warn', bar: 100, barTone: 'warn' }
    case 'in-bin':
      return { icon: Trash2, label: item.message ?? 'Already there', tone: 'warn', bar: 100, barTone: 'warn' }
    case 'too-big':
      return { icon: TriangleAlert, label: item.message ?? 'Could not be added', tone: 'warn', bar: 100, barTone: 'warn' }
    case 'no-space':
    case 'error':
      return { icon: TriangleAlert, label: item.message ?? 'Could not be added', tone: 'danger', bar: 100, barTone: 'danger' }
    case 'skipped':
      return { icon: X, label: item.message ?? 'Left out', tone: 'muted', bar: 0, barTone: 'neutral' }
  }
}

const TEXT = { muted: 'text-text-muted', warn: 'text-warn', danger: 'text-danger', ok: 'text-ok' } as const

/**
 * One file in the sending list (docs/mockup/obsidian D-Upload): its kind in a chip, the name, one bar, one line of
 * words, and the state as an icon on the right. On a computer the icon becomes Cancel when the pointer or the keyboard
 * is on the row; a touch screen shows Cancel in its place from the start (it has no hover).
 */
export const UploadRow = memo(function UploadRow({
  item,
  paused,
  className,
  ...rest
}: { item: UploadItem; paused: boolean } & React.LiHTMLAttributes<HTMLLIElement> & { ref?: React.Ref<HTMLLIElement>; 'data-index'?: number }) {
  const now = useNow()
  const stalled = PROGRESSING.has(item.state) && !paused && now - (item.progressAt ?? now) > STILL_WORKING_MS
  const l = look(item, stalled)
  const Icon = l.icon
  const active = ACTIVE.has(item.state)
  return (
    <li {...rest} data-state={item.state} className={cn('group/row grid grid-cols-[44px_minmax(0,1fr)_28px] items-center gap-3', className)}>
      <span className="v-chip">
        <KindIcon kind={item.kind} size={22} />
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="v-row-name" title={item.name}>
          {item.name}
        </span>
        <Progress value={l.bar} tone={l.barTone} label={`${item.name}: ${l.label}`} />
        <span className={cn('t-small', TEXT[l.tone])}>
          {l.label}
          {item.state === 'paused' ? <span className="sr-only">: no connection</span> : null}
        </span>
        {stalled ? <span className="t-small text-warn">This is taking longer than usual. You can wait, or cancel this file.</span> : null}
        <RowActions item={item} />
      </div>
      <span className="relative flex size-7 items-center justify-center">
        <span
          aria-hidden="true"
          className={cn(
            'flex transition-opacity duration-150 ease-out',
            TEXT[l.iconTone ?? l.tone],
            active && 'group-hover/row:opacity-0 group-focus-within/row:opacity-0 [@media(hover:none)]:opacity-0',
          )}
        >
          <Icon className="size-6" />
        </span>
        {active ? (
          <IconButton
            variant="quiet"
            size="phone"
            aria-label={`Cancel ${item.name}`}
            tip="Cancel"
            tipSide="left"
            onClick={() => cancelItem(item.id)}
            className="absolute top-1/2 left-1/2 size-11 -translate-x-1/2 -translate-y-1/2 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <X className="size-5" aria-hidden="true" />
          </IconButton>
        ) : null}
      </span>
    </li>
  )
})

function RowActions({ item }: { item: UploadItem }) {
  if (item.state === 'in-bin' && item.dupFile)
    return (
      <Button variant="glass" size="sm" className="mt-1 h-10 self-start" icon={<RotateCcw className="size-5" aria-hidden="true" />} onClick={() => void restoreDuplicate(item.id)}>
        Restore
      </Button>
    )
  if (item.state === 'too-big')
    return (
      <div className="mt-1 flex flex-wrap gap-2">
        {item.canShrink && canShrink() ? (
          <Button variant="glass" size="sm" className="h-10" icon={<Shrink className="size-5" aria-hidden="true" />} onClick={() => void shrinkItem(item.id)}>
            Make it smaller
          </Button>
        ) : null}
        <Button variant="quiet" size="sm" className="h-10 first:-ml-4" onClick={() => cancelItem(item.id)}>
          Skip
        </Button>
      </div>
    )
  if (item.state === 'error')
    return (
      <div className="mt-1 flex flex-wrap gap-2">
        <Button variant="glass" size="sm" className="h-10" icon={<RotateCcw className="size-5" aria-hidden="true" />} onClick={() => retryItem(item.id)}>
          Try again
        </Button>
        <Button variant="quiet" size="sm" className="h-10 first:-ml-4" onClick={() => cancelItem(item.id)}>
          Skip
        </Button>
      </div>
    )
  return null
}
