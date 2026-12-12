import { Database } from 'lucide-react'
import { formatBytes, percent } from '@/components/format'
import { Help, Ring } from '@/components/ui'

/**
 * "Your space" as a shape (docs/mockup/obsidian Settings, M-Files): a ring with ONE figure, the percentage, and the exact
 * amount in a tooltip on hover or focus. The figures come from the server's me/usage and are kept current by the live
 * refresh.
 * A strip: a small ring, "312 GB of 500", for a phone header or a row (the big ring is components/space-panel).
 * The ring is neutral, and amber from 90 %. With no limit there is no percentage: the used figure shows.
 */
export function SpaceUsage({
  used,
  quota,
  bin,
  adding = 0,
  label = 'Your space',
}: {
  used: number
  quota: number | null
  bin: number
  adding?: number
  label?: string
}) {
  const pct = percent(used, quota)
  const tone = quota !== null && pct >= 90 ? 'warn' : 'neutral'
  const said = quota === null ? `${label}: ${formatBytes(used)} used, no limit` : `${label}: ${formatBytes(used)} used of ${formatBytes(quota)}`
  const amount = quota === null ? `${formatBytes(used)}, no limit` : `${formatBytes(used)} of ${formatBytes(quota)}`
  // with no limit there is nothing to fill: the figure speaks alone, next to a plain mark
  const ring = (size: number) =>
    quota === null ? (
      <span role="img" aria-label={said} className="v-chip flex-none" style={{ width: size, height: size }}>
        <Database size={Math.round(size * 0.5)} aria-hidden="true" />
      </span>
    ) : (
      <Ring value={pct} tone={tone} size={size} label={said} amount={amount} />
    )
  const explanation = (
    <Help label="About your space" side="top">
      <p>
        {formatBytes(used)} is what your finished files take{bin > 0 ? `, of which ${formatBytes(bin)} sit in Recently deleted` : ''}.
      </p>
      <p>Things in Recently deleted still count until they are gone for good (after 12 hours, or when you empty it).</p>
    </Help>
  )
  return (
    <div className="v-space v-glass">
      {ring(44)}
      <b>{formatBytes(used)}</b>
      <span className="text-text-muted">{quota === null ? 'no limit' : `of ${formatBytes(quota)}`}</span>
      {adding > 0 ? <span className="t-small tabular-nums text-text-muted">+ {formatBytes(adding)}</span> : null}
      <span className="flex-1" />
      {explanation}
    </div>
  )
}
