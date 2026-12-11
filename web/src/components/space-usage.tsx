import { Infinity as NoLimit, Trash2 } from 'lucide-react'
import { formatBytes, percent } from '@/components/format'
import { Help, Ring } from '@/components/ui'

/**
 * "Your space" as a shape (docs/mockup/obsidian Settings, M-Files): a ring with ONE figure, the percentage, and the exact
 * amount in a tooltip on hover or focus. The figures come from the server's me/usage and are kept current by the live
 * refresh.
 *  - the strip (default): a small ring, "312 GB of 500", for a phone header or a row;
 *  - `large`: the big ring with the space that is left, what Recently deleted holds, and what is being added.
 * The ring is neutral, and amber from 90 %. With no limit there is no percentage: the used figure shows.
 */
export function SpaceUsage({
  used,
  quota,
  bin,
  adding = 0,
  label = 'Your space',
  large = false,
}: {
  used: number
  quota: number | null
  bin: number
  adding?: number
  label?: string
  large?: boolean
}) {
  const pct = percent(used, quota)
  const tone = quota !== null && pct >= 90 ? 'warn' : 'neutral'
  const said = quota === null ? `${label}: ${formatBytes(used)} used, no limit` : `${label}: ${formatBytes(used)} used of ${formatBytes(quota)}`
  const amount = quota === null ? `${formatBytes(used)}, no limit` : `${formatBytes(used)} of ${formatBytes(quota)}`
  const ring = (size: number) => (
    <Ring
      value={quota === null ? 0 : pct}
      tone={tone}
      size={size}
      label={said}
      amount={amount}
      center={quota === null ? <NoLimit size={Math.round(size * 0.3)} aria-hidden="true" /> : undefined}
    />
  )
  const explanation = (
    <Help label="About your space" side="top">
      <p>
        {formatBytes(used)} is what your finished files take{bin > 0 ? `, of which ${formatBytes(bin)} sit in Recently deleted` : ''}.
      </p>
      <p>Things in Recently deleted still count until they are gone for good (after 12 hours, or when you empty it).</p>
    </Help>
  )
  if (!large) {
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
  const left = quota === null ? null : Math.max(0, quota - used)
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
      {ring(176)}
      <div className="flex min-w-0 flex-col gap-3">
        <div className="v-stat">
          <b>{formatBytes(left ?? used)}</b>
          <span className="flex items-center gap-1">
            {left === null ? 'used, no limit' : 'left'}
            {explanation}
          </span>
        </div>
        {bin > 0 ? (
          <div className="v-fact">
            <span aria-hidden="true" className="v-chip">
              <Trash2 size={22} />
            </span>
            <span>{formatBytes(bin)} in Recently deleted</span>
          </div>
        ) : null}
        {adding > 0 ? <p className="t-small tabular-nums text-text-muted">+ {formatBytes(adding)} being added</p> : null}
      </div>
    </div>
  )
}
