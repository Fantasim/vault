import { useMemo, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Banner, Button, Dialog, TextField, toast } from '@/components/ui'
import { formatBytes, formatDate } from '@/components/format'
import { messageFor, useAdminMutations } from '@/lib/api'
import type { AdminCache, AdminUser } from '@/lib/api'
import { SpaceInput } from './SpaceInput'
import { GB, MIN_QUOTA, joinLink, splitBytes, toBytes, type Unit } from './model'

type Closer = { onClose: () => void }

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

// ——— Invite someone ———

export function InviteDialog({ onClose, origin = window.location.origin }: Closer & { origin?: string }) {
  const { createInvite } = useAdminMutations()
  const [note, setNote] = useState('')
  const [value, setValue] = useState('100')
  const [unit, setUnit] = useState<Unit>('GB')
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ code: string; expires_at: number; note: string; quota: number } | null>(null)

  const submit = async () => {
    const quota = toBytes(value, unit)
    if (quota === null || quota < MIN_QUOTA) {
      setError('At least 100 MB.')
      return
    }
    setError(null)
    try {
      const r = await createInvite.mutateAsync({ quota, note: note.trim() })
      setCreated({ ...r, note: note.trim(), quota })
    } catch (err) {
      setError(messageFor(err))
    }
  }

  if (created) {
    const link = joinLink(created.code, origin)
    const who = created.note || 'They'
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={created.note ? `Invite for ${created.note} is ready` : 'The invite is ready'}
        actions={<Button onClick={onClose}>Done</Button>}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="invite-link" className="text-[0.9375rem] font-semibold">
            Invite link
          </label>
          <div className="flex flex-wrap items-stretch gap-2">
            <textarea
              id="invite-link"
              readOnly
              rows={2}
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              className="min-h-12 min-w-0 flex-1 resize-none rounded-control border border-border-strong bg-surface px-3 py-2 font-mono text-[0.9375rem] break-all text-text"
            />
            <Button variant="secondary" icon={<Copy className="size-4" aria-hidden="true" />} onClick={() => void copyText(link)}>
              Copy
            </Button>
          </div>
        </div>
        <Banner tone="warn">
          Send it privately: anyone with this link can join once, until {formatDate(created.expires_at)}.
        </Banner>
        <p className="text-small text-text-2">
          {who} {created.note ? 'gets' : 'get'} {formatBytes(created.quota)}. You&apos;ll find the link under Invites until it&apos;s used.
        </p>
      </Dialog>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Invite someone"
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={createInvite.isPending} onClick={() => void submit()}>
            Create invite
          </Button>
        </>
      }
    >
      <TextField
        label="Who is it for? (only you see this)"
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
          setError(null)
        }}
        error={error}
        hint={error ? undefined : 'At least 100 MB. You can raise it later, never lower it.'}
      />
      <p className="text-small text-muted">Valid for 7 days, works once</p>
    </Dialog>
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
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Raise ${user.username}'s space`}
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={setQuota.isPending} disabled={bytes === null || tooLow} onClick={() => void submit()}>
            {bytes !== null && !tooLow ? `Raise to ${formatBytes(bytes)}` : 'Raise'}
          </Button>
        </>
      }
    >
      <p className="text-text-2">
        Now: <strong className="text-text">{formatBytes(current)}</strong>, {formatBytes(user.used)} used
      </p>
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
        hint={error ? undefined : 'Space can only go up.'}
      />
    </Dialog>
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
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={pausing ? `Pause ${user.username}'s account?` : `Resume ${user.username}'s account?`}
      description={
        pausing
          ? `${user.username} will still be able to open, download, rename, move and delete files, but not add new ones. You can resume any time.`
          : `${user.username} can add files again, up to ${user.quota === null ? 'no limit' : formatBytes(user.quota)} (${formatBytes(user.used)} used).`
      }
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={pausing ? 'warn' : 'primary'} loading={setDisabled.isPending} onClick={() => void submit()}>
            {pausing ? 'Pause account' : 'Resume account'}
          </Button>
        </>
      }
    >
      {pausing ? <p className="text-small text-muted">Nothing is deleted. {user.username} sees a note saying the account is paused.</p> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  )
}

// ——— Cache size and clearing ———

export function CacheSizeDialog({ cache, onClose }: Closer & { cache: AdminCache }) {
  const { setCache } = useAdminMutations()
  const start = splitBytes(cache.limit)
  const [value, setValue] = useState(start.value)
  const [serverError, setServerError] = useState<string | null>(null)

  const bytes = useMemo(() => toBytes(value, 'GB'), [value])
  const tooBig = bytes !== null && bytes > cache.max_limit
  const tooSmall = bytes !== null && bytes < GB
  const error =
    serverError ??
    (bytes === null
      ? 'Type a size in GB.'
      : tooBig
        ? `At most ${formatBytes(cache.max_limit)}. The cache must leave room on this server's disk (${formatBytes(cache.free_disk)} free).`
        : tooSmall
          ? 'At least 1 GB.'
          : null)
  const ok = bytes !== null && !tooBig && !tooSmall

  const submit = async () => {
    if (!ok || bytes === null) return
    try {
      await setCache.mutateAsync({ limit: bytes })
      toast.success(`Cache set to ${formatBytes(bytes)}`)
      onClose()
    } catch (err) {
      setServerError(messageFor(err))
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Cache size"
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={setCache.isPending} disabled={!ok} onClick={() => void submit()}>
            {ok && bytes !== null ? `Set to ${formatBytes(bytes)}` : 'Set size'}
          </Button>
        </>
      }
    >
      <p className="text-text-2">
        Now: <strong className="text-text">{formatBytes(cache.limit)}</strong>, {formatBytes(cache.used)} used
      </p>
      <SpaceInput
        label="New size"
        value={value}
        unit="GB"
        units={['GB']}
        onChange={(v) => {
          setValue(v)
          setServerError(null)
        }}
        error={error}
        hint={
          error
            ? undefined
            : `Can go up or down. At most ${formatBytes(cache.max_limit)} (80 % of the free disk). Going down removes the oldest pieces first.`
        }
      />
    </Dialog>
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
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Clear the cache?"
      description="Nothing is lost. Pieces are fetched from the Storage Box again when needed, so opening files is slower for a while."
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="warn" loading={clearCache.isPending} icon={<Check className="size-4" aria-hidden="true" />} onClick={() => void submit()}>
            Clear cache
          </Button>
        </>
      }
    >
      <p className="text-small text-muted">
        {formatBytes(cache.used)} ({cache.pieces.toLocaleString('en-GB')} pieces) will be removed from this server&apos;s disk. Thumbnails and downloads are not affected.
      </p>
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  )
}
