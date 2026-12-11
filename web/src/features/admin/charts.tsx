// The admin page's small charts, drawn in plain HTML so they stay sharp, wrap on a phone and need no library.
// Every bar list is a real <ul>: the numbers are always in the page (screen readers, "find in page"), the bar is the
// picture. One hue (mint) for all bars, amber when a limit is nearly reached: identity comes from the label beside
// the bar, never from colour alone, so no categorical palette is needed.
import type { ReactNode } from 'react'
import { Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'

export type BarTone = 'mint' | 'amber' | 'danger'

const FILL: Record<BarTone, string> = { mint: 'bg-mint', amber: 'bg-amber', danger: 'bg-danger' }

export interface BarRow {
  key: string
  /** Name on the left. Text, never coloured. */
  label: ReactNode
  /** Small picture or tile before the label */
  lead?: ReactNode
  /** The one number at the end of the bar */
  value: string
  /** Length of the bar, in the same unit as `scale` */
  size: number
  /** Optional lighter track behind the bar, e.g. a member's space limit, in the same unit as `scale` */
  track?: number
  tone?: BarTone
  /** Shown on hover and focus: the details that would crowd the row */
  tip: string
  /** A short note under the label ("No limit") */
  note?: string
}

/**
 * Ranked horizontal bars on one shared scale. Bars are at most 10 px thick, square at the start and rounded (4 px) at
 * the data end, as the dataviz rules ask. `scale` is the value that fills the whole row width.
 */
export function RankedBars({ rows, scale, label }: { rows: BarRow[]; scale: number; label: string }) {
  const max = Math.max(1, scale)
  return (
    <ul className="flex flex-col gap-3.5" aria-label={label}>
      {rows.map((r) => {
        const fill = Math.min(100, (r.size / max) * 100)
        const track = r.track === undefined ? 0 : Math.min(100, (r.track / max) * 100)
        return (
          <li key={r.key} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2.5 text-[0.9375rem]">
              {r.lead}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{r.label}</span>
                {r.note ? <span className="text-caption text-muted">{r.note}</span> : null}
              </span>
              <strong className="shrink-0 tabular-nums">{r.value}</strong>
            </div>
            <Tip label={r.tip} side="top">
              <div
                tabIndex={0}
                role="img"
                aria-label={r.tip}
                className="relative h-2.5 rounded-sm outline-offset-4 focus-visible:outline-2 focus-visible:outline-mint"
              >
                {track > 0 ? <span className="absolute inset-y-0 left-0 rounded-r-[4px] bg-track" style={{ width: `${track}%` }} /> : null}
                <span
                  className={cn('absolute inset-y-0 left-0 rounded-r-[4px]', FILL[r.tone ?? 'mint'])}
                  style={{ width: `${Math.max(fill > 0 ? 1.5 : 0, fill)}%` }}
                />
              </div>
            </Tip>
          </li>
        )
      })}
    </ul>
  )
}

export interface Segment {
  key: string
  label: string
  /** bytes */
  value: number
  /** Tailwind background class */
  fill: string
  valueLabel: string
}

/**
 * One stacked bar (files, snapshots, free) with a 2 px surface gap between segments and an optional marker, e.g.
 * the Vault limit. Segments narrower than a hair are left out of the bar but stay in the legend.
 */
export function StackedGauge({
  segments,
  total,
  marker,
  label,
}: {
  segments: Segment[]
  total: number
  marker?: { at: number; text: string }
  label: string
}) {
  const t = Math.max(1, total)
  const shown = segments.filter((s) => s.value / t >= 0.002)
  return (
    <div className="flex flex-col gap-2">
      <div className="relative pt-5">
        {marker ? (
          <span
            className="absolute top-0 -translate-x-1/2 text-caption font-semibold whitespace-nowrap text-amber"
            style={{ left: `${Math.min(92, Math.max(8, (marker.at / t) * 100))}%` }}
          >
            {marker.text}
          </span>
        ) : null}
        <div role="img" aria-label={label} className="relative flex h-3.5 gap-0.5">
          {shown.map((s, i) => (
            <Tip key={s.key} label={`${s.label}: ${s.valueLabel}`} side="top">
              <span
                tabIndex={0}
                className={cn(
                  'h-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-mint',
                  s.fill,
                  i === shown.length - 1 ? 'rounded-r-[4px]' : '',
                )}
                style={{ width: `${(s.value / t) * 100}%` }}
              />
            </Tip>
          ))}
          {marker ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 bg-amber"
              style={{ left: `${Math.min(100, (marker.at / t) * 100)}%` }}
            />
          ) : null}
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-small">
        {segments.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-3 rounded-sm', s.fill)} />
            <span className="text-text-2">{s.label}</span>
            <strong className="tabular-nums">{s.valueLabel}</strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A compact meter with its two end labels ("64.2 GB used", "of 100 GB"). */
export function MiniMeter({
  used,
  total,
  left,
  right,
  label,
}: {
  used: number
  total: number
  left: ReactNode
  right: ReactNode
  label: string
}) {
  const pct = Math.min(100, (used / Math.max(1, total)) * 100)
  const tone: BarTone = pct >= 100 ? 'danger' : pct >= 90 ? 'amber' : 'mint'
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
        <span>{left}</span>
        <span className="text-text-2 tabular-nums">{right}</span>
      </div>
      <div role="img" aria-label={label} className="relative h-3.5 rounded-sm bg-track">
        <span className={cn('absolute inset-y-0 left-0 rounded-r-[4px]', FILL[tone])} style={{ width: `${Math.max(used > 0 ? 1.5 : 0, pct)}%` }} />
      </div>
    </div>
  )
}
