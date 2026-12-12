import { useMemo, useRef } from 'react'
import { HoverTip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import type { ActivityDay } from '@/lib/api'
import { calendar, dayLines, dayName, monthIndex, monthOf, type Cell } from './model'

/** What floats over a day: its name, then what was done, the part to check in gold. */
function DayTip({ c, today }: { c: Cell; today: number }) {
  return (
    <span className="flex flex-col gap-1 text-left">
      <b>{dayName(c.day, today)}</b>
      {dayLines(c).map((l) => (
        <span key={l.text} className={cn('font-normal', l.gold ? 'text-gold' : 'text-text-muted')}>
          {l.text}
        </span>
      ))}
    </span>
  )
}

/**
 * The mosaic: one square per day, a column per week (Monday on top), today in the last column. A day is darker the
 * more was done; a day with something to check (a new device, a wrong password) is gold. Each square says its day on
 * hover, focus and tap, and picks that day when pressed. One square takes the Tab key; the arrows move between days.
 */
export function ActivityCalendar({
  days,
  weeks,
  today,
  cell = 11,
  gap = 3,
  selected,
  onSelect,
  months,
  className,
}: {
  days: ActivityDay[]
  weeks: number
  today: number
  /** Side of a square, px */
  cell?: number
  gap?: number
  selected?: number | null
  onSelect?: (day: number) => void
  /** Month names under the columns where a month starts */
  months?: boolean
  className?: string
}) {
  const grid = useMemo(() => calendar(days, weeks, today), [days, weeks, today])
  const host = useRef<HTMLDivElement>(null)
  const tabbed = selected ?? today
  const move = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -7 : e.key === 'ArrowRight' ? 7 : e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!step) return
    const from = Number((e.target as HTMLElement).dataset.day)
    if (!Number.isFinite(from)) return
    const next = host.current?.querySelector<HTMLElement>(`[data-day="${from + step}"]`)
    if (next) {
      e.preventDefault()
      next.focus()
    }
  }
  const labels = months
    ? grid.flatMap((col, w) => {
        const first = col[0]
        const before = w > 0 ? grid[w - 1]![0] : null
        if (!first || (before && monthIndex(before.day) === monthIndex(first.day))) return []
        // the first column's month is named only when the next month does not start right after it (the names would touch)
        if (w === 0 && grid[2]?.[0] && monthIndex(grid[2][0].day) !== monthIndex(first.day)) return []
        return [{ w, name: monthOf(first.day) }]
      })
    : []
  return (
    <div className={cn('flex w-fit max-w-full flex-col gap-2', className)}>
      <div
        ref={host}
        role="group"
        aria-label={`What was done each day, the last ${weeks} weeks`}
        onKeyDown={move}
        className="grid grid-flow-col"
        style={{ gridTemplateRows: `repeat(7, ${cell}px)`, gridAutoColumns: `${cell}px`, gap }}
      >
        {grid.flatMap((col) =>
          col.map((c, i) =>
            c ? (
              <HoverTip key={c.day} content={<DayTip c={c} today={today} />} side="top">
                <button
                  type="button"
                  data-day={c.day}
                  data-level={c.level}
                  data-alert={c.alert > 0 || undefined}
                  aria-pressed={onSelect ? selected === c.day : undefined}
                  aria-label={`${dayName(c.day, today)}: ${dayLines(c)
                    .map((l) => l.text)
                    .join(', ')}`}
                  tabIndex={c.day === tabbed ? 0 : -1}
                  onClick={() => onSelect?.(c.day)}
                  className="v-day"
                />
              </HoverTip>
            ) : (
              <span key={`blank-${i}`} aria-hidden="true" />
            ),
          ),
        )}
      </div>
      {months ? (
        <div aria-hidden="true" className="relative h-4 text-small leading-none text-text-muted">
          {labels.map((l) => (
            // a month that starts in the last columns is written from the right edge, so its name stays inside
            <span key={l.w} className="absolute top-0" style={l.w >= grid.length - 2 ? { right: 0 } : { left: l.w * (cell + gap) }}>
              {l.name}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** "Less ▢▢▢▢▢ More": what the shades mean, and gold. */
export function CalendarScale({ cell = 11, className }: { cell?: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('flex items-center gap-1.5 text-small leading-none text-text-muted', className)}>
      Less
      <span className="flex gap-[3px]">
        {[0, 1, 2, 3, 4].map((l) => (
          <i key={l} data-level={l} className="v-day" style={{ width: cell, height: cell }} />
        ))}
      </span>
      More
    </span>
  )
}
