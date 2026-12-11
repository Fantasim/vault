import type { ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

/** A circular progress mark: `value` 0 to 100, or null for "working, no figure". Children sit in the middle. */
export function Ring({
  value,
  size = 56,
  tone = 'mint',
  label,
  children,
  className,
}: {
  value: number | null
  size?: number
  tone?: 'mint' | 'amber' | 'danger'
  label: string
  children?: ReactNode
  className?: string
}) {
  const stroke = Math.max(4, Math.round(size / 10))
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const color = tone === 'amber' ? 'stroke-amber' : tone === 'danger' ? 'stroke-danger' : 'stroke-mint'
  const v = value === null ? 28 : Math.max(0, Math.min(100, value))
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(v)}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cn('-rotate-90', value === null && 'animate-spin')} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          className={cn(color, 'transition-[stroke-dashoffset]')}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v / 100)}
        />
      </svg>
      {children ? <span className="absolute inset-0 flex items-center justify-center font-bold tabular-nums">{children}</span> : null}
    </span>
  )
}
