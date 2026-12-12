import { LogOut } from 'lucide-react'
import { useState } from 'react'
import { Button, HoverTip, IconButton, toast } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { DeviceChip } from '@/features/details/Downloads'
import { ago, TIME } from '@/features/details/lib'
import { api, messageFor, type Device } from '@/lib/api'
import { dayMonth, dayOf } from './model'
import { useRefreshActivity } from './queries'

function DeviceRow({ d }: { d: Device }) {
  const refresh = useRefreshActivity()
  const [busy, setBusy] = useState(false)
  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await what()
      toast(done)
      refresh()
    } catch (e) {
      toast.error(messageFor(e))
    } finally {
      setBusy(false)
    }
  }
  const fresh = !d.known && !d.this_device
  const state = d.this_device ? 'This device' : d.signed_in ? `Last seen ${ago(d.last_seen)}` : `Signed out · ${ago(d.last_seen)}`
  const signOut = () => void run(() => api.deviceSignOut(d.id), 'Signed out')
  return (
    <li className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <HoverTip
          side="top"
          content={
            <span className="flex flex-col gap-1 text-left font-normal">
              <b>{d.label}</b>
              <span>First seen {TIME(d.first_seen)}</span>
              <span>
                From <span className="font-mono">{d.ip}</span>
              </span>
            </span>
          }
        >
          <span tabIndex={0} aria-label={`${d.label}, first seen ${TIME(d.first_seen)} from ${d.ip}`} className={cn('rounded-chip', fresh && '[&>span]:text-gold')}>
            <DeviceChip device={d.label} />
          </span>
        </HoverTip>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="t-label v-clip">{d.label}</span>
          <span className={cn('v-row-meta v-clip leading-tight', fresh && '!text-gold')}>{fresh ? `New · ${dayMonth(dayOf(d.first_seen))}` : state}</span>
        </span>
        {d.signed_in && !d.this_device && !fresh ? (
          <IconButton variant="quiet" size="phone" aria-label={`Sign out ${d.label}`} tip="Sign it out" tipSide="top" className="size-10 flex-none" disabled={busy} onClick={signOut}>
            <LogOut className="size-5" aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {/* a new device: the two answers side by side, in words */}
      {fresh ? (
        <div className="flex gap-2">
          <Button variant="glass" size="sm" className="flex-1" disabled={busy} onClick={() => void run(() => api.deviceKnown(d.id), 'Confirmed as yours')}>
            It was me
          </Button>
          {d.signed_in ? (
            <Button variant="glass" size="sm" className="flex-1" aria-label={`Sign out ${d.label}`} icon={<LogOut className="size-4" aria-hidden="true" />} disabled={busy} onClick={signOut}>
              Sign it out
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

/** The member's devices: this one first, a new one in gold with "It was me", and a way to sign any other one out. */
export function DevicesPanel({ devices, className }: { devices: Device[]; className?: string }) {
  const list = [...devices].sort((a, b) => Number(b.this_device) - Number(a.this_device) || Number(a.known) - Number(b.known) || b.last_seen - a.last_seen)
  return (
    <section aria-label="Your devices" className={cn('v-glass v-panel flex flex-none flex-col gap-4 !p-4 md:!p-5', className)}>
      <h2 className="t-heading">Your devices</h2>
      <ul className="flex flex-col gap-3.5">
        {list.map((d) => (
          <DeviceRow key={d.id} d={d} />
        ))}
      </ul>
    </section>
  )
}
