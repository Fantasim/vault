import { Fragment, type ReactNode } from 'react'
import { cn } from './cn'

export function Avatar({ name, dim, className }: { name: string; dim?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-mint-line text-[0.9375rem] font-bold uppercase',
        dim && 'opacity-50',
        className,
      )}
    >
      {name.slice(0, 1)}
    </span>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-[vault-pulse_1.4s_ease-in-out_infinite] rounded-control bg-raise', className)} />
}

export function EmptyState({
  icon,
  title,
  children,
  action,
  className,
}: {
  icon?: ReactNode
  title: string
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      {icon ? <span className="flex size-16 items-center justify-center rounded-full bg-mint-deep text-mint">{icon}</span> : null}
      <h2 className="text-xl font-bold">{title}</h2>
      {children ? <p className="flex max-w-sm items-center justify-center gap-1 text-text-2">{children}</p> : null}
      {action}
    </div>
  )
}

export type ChipTone = 'mint' | 'amber' | 'danger' | 'neutral' | 'info'

const CHIP: Record<ChipTone, string> = {
  mint: 'bg-mint-deep text-mint border-mint-line',
  amber: 'bg-amber-deep text-amber border-amber-line',
  danger: 'bg-danger-deep text-danger border-danger-line',
  neutral: 'bg-raise text-text-2 border-border-strong',
  info: 'bg-photo-tint text-info border-border-strong',
}

export function Chip({ tone = 'neutral', children, className }: { tone?: ChipTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-chip border px-2 py-0.5 text-caption font-semibold', CHIP[tone], className)}>
      {children}
    </span>
  )
}

export function MemberChip({ paused }: { paused: boolean }) {
  return <Chip tone={paused ? 'amber' : 'mint'}>{paused ? 'Paused' : 'Active'}</Chip>
}

export function InviteChip({ state }: { state: 'waiting' | 'used' | 'expired' }) {
  const tone: ChipTone = state === 'waiting' ? 'mint' : state === 'used' ? 'neutral' : 'amber'
  return <Chip tone={tone}>{state === 'waiting' ? 'Waiting' : state === 'used' ? 'Used' : 'Expired'}</Chip>
}

/** Small dark pill laid over a thumbnail: "JPG", "HEIC", "4:12", "Made smaller". */
export function FileBadge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md bg-ink/75 px-1.5 py-0.5 text-caption font-semibold text-text', className)}>
      {children}
    </span>
  )
}

export interface Crumb {
  label: string
  /** Where it goes; the last crumb (current place) has none */
  to?: string
}

export function Breadcrumb({
  items,
  renderLink,
  className,
}: {
  items: Crumb[]
  /** Router link renderer; falls back to a plain anchor */
  renderLink?: (crumb: Crumb, children: ReactNode) => ReactNode
  className?: string
}) {
  return (
    <nav aria-label="Where you are" className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-lg', className)}>
      {items.map((c, i) => {
        const last = i === items.length - 1
        return (
          <Fragment key={`${i}-${c.label}`}>
            {last || !c.to ? (
              <strong aria-current={last ? 'page' : undefined}>{c.label}</strong>
            ) : renderLink ? (
              renderLink(c, c.label)
            ) : (
              <a href={c.to} className="no-underline">
                {c.label}
              </a>
            )}
            {last ? null : (
              <span aria-hidden="true" className="text-faint">
                ›
              </span>
            )}
          </Fragment>
        )
      })}
    </nav>
  )
}
