import { Trash2 } from 'lucide-react'
import { formatBytes } from '@/components/format'
import { SpacePanel } from '@/components/space-panel'
import { Help, HoverTip } from '@/components/ui'
import type { Me } from '@/lib/api'
import { useCounts } from '@/lib/state'

/**
 * The inside of the "Your space" group of Settings: a small ring on the left, what is left (or what is used, with no
 * limit) and what Recently deleted holds on the right, and under them what the space is made of (videos, photos,
 * the rest). It is as tall as that, no taller.
 */
export function SpaceCard({ me }: { me: Me }) {
  const bin = useCounts((s) => s.bin)
  const { used, quota } = me
  const left = quota === null ? null : Math.max(0, quota - used)
  const binWords =
    bin > 0 ? `${bin} ${bin === 1 ? 'item' : 'items'} in Recently deleted` : me.bin > 0 ? `${formatBytes(me.bin)} in Recently deleted` : null

  return (
    <div className="flex flex-col gap-4 p-5">
      <SpacePanel me={me} size={128}>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="v-stat">
            <b>{formatBytes(left ?? used)}</b>
            <span className="flex items-center gap-1">
              {left === null ? 'used, no limit' : 'left'}
              <Help label="About your space" side="top">
                <p>
                  {formatBytes(used)} is what your finished files take
                  {me.bin > 0 ? `, of which ${formatBytes(me.bin)} sit in Recently deleted` : ''}.
                </p>
                <p>Things in Recently deleted still count until they are gone for good (after 12 hours, or when you empty it).</p>
                {quota === null ? null : <p>Need more space? Ask Louis.</p>}
              </Help>
            </span>
          </div>
          {binWords ? (
            <HoverTip content={formatBytes(me.bin)} side="bottom">
              <div className="v-fact !text-base" tabIndex={0}>
                <span aria-hidden="true" className="v-chip">
                  <Trash2 size={22} />
                </span>
                <span className="v-clip">{binWords}</span>
              </div>
            </HoverTip>
          ) : null}
          {(me.adding ?? 0) > 0 ? <p className="t-small tabular-nums text-text-muted">+ {formatBytes(me.adding ?? 0)} being added</p> : null}
        </div>
      </SpacePanel>
    </div>
  )
}
