import { useRef, useState, type PointerEvent } from 'react'
import { cn } from '@/components/ui/cn'

export interface ScrubberMonth {
  key: string // "2026-07"
  label: string // "July 2026"
}

/** The year of a month key. */
const yearOf = (m: ScrubberMonth) => m.key.slice(0, 4)

/**
 * The year and month scrubber beside the grid (docs/mockup D-Photos): a slim glass column with one tick per month,
 * grouped under their year. The month on screen has the long white tick; pointing at, focusing or dragging over a tick
 * names its month. Click, drag or the arrow keys on a tick jump the grid to that month.
 */
export function MonthScrubber({
  months,
  active,
  onJump,
  className,
}: {
  months: ScrubberMonth[]
  /** Index in `months` of the month at the top of the grid */
  active: number
  onJump: (index: number) => void
  className?: string
}) {
  const [hint, setHint] = useState<number | null>(null)
  const dragging = useRef(false)
  const last = useRef(-1)

  const years: { year: string; first: number; months: ScrubberMonth[] }[] = []
  months.forEach((m, i) => {
    const year = yearOf(m)
    const tail = years[years.length - 1]
    if (tail && tail.year === year) tail.months.push(m)
    else years.push({ year, first: i, months: [m] })
  })

  function under(e: PointerEvent): number | undefined {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-month]')
    return el ? Number(el.dataset.month) : undefined
  }
  function go(i: number | undefined) {
    if (i === undefined || i === last.current) return
    last.current = i
    setHint(i)
    onJump(i)
  }

  return (
    <nav
      aria-label="Jump to a month"
      className={cn('v-glass flex w-16 shrink-0 touch-none select-none flex-col items-center justify-between gap-3 rounded-[28px] py-[18px]', className)}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        dragging.current = true
        last.current = -1
        e.currentTarget.setPointerCapture(e.pointerId)
        go(under(e))
      }}
      onPointerMove={(e) => {
        if (dragging.current) go(under(e))
      }}
      onPointerUp={() => {
        dragging.current = false
        setHint(null)
      }}
      onPointerCancel={() => {
        dragging.current = false
        setHint(null)
      }}
    >
      {years.map((y) => (
        <div key={y.year} className="flex min-h-0 flex-col items-center gap-2">
          <span className="shrink-0 text-caption text-text-muted">{y.year}</span>
          <div className="flex min-h-0 flex-col items-center">
            {y.months.map((m, k) => {
              const i = y.first + k
              const here = i === active
              return (
                <button
                  key={m.key}
                  type="button"
                  data-month={i}
                  aria-label={m.label}
                  aria-current={here ? 'true' : undefined}
                  className="relative flex h-2.5 min-h-1 w-10 items-center justify-center"
                  onClick={() => onJump(i)}
                  onPointerEnter={(e) => e.pointerType === 'mouse' && setHint(i)}
                  onPointerLeave={() => !dragging.current && setHint((h) => (h === i ? null : h))}
                  onFocus={(e) => e.currentTarget.matches(':focus-visible') && setHint(i)}
                  onBlur={() => setHint((h) => (h === i ? null : h))}
                >
                  <span
                    aria-hidden="true"
                    className={cn('relative block h-[3px] rounded-[3px] transition-[width,background-color] duration-150 ease-out', here || hint === i ? 'w-[22px] bg-text' : 'w-3 bg-hairline-strong')}
                  >
                    {hint === i ? <span className="v-tip v-float absolute top-1/2 right-[calc(100%+14px)] -translate-y-1/2">{m.label}</span> : null}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </nav>
  )
}
