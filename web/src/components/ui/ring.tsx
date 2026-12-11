import type { ReactNode } from 'react'
import { cn } from './cn'
import { HoverTip } from './tooltip'

/** Data colours 1 to 5 (tokens chart-1..5): charts only. 3 is always "everything else". */
export type RingPart = { tone: 1 | 2 | 3 | 4 | 5; value: number }

const R = 64
const C = 2 * Math.PI * R
/** Space left between two parts of a data ring (their round caps meet in it). */
const GAP = 10

const TONE_CLASS = { neutral: 'v-ring-ui', gold: 'v-ring-gold', warn: 'v-ring-warn' } as const

/**
 * A ring with ONE figure: the percentage in the middle. The exact amount ("64.2 of 100 GB") lives in a tooltip that
 * shows on hover, on keyboard focus and on tap (`amount`). Two kinds:
 *  - a progress ring (time left, sending, space): `tone` neutral, gold or warn, no data colours;
 *  - a data ring: `parts` are the shares of the whole in data colours (they should add up to `value` or less).
 * `label` is the accessible name and says everything the ring shows ("Your space: 312 GB used of 500 GB").
 * `size` is in px (236 for the big one of a screen, 40 to 56 for a small one). Rings have round caps and a soft glow
 * in their own colour.
 */
export function Ring({
  value,
  label,
  amount,
  tone = 'neutral',
  parts,
  size = 236,
  center,
  tipSide = 'top',
  focusable = true,
  className,
}: {
  /** 0 to 100 */
  value: number
  label: string
  /** The exact amount: shown in a tooltip on hover or focus */
  amount?: ReactNode
  tone?: keyof typeof TONE_CLASS
  parts?: RingPart[]
  size?: number
  /** Replaces the percentage in the middle (an icon, a time) */
  center?: ReactNode
  /** Which side of the ring the amount floats on */
  tipSide?: 'top' | 'bottom' | 'left' | 'right'
  /** false: the ring is not a tab stop, so a dialog that holds one does not start its focus on it (the tooltip still shows on hover and the label still says the amount) */
  focusable?: boolean
  className?: string
}) {
  const pct = Math.max(0, Math.min(100, value))
  // Thicker (in drawing units) as the ring gets small, so a 40 px ring still reads as a ring.
  const stroke = size < 100 ? 22 : 14
  const arcs = parts
    ? (() => {
        const live = parts.filter((p) => p.value > 0)
        let at = 0
        return live.map((p) => {
          const len = (Math.min(p.value, 100) / 100) * C
          const dash = live.length > 1 ? Math.max(len - GAP, 0.01) : len
          const arc = { tone: p.tone, dash, offset: -at }
          at += len
          return arc
        })
      })()
    : []
  const one = (pct / 100) * C
  const text = center ?? `${Math.round(pct)}%`
  const ring = (
    <span
      role="img"
      aria-label={label}
      tabIndex={amount && focusable ? 0 : undefined}
      className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full', className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 180 180" width={size} height={size} aria-hidden="true" className="absolute inset-0">
        <circle className="v-ring-track" cx="90" cy="90" r={R} strokeWidth={stroke} />
        {parts
          ? arcs.map((a, i) => (
              <circle
                key={i}
                className={`v-ring-${a.tone}`}
                cx="90"
                cy="90"
                r={R}
                strokeWidth={stroke}
                strokeDasharray={`${a.dash} ${C}`}
                strokeDashoffset={a.offset}
                transform="rotate(-90 90 90)"
              />
            ))
          : pct > 0 && (
              <circle
                className={TONE_CLASS[tone]}
                cx="90"
                cy="90"
                r={R}
                strokeWidth={stroke}
                strokeDasharray={`${Math.max(one, 0.01)} ${C}`}
                transform="rotate(-90 90 90)"
              />
            )}
      </svg>
      <span
        aria-hidden="true"
        className="relative font-display font-medium tracking-tight tabular-nums"
        style={{ fontSize: Math.max(13, Math.round(size * 0.17)), lineHeight: 1 }}
      >
        {text}
      </span>
    </span>
  )
  return amount ? (
    <HoverTip content={amount} side={tipSide}>
      {ring}
    </HoverTip>
  ) : ring
}
