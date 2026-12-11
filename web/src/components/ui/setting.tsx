import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn'
import { Help } from './help'

/** A titled group of rows in one rounded box (like Commu's settings). */
export function SettingGroup({
  title,
  help,
  helpLabel,
  children,
  className,
}: {
  title: string
  /** Long explanation: opens from an (i) next to the title */
  help?: ReactNode
  helpLabel?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('flex flex-col gap-2', className)}>
      <h2 className="flex items-center gap-1 px-1 text-small font-bold tracking-wide text-muted uppercase">
        {title}
        {help ? <Help label={helpLabel ?? `About ${title.toLowerCase()}`}>{help}</Help> : null}
      </h2>
      <div className="divide-y divide-border overflow-hidden rounded-panel border border-border bg-surface">{children}</div>
    </section>
  )
}

/**
 * One row: label (16 px, bold) with an optional (i), one quiet line under it, then the control on the right
 * (stacks under the text on a phone). With `onClick` the whole row is a button that ends with an arrow.
 */
export function SettingRow({
  label,
  sub,
  help,
  helpLabel,
  control,
  onClick,
  tone,
  inline,
  className,
}: {
  label: string
  /** One short line, muted */
  sub?: ReactNode
  help?: ReactNode
  helpLabel?: string
  control?: ReactNode
  onClick?: () => void
  tone?: 'danger'
  /** Keep a short control (avatar, small button) on the same line on a phone; wide controls wrap under the text */
  inline?: boolean
  className?: string
}) {
  const text = (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
      <span className={cn('flex items-center gap-1 text-[1rem] font-semibold', tone === 'danger' && 'text-danger')}>
        {label}
        {help && !onClick ? <Help label={helpLabel ?? `About ${label.toLowerCase()}`}>{help}</Help> : null}
      </span>
      {sub ? <span className="text-small text-muted">{sub}</span> : null}
    </span>
  )
  const base = cn('flex min-h-16 w-full items-center gap-4 px-5 py-3.5', !inline && 'max-sm:flex-wrap')
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cn(base, 'cursor-pointer text-left hover:bg-raise', className)}>
        {text}
        {control}
        <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
      </button>
    )
  }
  return (
    <div className={cn(base, className)}>
      {text}
      {control ? <div className={cn('flex shrink-0 items-center gap-2', !inline && 'max-sm:w-full')}>{control}</div> : null}
    </div>
  )
}
