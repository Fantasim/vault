import type { CSSProperties } from 'react'
import { cn } from './cn'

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

/**
 * A single-series bar chart (downloads per month): one bar per period in the warm data gold, an empty period is a
 * 4 px dash. `axis` puts the first and last period under it. `label` says the whole chart ("Downloads per month").
 */
export function Bars({
  values,
  label,
  axis,
  height = 56,
  className,
}: {
  values: number[]
  label: string
  axis?: [string, string]
  /** Height of the tallest bar, px */
  height?: number
  className?: string
}) {
  const max = Math.max(...values, 0)
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div role="img" aria-label={label} className="v-bars" style={{ height }}>
        {values.map((v, i) => (
          <span
            key={i}
            className={v > 0 ? 'on' : undefined}
            style={v > 0 ? ({ '--h': `${Math.max(8, Math.round((v / max) * height))}px` } as CSSProperties) : undefined}
          />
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
