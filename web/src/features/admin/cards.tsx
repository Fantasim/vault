import { useState } from 'react'
import { Check, Clock, Copy, Database, Mail, Server, Calendar } from 'lucide-react'
import { Banner, Button, Card, CardBody, CardFoot, CardHead, HoverTip, Message, Ring, ScrollArea, StackBar } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { KIND_ICON } from '@/components/ui/kind-icon'
import { formatBytes } from '@/components/format'
import type { AdminInvite, AdminOverview, AdminUser } from '@/lib/api'
import { Meter } from './charts'
import { boxUse, formatCost, formatMoney, formatShare, inviteState, inviteStatus, isBox, storedParts } from './model'

// ——— Vault space: the ring ———

const RING = 200
/** Where the ring's band sits, in px of the 200 px drawing (the Ring primitive draws r 64 of 90, stroke 14). */
const BAND_OUTER = 85
const BAND_INNER = 57

/** The ring and the Vault limit as a tick across it, with its words beside it. */
function VaultRing({ o, size }: { o: AdminOverview; size: number }) {
  const b = boxUse(o)
  const total = Math.max(1, b.total)
  const angle = b.capMark * 360
  const rad = (angle * Math.PI) / 180
  const scale = size / RING
  const showLimit = o.service_cap > 0 && b.capMark < 0.999
  const labelAt = { x: size / 2 + (BAND_OUTER + 12) * scale * Math.sin(rad), y: size / 2 - (BAND_OUTER + 12) * scale * Math.cos(rad) }
  const onLeft = Math.sin(rad) < 0
  const limit = `Limit ${formatBytes(o.service_cap)}`
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <Ring
        size={size}
        value={b.usedShare * 100}
        parts={[
          { tone: 1, value: (b.files / total) * 100 },
          { tone: 2, value: (b.snapshots / total) * 100 },
        ]}
        label={`Vault space: ${formatBytes(o.box.used)} of ${formatBytes(o.box.total)}. Vault limit ${formatBytes(o.service_cap)}.`}
        amount={`${formatBytes(o.box.used)} of ${formatBytes(o.box.total)}`}
        tipSide="bottom"
        center={<span className="text-[40px]">{`${Math.round(b.usedShare * 100)}%`}</span>}
      />
      {showLimit ? (
        <>
          <svg aria-hidden="true" viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="pointer-events-none absolute inset-0">
            <line
              x1={size / 2}
              y1={size / 2 - BAND_OUTER * scale}
              x2={size / 2}
              y2={size / 2 - BAND_INNER * scale}
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              transform={`rotate(${angle} ${size / 2} ${size / 2})`}
            />
          </svg>
          <HoverTip
            content="The most Vault will accept in total, set on the server. Nobody can fill the disk past it. Thumbnails are not counted."
            side="top"
          >
            <span
              tabIndex={0}
              className="t-small absolute rounded-chip whitespace-nowrap outline-offset-2"
              style={{ top: labelAt.y - 10, ...(onLeft ? { right: size - labelAt.x } : { left: labelAt.x }) }}
            >
              {limit}
            </span>
          </HoverTip>
        </>
      ) : null}
    </div>
  )
}

function Dot() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="6" fill="currentColor" />
    </svg>
  )
}

function legendOf(o: AdminOverview) {
  const b = boxUse(o)
  return [
    { key: 'files', cls: 'kc1', label: 'Files', value: formatBytes(b.files) },
    ...(isBox(o) ? [{ key: 'snap', cls: 'kc2', label: 'Snapshots', value: formatBytes(b.snapshots) }] : []),
    { key: 'free', cls: 'kc3', label: 'Free', value: formatBytes(b.free) },
  ]
}

export function VaultSpaceCard({ o }: { o: AdminOverview }) {
  const legend = legendOf(o)
  return (
    <Card>
      <CardHead icon={<Server size={24} strokeWidth={1.75} aria-hidden="true" />} title="Vault space" />
      <CardBody className="flex flex-col items-center gap-5">
        <VaultRing o={o} size={RING} />
        <div className="v-legend" style={{ gridTemplateColumns: `repeat(${legend.length}, minmax(0, 1fr))` }}>
          {legend.map((l) => (
            <div key={l.key} className={l.cls}>
              <Dot />
              <b>{l.value}</b>
              <span>{l.label}</span>
            </div>
          ))}
        </div>
      </CardBody>
    </Card>
  )
}

/** The phone's compact strip: a smaller ring and one line for each figure. */
export function VaultSpaceStrip({ o }: { o: AdminOverview }) {
  const b = boxUse(o)
  const total = Math.max(1, b.total)
  const legend = legendOf(o).filter((l) => l.key !== 'free')
  return (
    <section className="v-glass h-auto! flex flex-none items-center gap-3.5 rounded-tile px-3.5 py-3.5">
      <Ring
        size={104}
        value={b.usedShare * 100}
        parts={[
          { tone: 1, value: (b.files / total) * 100 },
          { tone: 2, value: (b.snapshots / total) * 100 },
        ]}
        label={`Vault space: ${formatBytes(o.box.used)} of ${formatBytes(o.box.total)}. Vault limit ${formatBytes(o.service_cap)}.`}
        amount={`${formatBytes(o.box.used)} of ${formatBytes(o.box.total)}`}
        center={<span className="text-[24px]">{`${Math.round(b.usedShare * 100)}%`}</span>}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        {legend.map((l) => (
          <div key={l.key} className={cn('flex items-center gap-2', l.cls)}>
            <Dot />
            <span className="t-label v-clip min-w-0 flex-1 text-text">{l.label}</span>
            <span className="t-label flex-none whitespace-nowrap text-text tabular-nums">{l.value}</span>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <span className="t-label min-w-0 flex-1 text-text-muted">Limit</span>
          <span className="t-label">{formatBytes(o.service_cap)}</span>
        </div>
      </div>
    </section>
  )
}

// ——— What is stored ———

export function StoredCard({ users }: { users: AdminUser[] }) {
  const parts = storedParts(users)
  const total = parts.reduce((n, p) => n + p.bytes, 0)
  return (
    <Card>
      <CardHead icon={<Database size={24} strokeWidth={1.75} aria-hidden="true" />} title="What is stored" />
      {parts.length === 0 ? (
        <CardBody className="flex flex-col">
          <Message size="compact" icon={<Database size={24} strokeWidth={1.75} />} title="Nothing stored yet" />
        </CardBody>
      ) : (
        <>
          <StackBar
            className="!h-5 flex-none"
            label="What is stored"
            parts={parts.map((p) => ({ value: p.bytes, tone: p.tone, label: p.label }))}
          />
          <CardBody scroll>
            <ul aria-label="What is stored" className="m-0 flex list-none flex-col p-0">
              {parts.map((p) => {
                const Icon = KIND_ICON[p.kind]
                const tip = `${p.label}: ${formatBytes(p.bytes)}, ${formatShare(p.share)} of ${formatBytes(total)}, ${p.files.toLocaleString('en-GB')} files`
                return (
                  <li key={p.label} className="contents">
                    <HoverTip content={tip}>
                      <div tabIndex={0} role="group" aria-label={tip} className="flex h-[38px] items-center gap-3 rounded-chip outline-offset-2">
                        <span aria-hidden="true" className={cn('flex', `kc${p.tone}`)}>
                          <Icon size={22} strokeWidth={1.75} />
                        </span>
                        <span className="t-label v-clip flex-1">{p.label}</span>
                        <span className="t-label tabular-nums">{formatBytes(p.bytes)}</span>
                        <span className="t-label w-[52px] text-right text-text-muted tabular-nums">{formatShare(p.share)}</span>
                      </div>
                    </HoverTip>
                  </li>
                )
              })}
            </ul>
          </CardBody>
        </>
      )}
    </Card>
  )
}

// ——— Cost ———

/** The price of the month and what each member's files make of it, biggest first. Without a price there is nothing to share. */
export function CostCard({ users, o }: { users: AdminUser[]; o: AdminOverview }) {
  const cur = o.box.currency
  const price = o.box.price_month
  const ranked = [...users].sort((a, b) => b.cost_month - a.cost_month)
  const free = price === 0
  return (
    <Card>
      <CardHead icon={<Calendar size={24} strokeWidth={1.75} aria-hidden="true" />} title="Cost" />
      <CardBody className="flex flex-col gap-3">
        <HoverTip
          content={
            free
              ? 'Files are on this server’s own disk, which is already paid for. When they move to a Storage Box, its price shows here and is split between members by what each stores.'
              : 'Each member’s share of the stored files times the box price, excluding VAT. It is an estimate: the box costs the same whether it is empty or full.'
          }
        >
          <div tabIndex={0} className="v-stat flex-none rounded-chip outline-offset-2">
            <b>{formatMoney(price, cur)}</b>
            <span>{free ? 'no extra cost' : 'a month'}</span>
          </div>
        </HoverTip>
        {free ? null : (
          <ScrollArea className="min-h-0 flex-1 pt-2.5">
            <ul aria-label="Cost per member" className="m-0 flex list-none flex-col p-0">
              {ranked.map((u) => {
                const tip = `${u.username}: ${formatCost(u.cost_month, cur)} a month, ${formatBytes(u.used)} stored`
                return (
                  <li key={u.id} className="contents">
                    <HoverTip content={tip}>
                      <div
                        tabIndex={0}
                        role="group"
                        aria-label={tip}
                        className="grid h-8 flex-none grid-cols-[64px_minmax(0,1fr)_64px] items-center gap-3 rounded-chip outline-offset-2"
                      >
                        <span className="t-label v-clip">{u.username}</span>
                        <Meter pct={(u.cost_month / Math.max(0.01, price)) * 100} />
                        <span className="t-label text-right tabular-nums">{formatCost(u.cost_month, cur)}</span>
                      </div>
                    </HoverTip>
                  </li>
                )
              })}
            </ul>
          </ScrollArea>
        )}
      </CardBody>
    </Card>
  )
}

// ——— Invites ———

export function InvitesCard({
  invites,
  onCopy,
  onCancel,
  now = Date.now(),
}: {
  invites: AdminInvite[]
  onCopy: (code: string) => void
  onCancel: (invite: AdminInvite) => void
  now?: number
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const chosen = invites.find((i) => i.code === picked) ?? invites.find((i) => inviteState(i, now) === 'waiting') ?? null
  const canAct = chosen !== null && inviteState(chosen, now) === 'waiting'
  return (
    <Card>
      <CardHead icon={<Mail size={24} strokeWidth={1.75} aria-hidden="true" />} title="Invites" />
      {invites.length === 0 ? (
        <CardBody className="flex flex-col">
          <Message size="compact" icon={<Mail size={24} strokeWidth={1.75} />} title="No invites waiting" />
        </CardBody>
      ) : (
        <>
          <CardBody scroll>
            <ul aria-label="Invites" className="m-0 flex list-none flex-col p-0">
              {invites.map((inv) => {
                const st = inviteState(inv, now)
                const Icon = st === 'used' ? Check : Clock
                return (
                  <li key={inv.code}>
                    <button
                      type="button"
                      aria-pressed={chosen?.code === inv.code}
                      onClick={() => setPicked(inv.code)}
                      className={cn(
                        'v-row h-14 w-full cursor-pointer grid-cols-[44px_minmax(0,1fr)] border-0 bg-transparent text-left outline-offset-2 aria-pressed:bg-glass-active sm:grid-cols-[44px_minmax(0,1fr)_auto]',
                        st !== 'waiting' && 'opacity-70',
                      )}
                    >
                      <span aria-hidden="true" className={cn('v-chip', st === 'waiting' && 'v-chip--gold')}>
                        <Icon size={24} strokeWidth={1.75} />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="v-row-name">{inv.note || (inv.quota == null ? 'First account' : 'No name')}</span>
                        <span className="t-small v-clip text-text-muted">{inviteStatus(inv, now)}</span>
                      </span>
                      <span className="v-row-meta max-sm:hidden">{inv.quota == null ? 'No limit' : formatBytes(inv.quota)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </CardBody>
          <CardFoot>
            <Button variant="glass" className="flex-1" disabled={!canAct} icon={<Copy className="size-5" aria-hidden="true" />} onClick={() => chosen && onCopy(chosen.code)}>
              Copy link
            </Button>
            <Button variant="quiet" disabled={!canAct} onClick={() => chosen && onCancel(chosen)}>
              Cancel invite
            </Button>
          </CardFoot>
        </>
      )}
    </Card>
  )
}

// ——— Vault is full ———

export function FullBanner({ o, onDetails }: { o: AdminOverview; onDetails: () => void }) {
  return (
    <Banner
      tone="danger"
      action={
        <Button size="sm" variant="glass" onClick={onDetails}>
          What to do
        </Button>
      }
    >
      <strong>Vault reached its {formatBytes(o.service_cap)} limit. Nobody can add files.</strong>
    </Banner>
  )
}
