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

interface GridProps<T> {
  items: T[]
  keyOf: (t: T) => string
  render: (t: T) => ReactNode
  /** Smallest cell width in px; 0 draws a list (one column) */
  minWidth: number
  /** Space between cells, px (16 for tiles, 4 for list rows) */
  gap?: number
  /** Height of a row in px; "square" makes every cell as tall as it is wide */
  rowHeight: number | 'square'
  className?: string
  label: string
  /** The element that scrolls, for the virtual window (the page's scroll area) */
  scroller: HTMLElement | null
}

/**
 * A grid (or, with minWidth 0, a single-column list) of items. Small sets are a plain CSS grid; big ones are
 * virtualised against the scroll area so 100 000 photos stay smooth.
 */
export function ItemGrid<T>(props: GridProps<T>) {
  const { items, keyOf, render, minWidth, gap = 16, className, label, scroller } = props
  const virtual = items.length > VIRTUAL_FROM && typeof ResizeObserver !== 'undefined' && scroller !== null
  if (virtual) return <VirtualItems {...props} gap={gap} scroller={scroller} />
  return (
    <div
      role="list"
      aria-label={label}
      className={cn(minWidth === 0 && 'flex flex-col', className)}
      style={minWidth ? { display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${minWidth}px, 1fr))`, gap } : { gap }}
    >
      {items.map((t) => (
        <div role="listitem" key={keyOf(t)} className="min-w-0">
          {render(t)}
        </div>
      ))}
    </div>
  )
}

function VirtualItems<T>({ items, keyOf, render, minWidth, gap, rowHeight, className, label, scroller }: GridProps<T> & { gap: number; scroller: HTMLElement }) {
  const host = useRef<HTMLDivElement>(null)
  const width = useWidth(host)
  const cols = minWidth === 0 ? 1 : Math.max(1, Math.floor((width + gap) / (minWidth + gap)))
  const rows = Math.ceil(items.length / cols)
  const [margin, setMargin] = useState(0)
  useEffect(() => {
    const el = host.current
    if (!el) return
    setMargin(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop)
  }, [width, scroller])
  const estimate = rowHeight === 'square' ? Math.round((width - gap * (cols - 1)) / cols) : rowHeight
  const v = useVirtualizer({
    count: rows,
    getScrollElement: () => scroller,
    estimateSize: () => Math.max(estimate, 40),
    overscan: 4,
    scrollMargin: margin,
    gap,
  })
  return (
    <div ref={host} role="list" aria-label={label} className={cn('relative', className)} style={{ height: v.getTotalSize() }}>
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
