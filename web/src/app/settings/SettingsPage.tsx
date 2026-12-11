import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { signOut } from '@/app/auth/actions'
import { formatBytes, percent } from '@/components/format'
import { SpaceUsage } from '@/components/space-usage'
import { Page, PageHeader } from '@/components/page'
import {
  Avatar,
  Banner,
  Button,
  Dialog,
  Help,
  PasswordField,
  Segmented,
  SettingGroup,
  SettingRow,
  SpaceMeter,
  StrengthMeter,
  toast,
} from '@/components/ui'
import { ApiError, api, messageFor, qk, useMe, type Me } from '@/lib/api'
import { changePassword, evaluatePassword, preparePasswordCheck, VaultCryptoError } from '@/lib/crypto'
import { useCounts, useInstall, usePrefs, type SmallerPref } from '@/lib/state'
import { IosInstallSheet } from '@/pwa/IosInstallSheet'
import { useInstallMode } from '@/pwa/install'

const SMALLER: { value: SmallerPref; label: string; 'aria-label': string }[] = [
  { value: 'ask', label: 'Ask', 'aria-label': 'Ask each time' },
  { value: 'keep', label: 'Keep originals', 'aria-label': 'Always keep originals' },
  { value: 'smaller', label: 'Make smaller', 'aria-label': 'Always make smaller (High)' },
]

const SMALLER_SUB: Record<SmallerPref, string> = {
  ask: 'Ask each time',
  keep: 'Always keep originals',
  smaller: 'Always make smaller (High)',
}

function memberSince(ms?: number): string {
  if (!ms) return ''
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function AccountGroup({ me }: { me: Me }) {
  const since = memberSince(me.user.created_at)
  return (
    <SettingGroup title="Account">
      <SettingRow
        label={me.user.username}
        sub={`${me.user.admin ? 'Admin' : 'Member'}${since ? ` · since ${since}` : ''}`}
        control={<Avatar name={me.user.username} className="size-11 text-lg" />}
        inline
        className="[&>span>span:first-child]:capitalize"
      />
    </SettingGroup>
  )
}

function SpaceGroup({ me }: { me: Me }) {
  const bin = useCounts((s) => s.bin)
  const left = me.quota === null ? null : Math.max(0, me.quota - me.used)
  return (
    <SettingGroup
      title="Your space"
      help={
        <>
          <p>
            Includes {bin} {bin === 1 ? 'item' : 'items'} in Recently deleted ({formatBytes(me.bin)}), which still count
            until they are gone.
          </p>
          {me.quota === null ? null : <p>Need more space? Ask Louis.</p>}
        </>
      }
      helpLabel="About your space"
    >
      <div className="flex flex-col gap-3 px-5 py-4">
        <SpaceUsage used={me.used} quota={me.quota} bin={me.bin} adding={me.adding ?? 0} large />
        {left !== null ? (
          <span className="text-small text-muted">
            {formatBytes(left)} left · {percent(me.used, me.quota)} % used
          </span>
        ) : null}
      </div>
    </SettingGroup>
  )
}

function PasswordDialog({ me, open, onOpenChange }: { me: Me; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [working, setWorking] = useState(false)
  const [currentError, setCurrentError] = useState('')
  const [error, setError] = useState('')
  const [, setReady] = useState(false)

  useEffect(() => {
    let live = true
    void preparePasswordCheck().then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [])

  const check = next ? evaluatePassword(next, [me.user.username]) : null
  const same = again.length > 0 && again === next
  const canSubmit = current.length > 0 && !!check?.ok && same && !working

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setCurrentError('')
    setError('')
    setWorking(true)
    try {
      const out = await changePassword(me.user.username, current, me.kdf, me.wrap_master, next)
      await api.changePassword({ old_auth: out.oldAuth, kdf: out.kdf, auth: out.auth, wrap_master: out.wrapMaster })
      await qc.invalidateQueries({ queryKey: qk.me })
      setCurrent('')
      setNext('')
      setAgain('')
      onOpenChange(false)
      toast.success('Password changed')
    } catch (err) {
      const wrong =
        (err instanceof VaultCryptoError && err.code === 'cannot_unlock') ||
        (err instanceof ApiError && err.code === 'bad_login')
      if (wrong) setCurrentError("That's not your current password.")
      else setError(messageFor(err))
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Change your password"
      persistent
      actions={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="change-password-form" disabled={!canSubmit} loading={working}>
            Change password
          </Button>
        </>
      }
    >
      <form id="change-password-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        {error ? <Banner tone="error">{error}</Banner> : null}
        <PasswordField
          label="Current password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={currentError}
          autoComplete="current-password"
        />
        <PasswordField
          label="New password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoComplete="new-password"
          below={<StrengthMeter result={check} />}
        />
        <PasswordField
          label="Type it again"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          autoComplete="new-password"
          below={
            same ? (
              <p className="flex items-center gap-1.5 text-small font-semibold text-mint">
                <Check className="size-4" aria-hidden="true" /> Same
              </p>
            ) : null
          }
        />
      </form>
    </Dialog>
  )
}

function PasswordGroup({ me }: { me: Me }) {
  const [open, setOpen] = useState(false)
  return (
    <SettingGroup
      title="Password"
      helpLabel="About your password"
      help={
        <>
          <p>Nobody can reset it, not even Louis. Keep it in a password manager or written somewhere safe.</p>
          <p>At least 16 characters and Very strong. Four or five unusual words with spaces are easy to type and very hard to guess.</p>
          <p>
            A new password protects new sign-ins. Your files stay locked with the same key, so if you think someone had your old
            password and a copy of your data, ask Louis to move your files to a new account.
          </p>
          <p>It takes a second. Your files are not re-sent.</p>
        </>
      }
    >
      <SettingRow label="Change password" sub="Takes a second" onClick={() => setOpen(true)} />
      <PasswordDialog me={me} open={open} onOpenChange={setOpen} />
    </SettingGroup>
  )
}

function AddingGroup() {
  const { smaller, setSmaller } = usePrefs()
  return (
    <SettingGroup title="Adding photos and videos">
      <SettingRow
        label="Make them smaller?"
        sub={SMALLER_SUB[smaller]}
        help="Smaller photos and videos save space. You can compare before and after first. Smaller photos keep their date; location and camera details are removed."
        helpLabel="About making photos and videos smaller"
        control={
          <Segmented aria-label="When adding photos and videos" value={smaller} onValueChange={setSmaller} options={SMALLER} />
        }
      />
    </SettingGroup>
  )
}

function DeviceGroup() {
  const install = useInstall()
  const mode = useInstallMode()
  const [iosOpen, setIosOpen] = useState(false)
  const [working, setWorking] = useState(false)
  return (
    <SettingGroup title="This device" className="scroll-mt-4">
      <IosInstallSheet open={iosOpen} onOpenChange={setIosOpen} />
      <span id="device" />
      <SettingRow
        label="Vault app"
        sub={install.installed ? 'Installed on this device' : 'Opens in its own window'}
        help={install.installed ? undefined : 'On iPhone: tap Share, then Add to Home Screen.'}
        helpLabel="About installing Vault"
        inline
        control={
          install.installed ? null : (
            <Button
              variant="secondary"
              disabled={mode === 'unavailable'}
              onClick={() => (mode === 'prompt' ? void install.prompt?.() : setIosOpen(true))}
            >
              Install Vault
            </Button>
          )
        }
      />
      <SettingRow
        label="Sign out of this device"
        sub="You'll need your password to come back"
        inline
        control={
          <Button
            variant="secondary"
            loading={working}
            onClick={() => {
              setWorking(true)
              void signOut().finally(() => setWorking(false))
            }}
          >
            Sign out
          </Button>
        }
      />
    </SettingGroup>
  )
}

function SafetyGroup() {
  return (
    <SettingGroup title="How your files are kept safe">
      <SettingRow
        label="Locked on your device"
        sub="Nobody else can open them, not even Louis"
        help="Each file is locked on your device with your password before it leaves. Louis runs Vault but cannot open your files."
        helpLabel="About locking"
      />
      <SettingRow
        label="If you forget your password"
        sub="Nobody can recover your files"
        help="There is no reset: the password is the only key. Keep it in a password manager or written somewhere safe."
        helpLabel="About forgetting your password"
      />
      <SettingRow
        label="Where they are kept"
        sub="On Vault's server, in locked pieces"
        help="Files are kept as locked pieces on Vault's server. Later they move to a Storage Box in Germany with a daily snapshot kept for 7 days; you will not need to do anything."
        helpLabel="About where files are kept"
      />
    </SettingGroup>
  )
}

export function SettingsPage() {
  const me = useMe().data
  if (!me) return null
  return (
    <Page className="max-w-3xl">
      <PageHeader title="Settings" />
      <AccountGroup me={me} />
      <SpaceGroup me={me} />
      <PasswordGroup me={me} />
      <AddingGroup />
      <DeviceGroup />
      <SafetyGroup />
    </Page>
  )
}
