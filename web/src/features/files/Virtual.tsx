import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

/** Above this many items a folder is drawn with a virtual window (only what is on screen is in the page). */
export const VIRTUAL_FROM = 300

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

/**
 * A grid (or, with minWidth 0, a single-column list) of items. Small sets are a plain CSS grid; big ones are
 * virtualised against the page's scroll container (#content) so 100 000 photos stay smooth.
 */
export function ItemGrid<T>({
  items,
  keyOf,
  render,
  minWidth,
  gap = 14,
  className,
  label,
}: {
  items: T[]
  keyOf: (t: T) => string
  render: (t: T) => ReactNode
  /** Smallest card width in px; 0 draws a list */
  minWidth: number
  gap?: number
  className?: string
  label: string
}) {
  const virtual = items.length > VIRTUAL_FROM && typeof ResizeObserver !== 'undefined'
  if (!virtual) {
    return (
      <div
        role="list"
        aria-label={label}
        className={cn(minWidth === 0 && 'overflow-hidden rounded-control border border-border bg-surface [&>*+*]:border-t [&>*+*]:border-border', className)}
        style={minWidth ? { display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${minWidth}px, 1fr))`, gap } : undefined}
      >
        {items.map((t) => (
          <div role="listitem" key={keyOf(t)} className="min-w-0">
            {render(t)}
          </div>
        ))}
      </div>
    )
  }
  return <VirtualItems items={items} keyOf={keyOf} render={render} minWidth={minWidth} gap={gap} className={className} label={label} />
}

function VirtualItems<T>({ items, keyOf, render, minWidth, gap = 14, className, label }: Parameters<typeof ItemGrid<T>>[0]) {
  const host = useRef<HTMLDivElement>(null)
  const width = useWidth(host)
  const cols = minWidth === 0 ? 1 : Math.max(1, Math.floor((width + gap) / (minWidth + gap)))
  const rows = Math.ceil(items.length / cols)
  const [margin, setMargin] = useState(0)
  useEffect(() => {
    const scroller = document.getElementById('content')
    const el = host.current
    if (!el || !scroller) return
    setMargin(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop)
  }, [width])
  const v = useVirtualizer({
    count: rows,
    getScrollElement: () => document.getElementById('content'),
    estimateSize: () => (minWidth === 0 ? 56 : Math.round(minWidth * 0.75) + 70),
    overscan: 4,
    scrollMargin: margin,
    gap,
  })
  return (
    <div ref={host} role="list" aria-label={label} className={cn('relative', minWidth === 0 && 'rounded-control border border-border bg-surface', className)} style={{ height: v.getTotalSize() }}>
      {v.getVirtualItems().map((row) => (
        <div
          key={row.key}
          data-index={row.index}
          ref={v.measureElement}
          className="absolute inset-x-0 top-0"
          style={{
            transform: `translateY(${row.start - v.options.scrollMargin}px)`,
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gap,
          }}
        >
          {items.slice(row.index * cols, row.index * cols + cols).map((t) => (
            <div role="listitem" key={keyOf(t)} className="min-w-0">
              {render(t)}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
