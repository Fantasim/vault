import { ArrowUpFromLine, Pause, Play } from 'lucide-react'
import { Avatar, Button, Chip, IconButton, MemberChip, SpaceMeter, Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, percent } from '@/components/format'
import type { AdminOverview, AdminUser } from '@/lib/api'
import { Card } from './cards'
import { formatMoney, lastSeen } from './model'

export type MemberAction = 'raise' | 'pause' | 'resume'

function status(u: AdminUser, you: boolean) {
  const near = u.quota !== null && u.quota > 0 && u.used / u.quota >= 0.9
  if (u.admin) return { chip: <Chip tone="mint">Admin</Chip>, note: you ? 'Counts toward the Vault limit' : null }
  if (u.disabled) return { chip: <MemberChip paused />, note: 'Paused: can open, not add' }
  if (near) return { chip: <Chip tone="amber">Almost full</Chip>, note: null }
  return { chip: <MemberChip paused={false} />, note: null }
}

function SpaceCell({ u }: { u: AdminUser }) {
  if (u.quota === null)
    return (
      <div className="flex flex-col gap-1">
        <span className="text-[0.9375rem] tabular-nums">{formatBytes(u.used)}</span>
        <span className="text-small text-muted">No limit</span>
      </div>
    )
  const pct = percent(u.used, u.quota)
  return (
    <div className="flex min-w-40 flex-col gap-1.5">
      <span className="text-[0.9375rem] tabular-nums">
        {formatBytes(u.used)} of {formatBytes(u.quota)}
        {pct >= 90 ? <span className={cn('ml-1.5', pct >= 100 ? 'text-danger' : 'text-amber')}>· {pct} %</span> : null}
      </span>
      <SpaceMeter used={u.used} total={u.quota} label={`${u.username}'s space`} />
    </div>
  )
}

function Actions({ u, onAction }: { u: AdminUser; onAction: (a: MemberAction, u: AdminUser) => void }) {
  if (u.admin) return null
  return (
    <div className="flex gap-0.5">
      <Tip label="Raise space" side="top">
        <IconButton aria-label={`Raise space for ${u.username}`} tip="Raise space" onClick={() => onAction('raise', u)}>
          <ArrowUpFromLine className="size-5" aria-hidden="true" />
        </IconButton>
      </Tip>
      {u.disabled ? (
        <Tip label="Resume account" side="top">
          <IconButton aria-label={`Resume ${u.username}'s account`} tip="Resume account" onClick={() => onAction('resume', u)}>
            <Play className="size-5" aria-hidden="true" />
          </IconButton>
        </Tip>
      ) : (
        <Tip label="Pause account" side="top">
          <IconButton aria-label={`Pause ${u.username}'s account`} tip="Pause account" onClick={() => onAction('pause', u)}>
            <Pause className="size-5" aria-hidden="true" />
          </IconButton>
        </Tip>
      )}
    </div>
  )
}

export function Members({
  users,
  overview,
  meId,
  onAction,
  onInvite,
  now = Date.now(),
}: {
  users: AdminUser[]
  overview: AdminOverview
  meId: number
  onAction: (a: MemberAction, u: AdminUser) => void
  onInvite: () => void
  now?: number
}) {
  const others = users.filter((u) => !u.admin)
  const cur = overview.box.currency
  const totalFiles = users.reduce((n, u) => n + u.files, 0)
  const totalUsed = users.reduce((n, u) => n + u.used, 0)
  const totalCost = users.reduce((n, u) => n + u.cost_month, 0)
  const showCost = overview.box.price_month > 0

  return (
    <Card
      title="Members"
      help={
        <>
          <p>Space can only go up: raise it with the arrow, never lower it.</p>
          {showCost ? <p>Cost = each member&apos;s share of stored files × the box price.</p> : null}
          <p>Pause stops a member adding files; they can still open, download and tidy their files.</p>
        </>
      }
      helpLabel="About members"
    >
      {others.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-control border border-dashed border-border-strong p-5">
          <strong className="text-lg">Only you so far</strong>
          <p className="text-text-2">
            Create an invite link for each person, with the space they get. They choose their own name and password.
          </p>
          <Button onClick={onInvite}>Invite someone</Button>
        </div>
      ) : null}

      {/* Computer: a table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-[0.9375rem]">
          <thead>
            <tr className="text-left text-small text-muted">
              <th scope="col" className="py-2 pr-4 font-semibold">Name</th>
              <th scope="col" className="py-2 pr-4 font-semibold">Space used</th>
              <th scope="col" className="py-2 pr-4 text-right font-semibold">Files</th>
              <th scope="col" className="py-2 pr-4 font-semibold">Last seen</th>
              {showCost ? <th scope="col" className="py-2 pr-4 text-right font-semibold">Cost / month</th> : null}
              <th scope="col" className="py-2 font-semibold"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {users.map((u) => {
              const you = u.id === meId
              const st = status(u, you)
              return (
                <tr key={u.id} className="border-t border-border align-middle">
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.username} dim={u.disabled} />
                      <div className="flex min-w-0 flex-col">
                        <strong className="truncate">
                          {u.username}
                          {you ? ' (you)' : ''}
                        </strong>
                        <span className="flex flex-wrap items-center gap-1.5 text-caption text-muted">
                          {st.chip}
                          {st.note}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 pr-4"><SpaceCell u={u} /></td>
                  <td className="py-3 pr-4 text-right">{u.files.toLocaleString('en-GB')}</td>
                  <td className="py-3 pr-4 whitespace-nowrap">{lastSeen(u.last_seen, now)}</td>
                  {showCost ? <td className="py-3 pr-4 text-right">{formatMoney(u.cost_month, cur)}</td> : null}
                  <td className="py-3"><Actions u={u} onAction={onAction} /></td>
                </tr>
              )
            })}
            <tr className="border-t border-border-strong font-semibold">
              <td className="py-3 pr-4">Total</td>
              <td className="py-3 pr-4">{formatBytes(totalUsed)}</td>
              <td className="py-3 pr-4 text-right">{totalFiles.toLocaleString('en-GB')}</td>
              <td className="py-3 pr-4" />
              {showCost ? <td className="py-3 pr-4 text-right">{formatMoney(totalCost, cur)}</td> : null}
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      {/* Phone: one card per member */}
      <ul className="flex flex-col gap-3 md:hidden" aria-label="Members">
        {users.map((u) => {
          const you = u.id === meId
          const st = status(u, you)
          return (
            <li key={u.id} className="flex flex-col gap-3 rounded-control border border-border bg-bg/40 p-4">
              <div className="flex items-center gap-3">
                <Avatar name={u.username} dim={u.disabled} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <strong className="truncate">
                    {u.username}
                    {you ? ' (you)' : ''}
                  </strong>
                  <span className="text-caption text-muted">{st.note ?? `Last seen ${lastSeen(u.last_seen, now).toLowerCase()}`}</span>
                </div>
                {st.chip}
              </div>
              <SpaceCell u={u} />
              <div className="flex flex-wrap justify-between gap-2 text-small text-text-2 tabular-nums">
                <span>{u.files.toLocaleString('en-GB')} files</span>
                {showCost ? <span>{formatMoney(u.cost_month, cur)} / month</span> : null}
              </div>
              <Actions u={u} onAction={onAction} />
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
