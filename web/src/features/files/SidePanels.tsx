import { Link } from '@tanstack/react-router'
import { ChevronRight, File, Film, Image, Infinity as NoLimit } from 'lucide-react'
import { useMemo } from 'react'
import { Button, Ring, TrustDiagram, type RingPart } from '@/components/ui'
import { formatBytes, percent } from '@/components/format'
import { useLibrary } from '@/features/library/hooks'
import type { Me } from '@/lib/api'

/** The page of "How it works" (another screen of the app) */
export const HOW_IT_WORKS: string = '/how-it-works'

/** Bytes of the library by what they are: videos, photos, everything else (the part of `used` no file explains counts as other). */
function useShares(used: number) {
  const lib = useLibrary()
  return useMemo(() => {
    let videos = 0
    let photos = 0
    for (const f of lib.files.values()) {
      if (f.kind === 'video') videos += f.size
      else if (f.kind === 'photo') photos += f.size
    }
    videos = Math.min(videos, used)
    photos = Math.min(photos, used - videos)
    return { videos, photos, other: Math.max(0, used - videos - photos) }
  }, [lib.files, used])
}

/**
 * "Your space" as the board's big ring (docs/mockup/obsidian Main): one figure, the percentage, in data colours by
 * what fills it; the exact amount sits in a tooltip. Videos, photos and other files are named by an icon and a figure.
 * From 90 % the ring is one amber arc, because then the only thing to say is that it is nearly full.
 */
function SpacePanel({ me }: { me: Me }) {
  const shares = useShares(me.used)
  const quota = me.quota
  const pct = percent(me.used, quota)
  const warn = quota !== null && pct >= 90
  const amount = quota === null ? `${formatBytes(me.used)}, no limit` : `${formatBytes(me.used)} of ${formatBytes(quota)}`
  const as = (bytes: number) => (quota ? (bytes / quota) * 100 : 0)
  const parts: RingPart[] = [
    { tone: 1, value: as(shares.videos) },
    { tone: 2, value: as(shares.photos) },
    { tone: 3, value: as(shares.other) },
  ]
  const legend = [
    { label: 'Videos', icon: Film, tone: 'kc1', bytes: shares.videos },
    { label: 'Photos', icon: Image, tone: 'kc2', bytes: shares.photos },
    { label: 'Other files', icon: File, tone: 'kc3', bytes: shares.other },
  ]
  return (
    <section aria-label="Your space" className="v-glass v-panel flex min-h-0 flex-1 flex-col items-center justify-center gap-7">
      <Ring
        value={quota === null ? 0 : pct}
        tone={warn ? 'warn' : 'neutral'}
        parts={warn || quota === null ? undefined : parts}
        size={236}
        label={quota === null ? `Your space: ${formatBytes(me.used)} used, no limit` : `Your space: ${formatBytes(me.used)} used of ${formatBytes(quota)}`}
        amount={amount}
        center={quota === null ? <NoLimit size={64} strokeWidth={1.25} aria-hidden="true" /> : undefined}
      />
      <div className="v-legend">
        {legend.map(({ label, icon: Icon, tone, bytes }) => (
          <span key={label} aria-label={label}>
            <span className={`${tone} flex`}>
              <Icon size={24} aria-hidden="true" />
            </span>
            <b>{formatBytes(bytes)}</b>
          </span>
        ))}
      </div>
    </section>
  )
}

/** The three-node diagram, its one sentence, and the way to "How it works". */
function TrustPanel() {
  return (
    <section aria-label="Locked on your device" className="v-glass v-panel flex flex-col gap-[22px]">
      <TrustDiagram />
      <p className="t-heading">
        Locked on your device.
        <br />
        Only you hold the key.
      </p>
      <Button variant="glass" block render={<Link to={HOW_IT_WORKS} />}>
        How it works
        <ChevronRight className="size-[18px]" aria-hidden="true" />
      </Button>
    </section>
  )
}

/** The 336 px right column of the folder screen (computers). */
export function SidePanels({ me }: { me: Me }) {
  return (
    <>
      <SpacePanel me={me} />
      <TrustPanel />
    </>
  )
}
