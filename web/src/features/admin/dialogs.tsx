import { useState, type CSSProperties, type ReactNode } from 'react'
import { Slider } from '@base-ui/react/slider'
import { ArrowUp, Clock, Copy, HardDrive, RotateCcw, Trash2 } from 'lucide-react'
import { Banner, Button, Dialog, TextField, toast, type DialogProps } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes, formatDate } from '@/components/format'
import { messageFor, useAdminMutations } from '@/lib/api'
import type { AdminCache, AdminInvite, AdminOverview, AdminUser } from '@/lib/api'
import { Meter } from './charts'
import { SpaceInput } from './SpaceInput'
import { GB, MIN_QUOTA, boxUse, inviteStatus, isBox, joinLink, ofAmount, spaceState, splitBytes, toBytes, whoFor, type Unit } from './model'

type Closer = { onClose: () => void }

/**
 * Every admin dialog has the same size, with its buttons in the same place. The title stays on one line: a long name
 * is cut with an ellipsis (the dialog's own accessible name still says it all).
 */
function AdminDialog(props: Omit<DialogProps, 'fixed'>) {
  return <Dialog {...props} fixed className="[&_.v-dialog-head_h2]:truncate" />
}

/** Copies text and says so; falls back to a prompt-free message when the clipboard is blocked. */
export async function copyText(text: string, done = 'Copied invite link'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(done)
    return true
  } catch {
    toast.error("Couldn't copy. Select the link and copy it by hand.")
    return false
  }
}

/** An icon and one line, quiet: the small print of a dialog. */
function Line({ icon, chip, gold, children }: { icon: ReactNode; chip?: boolean; gold?: boolean; children: ReactNode }) {
  return (
    <div className="v-fact" style={{ fontSize: 16, fontWeight: 400 } as CSSProperties}>
      {chip ? (
        <span aria-hidden="true" className={cn('v-chip', gold && 'v-chip--gold')}>
          {icon}
        </span>
      ) : (
        <span aria-hidden="true" className="flex text-text-muted">
          {icon}
        </span>
      )}
      <span>{children}</span>
    </div>
  )
}

/** "Now  188 of 200 GB" over a bar. */
function SpaceRow({ label, used, quota }: { label: string; used: number; quota: number }) {
  const amount = ofAmount(formatBytes(used), formatBytes(quota))
  const state = spaceState({ used, quota })
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="t-label">{label}</span>
        <span className="t-label tabular-nums">
          {amount.lead} {amount.rest}
        </span>
      </div>
      <Meter pct={state?.pct ?? 0} tone={state?.tone} className="h-3 rounded-xl" />
    </div>
  )
}

// ——— Invite someone ———

export function InviteDialog({
  onClose,
  vaultLeft,
  origin = window.location.origin,
}: Closer & {
  /** What the Vault limit still leaves, in bytes: an invite cannot promise more */
  vaultLeft?: number
  origin?: string
}) {
  const { createInvite } = useAdminMutations()
  const [note, setNote] = useState('')
  const [value, setValue] = useState('100')
  const [unit, setUnit] = useState<Unit>('GB')
  const [serverError, setServerError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ code: string; expires_at: number; note: string; quota: number } | null>(null)

  const quota = toBytes(value, unit)
  const error =
    serverError ??
    (quota === null || quota < MIN_QUOTA
      ? 'At least 100 MB.'
      : vaultLeft !== undefined && quota > vaultLeft
        ? `Only ${formatBytes(Math.max(0, vaultLeft))} is left in the Vault. Choose less, or raise the Vault limit in the server's settings file.`
        : null)

  const submit = async () => {
    if (quota === null || error) return
    try {
      const r = await createInvite.mutateAsync({ quota, note: note.trim() })
      setCreated({ ...r, note: note.trim(), quota })
    } catch (err) {
      setServerError(messageFor(err))
    }
  }

  if (created) {
    const link = joinLink(created.code, origin)
    return (
      <AdminDialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={whoFor(created.note) ? `Invite for ${whoFor(created.note)} is ready` : 'The invite is ready'}
          actions={
          <Button variant="quiet" onClick={onClose}>
            Done
          </Button>
        }
      >
        <textarea
          aria-label="Invite link"
          readOnly
          rows={3}
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="v-glass w-full flex-none resize-none rounded-control px-4 py-3.5 font-mono text-[15px] leading-normal break-all text-text outline-offset-2"
        />
        <Button block icon={<Copy className="size-5" aria-hidden="true" />} onClick={() => void copyText(link)}>
          Copy link
        </Button>
        <Line chip gold icon={<Clock className="size-6" strokeWidth={1.75} />}>
          Waiting · expires {formatDate(created.expires_at)}
        </Line>
      </AdminDialog>
    )
  }

  return (
    <AdminDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Invite someone"
      persistent
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={createInvite.isPending} disabled={error !== null && serverError === null} onClick={() => void submit()}>
            Create invite
          </Button>
        </>
      }
    >
      <TextField
        label="Who is it for?"
        aria-label="Who is it for? (only you see this)"
        value={note}
        maxLength={60}
        onChange={(e) => setNote(e.target.value)}
        placeholder="For Hugo"
      />
      <SpaceInput
        label="Their space"
        value={value}
        unit={unit}
        onChange={(v, u) => {
          setValue(v)
          setUnit(u)
          setServerError(null)
        }}
        error={error}
        hint={error ? undefined : 'At least 100 MB. Space only goes up.'}
      />
      {error ? null : (
        <Line icon={<Clock className="size-6" strokeWidth={1.75} />}>Valid for 7 days, works once</Line>
      )}
    </AdminDialog>
  )
}

// ——— Cancel an invite ———

export function CancelInviteDialog({ invite, onClose }: Closer & { invite: AdminInvite }) {
  const { cancelInvite } = useAdminMutations()
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    try {
      await cancelInvite.mutateAsync(invite.code)
      toast.success('Invite cancelled')
      onClose()
    } catch (err) {
      setError(messageFor(err))
    }
  }

  return (
    <AdminDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={whoFor(invite.note) ? `Cancel ${whoFor(invite.note)}'s invite?` : 'Cancel this invite?'}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            Keep invite
          </Button>
          <Button variant="danger" loading={cancelInvite.isPending} onClick={() => void submit()}>
            Cancel invite
          </Button>
        </>
      }
    >
      <div className="v-fact" style={{ fontSize: 16, fontWeight: 400 } as CSSProperties}>
        <span aria-hidden="true" className="v-chip v-chip--gold">
          <Clock className="size-6" strokeWidth={1.75} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="v-clip">{invite.note || 'No name'}</span>
          <span className="t-small text-text-muted">{inviteStatus(invite)}</span>
        </span>
      </div>
      <p>The link stops working. Nobody can join with it.</p>
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </AdminDialog>
  )
}

// ——— Raise a member's space ———

export function RaiseDialog({ user, onClose }: Closer & { user: AdminUser }) {
  const { setQuota } = useAdminMutations()
  const current = user.quota ?? 0
  const start = splitBytes(current + 100 * GB)
  const [value, setValue] = useState(start.value)
  const [unit, setUnit] = useState<Unit>(start.unit)
  const [serverError, setServerError] = useState<string | null>(null)

  const bytes = toBytes(value, unit)
  const tooLow = bytes !== null && bytes <= current
  const error =
    serverError ??
    (bytes === null
      ? 'Type an amount of space.'
      : tooLow
        ? `${user.username} already has ${formatBytes(current)}. Space can only go up.`
        : null)

  const submit = async () => {
    if (bytes === null || tooLow) return
    try {
      await setQuota.mutateAsync({ id: user.id, quota: bytes })
      toast.success(`${user.username} now has ${formatBytes(bytes)}`)
      onClose()
    } catch (err) {
      setServerError(messageFor(err))
    }
  }

  return (
    <AdminDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Raise ${user.username}'s space`}
      persistent
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={setQuota.isPending}
            disabled={bytes === null || tooLow}
            icon={bytes !== null && !tooLow ? <ArrowUp className="size-5" aria-hidden="true" /> : undefined}
            onClick={() => void submit()}
          >
            {bytes !== null && !tooLow ? `Raise to ${formatBytes(bytes)}` : 'Raise'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <SpaceRow label="Now" used={user.used} quota={current} />
        <SpaceRow label="After" used={user.used} quota={bytes !== null && !tooLow ? bytes : current} />
      </div>
      <SpaceInput
        label="New space"
        value={value}
        unit={unit}
        onChange={(v, u) => {
          setValue(v)
          setUnit(u)
          setServerError(null)
        }}
        error={bytes !== null && !tooLow && !serverError ? undefined : error}
        hint={error ? undefined : 'Space only goes up.'}
      />
    </AdminDialog>
  )
}

// ——— Pause or resume ———

export function PauseDialog({ user, onClose }: Closer & { user: AdminUser }) {
  const { setDisabled } = useAdminMutations()
  const [error, setError] = useState<string | null>(null)
  const pausing = !user.disabled

  const submit = async () => {
    try {
      await setDisabled.mutateAsync({ id: user.id, disabled: pausing })
      toast.success(pausing ? `${user.username}'s account is paused.` : `${user.username}'s account is active again.`)
      onClose()
    } catch (err) {
      setError(messageFor(err))
    }
  }

  return (
    <AdminDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={pausing ? `Pause ${user.username}'s account?` : `Resume ${user.username}'s account?`}
      description={
        pausing
          ? `${user.username} can still open, download, rename, move and delete files, but cannot add new ones.`
          : `${user.username} can add files again.`
      }
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={setDisabled.isPending} onClick={() => void submit()}>
            {pausing ? 'Pause account' : 'Resume account'}
          </Button>
        </>
      }
    >
      {pausing ? (
        <Line icon={<RotateCcw className="size-6" strokeWidth={1.75} />}>You can resume any time.</Line>
      ) : user.quota !== null ? (
        <SpaceRow label={`${user.username}'s space`} used={user.used} quota={user.quota} />
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </AdminDialog>
  )
}

// ——— Cache size and clearing ———

export function CacheSizeDialog({ cache, onClose }: Closer & { cache: AdminCache }) {
  const { setCache } = useAdminMutations()
  const maxGB = Math.max(1, Math.floor(cache.max_limit / GB))
  const [gb, setGb] = useState(Math.min(maxGB, Math.max(1, Math.round(cache.limit / GB))))
  const [serverError, setServerError] = useState<string | null>(null)
  const bytes = gb * GB

  const submit = async () => {
    try {
      await setCache.mutateAsync({ limit: bytes })
      toast.success(`Cache set to ${formatBytes(bytes)}`)
      onClose()
    } catch (err) {
      setServerError(messageFor(err))
    }
  }

  return (
    <AdminDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Cache size"
      persistent
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={setCache.isPending} onClick={() => void submit()}>
            {`Set to ${formatBytes(bytes)}`}
          </Button>
        </>
      }
    >
      <div className="flex items-baseline gap-2.5">
        <span className="t-numeral">{formatBytes(bytes)}</span>
        <span className="t-label text-text-muted">Now {formatBytes(cache.limit)}</span>
      </div>
      <div className="flex flex-col gap-3 pt-2">
        <Slider.Root
          min={1}
          max={maxGB}
          step={1}
          largeStep={10}
          value={gb}
          onValueChange={(v) => {
            setGb(v as number)
            setServerError(null)
          }}
        >
          <Slider.Control className="flex h-7 touch-none items-center select-none">
            <Slider.Track className="relative h-2.5 w-full rounded-full bg-track">
              <Slider.Indicator className="rounded-full bg-text" />
              <Slider.Thumb
                aria-label="Cache size"
                getAriaValueText={(text) => `${text} GB`}
                className="size-7 rounded-full bg-text shadow-glass has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold"
              />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <div aria-hidden="true" className="v-axis">
          <span>1 GB</span>
          <span>{formatBytes(maxGB * GB)}</span>
        </div>
      </div>
      {serverError ? (
        <p role="alert" className="v-hint v-hint--error">
          {serverError}
        </p>
      ) : (
        <Line chip icon={<HardDrive className="size-6" strokeWidth={1.75} />}>
          {bytes < cache.used ? 'The oldest pieces are removed first.' : `${formatBytes(cache.used)} used now.`}
        </Line>
      )}
    </AdminDialog>
  )
}

export function ClearCacheDialog({ cache, onClose }: Closer & { cache: AdminCache }) {
  const { clearCache } = useAdminMutations()
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    try {
      await clearCache.mutateAsync()
      toast.success('Cache cleared')
      onClose()
    } catch (err) {
      setError(messageFor(err))
    }
  }

  return (
    <AdminDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Clear the cache?"
      description="Nothing is lost. Pieces are fetched from the Storage Box again when needed, so opening files is slower for a while."
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={clearCache.isPending} onClick={() => void submit()}>
            Clear cache
          </Button>
        </>
      }
    >
      <Line chip icon={<Trash2 className="size-6" strokeWidth={1.75} />}>
        {formatBytes(cache.used)} ({cache.pieces.toLocaleString('en-GB')} pieces) leave this server&apos;s disk.
      </Line>
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </AdminDialog>
  )
}

// ——— The Vault is full ———

export function FullDialog({ overview, onClose }: Closer & { overview: AdminOverview }) {
  const b = boxUse(overview)
  const files = ofAmount(formatBytes(overview.stored), formatBytes(overview.service_cap))
  const box = ofAmount(formatBytes(overview.box.used), formatBytes(overview.box.total))
  return (
    <AdminDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Vault is full"
      actions={<Button onClick={onClose}>Got it</Button>}
    >
      <Banner tone="danger">Nobody can add files. Free space, or move to a bigger box, then raise the Vault limit in the server&apos;s settings file.</Banner>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="t-label">Files stored</span>
          <span className="t-label tabular-nums">
            {files.lead} {files.rest}
          </span>
        </div>
        <Meter pct={(overview.stored / Math.max(1, overview.service_cap)) * 100} tone="danger" className="h-3 rounded-xl" />
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="t-label">{isBox(overview) ? 'Box used' : 'Disk used'}</span>
          <span className="t-label tabular-nums">
            {box.lead} {box.rest}
          </span>
        </div>
        <Meter pct={b.usedShare * 100} className="h-3 rounded-xl" />
      </div>
    </AdminDialog>
  )
}
