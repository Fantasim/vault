import type { ReactNode } from 'react'
import { cn } from './cn'
import { HoverTip } from './tooltip'

/** Data colours 1 to 5 (tokens chart-1..5): charts only. 3 is always "everything else". */
export type RingPart = {
  tone: 1 | 2 | 3 | 4 | 5
  value: number
  /** What floats over this part of the ring under the pointer ("Photos · 12 %") */
  tip?: ReactNode
}

const R = 64
const C = 2 * Math.PI * R

const TONE_CLASS = { neutral: 'v-ring-ui', gold: 'v-ring-gold', warn: 'v-ring-warn' } as const

/**
 * A ring with ONE figure: the percentage in the middle. The exact amount ("64.2 of 100 GB") lives in a tooltip that
 * shows on hover, on keyboard focus and on tap (`amount`). Two kinds:
 *  - a progress ring (time left, sending, space): `tone` neutral, gold or warn, no data colours;
 *  - a data ring: `parts` are the shares of the whole in data colours (they should add up to `value` or less).
 * `label` is the accessible name and says everything the ring shows ("Your space: 312 GB used of 500 GB").
 * `size` is in px (236 for the big one of a screen, 40 to 56 for a small one). The parts of a data ring touch (one continuous ring; a part may carry its
 * own `tip`), a ring that is not full ends in round tips, and all have a soft glow in their own colour.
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
          // the parts touch: one continuous ring, each part starting exactly where the one before ends
          const len = (Math.min(p.value, 100) / 100) * C
          const arc = { tone: p.tone, dash: Math.max(len, 0.01), offset: -at, tip: p.tip }
          at += len
          return arc
        })
      })()
    : []
  const filled = arcs.reduce((n, a) => n + a.dash, 0)
  const partTips = arcs.some((a) => a.tip)
  const one = (pct / 100) * C
  const text = center ?? `${Math.round(pct)}%`
  const figure = (
    <span
      aria-hidden={amount && partTips ? undefined : 'true'}
      tabIndex={amount && partTips ? 0 : undefined}
      className="relative rounded-full font-display font-medium tracking-tight tabular-nums"
      style={{ fontSize: Math.max(13, Math.round(size * 0.17)), lineHeight: 1 }}
    >
      {text}
    </span>
  )
  const ring = (
    <span
      role="img"
      aria-label={label}
      tabIndex={amount && !partTips ? 0 : undefined}
      className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full', className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 180 180" width={size} height={size} aria-hidden="true" className={cn('absolute inset-0', partTips && 'pointer-events-none')}>
        <circle className="v-ring-track" cx="90" cy="90" r={R} strokeWidth={stroke} />
        {/* a ring that is not full ends in two round tips, in the colour of its first and of its last part */}
        {parts && arcs.length > 0 && filled < C - 0.5
          ? [
              { tone: arcs[0]!.tone, offset: 0 },
              { tone: arcs[arcs.length - 1]!.tone, offset: -filled },
            ].map((c, i) => (
              <circle
                key={`cap-${i}`}
                className="v-ring-cap"
                style={{ stroke: `var(--chart-${c.tone})` }}
                cx="90"
                cy="90"
                r={R}
                strokeWidth={stroke}
                strokeDasharray={`0.01 ${C}`}
                strokeDashoffset={c.offset}
                transform="rotate(-90 90 90)"
              />
            ))
          : null}
        {parts
          ? arcs.map((a, i) => {
              const arc = (
                <circle
                  key={i}
                  className={`v-ring-${a.tone}`}
                  style={{ strokeLinecap: 'butt', pointerEvents: a.tip ? 'stroke' : undefined }}
                  cx="90"
                  cy="90"
                  r={R}
                  strokeWidth={stroke}
                  strokeDasharray={`${a.dash} ${C}`}
                  strokeDashoffset={a.offset}
                  transform="rotate(-90 90 90)"
                />
              )
              return a.tip ? (
                <HoverTip key={i} content={a.tip} side={tipSide}>
                  {arc}
                </HoverTip>
              ) : (
                arc
              )
            })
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
      {amount && partTips ? (
        // each part of the ring speaks for itself: the whole amount is then on the figure in the middle
        <HoverTip content={amount} side={tipSide}>
          {figure}
        </HoverTip>
      ) : (
        figure
      )}
    </span>
  )
  return amount && !partTips ? (
    <HoverTip content={amount} side={tipSide}>
      {ring}
    </HoverTip>
  ) : ring
}
