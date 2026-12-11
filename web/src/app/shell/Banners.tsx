import { Database, Pause, WifiOff } from 'lucide-react'
import { Button, Banner } from '@/components/ui'
import { formatBytes, percent } from '@/components/format'
import { messageForCode } from '@/lib/api'
import type { Me } from '@/lib/api'
import { useAppUpdate, useOnline } from '@/lib/state'

/** Account and connection notices that sit above every screen (docs/mockup/obsidian D-FilesStates): glass banners, amber, red. */
export function Banners({ me }: { me: Me }) {
  const online = useOnline()
  const reload = useAppUpdate((s) => s.reload)
  const pct = percent(me.used, me.quota)
  const full = me.quota !== null && me.used >= me.quota
  const near = me.quota !== null && !full && pct >= 90

  const list: React.ReactNode[] = []
  if (!online)
    list.push(
      <Banner key="offline" tone="warn" icon={<WifiOff className="size-5" aria-hidden="true" />}>
        No connection. You can browse what was already loaded; uploads continue when you&apos;re back.
      </Banner>,
    )
  if (me.disabled)
    list.push(
      <Banner key="paused" tone="warn" icon={<Pause className="size-5" aria-hidden="true" />}>
        {messageForCode('account_disabled')}
      </Banner>,
    )
  if (full && me.quota !== null)
    list.push(
      <Banner key="full" tone="danger" icon={<Database className="size-5" aria-hidden="true" />}>
        Your space is full ({formatBytes(me.used)} of {formatBytes(me.quota)}). Delete files or ask Louis for more.
      </Banner>,
    )
  if (near && me.quota !== null)
    list.push(
      <Banner key="near" tone="warn">
        Your space is {pct} % full ({formatBytes(me.used)} of {formatBytes(me.quota)}). Ask Louis for more.
      </Banner>,
    )
  if (reload)
    list.push(
      <Banner
        key="update"
        tone="neutral"
        action={
          <Button size="sm" variant="glass" onClick={reload}>
            Reload
          </Button>
        }
      >
        A new version of Vault is ready.
      </Banner>,
    )
  if (list.length === 0) return null
  return <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3 px-4 pt-3 md:px-8 md:pt-7">{list}</div>
}
