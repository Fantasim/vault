import { Link } from '@tanstack/react-router'
import { ChevronRight, Download, Info, KeyRound, Link2, LogOut, Minimize2, QrCode, Sun } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { BackButton, Page, PageHeader, SealedLink } from '@/components/page'
import { SpaceUsage } from '@/components/space-usage'
import { Avatar, Button, Glass, Help, IconButton, RadioCards, Segmented, SettingRow, Sheet, cn } from '@/components/ui'
import { useIsPhone } from '@/lib/viewport'
import { useMe, type Me } from '@/lib/api'
import { useOnline, usePrefs } from '@/lib/state'
import { DeviceLinkHost } from './DeviceLinkHost'
import { useInstallFlow } from './InstallFlow'
import { APPEARANCE, DEVICE_LINK_SUB, OFFLINE_SUB, PASSWORD_HELP, SMALLER, SMALLER_HELP, SMALLER_SUB } from './options'
import { PasswordDialog } from './PasswordDialog'
import { SignOutDialog } from './SignOutDialog'
import { SpaceCard } from './SpaceCard'
import { LightRows } from '@/features/light/LightRows'
import { useStandingCount } from '@/features/share/queries'
import { linksSub } from '@/features/share/words'

function memberSince(ms?: number): string {
  if (!ms) return ''
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function who(me: Me): string {
  const since = memberSince(me.user.created_at)
  return `${me.user.admin ? 'Admin' : 'Member'}${since ? ` since ${since}` : ''}`
}

const ICON = { size: 24, 'aria-hidden': true } as const
/** The dialogs of Settings and what opens them: one place, so a row only has to say "open it". */
function useSettingsDialogs(me: Me) {
  const [password, setPassword] = useState(false)
  const [signOut, setSignOut] = useState(false)
  const [deviceLink, setDeviceLink] = useState(false)
  const install = useInstallFlow()
  return {
    install,
    openPassword: () => setPassword(true),
    openSignOut: () => setSignOut(true),
    openDeviceLink: () => setDeviceLink(true),
    hosts: (
      <>
        <PasswordDialog me={me} open={password} onOpenChange={setPassword} />
        <SignOutDialog open={signOut} onOpenChange={setSignOut} />
        <DeviceLinkHost open={deviceLink} onClose={() => setDeviceLink(false)} />
        {install.dialogs}
      </>
    ),
  }
}

function InstallButton({ flow }: { flow: ReturnType<typeof useInstallFlow> }) {
  if (flow.installed) return null
  return (
    <Button variant="glass" aria-label="Install Vault" disabled={flow.mode === 'unavailable'} onClick={flow.start}>
      Install
    </Button>
  )
}

/** A group of settings: a small label, then one card as tall as its rows. Nothing is padded to match its neighbour. */
function Group({ label, children, className, bare }: { label: string; children: ReactNode; className?: string; bare?: boolean }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="t-small px-2 text-text-muted">
        {label}
      </h2>
      {bare ? children : <Glass className={cn('flex flex-col rounded-panel px-5 py-1', className)}>{children}</Glass>}
    </section>
  )
}

function DesktopSettings({ me }: { me: Me }) {
  const { smaller, setSmaller, appearance, setAppearance } = usePrefs()
  const dialogs = useSettingsDialogs(me)
  const online = useOnline()
  const links = useStandingCount()
  return (
    <>
      {/* Two columns, each card as tall as its rows, tops aligned, bottoms free */}
      <div className="grid grid-cols-2 items-start gap-4">
        <div className="flex min-w-0 flex-col gap-4">
          <Group label="Your space" className="!p-0">
            <SpaceCard me={me} />
          </Group>
          <Group label="Adding files">
            <div className="v-setting grid-cols-[44px_minmax(0,1fr)] gap-y-3.5 !py-4">
              <span aria-hidden="true" className="v-chip">
                <Minimize2 {...ICON} />
              </span>
              <div>
                <b className="flex items-center gap-1">
                  Make photos and videos smaller
                  <Help label="About making photos and videos smaller">
                    <p>{SMALLER_HELP}</p>
                  </Help>
                </b>
                <small>You can compare before and after first.</small>
              </div>
              <div className="col-start-2">
                <Segmented aria-label="When adding photos and videos" value={smaller} onValueChange={setSmaller} options={SMALLER} />
              </div>
            </div>
          </Group>
          <Group label="About">
            <SettingRow
              icon={<Info {...ICON} />}
              label="How it works"
              control={
                <IconButton variant="quiet" aria-label="Open How it works" render={<Link to="/how-it-works" />}>
                  <ChevronRight size={24} aria-hidden="true" />
                </IconButton>
              }
            />
          </Group>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Group label="Account">
            <div className="v-setting">
              <Avatar name={me.user.username} className="cursor-default" />
              <div>
                <b className="capitalize">{me.user.username}</b>
                <small>{who(me)}</small>
              </div>
            </div>
            <SettingRow
              icon={<KeyRound {...ICON} />}
              label="Change password"
              sub="Changing it is instant."
              help={PASSWORD_HELP.map((p) => (
                <p key={p}>{p}</p>
              ))}
              helpLabel="About your password"
              control={
                <Button variant="glass" aria-label="Change password" onClick={dialogs.openPassword}>
                  Change
                </Button>
              }
            />
            <SettingRow
              icon={<QrCode {...ICON} />}
              label="Sign in on another device"
              sub={online ? DEVICE_LINK_SUB : OFFLINE_SUB}
              control={
                <Button variant="glass" aria-label="Show the code to sign in on another device" disabled={!online} onClick={dialogs.openDeviceLink}>
                  Show the code
                </Button>
              }
            />
            <SettingRow
              icon={<Link2 {...ICON} />}
              label="Shared links"
              sub={linksSub(links)}
              control={
                <IconButton variant="quiet" aria-label="Open Shared links" render={<Link to="/shared" />}>
                  <ChevronRight size={24} aria-hidden="true" />
                </IconButton>
              }
            />
            <SettingRow
              icon={<LogOut {...ICON} />}
              label="Sign out of this device"
              sub="Your password brings you back"
              control={
                <Button variant="glass" aria-label="Sign out of this device" onClick={dialogs.openSignOut}>
                  Sign out
                </Button>
              }
            />
          </Group>
          <Group label="This device">
            <SettingRow
              icon={<Sun {...ICON} />}
              label="Appearance"
              control={
                <Segmented
                  aria-label="Appearance"
                  value={appearance}
                  onValueChange={setAppearance}
                  options={APPEARANCE.map((o) => ({ value: o.value, label: o.label }))}
                />
              }
            />
            <LightRows />
            <SettingRow
              icon={<Download {...ICON} />}
              label="Install Vault on this device"
              sub={dialogs.install.installed ? 'Installed on this device' : undefined}
              control={<InstallButton flow={dialogs.install} />}
            />
          </Group>
        </div>
      </div>
      {dialogs.hosts}
    </>
  )
}

const PHONE_ROW = 'v-setting w-full cursor-pointer !gap-3.5 !py-2.5 text-left text-text no-underline'

/** What a phone row holds: an icon chip, the name, what it is now, and an arrow when it opens something. */
function RowBody({ icon, label, sub, arrow = true }: { icon: ReactNode; label: string; sub?: string; arrow?: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="v-chip">
        {icon}
      </span>
      <span className="min-w-0 text-left">
        <b>{label}</b>
        {sub ? <small>{sub}</small> : null}
      </span>
      {arrow ? <ChevronRight size={22} className="text-text-muted" aria-hidden="true" /> : <span />}
    </>
  )
}

function PhoneRow({ onClick, disabled, ...body }: { icon: ReactNode; label: string; sub?: string; arrow?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={PHONE_ROW} onClick={onClick} disabled={disabled}>
      <RowBody {...body} />
    </button>
  )
}

function PhoneSettings({ me }: { me: Me }) {
  const { smaller, setSmaller, appearance, setAppearance } = usePrefs()
  const dialogs = useSettingsDialogs(me)
  const online = useOnline()
  const links = useStandingCount()
  const [picker, setPicker] = useState<'smaller' | 'appearance' | null>(null)
  const appearanceLabel = APPEARANCE.find((o) => o.value === appearance)?.label
  return (
    <>
      <Group label="Your space" bare>
        <SpaceUsage used={me.used} quota={me.quota} bin={me.bin} adding={me.adding ?? 0} />
      </Group>
      <Group label="Account">
        <div className="v-setting !gap-3.5 !py-2.5">
          <Avatar name={me.user.username} className="cursor-default" />
          <div>
            <b className="capitalize">{me.user.username}</b>
            <small>{who(me)}</small>
          </div>
        </div>
        <PhoneRow icon={<KeyRound {...ICON} />} label="Change password" sub="Changing it is instant." onClick={dialogs.openPassword} />
        <PhoneRow
          icon={<QrCode {...ICON} />}
          label="Sign in on another device"
          sub={online ? DEVICE_LINK_SUB : OFFLINE_SUB}
          disabled={!online}
          onClick={dialogs.openDeviceLink}
        />
        <Link to="/shared" className={PHONE_ROW}>
          <RowBody icon={<Link2 {...ICON} />} label="Shared links" sub={linksSub(links)} />
        </Link>
        <PhoneRow icon={<LogOut {...ICON} />} label="Sign out of this device" sub="Your password brings you back" arrow={false} onClick={dialogs.openSignOut} />
      </Group>
      <Group label="This device">
        <PhoneRow icon={<Sun {...ICON} />} label="Appearance" sub={appearanceLabel} onClick={() => setPicker('appearance')} />
        <LightRows />
        {dialogs.install.installed ? null : (
          <PhoneRow
            icon={<Download {...ICON} />}
            label="Install Vault on this device"
            disabled={dialogs.install.mode === 'unavailable'}
            onClick={dialogs.install.start}
          />
        )}
      </Group>
      <Group label="Adding files">
        <PhoneRow icon={<Minimize2 {...ICON} />} label="Make photos and videos smaller" sub={SMALLER_SUB[smaller]} onClick={() => setPicker('smaller')} />
      </Group>
      <Group label="About">
        <Link to="/how-it-works" className={PHONE_ROW}>
          <RowBody icon={<Info {...ICON} />} label="How it works" />
        </Link>
      </Group>
      <Sheet
        open={picker === 'smaller'}
        onOpenChange={(o) => !o && setPicker(null)}
        title="Make photos and videos smaller"
        description={SMALLER_HELP}
      >
        <RadioCards
          aria-label="When adding photos and videos"
          value={smaller}
          onValueChange={(v) => {
            setSmaller(v)
            setPicker(null)
          }}
          options={SMALLER.map((o) => ({ value: o.value, label: o.label }))}
        />
      </Sheet>
      <Sheet open={picker === 'appearance'} onOpenChange={(o) => !o && setPicker(null)} title="Appearance">
        <RadioCards
          aria-label="Appearance"
          value={appearance}
          onValueChange={(v) => {
            setAppearance(v)
            setPicker(null)
          }}
          options={APPEARANCE}
        />
      </Sheet>
      {dialogs.hosts}
    </>
  )
}

export function SettingsPage() {
  const me = useMe().data
  const phone = useIsPhone()
  if (!me) return null
  return (
    <Page className="md:max-w-[1180px]">
      <PageHeader
        title="Settings"
        back={phone ? <BackButton label="Back to More" render={<Link to="/more" />} /> : undefined}
        actions={<SealedLink />}
      />
      {phone ? <PhoneSettings me={me} /> : <DesktopSettings me={me} />}
    </Page>
  )
}
