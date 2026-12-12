import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { buttonStyles, Help, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { messageFor } from '@/lib/api'
import { ActivityCalendar, CalendarScale } from './Calendar'
import { dayMonth, dayOf, verdict, weekdayOf } from './model'
import { useActivitySummary } from './queries'
import { useActivityDay } from './store'
import { VerdictLine } from './Verdict'

/** Weeks the home panel shows: what fits the 336 px column. */
const WEEKS = 20

/**
 * The Activity panel of the folder screen's right column: one line that says whether anything waits to be confirmed,
 * the last 20 weeks as a mosaic (a day says what was done under the pointer; pressing it opens that day), and the way
 * to everything.
 */
export function ActivityPanel({ className }: { className?: string }) {
  const q = useActivitySummary()
  const navigate = useNavigate()
  const pick = useActivityDay((s) => s.set)
  const today = dayOf(Date.now())
  const first = today - weekdayOf(today) - 7 * (WEEKS - 1)
  return (
    <section aria-label="Activity" className={cn('v-glass v-panel flex flex-none flex-col gap-3.5 !p-5', className)}>
      <h2 className="t-heading flex items-center gap-1">
        Activity
        <Help label="About your activity">
          <p>What was done on your account, day by day, from every device. Only you see it, not even Louis.</p>
          <p>A gold day has something to check: a device you have not confirmed, or a wrong password.</p>
          <p>If it wasn&apos;t you, change your password: every other device is then signed out.</p>
        </Help>
      </h2>
      {q.isLoading ? (
        <Skeleton className="h-44" />
      ) : q.isError || !q.data ? (
        <p role="alert" className="t-small text-danger">
          {messageFor(q.error)}
        </p>
      ) : (
        <>
          <VerdictLine v={verdict(q.data, today)} />
          <ActivityCalendar
            days={q.data.days}
            weeks={WEEKS}
            today={today}
            className="self-center"
            onSelect={(day) => {
              pick(day)
              void navigate({ to: '/activity' })
            }}
          />
          <div className="flex items-center justify-between text-small leading-none text-text-muted">
            <span>{dayMonth(first)}</span>
            <CalendarScale />
            <span>Today</span>
          </div>
        </>
      )}
      <Link to="/activity" onClick={() => pick(null)} className={cn(buttonStyles({ variant: 'glass', block: true }), 'h-11 flex-none')}>
        See everything
        <ChevronRight className="size-[18px]" aria-hidden="true" />
      </Link>
    </section>
  )
}
