// The admin page's small charts. Shapes only: every figure beside a bar is plain text in the page, and the detail
// that would crowd a row is in a HoverTip (hover, keyboard focus, tap).
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { HoverTip } from '@/components/ui'
import { cn } from '@/components/ui/cn'

export type BarTone = 'neutral' | 'warn' | 'danger'

const TONE_CLASS: Record<BarTone, string> = { neutral: '', warn: 'v-progress--warn', danger: 'v-progress--danger' }

/**
 * A pill bar (.v-progress) filled to `pct` (0 to 100). A bar with anything in it never shrinks below a dot, so a
 * small share stays visible. `thick` is the 14 px bar of the server cards; `color` paints the highlighted series.
 */
export function Meter({
  pct,
  tone = 'neutral',
  thick,
  color,
  className,
}: {
  pct: number
  tone?: BarTone
  thick?: boolean
  color?: string
  className?: string
}) {
  const p = Math.max(0, Math.min(100, pct))
  return (
    <div
      aria-hidden="true"
      className={cn('v-progress w-full', TONE_CLASS[tone], thick && 'h-3.5 rounded-[14px]', className)}
      style={{ '--p': p } as CSSProperties}
    >
      <span style={{ minWidth: p > 0 ? 6 : undefined, background: color }} />
    </div>
  )
}

export interface BarRow {
  key: string
  /** The name on the left, one line */
  label: ReactNode
  /** Share of the longest bar, 0 to 100 */
  pct: number
  /** The one figure at the end */
  value: string
  /** The details (shown on hover and focus, and read out) */
  tip: string
  /** The highlighted row is drawn in the warm data gold */
  highlight?: boolean
}

/**
 * Ranked bars on one scale: name, bar, figure, 44 px a row. The list is a real <ul> so the numbers are in the page;
 * each row carries its details in a tooltip. `labelWidth` and `valueWidth` are the grid columns in px.
 */
export function RankedBars({ rows, label, labelWidth, valueWidth, thick }: { rows: BarRow[]; label: string; labelWidth: number; valueWidth: number; thick?: boolean }) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col p-0">
      {rows.map((r) => (
        <li key={r.key} className="contents">
          <HoverTip content={r.tip}>
            <div
              tabIndex={0}
              role="group"
              aria-label={r.tip}
              className={cn('grid items-center gap-3 rounded-chip outline-offset-2', thick ? 'h-11 gap-4' : 'h-8')}
              style={{ gridTemplateColumns: `${labelWidth}px minmax(0, 1fr) ${valueWidth}px` }}
            >
              <span className="t-label v-clip">{r.label}</span>
              <Meter pct={r.pct} thick={thick} color={r.highlight ? 'var(--chart-2)' : undefined} />
              <span className="t-label text-right tabular-nums">{r.value}</span>
            </div>
          </HoverTip>
        </li>
      ))}
    </ul>
  )
}

/** An empty card: a 56 px chip with one icon, one title, at most one action. It sits in the middle of the card's body. */
export function Empty({ icon, title, action, className }: { icon: ReactNode; title: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-h-40 flex-1 flex-col items-center justify-center gap-3 text-center', className)}>
      <span aria-hidden="true" className="v-chip size-14 rounded-icon">
        {icon}
      </span>
      <h3 className="t-heading">{title}</h3>
      {action}
    </div>
  )
}

/** The amount behind a ring, in a tooltip under it (hover, keyboard focus, tap): the ring itself shows only its percentage. */
export function RingTip({ amount, children, className }: { amount: string; children: ReactElement; className?: string }) {
  return (
    <HoverTip content={amount} side="bottom">
      <span tabIndex={0} className={cn('inline-flex rounded-full outline-offset-4', className)}>
        {children}
      </span>
    </HoverTip>
  )
}
