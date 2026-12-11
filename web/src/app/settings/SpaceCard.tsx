import { File, Film, Image, Infinity as NoLimit, Trash2 } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { formatBytes, percent } from '@/components/format'
import { CardBody, CardHead, Card, Help, HoverTip, Ring, type RingPart } from '@/components/ui'
import { useLibrary } from '@/features/library/hooks'
import type { Me } from '@/lib/api'
import { useCounts } from '@/lib/state'

/** What the finished files take, by kind, from the list this device has already read (the bin included: it counts). */
function useKindBytes(): { video: number; photo: number } | null {
  const { status, files } = useLibrary()
  return useMemo(() => {
    if (status !== 'ready' && status !== 'offline-cache') return null
    let video = 0
    let photo = 0
    for (const f of files.values()) {
      if (f.kind === 'video') video += f.sizeCt
      else if (f.kind === 'photo') photo += f.sizeCt
    }
    return { video, photo }
  }, [status, files])
}

function Legend({ icon, label, bytes, tone }: { icon: ReactNode; label: string; bytes: number; tone: string }) {
  return (
    <span aria-label={`${label}: ${formatBytes(bytes)}`} className="min-w-0">
      <span aria-hidden="true" className={`flex ${tone}`}>
        {icon}
      </span>
      <b aria-hidden="true">{formatBytes(bytes)}</b>
    </span>
  )
}

/**
 * "Your space" (docs/mockup/obsidian D-Settings): one ring with the percentage and the exact amount on hover, what is
 * left, what Recently deleted holds, and under it what the space is made of (videos, photos, the rest).
 */
export function SpaceCard({ me }: { me: Me }) {
  const bin = useCounts((s) => s.bin)
  const kinds = useKindBytes()
  const { used, quota } = me
  const pct = percent(used, quota)
  const left = quota === null ? null : Math.max(0, quota - used)
  const amount = quota === null ? `${formatBytes(used)}, no limit` : `${formatBytes(used)} of ${formatBytes(quota)}`
  const video = kinds?.video ?? 0
  const photo = kinds?.photo ?? 0
  const other = Math.max(0, used - video - photo)
  const parts: RingPart[] | undefined =
    quota && kinds && used > 0
      ? [
          { tone: 1, value: (video / quota) * 100 },
          { tone: 2, value: (photo / quota) * 100 },
          { tone: 3, value: (other / quota) * 100 },
        ]
      : undefined
  const binWords =
    bin > 0 ? `${bin} ${bin === 1 ? 'item' : 'items'} in Recently deleted` : me.bin > 0 ? `${formatBytes(me.bin)} in Recently deleted` : null

  return (
    <Card className="gap-3 md:row-span-2">
      <CardHead title="Your space" />
      <CardBody className="flex flex-col justify-center gap-7">
        <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-4 pb-6">
          <Ring
            value={quota === null ? 0 : pct}
            label={`Your space: ${amount}`}
            amount={amount}
            parts={parts}
            tone={quota !== null && pct >= 90 ? 'warn' : 'neutral'}
            size={212}
            center={quota === null ? <NoLimit size={52} aria-hidden="true" /> : undefined}
          />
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
        </div>
        {parts ? (
          <div className="v-legend">
            <Legend icon={<Film size={22} />} label="Videos" bytes={video} tone="text-chart-1" />
            <Legend icon={<Image size={22} />} label="Photos" bytes={photo} tone="text-chart-2" />
            <Legend icon={<File size={22} />} label="Other files" bytes={other} tone="text-chart-3" />
          </div>
        ) : null}
      </CardBody>
    </Card>
  )
}
