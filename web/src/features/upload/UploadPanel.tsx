import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Lock, Pause, Play, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Banner, Button, Help, IconButton, Tip } from '@/components/ui'
import { formatBytes } from '@/components/format'
import { messageForCode } from '@/lib/api'
import { clearUnfinished, dismissFinished, isBusy, pauseAll, refreshUnfinished, resumeAll } from './engine'
import { leavePromptHeld } from './leave'
import { Ring } from './Ring'
import { summarize, useUploads, type UploadItem } from './store'
import { UploadRow } from './UploadRow'

function timeLeft(bytes: number, speed: number): string {
  if (bytes <= 0 || speed < 1) return ''
  const s = bytes / speed
  if (s < 90) return `about ${Math.max(5, Math.round(s / 5) * 5)} s left`
  return `about ${Math.max(1, Math.round(s / 60))} min left`
}

/** How long a finished, problem-free panel stays open before it folds into the pill. */
const AUTO_FOLD_MS = 8000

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
  const sum = useMemo(() => summarize(items), [items])
  const busy = sum.active > 0

  // When everything went well the panel folds itself into the small pill after a few seconds, so it does not sit on top
  // of the files (on a phone it covers half the screen). Not while the pointer or the keyboard is inside it, and never
  // when something needs attention (duplicates, problems, notices).
  const calm = !busy && sum.done > 0 && !notice && sum.duplicates + sum.inBin + sum.tooBig + sum.noSpace + sum.errors + sum.skipped === 0
  const [inside, setInside] = useState(false)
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
      <div className="fixed right-4 bottom-24 z-40 w-[min(420px,calc(100vw-2rem))] md:right-8">
        <Banner tone="info" action={<Button size="sm" variant="secondary" onClick={() => void clearUnfinished()}>Clear</Button>}>
          {unfinished} {unfinished === 1 ? 'file was' : 'files were'} only partly sent. Add {unfinished === 1 ? 'it' : 'them'} again to continue, or clear them.
        </Banner>
      </div>
    )
  }

  const all = sum.total
  const head = busy ? `Adding ${all} ${all === 1 ? 'file' : 'files'}` : summaryHead(sum)
  const left = busy ? timeLeft(sum.bytesTotal - sum.bytesSent, speed) : ''
  const overall = busy && sum.bytesTotal > 0 ? Math.round((sum.bytesSent / sum.bytesTotal) * 100) : 0
  const finished = all - sum.active
  const ringTone = busy ? 'mint' : sum.errors + sum.tooBig + sum.noSpace > 0 ? 'danger' : sum.duplicates + sum.inBin + sum.skipped > 0 ? 'amber' : 'mint'

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed right-4 bottom-[10.75rem] z-40 flex min-h-14 items-center gap-3 rounded-full border border-border-strong bg-raise py-1.5 pr-5 pl-2 shadow-float md:right-8 md:bottom-24"
        aria-label={`${head}. Show details`}
      >
        <Ring value={busy ? overall : 100} size={44} tone={ringTone} label={head}>
          {busy ? <span className="text-small">{overall}</span> : <Check className="size-5 text-mint" strokeWidth={3} aria-hidden="true" />}
        </Ring>
        <span className="text-base font-bold">{busy ? `${finished} of ${all}` : head}</span>
        <span className="text-base text-muted">Show</span>
      </button>
    )
  }

  const shown = items.length > 60 ? [...items].sort((a, b) => rank(a) - rank(b)).slice(0, 60) : items
  return (
    <aside
      aria-label="Adding files"
      onPointerEnter={() => setInside(true)}
      onPointerLeave={() => setInside(false)}
      onFocus={() => setInside(true)}
      onBlur={() => setInside(false)}
      className="fixed inset-x-3 bottom-24 z-40 flex max-h-[min(78vh,44rem)] flex-col gap-4 rounded-panel border border-border-strong bg-raise p-5 shadow-float md:inset-x-auto md:right-8 md:w-[27.5rem]"
    >
      <div className="flex items-center gap-4">
        <Ring value={busy ? overall : 100} size={64} tone={ringTone} label={`${head}, ${busy ? `${overall} %` : 'finished'}`}>
          {busy ? (
            <span className="text-base">
              {finished}/{all}
            </span>
          ) : (
            <Check className="size-7 text-mint" strokeWidth={3} aria-hidden="true" />
          )}
        </Ring>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl leading-tight font-bold" aria-live="polite">
            {head}
          </h2>
          {busy ? (
            <p className="text-small text-text-2 tabular-nums">
              {formatBytes(sum.bytesSent)} of {formatBytes(sum.bytesTotal)}
              {speed >= 1024 ? ` · ${formatBytes(speed)}/s` : ''}
              {left ? ` · ${left}` : ''}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center">
          {busy ? (
            <Tip label={paused ? 'Resume' : 'Pause all'} side="top">
              <IconButton aria-label={paused ? 'Resume' : 'Pause all'} onClick={paused ? resumeAll : pauseAll}>
                {paused ? <Play className="size-5" aria-hidden="true" /> : <Pause className="size-5" aria-hidden="true" />}
              </IconButton>
            </Tip>
          ) : null}
          <Tip label="Hide" side="top">
            <IconButton aria-label="Hide" onClick={() => setOpen(false)}>
              <ChevronDown className="size-6" aria-hidden="true" />
            </IconButton>
          </Tip>
        </div>
      </div>

      {notice ? (
        <Banner tone={notice.kind === 'service-full' ? 'error' : 'warn'} action={<Button size="sm" variant="ghost" aria-label="Dismiss" onClick={() => setNotice(null)}><X className="size-4" aria-hidden="true" /></Button>}>
          {notice.kind === 'service-full' ? messageForCode('service_full') : "Your account is paused: you can't add files right now."}
        </Banner>
      ) : null}

      {items.length ? (
        <ul className="-mr-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-2" aria-label="Files being added">
          {shown.map((i) => (
            <UploadRow key={i.id} item={i} paused={paused} />
          ))}
          {items.length > shown.length ? <li className="text-base text-muted">and {items.length - shown.length} more</li> : null}
        </ul>
      ) : null}

      {busy ? (
        <div className="flex items-center gap-2 text-base text-text-2">
          <Lock className="size-5 shrink-0 text-mint" aria-hidden="true" />
          <span>Keep this tab open</span>
          <Help label="Why keep this tab open?" side="top">
            <p>Every file is locked on this device before it leaves, so adding happens here, not on the server.</p>
            <p>If the tab closes, add the same files again and Vault continues where it stopped.</p>
          </Help>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <Link to={lastFolder ? '/f/$folderId' : '/'} params={lastFolder ? { folderId: lastFolder } : undefined} className="inline-flex min-h-12 items-center text-base font-semibold text-mint" onClick={() => setOpen(false)}>
            Show in folder
          </Link>
          <Button variant="secondary" onClick={() => (dismissFinished(), setNotice(null), setOpen(false))}>
            Close
          </Button>
        </div>
      )}
    </aside>
  )
}

function rank(i: UploadItem): number {
  // Active files first, then problems, then done ones, so the list shows what matters.
  if (['sending', 'paused', 'checking', 'smaller'].includes(i.state)) return 0
  if (['too-big', 'error', 'no-space', 'in-bin', 'duplicate'].includes(i.state)) return 1
  if (['queued', 'ready'].includes(i.state)) return 2
  return 3
}

function summaryHead(s: ReturnType<typeof summarize>): string {
  const problems = s.duplicates + s.inBin + s.tooBig + s.noSpace + s.errors + s.skipped
  if (problems === 0 && s.done > 0) return `All ${s.done} ${s.done === 1 ? 'file' : 'files'} added · ${formatBytes(s.bytesDone)}`
  const parts = [`${s.done} added`]
  if (s.duplicates + s.inBin) parts.push(`${s.duplicates + s.inBin} already there`)
  if (s.tooBig) parts.push(`${s.tooBig} too big`)
  if (s.noSpace) parts.push(`${s.noSpace} no space`)
  if (s.errors) parts.push(`${s.errors} not added`)
  if (s.skipped) parts.push(`${s.skipped} left out`)
  return parts.join(' · ')
}

