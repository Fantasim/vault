import { Trash2 } from 'lucide-react'
import { formatBytes } from '@/components/format'
import { SpacePanel } from '@/components/space-panel'
import { CardBody, CardHead, Card, Help, HoverTip } from '@/components/ui'
import type { Me } from '@/lib/api'
import { useCounts } from '@/lib/state'

/**
 * "Your space" (docs/mockup/obsidian D-Settings): one ring with the percentage and the exact amount on hover, what is
 * left, what Recently deleted holds, and under it what the space is made of (videos, photos, the rest).
 */
export function SpaceCard({ me }: { me: Me }) {
  const bin = useCounts((s) => s.bin)
  const { used, quota } = me
  const left = quota === null ? null : Math.max(0, quota - used)
  const binWords =
    bin > 0 ? `${bin} ${bin === 1 ? 'item' : 'items'} in Recently deleted` : me.bin > 0 ? `${formatBytes(me.bin)} in Recently deleted` : null

  return (
    <Card className="gap-3 md:row-span-2">
      <CardHead title="Your space" />
      <CardBody className="flex flex-col justify-center gap-7">
        <SpacePanel me={me} size={212}>
          <div className="flex min-w-0 flex-col gap-[18px]">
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
                <div className="v-fact" tabIndex={0}>
                  <span aria-hidden="true" className="v-chip">
                    <Trash2 size={22} />
                  </span>
                  <span>{binWords}</span>
                </div>
              </HoverTip>
            ) : null}
            {(me.adding ?? 0) > 0 ? <p className="t-small tabular-nums text-text-muted">+ {formatBytes(me.adding ?? 0)} being added</p> : null}
          </div>
        </SpacePanel>
      </CardBody>
    </Card>
  )
}
