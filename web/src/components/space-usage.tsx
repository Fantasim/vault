import { formatBytes } from '@/components/format'
import { Help, SpaceMeter } from '@/components/ui'

/**
 * "Your space": the meter, "X used of Y", a lighter "+ Z being added" only while something is on its way, and one (i)
 * that says what the bin holds. The figures come from the server's me/usage and are kept current by the live refresh.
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
  return (
    <div className="flex flex-col gap-2">
      <SpaceMeter used={used} total={quota} adding={adding} label={label} />
      <div className={large ? 'flex flex-wrap items-baseline gap-x-2 text-text-2' : 'flex flex-wrap items-baseline gap-x-1.5 text-small'}>
        <strong className={large ? 'text-[1.75rem] font-bold text-text tabular-nums' : 'tabular-nums text-text'}>{formatBytes(used)}</strong>
        <span className="text-muted">{quota === null ? 'used · no limit' : `of ${formatBytes(quota)} used`}</span>
        {adding > 0 ? <span className="tabular-nums text-mint">+ {formatBytes(adding)} being added</span> : null}
        <Help label="About your space" side="top">
          <p>
            {formatBytes(used)} is what your finished files take{bin > 0 ? `, of which ${formatBytes(bin)} sit in Recently deleted` : ''}.
          </p>
          <p>Things in Recently deleted still count until they are gone for good (after 12 hours, or when you empty it).</p>
        </Help>
      </div>
    </div>
  )
}
