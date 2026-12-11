import { Copy, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Banner, Button, FileTile, Help, IconButton, InviteChip, Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, formatDate } from '@/components/format'
import type { Kind } from '@/components/ui/kinds'
import type { AdminCache, AdminInvite, AdminOverview, AdminUser } from '@/lib/api'
import { MiniMeter, RankedBars, StackedGauge, type BarRow } from './charts'
import {
  boxLabel,
  boxUse,
  formatMoney,
  formatShare,
  hitRate,
  inviteState,
  isBox,
  kindShares,
  memberBars,
  topExtensions,
} from './model'

/** A card: a title with its (i), at most one muted line, then the picture. Long explanations live in `help`. */
export function Card({
  title,
  help,
  helpLabel,
  line,
  aside,
  children,
  className,
}: {
  title: string
  help?: ReactNode
  helpLabel?: string
  line?: ReactNode
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('flex min-w-0 flex-col gap-4 rounded-panel border border-border bg-surface p-5 md:p-6', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="flex items-center gap-1 text-xl font-bold">
            {title}
            {help ? <Help label={helpLabel ?? `About ${title.toLowerCase()}`}>{help}</Help> : null}
          </h2>
          {line ? <p className="text-small text-muted">{line}</p> : null}
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

// ——— tiles ———

function Tile({
  label,
  value,
  sub,
  tone,
  help,
}: {
  label: string
  value: string
  sub: ReactNode
  tone?: 'danger'
  help?: { label: string; body: ReactNode }
}) {
  return (
    <div className={cn('flex flex-col gap-1 rounded-panel border bg-surface p-5', tone === 'danger' ? 'border-danger-line' : 'border-border')}>
      <span className="flex items-center justify-between gap-1 text-small text-muted">
        {label}
        {help ? <Help label={help.label}>{help.body}</Help> : null}
      </span>
      <span className={cn('text-[1.75rem] leading-tight font-bold tabular-nums', tone === 'danger' && 'text-danger')}>{value}</span>
      <span className={cn('text-caption', tone === 'danger' ? 'text-danger-text' : 'text-text-2')}>{sub}</span>
    </div>
  )
}

export function Tiles({ o }: { o: AdminOverview }) {
  const b = boxUse(o)
  const cap = o.service_cap
  const free = o.box.price_month === 0
  return (
    <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
      <Tile
        label="Members"
        value={String(o.members)}
        sub={o.paused > 0 ? `${o.paused} paused` : 'all active'}
        help={{
          label: 'About members',
          body: <p>Accounts that can sign in. A paused member can still open, download and tidy files but cannot add new ones.</p>,
        }}
      />
      <Tile
        label="Files stored"
        value={formatBytes(o.stored)}
        tone={b.full ? 'danger' : undefined}
        sub={b.full ? `Full: 100 % of ${formatBytes(cap)}` : `of ${formatBytes(cap)} (${Math.round((o.stored / Math.max(1, cap)) * 100)} %)`}
        help={{
          label: 'About the Vault limit',
          body: (
            <p>
              Everyone&apos;s files together, counted as stored (locked, with a small overhead). The Vault limit is the most Vault will accept in total:{' '}
              {formatBytes(cap)}. It is set on the server, so nobody, even a stolen admin session, can fill the disk. Thumbnails are not counted.
            </p>
          ),
        }}
      />
      <Tile
        label="Monthly cost"
        value={formatMoney(o.box.price_month, o.box.currency)}
        sub={free ? 'no extra cost' : `${boxLabel(o)}, excl. VAT`}
        help={{
          label: 'About the cost',
          body: (
            <p>
              {free
                ? 'Files are on this server’s own disk, which is already paid for. When they move to a Storage Box, the box price shows here and is split between members by what each stores.'
                : `The price of ${boxLabel(o)}, excluding VAT. It does not change until the box is full. Each member’s share is their part of the stored files times this price.`}
            </p>
          ),
        }}
      />
      <Tile
        label={isBox(o) ? 'Box used' : 'Disk used'}
        value={`${Math.round(b.usedShare * 100)} %`}
        sub={`${formatBytes(o.box.used)} of ${formatBytes(o.box.total)}`}
        help={{
          label: 'About storage used',
          body: <p>{isBox(o) ? 'Files plus snapshots, out of the whole box.' : 'Files out of the part of this server’s disk given to Vault.'}</p>,
        }}
      />
    </div>
  )
}

// ——— where files are kept ———

export function StorageCard({ o }: { o: AdminOverview }) {
  const b = boxUse(o)
  const box = isBox(o)
  const segments = [
    { key: 'files', label: 'Files', value: b.files, fill: 'bg-mint', valueLabel: formatBytes(b.files) },
    ...(box ? [{ key: 'snap', label: 'Snapshots', value: b.snapshots, fill: 'bg-mint-line', valueLabel: formatBytes(b.snapshots) }] : []),
    { key: 'free', label: 'Free', value: b.free, fill: 'bg-track', valueLabel: formatBytes(b.free) },
  ]
  const backup = o.last_backup
    ? `The database is copied ${box ? 'to the box' : 'here'} every night, last at ${new Date(o.last_backup).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`
    : 'No database copy has run yet.'
  return (
    <Card
      title="Storage"
      line={`${boxLabel(o)} · ${formatBytes(b.total)}${o.box.price_month > 0 ? ` · ${formatMoney(o.box.price_month, o.box.currency)}/month` : ''}`}
      help={
        <>
          {box && o.snapshots_note ? <p>{o.snapshots_note}</p> : null}
          {!box ? <p>Files are on this server&apos;s own disk. There is no copy elsewhere until they move to a Storage Box, so treat it as a trial.</p> : null}
          <p>
            On this server: thumbnails {formatBytes(o.vps.thumbs)} · database {formatBytes(o.vps.db)} · {formatBytes(o.vps.free_disk)} disk free. {backup}
          </p>
          <p>{box ? 'When the box gets full: move to the next box size; files stay in place.' : 'To move to a Storage Box later, copy the files folder over and change one setting; nobody re-uploads anything.'}</p>
        </>
      }
      helpLabel="About storage"
    >
      <StackedGauge
        segments={segments}
        total={b.total}
        marker={{ at: o.service_cap, text: `Vault limit ${formatBytes(o.service_cap)}` }}
        label={`${boxLabel(o)} of ${formatBytes(b.total)}: files ${formatBytes(b.files)}${box ? `, snapshots ${formatBytes(b.snapshots)}` : ''}, free ${formatBytes(b.free)}. Vault limit ${formatBytes(o.service_cap)}.`}
      />
      <dl className="grid grid-cols-3 gap-3 pt-1">
        <Stat label="Thumbnails" value={formatBytes(o.vps.thumbs)} />
        <Stat label="Database" value={formatBytes(o.vps.db)} />
        <Stat label="Server disk free" value={formatBytes(o.vps.free_disk)} />
      </dl>
    </Card>
  )
}

// ——— cache ———

export function CacheCard({ c, onChangeSize, onClear }: { c: AdminCache; onChangeSize: () => void; onClear: () => void }) {
  const rate = hitRate(c)
  const pct = Math.round((c.used / Math.max(1, c.limit)) * 100)
  return (
    <Card
      title="Cache"
      line="Speeds up opening files"
      help={
        <>
          <p>Locked pieces only: a copy of this disk shows nothing.</p>
          <p>Opened files stay here in locked form so opening them again is fast. Downloads are never kept. The oldest pieces leave first when the cache is full.</p>
          <p>Files over {formatBytes(c.max_file)} are streamed, not cached.</p>
        </>
      }
      helpLabel="About the cache"
    >
      <MiniMeter
        used={c.used}
        total={c.limit}
        label="Cache used"
        left={
          <>
            <strong className="tabular-nums">{formatBytes(c.used)}</strong> <span className="text-text-2">used · {pct} %</span>
          </>
        }
        right={<>of {formatBytes(c.limit)}</>}
      />
      <dl className="grid grid-cols-3 gap-3">
        <Stat label="Found in cache" value={rate === null ? '–' : `${Math.round(rate * 100)} %`} />
        <Stat label="Pieces held" value={c.pieces.toLocaleString('en-GB')} />
        <Stat label="Disk free" value={formatBytes(c.free_disk)} />
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" size="sm" onClick={onChangeSize}>
          Change size
        </Button>
        <Button variant="danger" size="sm" onClick={onClear}>
          Clear cache
        </Button>
      </div>
    </Card>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="m-0 truncate text-lg font-bold tabular-nums">{value}</dd>
    </div>
  )
}

// ——— charts of what is stored ———

/**
 * Storage by member: ranked by what they store. Each bar shows how full the member's OWN space is (a lighter track is
 * the whole space), so a member close to their limit stands out whatever the size of the limit. The admin has no
 * limit: the bar shows their share of everything stored.
 */
export function MemberStorageCard({ users }: { users: AdminUser[] }) {
  const bars = memberBars(users)
  const rows: BarRow[] = bars.map((b) => {
    const f = b.fillOfQuota
    return {
      key: String(b.id),
      label: b.name,
      value: formatBytes(b.used),
      size: f === null ? b.share : Math.min(1, f),
      track: f === null ? undefined : 1,
      tone: f !== null && f >= 1 ? 'danger' : f !== null && f >= 0.9 ? 'amber' : 'mint',
      note: b.quota === null ? `No limit · ${formatShare(b.share)} of all files` : `${formatShare(f ?? 0)} of ${formatBytes(b.quota)}`,
      tip:
        b.quota === null
          ? `${b.name}: ${formatBytes(b.used)}, ${formatShare(b.share)} of everything stored. No limit.`
          : `${b.name}: ${formatBytes(b.used)} of ${formatBytes(b.quota)} (${Math.round((f ?? 0) * 100)} %), ${formatShare(b.share)} of everything stored.`,
    }
  })
  return (
    <Card
      title="Storage by member"
      line="How full each member's own space is"
      help={<p>The coloured bar is how much of their own space a member has used; the lighter bar is the space they were given. Amber from 90 %, red when full. The admin has no limit, so that bar shows their share of everything stored. Members are ranked by what they store.</p>}
      helpLabel="About storage by member"
    >
      {rows.length === 0 ? <p className="text-text-2">No members yet.</p> : <RankedBars rows={rows} scale={1} label="Storage by member" />}
    </Card>
  )
}

/** The short label drawn on each kind's small tile (long words such as "VIDEO" do not fit a 36 px tile). */
const KIND_TILE_EXT: Record<Kind, string> = {
  photo: 'jpg',
  video: 'mp4',
  music: 'mp3',
  pdf: 'pdf',
  text: 'txt',
  data: 'csv',
  code: 'go',
  archive: 'zip',
  other: 'file',
}

export function KindsCard({ users }: { users: AdminUser[] }) {
  const shares = kindShares(users)
  const total = shares.reduce((n, s) => n + s.bytes, 0)
  const top = shares[0]?.bytes ?? 0
  const rows: BarRow[] = shares.map((s) => ({
    key: s.kind,
    label: s.label,
    lead: <FileTile kind={s.kind} ext={KIND_TILE_EXT[s.kind]} size="sm" />,
    value: formatBytes(s.bytes),
    size: s.bytes,
    tip: `${s.label}: ${formatBytes(s.bytes)}, ${formatShare(s.share)} of ${formatBytes(total)}, ${s.files.toLocaleString('en-GB')} files`,
  }))
  return (
    <Card
      title="By kind of file"
      line="What uses the space, all members"
      help={<p>File names stay locked: Vault only knows each file&apos;s size and its extension. Thumbnails are not counted.</p>}
      helpLabel="About file kinds"
    >
      {rows.length === 0 ? <p className="text-text-2">Nothing stored yet.</p> : <RankedBars rows={rows} scale={top} label="Space by kind of file" />}
    </Card>
  )
}

export function ExtensionsCard({ users }: { users: AdminUser[] }) {
  const exts = topExtensions(users, 8)
  const top = exts[0]?.bytes ?? 0
  const rows: BarRow[] = exts.map((e) => ({
    key: e.ext || 'none',
    label: <span className="font-mono">{e.ext ? `.${e.ext}` : 'no extension'}</span>,
    value: formatBytes(e.bytes),
    size: e.bytes,
    tip: `${e.ext ? `.${e.ext}` : 'No extension'}: ${formatBytes(e.bytes)} in ${e.files.toLocaleString('en-GB')} files`,
  }))
  return (
    <Card title="Top file types" line="The extensions that use the most space">
      {rows.length === 0 ? <p className="text-text-2">Nothing stored yet.</p> : <RankedBars rows={rows} scale={top} label="Top extensions" />}
    </Card>
  )
}

/** Cost per member, ranked. Only when there is a price to share. */
export function CostCard({ users, o }: { users: AdminUser[]; o: AdminOverview }) {
  const ranked = [...users].sort((a, b) => b.cost_month - a.cost_month)
  const top = ranked[0]?.cost_month ?? 0
  const rows: BarRow[] = ranked.map((u) => ({
    key: String(u.id),
    label: u.username,
    value: formatMoney(u.cost_month, o.box.currency),
    size: u.cost_month,
    tip: `${u.username}: ${formatMoney(u.cost_month, o.box.currency)} a month, ${formatBytes(u.used)} stored`,
  }))
  return (
    <Card
      title="Cost per member"
      line={`Share of ${formatMoney(o.box.price_month, o.box.currency)} a month`}
      help={<p>Each member&apos;s share of stored files times the box price, excluding VAT. It is an estimate: the box costs the same whether it is empty or full.</p>}
      helpLabel="About cost per member"
    >
      <RankedBars rows={rows} scale={top} label="Cost per member" />
    </Card>
  )
}

// ——— invites ———

export function InvitesCard({
  invites,
  onCopy,
  onCancel,
  busyCode,
  now = Date.now(),
}: {
  invites: AdminInvite[]
  onCopy: (code: string) => void
  onCancel: (code: string) => void
  busyCode?: string | null
  now?: number
}) {
  return (
    <Card
      title="Invites"
      line="Each works once, for 7 days"
      help={<p>Send the link privately: anyone who has it can join once, until it expires. Cancel a waiting invite if it went to the wrong person.</p>}
      helpLabel="About invites"
    >
      {invites.length === 0 ? (
        <p className="text-text-2">No invites yet. Use Invite someone to make one.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {invites.map((inv) => {
            const st = inviteState(inv, now)
            return (
              <li key={inv.code} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <strong className="truncate">{inv.note || (inv.quota == null ? 'First account' : 'No name')}</strong>
                    <InviteChip state={st} />
                  </span>
                  <span className="text-caption text-muted">
                    {inv.quota == null ? 'No limit' : formatBytes(inv.quota)} ·{' '}
                    {st === 'waiting' ? `expires ${formatDate(inv.expires_at)}` : st === 'used' ? `used ${inv.used_at ? formatDate(inv.used_at) : ''}` : `expired ${formatDate(inv.expires_at)}`}
                  </span>
                </div>
                {st === 'waiting' ? (
                  <div className="flex shrink-0 gap-0.5">
                    <Tip label="Copy link" side="top">
                      <IconButton aria-label="Copy link" onClick={() => onCopy(inv.code)}>
                        <Copy className="size-5" aria-hidden="true" />
                      </IconButton>
                    </Tip>
                    <Tip label="Cancel invite" side="top">
                      <IconButton aria-label="Cancel invite" disabled={busyCode === inv.code} onClick={() => onCancel(inv.code)}>
                        <X className="size-5" aria-hidden="true" />
                      </IconButton>
                    </Tip>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

export function FullBanner({ o }: { o: AdminOverview }) {
  return (
    <Banner tone="error">
      <span className="inline-flex items-center gap-1">
        <strong>Vault reached its {formatBytes(o.service_cap)} limit. Nobody can add files.</strong>
        <Help label="What to do when Vault is full">
          <p>Free space, or move to a bigger box, then raise the Vault limit in the server&apos;s settings file.</p>
          <p>Members see &quot;Vault is full, so nobody can add files right now. Ask Louis to make room.&quot; when they try to add. Opening and downloading keep working.</p>
        </Help>
      </span>
    </Banner>
  )
}
