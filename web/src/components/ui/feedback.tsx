import { Meter } from '@base-ui/react/meter'
import { Check, CircleAlert, Info, OctagonAlert, TriangleAlert, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Toaster as Sonner, toast } from 'sonner'
import { useTheme } from '@/lib/state/appearance'
import { cn } from './cn'
import { Progress, type ProgressTone } from './progress'

export { toast }

/**
 * neutral: glass, for information. gold: Sealed things. warn: amber, the account paused, space nearly full, no
 * connection. danger: red, something failed or is full. `info` and `error` are the old names for neutral and danger.
 */
export type BannerTone = 'neutral' | 'gold' | 'warn' | 'danger' | 'info' | 'error'

const BANNER: Record<BannerTone, { box: string; Icon: typeof Info }> = {
  neutral: { box: '', Icon: Info },
  info: { box: '', Icon: Info },
  gold: { box: 'v-banner--gold', Icon: Info },
  warn: { box: 'v-banner--warn', Icon: TriangleAlert },
  danger: { box: 'v-banner--danger', Icon: OctagonAlert },
  error: { box: 'v-banner--danger', Icon: OctagonAlert },
}

/** Full-width message with an icon and an optional action. Errors are announced at once. */
export function Banner({
  tone = 'neutral',
  icon,
  children,
  action,
  className,
}: {
  tone?: BannerTone
  /** Replaces the icon of the tone (a pause, a wifi-off, a database) */
  icon?: ReactNode
  children: ReactNode
  action?: ReactNode
  className?: string
}) {
  const { box, Icon } = BANNER[tone]
  return (
    <div
      role={tone === 'danger' || tone === 'error' ? 'alert' : 'status'}
      className={cn('v-banner flex-wrap gap-y-2', box, className)}
    >
      {icon ?? <Icon className="size-5" aria-hidden="true" />}
      <div className="v-banner-text min-w-0 flex-1">{children}</div>
      {action}
    </div>
  )
}

/** The toast stack: floating glass above the phone dock (or at the bottom centre of a computer), sonner underneath. */
export function Toaster() {
  const theme = useTheme()
  return (
    <Sonner
      theme={theme}
      position="bottom-center"
      offset={{ bottom: 'var(--toast-bottom)', left: 16, right: 16 }}
      mobileOffset={{ bottom: 'var(--toast-bottom)', left: 16, right: 16 }}
      icons={{
        success: <Check className="size-5" aria-hidden="true" />,
        error: <OctagonAlert className="size-5" aria-hidden="true" />,
        warning: <TriangleAlert className="size-5" aria-hidden="true" />,
        info: <CircleAlert className="size-5" aria-hidden="true" />,
        close: <X className="size-5" aria-hidden="true" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: 'v-toast v-float',
          title: 'min-w-0 flex-1',
          icon: 'v-chip !size-9 !rounded-icon',
          actionButton: '',
          cancelButton: '',
        },
      }}
    />
  )
}

/**
 * Space meter: a neutral bar, amber from 90 %, red at 100 %. `total` null means "no limit". For the big figure of a
 * space use <Ring>; this bar is for a row (a member, a dialog).
 */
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
  const tone: ProgressTone = total === null ? 'neutral' : pct >= 100 ? 'danger' : pct >= 90 ? 'warn' : 'neutral'
  return (
    <Meter.Root value={total === null ? 0 : pct} min={0} max={100} aria-label={label} className={className}>
      <Meter.Track className={cn('v-progress relative', tone !== 'neutral' && `v-progress--${tone}`)}>
        <Meter.Indicator render={<span />} />
        {addPct > 0 ? (
          <span aria-hidden="true" className="absolute inset-y-0 bg-text-muted/40 transition-[width]" style={{ left: `${pct}%`, width: `${addPct}%` }} />
        ) : null}
      </Meter.Track>
    </Meter.Root>
  )
}

/** The old progress bar: `mint` is neutral and `amber` is warn. New code uses <Progress>. */
export function ProgressBar({
  value,
  tone = 'neutral',
  label,
  className,
}: {
  value: number | null
  tone?: ProgressTone | 'mint' | 'amber'
  label: string
  className?: string
}) {
  return <Progress value={value} tone={tone === 'mint' ? 'neutral' : tone === 'amber' ? 'warn' : tone} label={label} className={className} />
}
