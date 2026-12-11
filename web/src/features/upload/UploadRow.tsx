import { Check, Copy, Hourglass, Lock, Minimize2, RotateCcw, ScanSearch, TriangleAlert, WifiOff, X, type LucideIcon } from 'lucide-react'
import { memo, useEffect, useState } from 'react'
import { Button, FileTile, IconButton, ProgressBar, Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { extOf } from '@/components/ui/kinds'
import { canShrink, cancelItem, restoreDuplicate, retryItem, shrinkItem } from './engine'
import type { UploadItem, UploadState } from './store'

/** A file that makes no progress for this long says "Still working…" and offers Cancel. */
export const STILL_WORKING_MS = 30_000

const ACTIVE: ReadonlySet<UploadState> = new Set(['queued', 'ready', 'checking', 'smaller', 'sending', 'paused'])
const PROGRESSING: ReadonlySet<UploadState> = new Set(['checking', 'smaller', 'sending'])

/** The time, refreshed every few seconds (for "still working" and time left). */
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

type Step = { key: 'checking' | 'smaller' | 'sending' | 'done'; label: string; icon: LucideIcon }
const STEPS: Step[] = [
  { key: 'checking', label: 'Checking', icon: ScanSearch },
  { key: 'smaller', label: 'Making smaller', icon: Minimize2 },
  { key: 'sending', label: 'Locking and sending', icon: Lock },
  { key: 'done', label: 'Done', icon: Check },
]

/** Where the file is on its way: index in the steps shown (-1 = not started yet). */
function stepIndex(state: UploadState, steps: Step[]): number {
  const at = (k: Step['key']) => steps.findIndex((s) => s.key === k)
  switch (state) {
    case 'queued':
      return -1
    case 'checking':
      return at('checking')
    case 'smaller':
      return at('smaller')
    case 'ready':
      return at('sending') - 0.5
    case 'sending':
    case 'paused':
      return at('sending')
    case 'done':
      return at('done')
    default:
      return -1
  }
}

/** Four icons in a row (three when nothing is made smaller): the finished ones green, the current one ringed. */
function StageTrack({ item, stalled }: { item: UploadItem; stalled: boolean }) {
  const steps = STEPS.filter((s) => s.key !== 'smaller' || item.smaller || item.state === 'smaller')
  const at = stepIndex(item.state, steps)
  const current = steps[Math.max(0, Math.round(at))]
  return (
    <ol className="flex items-center gap-1.5" role="img" aria-label={`Step ${Math.max(1, Math.round(at) + 1)} of ${steps.length}: ${current?.label ?? 'Waiting'}`}>
      {steps.map((s, i) => {
        const Icon = s.icon
        const done = i < at
        const active = i === Math.round(at) && at >= 0
        return (
          <li key={s.key} className="flex items-center gap-1.5">
            {i > 0 ? <span aria-hidden="true" className={cn('h-0.5 w-5 rounded-full', done || active ? 'bg-mint-line' : 'bg-track')} /> : null}
            <Tip label={s.label} side="top">
              <span
                className={cn(
                  'inline-flex size-9 items-center justify-center rounded-full border-2',
                  done && 'border-mint bg-mint text-ink',
                  active && !stalled && 'border-mint bg-mint-deep text-mint',
                  active && stalled && 'border-amber bg-amber-deep text-amber',
                  !done && !active && 'border-track text-faint',
                )}
              >
                {done ? <Check className="size-4" strokeWidth={3} aria-hidden="true" /> : <Icon className="size-4" aria-hidden="true" />}
              </span>
            </Tip>
          </li>
        )
      })}
    </ol>
  )
}

type Look = { icon: LucideIcon; label: string; tone: 'muted' | 'mint' | 'amber' | 'danger'; big: string | null; bar: number | null }

function look(item: UploadItem, stalled: boolean): Look {
  const p = item.state === 'checking' ? Math.round(item.checked * 100) : pct(item)
  switch (item.state) {
    case 'queued':
    case 'ready':
      return { icon: Hourglass, label: 'Waiting', tone: 'muted', big: null, bar: 0 }
    case 'checking':
      return { icon: ScanSearch, label: stalled ? 'Still working…' : 'Checking', tone: stalled ? 'amber' : 'mint', big: `${p} %`, bar: p }
    case 'smaller':
      return { icon: Minimize2, label: stalled ? 'Still working…' : (item.message ?? 'Making smaller'), tone: stalled ? 'amber' : 'mint', big: null, bar: null }
    case 'sending':
      return { icon: Lock, label: stalled ? 'Still working…' : 'Locking and sending', tone: stalled ? 'amber' : 'mint', big: `${p} %`, bar: p }
    case 'paused':
      return { icon: WifiOff, label: 'Paused: no connection', tone: 'amber', big: `${p} %`, bar: p }
    case 'done':
      return { icon: Check, label: 'Done', tone: 'mint', big: null, bar: 100 }
    case 'duplicate':
    case 'in-bin':
      return { icon: Copy, label: item.message ?? 'Already there', tone: 'amber', big: null, bar: 100 }
    case 'too-big':
    case 'no-space':
    case 'error':
      return { icon: TriangleAlert, label: item.message ?? 'Could not be added', tone: 'danger', big: null, bar: 100 }
    case 'skipped':
      return { icon: X, label: item.message ?? 'Left out', tone: 'muted', big: null, bar: 100 }
  }
}

const TONE_TEXT = { muted: 'text-text-2', mint: 'text-mint', amber: 'text-amber', danger: 'text-danger' } as const

export const UploadRow = memo(function UploadRow({ item, paused }: { item: UploadItem; paused: boolean }) {
  const now = useNow()
  const stalled = PROGRESSING.has(item.state) && !paused && now - (item.progressAt ?? now) > STILL_WORKING_MS
  const l = look(item, stalled)
  const Icon = l.icon
  const active = ACTIVE.has(item.state)
  const problem = ['duplicate', 'in-bin', 'too-big', 'no-space', 'error', 'skipped'].includes(item.state)
  const tone = TONE_TEXT[l.tone]
  return (
    <li data-state={item.state} className="flex flex-col gap-3 rounded-control border border-border bg-surface p-3.5">
      <div className="flex items-center gap-3.5">
        <span className="size-12 shrink-0 overflow-hidden rounded-control">
          <FileTile kind={item.kind} ext={extOf(item.name)} size="fill" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-bold" title={item.name}>
            {item.name}
          </div>
          {problem ? null : (
            <div className={cn('flex items-center gap-2 text-base font-semibold', tone)}>
              {item.state === 'done' ? <Check className="size-5" strokeWidth={3} aria-hidden="true" /> : <Icon className="size-5 shrink-0" aria-hidden="true" />}
              <span className="truncate">{l.label}</span>
            </div>
          )}
        </div>
        {item.state === 'done' ? (
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-mint text-ink">
            <Check className="size-6" strokeWidth={3} aria-hidden="true" />
          </span>
        ) : null}
        {active ? (
          <Tip label="Cancel" side="top">
            <IconButton aria-label={`Cancel ${item.name}`} tip="Cancel" onClick={() => cancelItem(item.id)}>
              <X className="size-5" aria-hidden="true" />
            </IconButton>
          </Tip>
        ) : null}
      </div>

      {problem ? (
        <div className={cn('flex items-start gap-2.5 text-base font-semibold leading-snug', tone)}>
          <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <span>{l.label}</span>
        </div>
      ) : null}

      {active ? (
        <>
          <div className="flex items-center gap-3">
            <ProgressBar className="flex-1" value={l.bar} tone={l.tone === 'amber' ? 'amber' : 'mint'} label={`${item.name}: ${l.label}`} />
            {l.big ? <span className={cn('w-14 shrink-0 text-right text-xl font-bold tabular-nums', tone)}>{l.big}</span> : null}
          </div>
          <StageTrack item={item} stalled={stalled} />
        </>
      ) : null}

      {item.continued && item.state === 'sending' && item.message ? <span className="text-small text-text-2">{item.message}</span> : null}
      {stalled ? <span className="text-small text-amber">This is taking longer than usual. You can wait, or cancel this file.</span> : null}
      <RowActions item={item} />
    </li>
  )
})

function RowActions({ item }: { item: UploadItem }) {
  if (item.state === 'in-bin' && item.dupFile)
    return (
      <div>
        <Button variant="secondary" size="sm" onClick={() => void restoreDuplicate(item.id)}>
          Restore it
        </Button>
      </div>
    )
  if (item.state === 'too-big')
    return (
      <div className="flex flex-wrap gap-2">
        {item.canShrink && canShrink() ? (
          <Button size="sm" onClick={() => void shrinkItem(item.id)}>
            Make it smaller
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" onClick={() => cancelItem(item.id)}>
          Skip
        </Button>
      </div>
    )
  if (item.state === 'error')
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<RotateCcw className="size-4" aria-hidden="true" />} onClick={() => retryItem(item.id)}>
          Try again
        </Button>
        <Button variant="secondary" size="sm" onClick={() => cancelItem(item.id)}>
          Skip
        </Button>
      </div>
    )
  return null
}
