import { File, Film, Image, Infinity as NoLimit } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { formatBytes, percent } from '@/components/format'
import { Ring, type RingPart } from '@/components/ui'
import { useLibrary } from '@/features/library/hooks'
import type { Me } from '@/lib/api'

/** What the finished files take, by kind, from the list this device has already read (the bin included: it counts). Null until it has been read. */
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

/**
 * "Your space" as the boards draw it (docs/mockup/obsidian Main and D-Settings): the big ring with ONE figure, the
 * percentage, in data colours by what fills it, the exact amount in a tooltip, and under it what the space is made of
 * (videos, photos, the rest), each named by an icon and a figure. `children` sit beside the ring (what is left, what
 * Recently deleted holds). From 90 % the ring is one amber arc, because then the only thing to say is that it is
 * nearly full. Both the folder screen's right column and Settings use it, so the two never disagree.
 */
export function SpacePanel({ me, size = 236, children }: { me: Me; size?: number; children?: ReactNode }) {
  const kinds = useKindBytes()
  const { used, quota } = me
  const pct = percent(used, quota)
  const warn = quota !== null && pct >= 90
  const amount = quota === null ? `${formatBytes(used)}, no limit` : `${formatBytes(used)} of ${formatBytes(quota)}`
  const video = Math.min(kinds?.video ?? 0, used)
  const photo = Math.min(kinds?.photo ?? 0, used - video)
  const other = Math.max(0, used - video - photo)
  const as = (bytes: number) => (quota ? (bytes / quota) * 100 : 0)
  const parts: RingPart[] | undefined =
    quota && kinds && used > 0 && !warn ? [{ tone: 1, value: as(video) }, { tone: 2, value: as(photo) }, { tone: 3, value: as(other) }] : undefined
  const legend = [
    { label: 'Videos', icon: Film, tone: 'kc1', bytes: video },
    { label: 'Photos', icon: Image, tone: 'kc2', bytes: photo },
    { label: 'Other files', icon: File, tone: 'kc3', bytes: other },
  ]
  const ring = (
    <Ring
      value={quota === null ? 0 : pct}
      tone={warn ? 'warn' : 'neutral'}
      parts={parts}
      size={size}
      label={quota === null ? `Your space: ${formatBytes(used)} used, no limit` : `Your space: ${formatBytes(used)} used of ${formatBytes(quota)}`}
      amount={amount}
      center={quota === null ? <NoLimit size={Math.round(size * 0.27)} strokeWidth={1.25} aria-hidden="true" /> : undefined}
    />
  )
  return (
    <>
      {children ? (
        <div className="flex items-center gap-6 self-stretch">
          {ring}
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      ) : (
        ring
      )}
      {kinds ? (
        <div className="v-legend">
          {legend.map(({ label, icon: Icon, tone, bytes }) => (
            <span key={label} aria-label={`${label}: ${formatBytes(bytes)}`} className="min-w-0">
              <span aria-hidden="true" className={`flex ${tone}`}>
                <Icon size={24} />
              </span>
              <b aria-hidden="true">{formatBytes(bytes)}</b>
            </span>
          ))}
        </div>
      ) : null}
    </>
  )
}
