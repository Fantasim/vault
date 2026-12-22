import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Link } from '@tanstack/react-router'
import { CirclePlay, EyeOff, FileText, Lock, LockOpen, Music, Server, Signal, User, type LucideIcon } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Button, Dialog, HoverTip, IconButton, PasswordField, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { descendantFolders, unlockedRoot } from '@/features/library/derive'
import { lockFolder, passwordProof, unlockFolder } from '@/features/library/ops'
import { useLibraryStore } from '@/features/library/store'
import type { LibFolder } from '@/features/library/types'
import { messageFor } from '@/lib/api'
import { VaultCryptoError } from '@/lib/crypto'
import { useIsPhone } from '@/lib/viewport'
import { closeDialog, useDialogs } from './dialogs-store'

// Unlocked folders (docs/PROTOCOL.md 4.8): the member lets the server open the files of a folder, so music and videos
// play with less data. Folders are locked unless chosen otherwise, and an unlocked one always looks different.

/** The unlocked folder this one is in (or is), if any. */
export function useUnlockedRoot(folderId: string): LibFolder | undefined {
  return useLibraryStore((s) => unlockedRoot(s.folders, folderId))
}

/** The small open lock of an unlocked folder. */
export function UnlockedMark({ id, className }: { id: string; className?: string }) {
  if (!useUnlockedRoot(id)) return null
  return (
    <span role="img" aria-label="Unlocked" title="Unlocked" className={cn('v-shared', className)}>
      <LockOpen size={16} strokeWidth={2} className="!text-text" aria-hidden="true" />
    </span>
  )
}

/** Takes the place of the Sealed badge in the header of an unlocked folder; not gold, which means sealed. */
export function UnlockedLink() {
  const phone = useIsPhone()
  const label = 'Unlocked: the server can open the files in this folder. How it works'
  if (phone)
    return (
      <IconButton aria-label={label} size="phone" tip={false} render={<Link to="/how-it-works" />}>
        <LockOpen size={22} aria-hidden="true" />
      </IconButton>
    )
  return (
    <HoverTip side="bottom" content="The server can open the files in this folder">
      <Link to="/how-it-works" aria-label={label} className="v-sealed v-glass !text-text">
        <LockOpen size={22} aria-hidden="true" />
        Unlocked
      </Link>
    </HoverTip>
  )
}

// ---------------------------------------------------------------- New folder: locked or not

const CARDS: { value: 'locked' | 'unlocked'; icon: LucideIcon; label: string; lines: [LucideIcon, string][] }[] = [
  {
    value: 'locked',
    icon: Lock,
    label: 'Locked',
    lines: [
      [User, 'Only you'],
      [FileText, 'For papers, photos'],
    ],
  },
  {
    value: 'unlocked',
    icon: LockOpen,
    label: 'Unlocked',
    lines: [
      [Server, 'You and the server'],
      [Music, 'For music, films'],
      [Signal, 'Uses less data'],
    ],
  },
]

/** Two cards side by side: who can open the folder, and what each is best for. */
export function LockChoice({ unlocked, onChange }: { unlocked: boolean; onChange: (unlocked: boolean) => void }) {
  return (
    <RadioGroup aria-labelledby="who-opens" value={unlocked ? 'unlocked' : 'locked'} onValueChange={(v) => onChange(v === 'unlocked')} className="grid grid-cols-2 gap-x-3 gap-y-2">
      <span id="who-opens" className="t-label col-span-2">
        Who can open it
      </span>
      {CARDS.map((c) => (
        <label key={c.value} className="v-choice !flex-col !items-stretch !justify-start !gap-1.5 !p-3">
          <span className="flex items-center gap-2.5">
            <c.icon size={22} className={cn('shrink-0', c.value === 'locked' && 'text-gold')} aria-hidden="true" />
            <span className="t-label flex-1">{c.label}</span>
            <Radio.Root value={c.value} className="v-radio">
              <Radio.Indicator className="v-radio-dot" />
            </Radio.Root>
          </span>
          {c.lines.map(([Icon, text]) => (
            <span key={text} className="t-small flex items-center gap-2 text-text-muted">
              <Icon size={18} className="mx-0.5 shrink-0" aria-hidden="true" />
              {text}
            </span>
          ))}
        </label>
      ))}
    </RadioGroup>
  )
}

// ---------------------------------------------------------------- Unlock, lock

function What({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span aria-hidden="true" className="v-chip shrink-0">
        <Icon size={22} />
      </span>
      <span>{children}</span>
    </li>
  )
}

/** What unlocking means, then the password. `run` does it; a wrong password stays here. */
function PasswordDialog({ title, action, first, run, onClose }: { title: string; action: string; first: string; run: (password: string) => Promise<void>; onClose: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e?: FormEvent) {
    e?.preventDefault()
    if (busy) return
    if (!password) return setError('Type your password.')
    setBusy(true)
    try {
      await run(password)
    } catch (err) {
      setError(err instanceof VaultCryptoError && err.code === 'cannot_unlock' ? 'Wrong password.' : messageFor(err))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      persistent
      fixed
      actions={
        <>
          <Button variant="glass" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy} icon={<LockOpen className="size-5" aria-hidden="true" />}>
            {action}
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-2.5">
        <What icon={Server}>{first}</What>
        <What icon={CirclePlay}>Music and videos play with less data</What>
        <What icon={EyeOff}>Names stay hidden</What>
      </ul>
      <form onSubmit={(e) => void submit(e)}>
        <PasswordField
          label="Your password"
          value={password}
          autoFocus
          autoComplete="current-password"
          onChange={(e) => (setPassword(e.target.value), setError(''))}
          error={error || undefined}
        />
      </form>
    </Dialog>
  )
}

export function UnlockDialog({ folder }: { folder: LibFolder }) {
  return (
    <PasswordDialog
      title={`Unlock ${folder.name}?`}
      action="Unlock"
      first="The server can open every file in it"
      onClose={closeDialog}
      run={async (password) => {
        await unlockFolder(folder.id, password)
        closeDialog()
        toast(`${folder.name} is unlocked`)
      }}
    />
  )
}

/** Locked things are about to go in an unlocked folder. */
export function UnlockMoveDialog() {
  const ask = useDialogs((s) => s.unlock)!
  const settle = (auth: string | null) => {
    useDialogs.getState().setUnlock(null)
    ask.resolve(auth)
  }
  return (
    <PasswordDialog
      title={`${ask.where} is unlocked`}
      action="Unlock and move"
      first={ask.count === 1 ? 'The server can open this file there' : `The server can open these ${ask.count} files there`}
      onClose={() => settle(null)}
      run={async (password) => settle(await passwordProof(password))}
    />
  )
}

export function LockDialog({ folder }: { folder: LibFolder }) {
  const n = useLibraryStore((s) => {
    const inside = new Set(descendantFolders(s.folders, folder.id))
    let count = 0
    for (const f of s.files.values()) if (inside.has(f.folder) && !f.deletedAt) count++
    return count
  })
  const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true)
    try {
      await lockFolder(folder.id)
      closeDialog()
      toast(`${folder.name} is locked`)
    } catch {
      setBusy(false) // ops already said why
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && closeDialog()}
      title={`Lock ${folder.name}?`}
      fixed
      actions={
        <>
          <Button variant="glass" onClick={closeDialog}>
            Cancel
          </Button>
          <Button onClick={() => void go()} loading={busy} icon={<Lock className="size-5" aria-hidden="true" />}>
            Lock
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-2.5">
        <What icon={User}>{n === 0 ? 'Only you can open what you put in it' : n === 1 ? 'Only you can open its file again' : `Only you can open its ${n} files again`}</What>
        <What icon={CirclePlay}>Music and videos still play</What>
      </ul>
    </Dialog>
  )
}
