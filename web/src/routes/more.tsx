import { Link } from '@tanstack/react-router'
import { ChevronRight, Download, LogOut, Settings, Shield, Trash2, type LucideIcon } from 'lucide-react'
import { signOut } from '@/app/auth/actions'
import { Page, PageHeader } from '@/components/page'
import { formatBytes, percent } from '@/components/format'
import { SpaceUsage } from '@/components/space-usage'
import { useMe } from '@/lib/api'
import { useCounts, useInstall } from '@/lib/state'

function Row({ icon: Icon, children, aside }: { icon: LucideIcon; children: string; aside?: string }) {
  return (
    <>
      <Icon className="size-5 text-text-2" aria-hidden="true" />
      <span className="flex-1 text-left">{children}</span>
      {aside ? <span className="text-small text-muted">{aside}</span> : null}
      <ChevronRight className="size-5 text-faint" aria-hidden="true" />
    </>
  )
}

const ROW = 'flex min-h-14 w-full items-center gap-3 px-4 text-text no-underline hover:bg-white/5'

/** The phone's More tab: Recently deleted, Settings, Admin, Install, Sign out of this device (docs/mockup M-More). */
export default function MoreRoute() {
  const me = useMe().data
  const bin = useCounts((s) => s.bin)
  const binKnownEmpty = useCounts((s) => s.known && s.bin === 0)
  const install = useInstall()
  if (!me) return null
  return (
    <Page className="md:max-w-xl">
      <PageHeader title="More" />
      <section className="flex flex-col gap-2 rounded-panel border border-border bg-surface p-4" aria-label="Your space">
        <div className="text-small text-text-2">Your space</div>
        <SpaceUsage used={me.used} quota={me.quota} bin={me.bin} adding={me.adding ?? 0} />
      </section>
      <nav aria-label="More" className="flex flex-col divide-y divide-border overflow-hidden rounded-panel border border-border bg-surface">
        {binKnownEmpty ? null : (
          <Link to="/bin" className={ROW}>
            <Row icon={Trash2} aside={bin > 0 ? String(bin) : undefined}>
              Recently deleted
            </Row>
          </Link>
        )}
        <Link to="/settings" className={ROW}>
          <Row icon={Settings}>Settings</Row>
        </Link>
        {me.user.admin ? (
          <Link to="/admin" className={ROW}>
            <Row icon={Shield}>Admin</Row>
          </Link>
        ) : null}
        {!install.installed ? (
          <Link to="/settings" hash="device" className={ROW}>
            <Row icon={Download}>Install Vault</Row>
          </Link>
        ) : null}
        <button type="button" className={ROW} onClick={() => void signOut()}>
          <Row icon={LogOut}>Sign out of this device</Row>
        </button>
      </nav>
    </Page>
  )
}
