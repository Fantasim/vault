import { Link } from '@tanstack/react-router'
import { KeyRound, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { BackButton, Page, PageHeader, SealedLink } from '@/components/page'
import { Button, Help, Skeleton, toast } from '@/components/ui'
import { PasswordDialog } from '@/app/settings/PasswordDialog'
import { api, messageFor, useMe } from '@/lib/api'
import { useIsPhone, useMinWidth } from '@/lib/viewport'
import { ActivityCalendar, CalendarScale } from './Calendar'
import { DevicesPanel } from './Devices'
import { EventList } from './EventList'
import { DAY_MS, dayName, dayOf, dayStart, verdict } from './model'
import { useActivitySummary, useRefreshActivity } from './queries'
import { useActivityDay } from './store'
import { VerdictLine } from './Verdict'

const CELL = 13
const GAP = 3

/** How many weeks fit the width of the element given to the returned setter (12 at least, a year at most). */
function useWeeks(): [(el: HTMLDivElement | null) => void, number] {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const [weeks, setWeeks] = useState(20)
  useLayoutEffect(() => {
    if (!el) return
    const fit = () => setWeeks(Math.max(12, Math.min(53, Math.floor((el.clientWidth + GAP) / (CELL + GAP)))))
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, weeks]
}

/**
 * Activity: the verdict with "It was me" and "Change password" beside it, the year as a mosaic, every line of the day
 * picked (or of all days), and the member's devices. docs/mockup/obsidian D-Activity-Page.
 */
export function ActivityPage() {
  const phone = useIsPhone()
  const wide = useMinWidth(1024)
  const me = useMe().data
  const q = useActivitySummary()
  const refresh = useRefreshActivity()
  const day = useActivityDay((s) => s.day)
  const setDay = useActivityDay((s) => s.set)
  const [password, setPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [host, weeks] = useWeeks()
  const today = dayOf(Date.now())
  useEffect(() => () => useActivityDay.getState().set(null), [])

  const v = q.data ? verdict(q.data, today) : null
  const itWasMe = async () => {
    if (!v) return
    setBusy(true)
    try {
      await Promise.all(v.unknown.map((d) => api.deviceKnown(d.id)))
      if (v.failed) await api.ackActivity()
      toast('Noted: it was you')
      refresh()
    } catch (e) {
      toast.error(messageFor(e))
    } finally {
      setBusy(false)
    }
  }

  const top = (
    <section aria-label="The last year" className="v-glass v-panel flex flex-none flex-col gap-4 !p-4 md:gap-5 md:!p-6">
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : q.isError || !q.data || !v ? (
        <p role="alert" className="t-small text-danger">
          {messageFor(q.error)}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <VerdictLine v={v} big />
            {v.tone === 'alert' ? (
              <div className="flex gap-3 max-md:w-full max-md:[&>*]:flex-1">
                <Button variant="glass" disabled={busy} onClick={() => void itWasMe()}>
                  It was me
                </Button>
                <Button icon={<KeyRound className="size-5" aria-hidden="true" />} onClick={() => setPassword(true)}>
                  Change password
                </Button>
              </div>
            ) : null}
          </div>
          <div ref={host} className="flex min-w-0 flex-col gap-2">
            <ActivityCalendar days={q.data.days} weeks={weeks} today={today} cell={CELL} gap={GAP} months selected={day} onSelect={(d) => setDay(d === day ? null : d)} />
            <div className="flex items-center justify-end gap-4 text-small leading-none text-text-muted">
              <CalendarScale cell={CELL} />
              <span className="flex items-center gap-1.5">
                <i aria-hidden="true" data-level="2" data-alert="true" className="v-day" style={{ width: CELL, height: CELL }} />
                To check
              </span>
            </div>
          </div>
        </>
      )}
    </section>
  )

  const list = (
    <section aria-label="What was done" className="v-glass v-panel flex min-h-0 flex-1 flex-col gap-2 !p-4 !pb-0 max-md:max-h-[75dvh] max-md:flex-none md:!px-6 md:!pt-6">
      <div className="flex min-h-11 flex-none items-center gap-2 px-1 md:px-2.5">
        <h2 className="t-heading min-w-0 flex-1 truncate">{day === null ? 'Everything, newest first' : dayName(day, today)}</h2>
        {day === null ? null : (
          <Button variant="glass" size="sm" icon={<X className="size-4" aria-hidden="true" />} onClick={() => setDay(null)}>
            All days
          </Button>
        )}
      </div>
      <EventList key={day ?? 'all'} today={today} from={day === null ? undefined : dayStart(day)} to={day === null ? undefined : dayStart(day) + DAY_MS} />
    </section>
  )

  const devices = q.data ? <DevicesPanel devices={q.data.devices} /> : null

  return (
    <Page fill={!phone}>
      <PageHeader
        title="Activity"
        back={phone ? <BackButton label="Back to More" render={<Link to="/more" />} /> : <BackButton label="Back to My files" render={<Link to="/" />} />}
        aside={
          <Help label="About your activity">
            <p>What was done on your account, from every device: signing in, files added, opened, downloaded, deleted, and shared links.</p>
            <p>Only you see it, not even Louis. It is kept for one year.</p>
            <p>Gold means it was not this device. If something wasn&apos;t you, change your password: every other device is then signed out.</p>
          </Help>
        }
        actions={<SealedLink />}
      />
      {wide ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_336px] gap-6">
          <main className="flex min-h-0 min-w-0 flex-col gap-4">
            {top}
            {list}
          </main>
          <aside className="flex min-h-0 flex-col gap-4">{devices}</aside>
        </div>
      ) : (
        <main className="flex min-h-0 flex-1 flex-col gap-4">
          {top}
          {devices}
          {list}
        </main>
      )}
      {me ? <PasswordDialog me={me} open={password} onOpenChange={setPassword} /> : null}
    </Page>
  )
}
