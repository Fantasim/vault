import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from './cn'
import { Help } from './help'

/** A glass panel of setting rows, with an optional title (22 px) and an (i) for the long explanation. */
export function SettingGroup({
  title,
  help,
  helpLabel,
  children,
  className,
}: {
  title?: string
  /** Long explanation: opens from an (i) next to the title */
  help?: ReactNode
  helpLabel?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('v-glass v-panel flex flex-col gap-2 py-3', className)}>
      {title ? (
        <h2 className="t-heading flex items-center gap-1 pt-2">
          {title}
          {help ? <Help label={helpLabel ?? `About ${title.toLowerCase()}`}>{help}</Help> : null}
        </h2>
      ) : null}
      <div>{children}</div>
    </section>
  )
}

/**
 * One row: an optional icon in a chip, the label (17 px) with an optional (i), one quiet line under it, then the
 * control on the right (under the text on a phone, unless `inline`). With `onClick` the whole row is a button that
 * ends with an arrow and shows its current value as the quiet line.
 */
export function SettingRow({
  label,
  sub,
  icon,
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
  /** A 24 px lucide icon: it sits in a square chip at the start of the row */
  icon?: ReactNode
  help?: ReactNode
  helpLabel?: string
  control?: ReactNode
  onClick?: () => void
  tone?: 'danger'
  /** Keep a short control (avatar, small button) on the same line on a phone; wide controls wrap under the text */
  inline?: boolean
  className?: string
}) {
  const chip = icon ? (
    <span aria-hidden="true" className={cn('v-chip', tone === 'danger' && 'text-danger')}>
      {icon}
    </span>
  ) : null
  const text = (
    <span className="min-w-0 text-left">
      <b className={cn('flex items-center gap-1', tone === 'danger' && 'text-danger')}>
        {label}
        {help && !onClick ? <Help label={helpLabel ?? `About ${label.toLowerCase()}`}>{help}</Help> : null}
      </b>
      {sub ? <small>{sub}</small> : null}
    </span>
  )
  const base = cn('v-setting', !icon && 'grid-cols-[minmax(0,1fr)_auto]')
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cn(base, 'w-full cursor-pointer rounded-control text-left transition-colors hover:bg-glass-hover', className)}>
        {chip}
        {text}
        <span className="flex items-center gap-2">
          {control}
          <ChevronRight className="size-5 text-text-muted" aria-hidden="true" />
        </span>
      </button>
    )
  }
  return (
    <div className={cn(base, className)}>
      {chip}
      {text}
      {control ? (
        <div className={cn('flex shrink-0 items-center gap-2', !inline && (icon ? 'max-sm:col-start-2 max-sm:col-span-2 max-sm:row-start-2' : 'max-sm:col-span-full max-sm:row-start-2'))}>
          {control}
        </div>
      ) : null}
    </div>
  )
}
