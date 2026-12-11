import { Link } from '@tanstack/react-router'
import { ChevronRight, Download, Info, KeyRound, LogOut, Minimize2, QrCode, Sun } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { BackButton, Page, PageHeader, SealedLink } from '@/components/page'
import { SpaceUsage } from '@/components/space-usage'
import { Avatar, Button, Card, Glass, Help, IconButton, RadioCards, ScrollArea, Segmented, SettingRow, Sheet, cn } from '@/components/ui'
import { useIsPhone } from '@/lib/viewport'
import { useMe, type Me } from '@/lib/api'
import { useOnline, usePrefs } from '@/lib/state'
import { DeviceLinkHost } from './DeviceLinkHost'
import { useInstallFlow } from './InstallFlow'
import { APPEARANCE, DEVICE_LINK_SUB, OFFLINE_SUB, PASSWORD_HELP, SMALLER, SMALLER_HELP, SMALLER_SUB } from './options'
import { PasswordDialog } from './PasswordDialog'
import { SignOutDialog } from './SignOutDialog'
import { SpaceCard } from './SpaceCard'

function memberSince(ms?: number): string {
  if (!ms) return ''
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function who(me: Me): string {
  const since = memberSince(me.user.created_at)
  return `${me.user.admin ? 'Admin' : 'Member'}${since ? ` since ${since}` : ''}`
}

const ICON = { size: 24, 'aria-hidden': true } as const
/** Rows of the computer's account card (three rows where the other cards have two) */
const TIGHT = '!min-h-0 !py-1.5'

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

function DesktopSettings({ me }: { me: Me }) {
  const { smaller, setSmaller, appearance, setAppearance } = usePrefs()
  const dialogs = useSettingsDialogs(me)
  const online = useOnline()
  const card = 'justify-center gap-0 px-6 py-2'
  return (
    <>
      <div className="a-dash grid-cols-2 grid-rows-3 min-h-[600px]">
        <SpaceCard me={me} />
        {/* Three rows in one card: a little tighter than elsewhere so they fit the smallest window; below that the card
            scrolls inside (fading) rather than cutting a row */}
        <Card className={cn(card, '!py-0')}>
          <ScrollArea className="min-h-0">
            <div className={cn('v-setting', TIGHT)}>
              <Avatar name={me.user.username} className="cursor-default" />
              <div>
                <b className="capitalize">{me.user.username}</b>
                <small>{who(me)}</small>
              </div>
            </div>
            <SettingRow
              className={TIGHT}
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
              className={TIGHT}
              icon={<QrCode {...ICON} />}
              label="Sign in on another device"
              sub={online ? DEVICE_LINK_SUB : OFFLINE_SUB}
              control={
                <Button variant="glass" aria-label="Show the code to sign in on another device" disabled={!online} onClick={dialogs.openDeviceLink}>
                  Show the code
                </Button>
              }
            />
          </ScrollArea>
        </Card>
        <Card className={card}>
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
          <SettingRow
            icon={<Download {...ICON} />}
            label="Install Vault on this device"
            sub={dialogs.install.installed ? 'Installed on this device' : undefined}
            control={<InstallButton flow={dialogs.install} />}
          />
        </Card>
        <Card className={card}>
          <div className="v-setting grid-cols-[44px_minmax(0,1fr)] gap-y-3.5 border-b-0">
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
        </Card>
        <Card className={card}>
          <SettingRow
            icon={<LogOut {...ICON} />}
            label="Sign out of this device"
            sub="You'll need your password to come back."
            control={
              <Button variant="glass" aria-label="Sign out of this device" onClick={dialogs.openSignOut}>
                Sign out
              </Button>
            }
          />
          <SettingRow
            icon={<Info {...ICON} />}
            label="How it works"
            control={
              <IconButton variant="quiet" aria-label="Open How it works" render={<Link to="/how-it-works" />}>
                <ChevronRight size={24} aria-hidden="true" />
              </IconButton>
            }
          />
        </Card>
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
  const [picker, setPicker] = useState<'smaller' | 'appearance' | null>(null)
  const appearanceLabel = APPEARANCE.find((o) => o.value === appearance)?.label
  return (
    <>
      <SpaceUsage used={me.used} quota={me.quota} bin={me.bin} adding={me.adding ?? 0} />
      <Glass className="flex flex-col rounded-panel px-4 py-1">
        <div className="v-setting !gap-3.5 !py-2.5">
          <Avatar name={me.user.username} className="cursor-default" />
          <div>
            <b className="capitalize">{me.user.username}</b>
            <small>{who(me)}</small>
          </div>
        </div>
        <PhoneRow icon={<Minimize2 {...ICON} />} label="Make photos and videos smaller" sub={SMALLER_SUB[smaller]} onClick={() => setPicker('smaller')} />
        <PhoneRow icon={<Sun {...ICON} />} label="Appearance" sub={appearanceLabel} onClick={() => setPicker('appearance')} />
        <PhoneRow icon={<KeyRound {...ICON} />} label="Change password" sub="Changing it is instant." onClick={dialogs.openPassword} />
        <PhoneRow
          icon={<QrCode {...ICON} />}
          label="Sign in on another device"
          sub={online ? DEVICE_LINK_SUB : OFFLINE_SUB}
          disabled={!online}
          onClick={dialogs.openDeviceLink}
        />
      </Glass>
      <Glass className="flex flex-col rounded-panel px-4 py-1">
        {dialogs.install.installed ? null : (
          <PhoneRow
            icon={<Download {...ICON} />}
            label="Install Vault on this device"
            disabled={dialogs.install.mode === 'unavailable'}
            onClick={dialogs.install.start}
          />
        )}
        <PhoneRow icon={<LogOut {...ICON} />} label="Sign out of this device" sub="You'll need your password to come back." arrow={false} onClick={dialogs.openSignOut} />
        <Link to="/how-it-works" className={PHONE_ROW}>
          <RowBody icon={<Info {...ICON} />} label="How it works" />
        </Link>
      </Glass>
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
    <Page fill={!phone}>
      <PageHeader
        title="Settings"
        back={phone ? <BackButton label="Back to More" render={<Link to="/more" />} /> : undefined}
        actions={<SealedLink />}
      />
      {phone ? <PhoneSettings me={me} /> : <DesktopSettings me={me} />}
    </Page>
  )
}
