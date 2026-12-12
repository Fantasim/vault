import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, ChevronUp, Folder, Info, Pause, Play, TriangleAlert, WifiOff, X } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useMemo, useState } from 'react'
import { Banner, Button, HoverTip, IconButton, Ring, ScrollArea } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import { messageForCode } from '@/lib/api'
import { useIsPhone } from '@/lib/viewport'
import { usePlayerActive } from '@/features/music/store'
import { cancelItem, clearUnfinished, dismissFinished, isBusy, pauseAll, refreshUnfinished, resumeAll } from './engine'
import { leavePromptHeld } from './leave'
import { summarize, TERMINAL, useUploads, type BatchSummary, type UploadItem } from './store'
import { UploadRow } from './UploadRow'

function timeLeft(bytes: number, speed: number): string {
  if (bytes <= 0 || speed < 1) return ''
  const s = bytes / speed
  if (s < 90) return `about ${Math.max(5, Math.round(s / 5) * 5)} s left`
  return `about ${Math.max(1, Math.round(s / 60))} min left`
}

/** How long a finished, problem-free panel stays open before it folds into the strip. */
const AUTO_FOLD_MS = 8000

/** Where the panel, the strip and the notice sit: the bottom right of a computer, above the floating dock on a phone (and above the music player or the selection bar when they are up). */
function slot(player: boolean): string {
  return cn(
    'fixed z-[var(--z-panel)] inset-x-4 md:inset-x-auto md:right-8',
    // the selection bar (--phone-bar) hides the player's strip, so the panel stacks above whichever is taller
    player ? 'bottom-[calc(var(--dock-clear)+max(4.5rem,var(--phone-bar)))] md:bottom-[7.75rem]' : 'bottom-[calc(var(--dock-clear)+var(--phone-bar))] md:bottom-7',
  )
}

export function UploadPanel() {
  const items = useUploads((s) => s.items)
  const open = useUploads((s) => s.open)
  const setOpen = useUploads((s) => s.setOpen)
  const paused = useUploads((s) => s.paused)
  const speed = useUploads((s) => s.speed)
  const notice = useUploads((s) => s.notice)
  const setNotice = useUploads((s) => s.setNotice)
  const lastFolder = useUploads((s) => s.lastFolder)
  const unfinished = useUploads((s) => s.unfinished)
  const phone = useIsPhone()
  const player = usePlayerActive()
  const sum = useMemo(() => summarize(items), [items])
  const busy = sum.active > 0

  // When everything went well the panel folds itself into the small strip after a few seconds, so it does not sit on top
  // of the files (on a phone it covers half the screen). Not while the pointer or the keyboard is inside it, and never
  // when something needs attention (duplicates, problems, notices).
  const calm = !busy && sum.done > 0 && !notice && sum.duplicates + sum.inBin + sum.tooBig + sum.noSpace + sum.errors + sum.skipped === 0
  const [inside, setInside] = useState(false)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open || !calm || inside) return
    const t = window.setTimeout(() => setOpen(false), AUTO_FOLD_MS)
    return () => window.clearTimeout(t)
  }, [open, calm, inside, setOpen])

  // Page close while adding: the browser asks first (it uses its own words; the panel already says it plainly).
  useEffect(() => {
    if (!busy) return
    const h = (e: BeforeUnloadEvent) => {
      if (isBusy() && !leavePromptHeld()) e.preventDefault()
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [busy])

  useEffect(() => {
    void refreshUnfinished()
  }, [])

  if (items.length === 0 && !notice) {
    if (unfinished === 0) return null
    return (
      <div role="status" className={cn(slot(player), 'v-float flex items-center gap-3 rounded-panel p-4 md:w-[420px]')}>
        <span aria-hidden="true" className="v-chip">
          <Info className="size-6" />
        </span>
        <p className="t-label min-w-0 flex-1">
          {unfinished} {unfinished === 1 ? 'file was' : 'files were'} only partly sent. Add {unfinished === 1 ? 'it' : 'them'} again to continue, or clear them.
        </p>
        <Button variant="glass" size="sm" onClick={() => void clearUnfinished()}>
          Clear
        </Button>
      </div>
    )
  }

  const all = sum.total
  const finished = all - sum.active
  const head = busy ? stageHead(items, paused, all) : summaryHead(sum)
  // The share of everything in this batch, finished files included, so the ring never steps back when a file is done.
  const grand = sum.bytesTotal + sum.bytesDone
  const overall = busy && grand > 0 ? Math.round(((sum.bytesSent + sum.bytesDone) / grand) * 100) : 0
  const left = busy ? timeLeft(sum.bytesTotal - sum.bytesSent, speed) : ''
  const problem =
    sum.errors + sum.tooBig + sum.noSpace > 0 || notice?.kind === 'service-full' ? 'danger' : sum.duplicates + sum.inBin + sum.skipped > 0 || notice ? 'warn' : null
  const offline = !paused && items.some((i) => i.state === 'paused')
  const where = items[0]?.where.split('›').pop()?.trim() ?? ''

  if (!open) {
    return (
      <div className={cn(slot(player), 'v-float flex items-center gap-1 rounded-panel p-2 md:w-[340px]')}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-icon pr-2 pl-1 text-left"
          aria-label={`${head}. Show details`}
        >
          {busy ? (
            <Ring value={overall} size={44} label={`${head}, ${overall} %`} />
          ) : (
            <DoneDisc problem={problem} size={44} />
          )}
          <span className="t-label min-w-0 flex-1 truncate">{head}</span>
          {busy ? <span className="t-small shrink-0 text-text-muted tabular-nums">{finished} of {all}</span> : null}
          <ChevronUp className="size-5 shrink-0 text-text-muted" aria-hidden="true" />
        </button>
        {busy ? null : (
          <IconButton variant="quiet" size="phone" aria-label="Close" onClick={() => (dismissFinished(), setNotice(null))}>
            <X className="size-5" aria-hidden="true" />
          </IconButton>
        )}
      </div>
    )
  }

  const stop = () => items.filter((i) => !TERMINAL.has(i.state)).forEach((i) => cancelItem(i.id))
  const pauseLabel = paused ? 'Resume' : 'Pause all'
  const PauseIcon = paused ? Play : Pause
  return (
    <aside
      aria-label="Adding files"
      onPointerEnter={() => setInside(true)}
      onPointerLeave={() => setInside(false)}
      onFocus={() => setInside(true)}
      onBlur={() => setInside(false)}
      className={cn(
        slot(player),
        'v-float flex flex-col gap-3.5 rounded-sheet p-4 md:w-[420px] md:rounded-panel md:p-5',
        'h-[min(540px,calc(100dvh-var(--dock-clear)-6rem))] md:h-[min(540px,calc(100dvh-3.5rem))]',
      )}
    >
      <div className="flex flex-none items-center gap-2.5">
        {busy ? (
          <Ring
            value={overall}
            size={phone ? 48 : 60}
            label={`${head}, ${overall} %`}
            amount={
              <span className="flex flex-col gap-0.5">
                <span>
                  {finished} of {all} {all === 1 ? 'file' : 'files'}
                </span>
                <span className="text-text-muted tabular-nums">
                  {formatBytes(sum.bytesSent + sum.bytesDone)} of {formatBytes(grand)}
                  {speed >= 1024 ? ` · ${formatBytes(speed)}/s` : ''}
                  {left ? ` · ${left}` : ''}
                </span>
                <span className="text-text-muted">Keep this tab open</span>
              </span>
            }
          />
        ) : (
          <HoverTip content={formatBytes(sum.bytesDone)} disabled={sum.bytesDone === 0}>
            <DoneDisc problem={problem} size={52} tabIndex={0} aria-label={`${head}, ${formatBytes(sum.bytesDone)}`} />
          </HoverTip>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="t-body-lg line-clamp-2 font-medium md:font-display md:text-[20px] md:leading-tight" aria-live="polite">
            {head}
          </h2>
          {busy || !where ? null : <span className="t-small truncate text-text-muted">{where}</span>}
        </div>
        {busy ? (
          phone ? (
            <IconButton variant="quiet" size="phone" aria-label="Hide the list" onClick={() => setOpen(false)}>
              <ChevronDown className="size-6" aria-hidden="true" />
            </IconButton>
          ) : (
            <div className="flex flex-none">
              <IconButton variant="quiet" size="phone" aria-label={pauseLabel} onClick={paused ? resumeAll : pauseAll} tipSide="top" className="size-10">
                <PauseIcon className="size-5" aria-hidden="true" />
              </IconButton>
              <IconButton variant="quiet" size="phone" aria-label="Hide the list" onClick={() => setOpen(false)} tipSide="top" className="size-10">
                <ChevronDown className="size-5" aria-hidden="true" />
              </IconButton>
              <IconButton variant="quiet" size="phone" aria-label="Cancel all" onClick={stop} tipSide="top" className="size-10">
                <X className="size-5" aria-hidden="true" />
              </IconButton>
            </div>
          )
        ) : (
          <IconButton variant="quiet" size="phone" aria-label="Close" onClick={() => (dismissFinished(), setNotice(null), setOpen(false))} tipSide="top" className="size-10">
            <X className="size-5" aria-hidden="true" />
          </IconButton>
        )}
      </div>

      {notice ? (
        <Banner
          tone={notice.kind === 'service-full' ? 'danger' : 'warn'}
          className="flex-none"
          action={
            <IconButton variant="quiet" size="phone" aria-label="Dismiss" className="-my-2 -mr-2" onClick={() => setNotice(null)}>
              <X className="size-5" aria-hidden="true" />
            </IconButton>
          }
        >
          {notice.kind === 'service-full' ? messageForCode('service_full') : "Your account is paused: you can't add files right now."}
        </Banner>
      ) : null}

      {offline ? (
        <Banner tone="warn" icon={<WifiOff className="size-5" aria-hidden="true" />} className="flex-none">
          <span className="flex flex-col gap-0.5">
            <b className="font-medium text-warn">Paused: no connection</b>
            <span className="t-small text-text-muted">Resumes by itself</span>
          </span>
        </Banner>
      ) : null}

      <ScrollArea ref={setScroller} className="min-h-0 flex-1">
        {items.length ? <Rows items={items} paused={paused} scroller={scroller} /> : null}
      </ScrollArea>

      {busy ? (
        phone ? (
          <div className="flex flex-none gap-1 border-t border-hairline pt-2">
            <button type="button" className="v-act" aria-label={pauseLabel} onClick={paused ? resumeAll : pauseAll}>
              <PauseIcon className="size-[22px]" aria-hidden="true" />
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className="v-act" aria-label="Cancel all" onClick={stop}>
              <X className="size-[22px]" aria-hidden="true" />
              Cancel
            </button>
          </div>
        ) : null
      ) : sum.done > 0 ? (
        <Button
          variant="glass"
          block
          className="flex-none"
          icon={<Folder className="size-5" aria-hidden="true" />}
          render={<Link to={lastFolder ? '/f/$folderId' : '/'} params={lastFolder ? { folderId: lastFolder } : undefined} onClick={() => setOpen(false)} />}
        >
          Show in folder
        </Button>
      ) : null}
    </aside>
  )
}

/** Above this many files the list keeps only the rows on screen in the page. */
const VIRTUAL_FROM = 60
/** Space between two rows, px */
const ROW_GAP = 14

/**
 * Every file of the batch, in the order it was added. A long batch (a folder of thousands) puts what matters first
 * (being sent, then problems, then waiting, then done) and draws only the rows on screen, so all of them can be
 * scrolled through.
 */
function Rows({ items, paused, scroller }: { items: UploadItem[]; paused: boolean; scroller: HTMLElement | null }) {
  const long = items.length > VIRTUAL_FROM
  const rows = useMemo(() => (long ? [...items].sort((a, b) => rank(a) - rank(b)) : items), [items, long])
  if (!long || !scroller || typeof ResizeObserver === 'undefined') {
    return (
      <ul className="flex flex-col gap-3.5 pt-0.5 pb-10" aria-label="Files being added">
        {rows.map((i) => (
          <UploadRow key={i.id} item={i} paused={paused} />
        ))}
      </ul>
    )
  }
  return <VirtualRows rows={rows} paused={paused} scroller={scroller} />
}

function VirtualRows({ rows, paused, scroller }: { rows: UploadItem[]; paused: boolean; scroller: HTMLElement }) {
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    getItemKey: (i) => rows[i]!.id,
    estimateSize: () => 52,
    overscan: 8,
    gap: ROW_GAP,
    paddingStart: 2,
    paddingEnd: 40,
  })
  return (
    <ul className="relative" style={{ height: v.getTotalSize() }} aria-label="Files being added">
      {v.getVirtualItems().map((r) => (
        <UploadRow
          key={r.key}
          ref={v.measureElement}
          data-index={r.index}
          item={rows[r.index]!}
          paused={paused}
          className="absolute inset-x-0 top-0"
          style={{ transform: `translateY(${r.start}px)` }}
          aria-setsize={rows.length}
          aria-posinset={r.index + 1}
        />
      ))}
    </ul>
  )
}

/** The round mark of a finished batch: a tick, or a triangle when something did not go through. */
function DoneDisc({ problem, size, ...rest }: { problem: 'danger' | 'warn' | null; size: number } & React.HTMLAttributes<HTMLSpanElement>) {
  const Icon = problem ? TriangleAlert : Check
  return (
    <span
      role="img"
      {...rest}
      style={{ width: size, height: size }}
      className={cn('flex flex-none items-center justify-center rounded-full bg-track', problem === 'danger' ? 'text-danger' : problem === 'warn' ? 'text-warn' : 'text-ok')}
    >
      <Icon className={size > 48 ? 'size-7' : 'size-6'} aria-hidden="true" />
    </span>
  )
}

function rank(i: UploadItem): number {
  // Active files first, then problems, then done ones, so the list shows what matters.
  if (['sending', 'paused', 'checking', 'smaller'].includes(i.state)) return 0
  if (['too-big', 'error', 'no-space', 'in-bin', 'duplicate'].includes(i.state)) return 1
  if (['queued', 'ready'].includes(i.state)) return 2
  return 3
}

/** What the batch is doing right now, in the words of the stage the files are at. */
function stageHead(items: UploadItem[], paused: boolean, all: number): string {
  if (paused) return 'Paused'
  const at = (...s: UploadItem['state'][]) => items.some((i) => s.includes(i.state))
  if (at('sending', 'paused', 'ready')) return 'Locking and sending'
  if (at('smaller')) return 'Making smaller'
  if (at('checking')) return 'Checking'
  return `Adding ${all} ${all === 1 ? 'file' : 'files'}`
}

function summaryHead(s: BatchSummary): string {
  if (s.total === 0) return "Can't add files"
  const problems = s.duplicates + s.inBin + s.tooBig + s.noSpace + s.errors + s.skipped
  if (problems === 0 && s.done > 0) return `All ${s.done} ${s.done === 1 ? 'file' : 'files'} added`
  const parts = [`${s.done} added`]
  if (s.duplicates + s.inBin) parts.push(`${s.duplicates + s.inBin} already there`)
  if (s.tooBig) parts.push(`${s.tooBig} too big`)
  if (s.noSpace) parts.push(`${s.noSpace} no space`)
  if (s.errors) parts.push(`${s.errors} not added`)
  if (s.skipped) parts.push(`${s.skipped} left out`)
  return parts.join(' · ')
}
