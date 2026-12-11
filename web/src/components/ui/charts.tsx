import type { CSSProperties, ReactNode } from 'react'
import { cn } from './cn'
import { HoverTip } from './tooltip'

export interface StackPart {
  /** Its size: bytes, files... Only the proportions matter (they are shared out over `total`, or over their sum) */
  value: number
  /** Data colour 1 to 5 (violet, warm gold, grey, teal, pink); 3 is always "everything else" */
  tone: 1 | 2 | 3 | 4 | 5
  /** What it is, for the accessible description ("Videos") */
  label: string
}

/**
 * A share bar: ONE continuous pill whose parts touch, in the data colours. It carries no text: pair each part with
 * an icon and a figure in the legend next to it. `label` names the chart; the parts and their shares are read out
 * after it ("Videos 57 %, Photos 35 %").
 */
export function StackBar({ parts, total, label, className }: { parts: StackPart[]; total?: number; label: string; className?: string }) {
  const whole = total ?? parts.reduce((sum, p) => sum + p.value, 0)
  const share = (v: number) => (whole > 0 ? Math.round((v / whole) * 10_000) / 100 : 0)
  const described = parts.filter((p) => p.value > 0).map((p) => `${p.label} ${Math.round(share(p.value))} %`)
  return (
    <div role="img" aria-label={described.length ? `${label}: ${described.join(', ')}` : label} className={cn('v-stack', className)}>
      {parts.map((p) => (
        <span key={p.label} className={`k${p.tone}`} style={{ '--w': share(p.value) } as CSSProperties} />
      ))}
    </div>
  )
}

export interface Bar {
  value: number
  /** What the bar says to a screen reader, and the text of its tooltip when `tip` is not given ("December 2026: 3 downloads") */
  label: string
  /** What floats over the bar on hover, focus and tap: the details behind it */
  tip?: ReactNode
  /** A gold dot over the bar: it holds something to look at (a download from another device) */
  flag?: boolean
}

/**
 * A single-series bar chart (downloads per month): one bar per period in the warm data gold, an empty period is a
 * 4 px dash. Every bar explains itself: it is focusable (in order), and hover, focus or a tap floats its `tip`.
 * `axis` puts the first and last period under it. `label` says the whole chart ("Downloads per month").
 */
export function Bars({
  bars,
  label,
  axis,
  height = 56,
  className,
}: {
  bars: Bar[]
  label: string
  axis?: [string, string]
  /** Height of the tallest bar, px */
  height?: number
  className?: string
}) {
  const max = Math.max(...bars.map((b) => b.value), 0)
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div role="group" aria-label={label} className="v-bars" style={{ height: height + 14 }}>
        {bars.map((b, i) => (
          <HoverTip key={i} content={b.tip ?? b.label} side="top">
            <span role="img" aria-label={b.label} tabIndex={0} className="v-bar">
              {b.flag ? <i className="v-flag" aria-hidden="true" /> : null}
              <span
                className={b.value > 0 ? 'on' : undefined}
                style={b.value > 0 ? ({ '--h': `${Math.max(8, Math.round((b.value / max) * height))}px` } as CSSProperties) : undefined}
              />
            </span>
          </HoverTip>
        ))}
      </div>
      {axis ? (
        <div aria-hidden="true" className="v-axis">
          <span>{axis[0]}</span>
          <span>{axis[1]}</span>
        </div>
      ) : null}
    </div>
  )
}
