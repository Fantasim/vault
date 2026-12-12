import { Link } from '@tanstack/react-router'
import { Activity, ArrowDownToLine, ChevronRight, Download, Info, Link2, LogOut, QrCode, Settings, Trash2, Users, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Page, PageHeader } from '@/components/page'
import { Glass } from '@/components/ui'
import { DeviceLinkHost } from '@/app/settings/DeviceLinkHost'
import { useInstallFlow } from '@/app/settings/InstallFlow'
import { DEVICE_LINK_SUB, OFFLINE_SUB } from '@/app/settings/options'
import { SignOutDialog } from '@/app/settings/SignOutDialog'
import { useMe } from '@/lib/api'
import { useCounts, useOnline } from '@/lib/state'
import { useStandingCount } from '@/features/share/queries'
import { linksSub } from '@/features/share/words'
import { toCheck } from '@/features/activity/model'
import { useActivitySummary } from '@/features/activity/queries'

const ROW = 'v-row !h-auto min-h-16 w-full cursor-pointer !py-2 !pr-3 !pl-2 text-left'

function Body({ icon: Icon, label, sub, count, arrow = true }: { icon: LucideIcon; label: string; sub?: string; count?: number; arrow?: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="v-chip">
        <Icon size={24} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="v-row-name">{label}</span>
        {sub ? <small className="text-[14px] leading-[1.3] font-normal text-text-muted">{sub}</small> : null}
      </span>
      {count ? (
        <span aria-hidden="true" className="v-dot !static">
          {count > 99 ? '99+' : count}
        </span>
      ) : (
        <span />
      )}
      {arrow ? <ChevronRight size={22} className="text-text-muted" aria-hidden="true" /> : <span />}
    </>
  )
}

function Group({ children }: { children: ReactNode }) {
  return <Glass className="flex flex-col gap-0 rounded-panel p-1.5">{children}</Glass>
}

/**
 * The phone's More tab: Recently deleted, Settings, Admin, Sign in on another device, Install, How it works, Sign out
 * of this device (docs/mockup/obsidian M-More).
 */
export default function MoreRoute() {
  const me = useMe().data
  const bin = useCounts((s) => s.bin)
  const binKnownEmpty = useCounts((s) => s.known && s.bin === 0)
  const install = useInstallFlow()
  const [signOut, setSignOut] = useState(false)
  const [deviceLink, setDeviceLink] = useState(false)
  const online = useOnline()
  const links = useStandingCount()
  const check = toCheck(useActivitySummary().data)
  if (!me) return null
  return (
    <Page className="md:max-w-xl">
      <PageHeader title="More" />
      <nav aria-label="More" className="flex flex-col gap-3">
        <Group>
          {binKnownEmpty ? null : (
            <Link to="/bin" className={ROW}>
              <Body icon={Trash2} label="Recently deleted" count={bin} />
            </Link>
          )}
          <Link to="/downloads" className={ROW}>
            <Body icon={ArrowDownToLine} label="Downloads" sub="What was downloaded, and from where" />
          </Link>
          <Link to="/activity" className={ROW} aria-label={check ? `Activity, ${check} to check` : undefined}>
            <Body icon={Activity} label="Activity" sub={check ? 'Something to check' : 'What each device did'} count={check} />
          </Link>
          <Link to="/shared" className={ROW}>
            <Body icon={Link2} label="Shared links" sub={linksSub(links)} />
          </Link>
          <Link to="/settings" className={ROW}>
            <Body icon={Settings} label="Settings" />
          </Link>
          {me.user.admin ? (
            <Link to="/admin" className={ROW}>
              <Body icon={Users} label="Admin" />
            </Link>
          ) : null}
        </Group>
        <Group>
          <button type="button" className={ROW} disabled={!online} onClick={() => setDeviceLink(true)}>
            <Body icon={QrCode} label="Sign in on another device" sub={online ? DEVICE_LINK_SUB : OFFLINE_SUB} />
          </button>
          {install.installed ? null : (
            <button type="button" className={ROW} disabled={install.mode === 'unavailable'} onClick={install.start}>
              <Body icon={Download} label="Install Vault" />
            </button>
          )}
          <Link to="/how-it-works" className={ROW}>
            <Body icon={Info} label="How it works" />
          </Link>
        </Group>
        <Group>
          <button type="button" className={ROW} onClick={() => setSignOut(true)}>
            <Body icon={LogOut} label="Sign out of this device" sub="You'll need your password to come back." arrow={false} />
          </button>
        </Group>
      </nav>
      <SignOutDialog open={signOut} onOpenChange={setSignOut} />
      <DeviceLinkHost open={deviceLink} onClose={() => setDeviceLink(false)} />
      {install.dialogs}
    </Page>
  )
}
