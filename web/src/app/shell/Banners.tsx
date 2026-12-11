import { Button, Banner } from '@/components/ui'
import { formatBytes, percent } from '@/components/format'
import { messageForCode } from '@/lib/api'
import type { Me } from '@/lib/api'
import { useAppUpdate, useOnline } from '@/lib/state'

/** Account and connection notices that sit above every screen (docs/mockup D-FilesStates). */
export function Banners({ me }: { me: Me }) {
  const online = useOnline()
  const reload = useAppUpdate((s) => s.reload)
  const pct = percent(me.used, me.quota)
  const full = me.quota !== null && me.used >= me.quota
  const near = me.quota !== null && !full && pct >= 90

  const list: React.ReactNode[] = []
  if (!online)
    list.push(
      <Banner key="offline" tone="warn">
        No connection. You can browse what was already loaded; uploads continue when you&apos;re back.
      </Banner>,
    )
  if (me.disabled)
    list.push(
      <Banner key="paused" tone="warn">
        {messageForCode('account_disabled')}
      </Banner>,
    )
  if (full && me.quota !== null)
    list.push(
      <Banner key="full" tone="error">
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
        tone="info"
        action={
          <Button size="sm" variant="secondary" onClick={reload}>
            Reload
          </Button>
        }
      >
        A new version of Vault is ready.
      </Banner>,
    )
  if (list.length === 0) return null
  return <div className="flex flex-col gap-3 px-4 pt-4 md:px-8">{list}</div>
}
