import { Meter } from '@base-ui/react/meter'
import { Progress } from '@base-ui/react/progress'
import { AlertTriangle, Info, OctagonAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Toaster as Sonner, toast } from 'sonner'
import { cn } from './cn'

export { toast }

export type BannerTone = 'info' | 'warn' | 'error'

const BANNER: Record<BannerTone, { box: string; Icon: typeof Info }> = {
  info: { box: 'border-border-strong bg-raise text-text', Icon: Info },
  warn: { box: 'border-amber-line bg-amber-deep text-amber-text', Icon: AlertTriangle },
  error: { box: 'border-danger-line bg-danger-deep text-danger-text', Icon: OctagonAlert },
}

/** Full-width message with an icon and an optional action. Errors are announced at once. */
export function Banner({
  tone = 'info',
  children,
  action,
  className,
}: {
  tone?: BannerTone
  children: ReactNode
  action?: ReactNode
  className?: string
}) {
  const { box, Icon } = BANNER[tone]
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-control border px-4 py-3 text-[0.9375rem]', box, className)}
    >
      <Icon className="size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  )
}

export function Toaster() {
  return (
    <Sonner
      theme="dark"
      position="bottom-center"
      toastOptions={{
        classNames: {
          toast: '!rounded-control !border !border-border-strong !bg-raise !text-text !font-sans !text-[0.9375rem]',
          actionButton: '!bg-transparent !font-semibold !text-mint',
        },
      }}
    />
  )
}

/** Space meter: mint, amber from 90 %, danger at 100 %. `total` null means "no limit" (no fill colour change). */
export function SpaceMeter({
  used,
  total,
  adding = 0,
  label = 'Space used',
  className,
}: {
  used: number
  total: number | null
  /** Bytes being added right now: a lighter segment after the used part */
  adding?: number
  label?: string
  className?: string
}) {
  const pct = total ? Math.min(100, (used / total) * 100) : 0
  const addPct = total ? Math.min(100 - pct, (adding / total) * 100) : 0
  const tone = total === null ? 'bg-mint' : pct >= 100 ? 'bg-danger' : pct >= 90 ? 'bg-amber' : 'bg-mint'
  return (
    <Meter.Root value={total === null ? 0 : pct} min={0} max={100} aria-label={label} className={className}>
      <Meter.Track className="relative block h-2 overflow-hidden rounded-full bg-track">
        <Meter.Indicator className={cn('block h-full rounded-full transition-[width]', tone)} />
        {addPct > 0 ? <span aria-hidden="true" className="absolute inset-y-0 bg-mint/40 transition-[width]" style={{ left: `${pct}%`, width: `${addPct}%` }} /> : null}
      </Meter.Track>
    </Meter.Root>
  )
}

export function ProgressBar({
  value,
  tone = 'mint',
  label,
  className,
}: {
  /** 0 to 100, or null for "working, no figure" */
  value: number | null
  tone?: 'mint' | 'amber' | 'danger'
  label: string
  className?: string
}) {
  const color = tone === 'amber' ? 'bg-amber' : tone === 'danger' ? 'bg-danger' : 'bg-mint'
  return (
    <Progress.Root value={value} aria-label={label} className={className}>
      <Progress.Track className="block h-1.5 overflow-hidden rounded-full bg-track">
        <Progress.Indicator className={cn('block h-full rounded-full transition-[width]', color, value === null && 'w-1/3 animate-[vault-pulse_1.2s_ease-in-out_infinite]')} />
      </Progress.Track>
    </Progress.Root>
  )
}
