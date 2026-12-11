import type { ReactNode } from 'react'
import { Calendar, Database, FileText, HardDrive, History, Image, Info, Laptop, LayoutGrid, Server, SlidersHorizontal, Trash2 } from 'lucide-react'
import { cn } from '@/components/ui/cn'
import { Button, Card, CardBody, CardFoot, CardHead, HoverTip, Message, Ring } from '@/components/ui'
import { formatBytes, formatDate } from '@/components/format'
import type { AdminCache, AdminOverview, AdminUser } from '@/lib/api'
import { Meter, RankedBars, type BarRow } from './charts'
import { boxUse, hitRate, isBox, topExtensions } from './model'

const ICON = { size: 24, strokeWidth: 1.75, 'aria-hidden': true } as const

/** An icon in a square chip, then a value: the row of a fact. */
function FactRow({ icon, children, tip, className }: { icon: ReactNode; children: ReactNode; tip?: string; className?: string }) {
  const row = (
    <div tabIndex={tip ? 0 : undefined} className={cn('v-fact rounded-chip outline-offset-2', className)}>
      <span aria-hidden="true" className="v-chip">
        {icon}
      </span>
      {children}
    </div>
  )
  return tip ? <HoverTip content={tip}>{row}</HoverTip> : row
}

// ——— Storage Box ———

export function StorageCard({ o }: { o: AdminOverview }) {
  const b = boxUse(o)
  const box = isBox(o)
  const pct = Math.round(b.usedShare * 100)
  const tip = `${pct} % of ${formatBytes(b.total)}`
  return (
    <Card className="max-lg:h-72">
      <CardHead icon={<Server {...ICON} />} title={box ? 'Storage Box' : 'Storage'} />
      <CardBody scroll className="flex flex-col gap-4">
        <div className="flex items-center gap-6">
          <FactRow icon={<Server {...ICON} />} className="min-w-0 flex-1">
            <span className="v-clip">{box ? o.box.kind : 'Server disk'}</span>
          </FactRow>
          <FactRow icon={<Database {...ICON} />}>{formatBytes(b.total)}</FactRow>
        </div>
        <div className="flex flex-col gap-2.5">
          <span className="t-heading">{formatBytes(o.box.used)}</span>
          <HoverTip content={tip}>
            <div tabIndex={0} role="img" aria-label={`${box ? 'Box' : 'Disk'} used: ${formatBytes(o.box.used)}, ${tip}`} className="rounded-full outline-offset-4">
              <Meter pct={b.usedShare * 100} thick />
            </div>
          </HoverTip>
        </div>
        {box ? (
          <HoverTip content={o.snapshots_note}>
            <div tabIndex={0} className="flex items-center gap-2.5 rounded-chip text-text outline-offset-2">
              <span aria-hidden="true" className="flex text-text-muted">
                <Calendar {...ICON} />
              </span>
              <span className="t-label">Daily snapshots, kept 7 days</span>
            </div>
          </HoverTip>
        ) : null}
      </CardBody>
    </Card>
  )
}

// ——— Cache ———

export function CacheCard({ c, phone, onChangeSize, onClear }: { c: AdminCache; phone: boolean; onChangeSize: () => void; onClear: () => void }) {
  const rate = hitRate(c)
  const pct = Math.min(100, (c.used / Math.max(1, c.limit)) * 100)
  const found = rate === null ? null : Math.round(rate * 100)
  return (
    <Card className="max-lg:h-[25rem]">
      <CardHead icon={<HardDrive {...ICON} />} title="Cache" />
      <CardBody scroll className="grid grid-cols-[auto_minmax(0,1fr)] content-start gap-x-4 gap-y-3 sm:gap-x-7">
        <Ring
          size={phone ? 112 : 168}
          value={pct}
          tone={pct >= 90 ? 'warn' : 'neutral'}
          label={`Cache: ${formatBytes(c.used)} used of ${formatBytes(c.limit)}`}
          amount={`${formatBytes(c.used)} of ${formatBytes(c.limit)}`}
          tipSide="bottom"
          className="justify-self-start sm:row-span-3"
          center={<span className={phone ? 'text-[28px]' : 'text-[40px]'}>{`${Math.round(pct)}%`}</span>}
        />
        <div className="flex min-w-0 flex-col gap-3">
          <div className="v-stat">
            <b>{found === null ? '–' : `${found} %`}</b>
            <span className="v-clip">found in the cache</span>
          </div>
          <Meter pct={found ?? 0} />
        </div>
        <FactRow
          icon={<LayoutGrid {...ICON} />}
          tip="Locked pieces only: a copy of this disk shows nothing. The oldest pieces leave first when the cache is full. Downloads are never kept."
          className="col-span-2 sm:col-span-1"
        >
          <span className="v-clip">{c.pieces.toLocaleString('en-GB')} pieces held</span>
        </FactRow>
        <FactRow icon={<Info {...ICON} />} className="col-span-2 !font-normal sm:col-span-1">
          <span className="v-clip">Files over {formatBytes(c.max_file)} are not cached</span>
        </FactRow>
      </CardBody>
      <CardFoot>
        <Button variant="glass" icon={<SlidersHorizontal className="size-5" aria-hidden="true" />} onClick={onChangeSize}>
          Change size
        </Button>
        <Button variant="glass" icon={<Trash2 className="size-5" aria-hidden="true" />} onClick={onClear}>
          Clear cache
        </Button>
      </CardFoot>
    </Card>
  )
}

// ——— This server ———

/** "03:00 today", "03:00 yesterday", "03:00, 9 Dec". */
function backupWhen(ms: number, now: number): string {
  const d = new Date(ms)
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  if (ms >= day.getTime()) return `${time} today`
  if (ms >= day.getTime() - 86_400_000) return `${time} yesterday`
  return `${time}, ${formatDate(ms, now)}`
}

export function ServerCard({ o, now = Date.now() }: { o: AdminOverview; now?: number }) {
  const rows: { key: string; icon: ReactNode; label: string; value: string }[] = [
    { key: 'thumbs', icon: <Image {...ICON} />, label: 'Thumbnails', value: formatBytes(o.vps.thumbs) },
    { key: 'db', icon: <Database {...ICON} />, label: 'Database', value: formatBytes(o.vps.db) },
    { key: 'copy', icon: <History {...ICON} />, label: 'Last database copy', value: o.last_backup ? backupWhen(o.last_backup, now) : 'Not yet' },
    { key: 'free', icon: <HardDrive {...ICON} />, label: 'Free space', value: formatBytes(o.vps.free_disk) },
  ]
  return (
    <Card className="max-lg:h-auto">
      <CardHead icon={<Laptop {...ICON} />} title="This server" />
      <CardBody scroll>
        <dl className="m-0 flex flex-col gap-3">
          {rows.map((r) => (
            <div key={r.key} className="v-fact h-[52px] flex-none">
              <span aria-hidden="true" className="v-chip">
                {r.icon}
              </span>
              <dt className="min-w-0 flex-1 truncate max-sm:whitespace-normal max-sm:leading-tight">{r.label}</dt>
              <dd className="m-0 font-medium whitespace-nowrap tabular-nums">{r.value}</dd>
            </div>
          ))}
        </dl>
      </CardBody>
    </Card>
  )
}

// ——— Top file types ———

export function FileTypesCard({ users }: { users: AdminUser[] }) {
  const exts = topExtensions(users, 10)
  const top = exts[0]?.bytes ?? 0
  const rows: BarRow[] = exts.map((e, i) => ({
    key: e.ext || 'none',
    label: e.ext ? `.${e.ext}` : '(none)',
    pct: top > 0 ? (e.bytes / top) * 100 : 0,
    value: formatBytes(e.bytes),
    tip: `${e.ext ? `.${e.ext}` : 'No extension'}: ${formatBytes(e.bytes)} in ${e.files.toLocaleString('en-GB')} files`,
    highlight: i === 0,
  }))
  return (
    <Card className="max-lg:h-80">
      <CardHead icon={<FileText {...ICON} />} title="Top file types" />
      {rows.length === 0 ? (
        <CardBody className="flex flex-col">
          <Message size="compact" icon={<FileText {...ICON} />} title="Nothing stored yet" />
        </CardBody>
      ) : (
        <CardBody scroll className="pt-2.5">
          <RankedBars rows={rows} label="Top file types" labelWidth={64} valueWidth={80} thick />
        </CardBody>
      )}
    </Card>
  )
}
