import { useState, type ReactNode } from 'react'
import { ArrowUp, Ellipsis, Pause, Play, TriangleAlert, Users, Plus } from 'lucide-react'
import { Avatar, Button, Card, CardBody, CardHead, HoverTip, IconButton, Menu, Sheet, type MenuEntry } from '@/components/ui'
import { formatBytes } from '@/components/format'
import type { AdminOverview, AdminUser } from '@/lib/api'
import { Empty, Meter } from './charts'
import { formatCost, lastSeen, ofAmount, spaceState } from './model'

export type MemberAction = 'raise' | 'pause' | 'resume'

/** What a member's row says beside the name: nothing, or one small icon that explains itself. */
function flag(u: AdminUser): { kind: 'paused' | 'near' | 'full'; label: string; icon: ReactNode } | null {
  if (u.disabled) return { kind: 'paused', label: 'Paused: can open, not add', icon: <Pause size={24} strokeWidth={1.75} aria-hidden="true" /> }
  const s = spaceState(u)
  if (s?.tone === 'danger') return { kind: 'full', label: 'Full', icon: <TriangleAlert size={24} strokeWidth={1.75} aria-hidden="true" /> }
  if (s?.tone === 'warn') return { kind: 'near', label: 'Almost full', icon: <TriangleAlert size={24} strokeWidth={1.75} aria-hidden="true" /> }
  return null
}

/** On a phone a tap opens the member's sheet, which says it in words: the icon is not a stop of its own. */
function Flag({ u, plain }: { u: AdminUser; plain?: boolean }) {
  const f = flag(u)
  if (!f) return null
  const icon = (
    <span tabIndex={plain ? undefined : 0} role="img" aria-label={f.label} className={f.kind === 'paused' ? 'flex text-text-muted' : 'flex text-warn'}>
      {f.icon}
    </span>
  )
  return plain ? icon : <HoverTip content={f.label}>{icon}</HoverTip>
}

/** What the amount at the end of a row means in full: the row shows only the space, the rest is here. */
function detail(u: AdminUser, showCost: boolean, currency: string, now: number): string {
  const space = u.quota === null ? `${formatBytes(u.used)}, no limit` : `${formatBytes(u.used)} of ${formatBytes(u.quota)}`
  return [
    `${u.username}: ${space}`,
    `${u.files.toLocaleString('en-GB')} files`,
    `last seen ${lastSeen(u.last_seen, now).toLowerCase()}`,
    showCost ? `${formatCost(u.cost_month, currency)} a month` : null,
  ]
    .filter(Boolean)
    .join(', ')
}

/** The amount at the end of a row. On a computer `tip` carries the rest of the member's figures; a phone has none. */
function Amount({ u, tip }: { u: AdminUser; tip?: string }) {
  const amount = u.quota === null ? null : ofAmount(formatBytes(u.used), formatBytes(u.quota))
  const text = amount ? (
    <>
      {amount.lead} <span className="text-text-muted">{amount.rest}</span>
    </>
  ) : (
    <>
      {formatBytes(u.used)} <span className="text-text-muted">{tip === undefined ? '' : 'no limit'}</span>
    </>
  )
  if (tip === undefined) return <span className="t-small block text-right tabular-nums">{text}</span>
  return (
    <HoverTip content={tip}>
      <span tabIndex={0} aria-label={tip} className="t-label rounded-chip text-right tabular-nums outline-offset-2">
        {text}
      </span>
    </HoverTip>
  )
}

function MemberBar({ u }: { u: AdminUser }) {
  const s = spaceState(u)
  if (!s) return <span role="img" aria-label="No limit" className="v-dash" />
  return <Meter pct={s.pct} tone={s.tone} />
}

function actionsFor(u: AdminUser, onAction: (a: MemberAction, u: AdminUser) => void): MenuEntry[] {
  return [
    { label: 'Raise space', icon: <ArrowUp size={24} strokeWidth={1.75} />, onSelect: () => onAction('raise', u) },
    u.disabled
      ? { label: 'Resume account', icon: <Play size={24} strokeWidth={1.75} />, onSelect: () => onAction('resume', u) }
      : { label: 'Pause account', icon: <Pause size={24} strokeWidth={1.75} />, onSelect: () => onAction('pause', u) },
  ]
}

function Row({ u, showCost, currency, now, onAction }: { u: AdminUser; showCost: boolean; currency: string; now: number; onAction: (a: MemberAction, u: AdminUser) => void }) {
  return (
    <li className="grid h-14 flex-none grid-cols-[44px_140px_minmax(0,1fr)_156px_28px_48px] items-center gap-4">
      <Avatar name={u.username} dim={u.disabled} className="cursor-default" />
      <span className="t-label v-clip">{u.username}</span>
      <div className="flex min-w-0 items-center">
        <MemberBar u={u} />
      </div>
      <Amount u={u} tip={detail(u, showCost, currency, now)} />
      <span className="flex">
        <Flag u={u} />
      </span>
      {u.admin ? (
        <span />
      ) : (
        <Menu
          label={`Actions for ${u.username}`}
          trigger={
            <IconButton aria-label={`More for ${u.username}`} tip="More" size="phone" variant="quiet">
              <Ellipsis size={24} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
          }
          items={actionsFor(u, onAction)}
        />
      )}
    </li>
  )
}

/** The phone's row: the whole row is the button that opens the member's sheet. */
function PhoneRow({ u, showCost, currency, now, onOpen }: { u: AdminUser; showCost: boolean; currency: string; now: number; onOpen: (u: AdminUser) => void }) {
  const inner = (
    <>
      <Avatar name={u.username} dim={u.disabled} />
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="flex items-center gap-2">
          <span className="t-label v-clip">{u.username}</span>
          {u.admin ? <span className="t-small whitespace-nowrap text-text-muted">no limit</span> : null}
          <Flag u={u} plain />
        </span>
        <MemberBar u={u} />
      </span>
      <span className="w-[104px] flex-none">
        <Amount u={u} />
      </span>
    </>
  )
  return (
    <li>
      {u.admin ? (
        <div className="flex h-[60px] items-center gap-3">{inner}</div>
      ) : (
        <button type="button" onClick={() => onOpen(u)} className="flex h-[60px] w-full cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left text-text">
          {inner}
        </button>
      )}
    </li>
  )
}

function MemberSheet({ u, onAction, onClose }: { u: AdminUser; onAction: (a: MemberAction, u: AdminUser) => void; onClose: () => void }) {
  const s = spaceState(u)
  const f = flag(u)
  const quota = u.quota === null ? null : formatBytes(u.quota)
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={u.username}
      actions={
        <>
          <Button
            variant="glass"
            size="lg"
            block
            icon={u.disabled ? <Play className="size-5" aria-hidden="true" /> : <Pause className="size-5" aria-hidden="true" />}
            onClick={() => onAction(u.disabled ? 'resume' : 'pause', u)}
          >
            {u.disabled ? 'Resume account' : 'Pause account'}
          </Button>
          <Button size="lg" block icon={<ArrowUp className="size-5" aria-hidden="true" />} onClick={() => onAction('raise', u)}>
            Raise space
          </Button>
        </>
      }
    >
      <p className={f ? (f.kind === 'paused' ? 't-small' : 't-small !text-warn') : 't-small'}>{f ? f.label : 'Active'}</p>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <span className="t-numeral !text-[34px]">{formatBytes(u.used)}</span>
          {quota ? <span className="t-label text-text-muted">of {quota}</span> : null}
        </div>
        {s ? <Meter pct={s.pct} tone={s.tone} className="h-3 rounded-xl" /> : null}
      </div>
    </Sheet>
  )
}

/**
 * The members, one row each: the initial, the name, a bar of how full their own space is, the amount and, when there
 * is something to say, one icon (almost full, paused) and the "…" menu with Raise space and Pause account. The
 * admin has no limit: a dashed line instead of a bar, and no menu. On a computer the list scrolls inside its card; on a
 * phone it flows with the page and a tap opens the member's sheet.
 */
export function Members({
  users,
  overview,
  phone,
  onAction,
  onInvite,
  now = Date.now(),
}: {
  users: AdminUser[]
  overview: AdminOverview
  phone: boolean
  onAction: (a: MemberAction, u: AdminUser) => void
  onInvite: () => void
  now?: number
}) {
  const [open, setOpen] = useState<AdminUser | null>(null)
  const alone = users.every((u) => u.admin)
  const showCost = overview.box.price_month > 0
  const currency = overview.box.currency
  const fresh = open ? (users.find((u) => u.id === open.id) ?? open) : null
  const count = `${overview.members} ${overview.members === 1 ? 'member' : 'members'}${overview.paused > 0 ? ` · ${overview.paused} paused` : ''}`
  const rows = users.map((u) => (phone ? <PhoneRow key={u.id} u={u} showCost={showCost} currency={currency} now={now} onOpen={setOpen} /> : <Row key={u.id} u={u} showCost={showCost} currency={currency} now={now} onAction={onAction} />))

  return (
    <Card className="md:col-span-2 max-md:h-auto! max-md:flex-none">
      <CardHead icon={<Users size={24} strokeWidth={1.75} aria-hidden="true" />} title="Members" aside={count} />
      <CardBody scroll={!phone}>
        <ul aria-label="Members" className="m-0 flex list-none flex-col p-0">
          {rows}
        </ul>
        {alone ? (
          <Empty
            className="h-[200px]"
            icon={<Users size={24} strokeWidth={1.75} />}
            title="Only you so far"
            action={
              <Button aria-label="Invite someone" icon={<Plus className="size-5" aria-hidden="true" />} onClick={onInvite}>
                Invite
              </Button>
            }
          />
        ) : null}
      </CardBody>
      {fresh ? (
        <MemberSheet
          u={fresh}
          onClose={() => setOpen(null)}
          onAction={(a, u) => {
            setOpen(null)
            onAction(a, u)
          }}
        />
      ) : null}
    </Card>
  )
}
