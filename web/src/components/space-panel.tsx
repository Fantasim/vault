import { File, Film, Image, Music, type LucideIcon } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { formatBytes, percent } from '@/components/format'
import { HoverTip, Ring, type RingPart } from '@/components/ui'
import { KIND_LABEL } from '@/components/ui/kinds'
import { useLibrary } from '@/features/library/hooks'
import type { Me } from '@/lib/api'

type Group = 'video' | 'photo' | 'music' | 'other'

interface GroupFigures {
  bytes: number
  count: number
  /** The biggest file of the group */
  top?: { name: string; bytes: number }
}

interface KindFigures extends Record<Group, GroupFigures> {
  /** What "Other files" is made of, by kind, biggest first */
  rest: { kind: string; bytes: number; count: number }[]
}

/** What the finished files take, by kind, from the list this device has already read (the bin included: it counts). Null until it has been read. */
function useKindFigures(): KindFigures | null {
  const { status, files } = useLibrary()
  return useMemo(() => {
    if (status !== 'ready' && status !== 'offline-cache') return null
    const g: Record<Group, GroupFigures> = { video: { bytes: 0, count: 0 }, photo: { bytes: 0, count: 0 }, music: { bytes: 0, count: 0 }, other: { bytes: 0, count: 0 } }
    const rest = new Map<string, { kind: string; bytes: number; count: number }>()
    for (const f of files.values()) {
      const key: Group = f.kind === 'video' || f.kind === 'photo' || f.kind === 'music' ? f.kind : 'other'
      const at = g[key]
      at.bytes += f.sizeCt
      at.count++
      if (!at.top || f.sizeCt > at.top.bytes) at.top = { name: f.name, bytes: f.sizeCt }
      if (key === 'other') {
        const r = rest.get(f.kind) ?? { kind: f.kind, bytes: 0, count: 0 }
        r.bytes += f.sizeCt
        r.count++
        rest.set(f.kind, r)
      }
    }
    return { ...g, rest: [...rest.values()].sort((a, b) => b.bytes - a.bytes) }
  }, [status, files])
}

const LEGEND: { key: Group; label: string; icon: LucideIcon; tone: 1 | 2 | 3 | 4 }[] = [
  { key: 'video', label: 'Videos', icon: Film, tone: 1 },
  { key: 'photo', label: 'Photos', icon: Image, tone: 2 },
  { key: 'music', label: 'Music', icon: Music, tone: 4 },
  { key: 'other', label: 'Other files', icon: File, tone: 3 },
]

const files = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'file' : 'files'}`
const share = (bytes: number, of: number) => (of > 0 && bytes > 0 ? `${Math.max(1, Math.round((bytes / of) * 100))} %` : '0 %')

/** What floats over one kind of the legend: its name, how much, how many, its share, its biggest file (and, for the rest, what it is made of). */
function KindTip({ label, g, used, rest }: { label: string; g: GroupFigures; used: number; rest?: KindFigures['rest'] }) {
  return (
    <span className="flex max-w-[300px] flex-col gap-1 text-left">
      <b>{label}</b>
      {g.count === 0 ? (
        <span className="font-normal text-text-muted">None yet</span>
      ) : (
        <>
          <span className="font-normal tabular-nums">
            {formatBytes(g.bytes)} · {files(g.count)}
          </span>
          <span className="font-normal text-text-muted">{share(g.bytes, used)} of what you keep here</span>
          {rest && rest.length > 1
            ? rest.slice(0, 5).map((r) => (
                <span key={r.kind} className="flex justify-between gap-4 font-normal tabular-nums">
                  <span>{KIND_LABEL[r.kind as keyof typeof KIND_LABEL] ?? 'Other'}</span>
                  <span className="text-text-muted">{formatBytes(r.bytes)}</span>
                </span>
              ))
            : null}
          {g.top ? (
            <span className="font-normal text-text-muted">
              Biggest: <span className="break-all text-text">{g.top.name}</span> ({formatBytes(g.top.bytes)})
            </span>
          ) : null}
        </>
      )}
    </span>
  )
}

/**
 * "Your space" as the boards draw it (docs/mockup/obsidian Main and D-Settings): the big ring with ONE figure in data
 * colours by what fills it, the exact amount in a tooltip, and under it what the space is made of (videos, photos,
 * music, the rest), each named by an icon and a figure, with the detail (how many files, the share, the biggest one)
 * on hover, focus or tap. The figure in the ring is the percentage of the limit; with no limit it is what is used, and
 * the ring is then the whole of it, split by kind. `children` sit beside the ring (what is left, what Recently deleted
 * holds). From 90 % the ring is one amber arc, because then the only thing to say is that it is nearly full. Both the
 * folder screen's right column and Settings use it, so the two never disagree.
 */
export function SpacePanel({ me, size = 236, children }: { me: Me; size?: number; children?: ReactNode }) {
  const kinds = useKindFigures()
  const { used, quota } = me
  const pct = percent(used, quota)
  const warn = quota !== null && pct >= 90
  const amount = quota === null ? `${formatBytes(used)}, no limit` : `${formatBytes(used)} of ${formatBytes(quota)}`
  // the server's "used" is the truth; the kinds are fitted into it in order, the rest takes what is left
  let left = used
  const bytes = {} as Record<Group, number>
  for (const k of ['video', 'photo', 'music'] as const) {
    bytes[k] = Math.min(kinds?.[k].bytes ?? 0, left)
    left -= bytes[k]
  }
  bytes.other = Math.max(0, left)
  const whole = quota ?? used
  const parts: RingPart[] | undefined =
    kinds && used > 0 && !warn ? LEGEND.map((l) => ({ tone: l.tone, value: (bytes[l.key] / whole) * 100 })) : undefined
  const [figure, unit] = formatBytes(used).split(' ')
  const ring = (
    <Ring
      value={quota === null ? (used > 0 ? 100 : 0) : pct}
      tone={warn ? 'warn' : 'neutral'}
      parts={parts}
      size={size}
      label={quota === null ? `Your space: ${formatBytes(used)} used, no limit` : `Your space: ${formatBytes(used)} used of ${formatBytes(quota)}`}
      amount={amount}
      center={
        quota === null ? (
          <span className="flex flex-col items-center gap-1.5">
            <span>{figure}</span>
            <span className="font-text text-[15px] leading-none font-normal tracking-normal text-text-muted">{unit}</span>
          </span>
        ) : undefined
      }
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
        <div className="v-legend" style={{ gridTemplateColumns: `repeat(${LEGEND.length}, minmax(0, 1fr))` }}>
          {LEGEND.map(({ key, label, icon: Icon, tone }) => {
            const g = { ...kinds[key], bytes: bytes[key] }
            return (
              <HoverTip key={key} side="bottom" content={<KindTip label={label} g={g} used={used} rest={key === 'other' ? kinds.rest : undefined} />}>
                <span tabIndex={0} aria-label={`${label}: ${formatBytes(g.bytes)}, ${files(g.count)}`} className="-my-1.5 min-w-0 cursor-default rounded-chip py-1.5 transition-colors duration-150 ease-out hover:bg-glass-hover">
                  <span aria-hidden="true" className={`flex kc${tone}`}>
                    <Icon size={24} />
                  </span>
                  <b aria-hidden="true">{formatBytes(g.bytes)}</b>
                </span>
              </HoverTip>
            )
          })}
        </div>
      ) : null}
    </>
  )
}
