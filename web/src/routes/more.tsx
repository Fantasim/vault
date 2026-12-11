import { Link } from '@tanstack/react-router'
import { ChevronRight, Download, Info, LogOut, Settings, Trash2, Users, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { signOut } from '@/app/auth/actions'
import { Page, PageHeader } from '@/components/page'
import { HOW_IT_WORKS } from '@/features/files/SidePanels'
import { useMe } from '@/lib/api'
import { useCounts, useInstall } from '@/lib/state'

const ROW = 'v-row !h-auto min-h-16 w-full py-2 pr-3 pl-2 text-left'

function Row({ icon: Icon, children, aside, caption, chevron = true }: { icon: LucideIcon; children: string; aside?: string; caption?: string; chevron?: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="v-chip">
        <Icon size={22} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="v-row-name">{children}</span>
        {caption ? <small className="t-small text-text-muted whitespace-normal">{caption}</small> : null}
      </span>
      {aside ? <span className="v-dot !static">{aside}</span> : null}
      {chevron ? <ChevronRight className="size-5 text-text-muted" aria-hidden="true" /> : <span />}
    </>
  )
}

function Group({ children }: { children: ReactNode }) {
  return <div className="v-glass flex flex-col gap-0 rounded-panel p-1.5">{children}</div>
}

/** The phone's More tab: Recently deleted, Settings, Admin, Install, How it works, Sign out of this device (docs/mockup/obsidian M-More). */
export default function MoreRoute() {
  const me = useMe().data
  const bin = useCounts((s) => s.bin)
  const binKnownEmpty = useCounts((s) => s.known && s.bin === 0)
  const install = useInstall()
  if (!me) return null
  const showInstall = !install.installed
  return (
    <Page className="md:max-w-xl">
      <PageHeader title="More" />
      <nav aria-label="More" className="flex flex-col gap-4">
        <Group>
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
              <Row icon={Users}>Admin</Row>
            </Link>
          ) : null}
        </Group>
        <Group>
          {showInstall ? (
            <Link to="/settings" hash="device" className={ROW}>
              <Row icon={Download}>Install Vault</Row>
            </Link>
          ) : null}
          <Link to={HOW_IT_WORKS} className={ROW}>
            <Row icon={Info}>How it works</Row>
          </Link>
        </Group>
        <Group>
          <button type="button" className={ROW} onClick={() => void signOut()}>
            <Row icon={LogOut} caption="You’ll need your password to come back." chevron={false}>
              Sign out of this device
            </Row>
          </button>
        </Group>
      </nav>
    </Page>
  )
}
