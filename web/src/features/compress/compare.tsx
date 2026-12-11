import { ReactCompareSlider, ReactCompareSliderImage } from 'react-compare-slider'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronsLeftRight, ChevronsUpDown, Minus, Pause, Play, Plus } from 'lucide-react'
import { IconButton, Tip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { clampZoom, realScale, stepZoom, zoomLabel, type Zoom } from './zoom'

export type { Zoom } from './zoom'

/**
 * Before/after photo slider that fills its frame. It opens at 100 % (real pixels), the size where the loss shows;
 * "Fit" shows the whole picture. Zoom with the buttons, + and - keys, Ctrl+wheel or a pinch; move around by dragging
 * the picture, with the scroll wheel or the arrow keys; move the dividing line by its handle or with the arrow keys
 * while the handle has focus. Both pictures are laid out at the original's pixel size so the two halves line up.
 */
export function PhotoCompare({
  beforeUrl,
  afterUrl,
  origW,
  origH,
  zoom,
  onZoom,
  labelBefore,
  labelAfter,
  name,
  portrait,
  className,
}: {
  beforeUrl: string
  afterUrl: string
  origW: number
  origH: number
  zoom: Zoom
  onZoom: (z: Zoom) => void
  labelBefore: string
  labelAfter: string
  /** The file being compared, shown at the bottom left */
  name?: string
  /** The dividing line lies across (original on top, smaller below): the phone layout */
  portrait?: boolean
  className?: string
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState({ w: 0, h: 0 })
  const real = realScale()

  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const measure = () => setFrame({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fit = frame.w > 0 && frame.h > 0 && origW > 0 && origH > 0 ? Math.min(frame.w / origW, frame.h / origH) : 1
  const scale = zoom === 'fit' ? fit : zoom
  const w = Math.max(1, Math.round(origW * scale))
  const h = Math.max(1, Math.round(origH * scale))

  // Keep what is in the middle of the frame in the middle when the zoom changes; start centred on a new photo.
  const centre = useRef<{ fx: number; fy: number } | null>(null)
  const change = useCallback(
    (next: Zoom) => {
      const el = viewport.current
      if (el && el.scrollWidth > 0 && el.scrollHeight > 0) {
        centre.current = {
          fx: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
          fy: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
        }
      }
      onZoom(next)
    },
    [onZoom],
  )
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    const c = centre.current ?? { fx: 0.5, fy: 0.5 }
    centre.current = null
    el.scrollLeft = c.fx * el.scrollWidth - el.clientWidth / 2
    el.scrollTop = c.fy * el.scrollHeight - el.clientHeight / 2
  }, [scale, w, h, beforeUrl])

  // Ctrl/Cmd + wheel zooms (a pinch on a trackpad arrives as the same event). Needs a non-passive listener.
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      change(clampZoom(scale * Math.exp(-e.deltaY * 0.0025), real))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [scale, real, change])

  // Drag the picture to move around; two fingers pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const pinch = useRef<{ d: number; scale: number } | null>(null)
  const dist = () => {
    const [a, b] = [...pointers.current.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  const startPan = (x: number, y: number) => {
    const el = viewport.current
    if (el) pan.current = { x, y, left: el.scrollLeft, top: el.scrollTop }
  }

  const isFit = zoom === 'fit'
  const atReal = !isFit && Math.abs(scale - real) < 1e-6

  return (
    <div className={cn('relative min-h-0 flex-1 overflow-hidden rounded-tile border border-hairline-strong bg-bg', className)} data-testid="compare-frame">
      <div
        ref={viewport}
        role="group"
        tabIndex={0}
        aria-label="Photo comparison. Drag the line to compare. Plus and minus zoom, the arrow keys move around."
        className="absolute inset-0 flex cursor-grab touch-none overflow-auto outline-offset-[-3px] active:cursor-grabbing"
        onPointerDown={(e) => {
          if (e.target instanceof Element && e.target.closest('[data-rcs="handle-root"]')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
          if (pointers.current.size === 1) startPan(e.clientX, e.clientY)
          else if (pointers.current.size === 2) {
            pan.current = null
            pinch.current = { d: dist(), scale }
          }
        }}
        onPointerMove={(e) => {
          if (!pointers.current.has(e.pointerId)) return
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
          const el = viewport.current
          if (pinch.current && pointers.current.size === 2 && pinch.current.d > 0) {
            change(clampZoom(pinch.current.scale * (dist() / pinch.current.d), real))
          } else if (pan.current && el) {
            el.scrollLeft = pan.current.left - (e.clientX - pan.current.x)
            el.scrollTop = pan.current.top - (e.clientY - pan.current.y)
          }
        }}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId)
          pinch.current = null
          pan.current = null
          const rest = [...pointers.current.values()][0]
          if (rest) startPan(rest.x, rest.y)
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId)
          pinch.current = null
          pan.current = null
        }}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey) return
          if (e.key === '+' || e.key === '=') (e.preventDefault(), change(stepZoom(scale, 1, real)))
          else if (e.key === '-' || e.key === '_') (e.preventDefault(), change(stepZoom(scale, -1, real)))
          else if (e.key === '0') (e.preventDefault(), change('fit'))
          else if (e.key === '1') (e.preventDefault(), change(real))
        }}
      >
        <div className="m-auto shrink-0" style={{ width: w, height: h }}>
          <ReactCompareSlider
            onlyHandleDraggable
            portrait={portrait}
            keyboardIncrement="5%"
            style={{ width: '100%', height: '100%' }}
            handle={<Handle portrait={portrait} />}
            itemOne={<ReactCompareSliderImage src={beforeUrl} alt={`Original: ${labelBefore}`} style={{ objectFit: 'fill' }} />}
            itemTwo={<ReactCompareSliderImage src={afterUrl} alt={`Smaller: ${labelAfter}`} style={{ objectFit: 'fill' }} />}
          />
        </div>
      </div>

      <Label at="top-left">{labelBefore}</Label>
      <Label at={portrait ? 'bottom-left' : 'top-right'}>{labelAfter}</Label>
      {name && !portrait ? <Label at="bottom-left">{name}</Label> : null}

      <div className="v-seg absolute items-center right-3 bottom-3 z-[var(--z-raised)] !gap-0.5 !rounded-full bg-glass-float! shadow-float backdrop-blur-glass">
        <Tip label="Zoom out" side="top">
          <button type="button" aria-label="Zoom out" className="max-sm:hidden w-11 !min-w-0 !rounded-full !px-0" onClick={() => change(stepZoom(scale, -1, real))}>
            <Minus className="size-5" aria-hidden="true" />
          </button>
        </Tip>
        <span className="t-small hidden min-w-14 text-center text-text-muted tabular-nums sm:inline" aria-live="polite">
          {zoomLabel(scale, real)}
        </span>
        <Tip label="Zoom in" side="top">
          <button type="button" aria-label="Zoom in" className="max-sm:hidden w-11 !min-w-0 !rounded-full !px-0" onClick={() => change(stepZoom(scale, 1, real))}>
            <Plus className="size-5" aria-hidden="true" />
          </button>
        </Tip>
        <button type="button" aria-pressed={isFit} className="!rounded-full" onClick={() => change('fit')}>
          Fit
        </button>
        <button type="button" aria-pressed={atReal} className="!rounded-full" onClick={() => change(real)}>
          100 %
        </button>
      </div>
    </div>
  )
}

/** The dividing line and its round grip (docs/mockup/obsidian D-Compress): a 2 px line in the text colour, a white (or ink) disc with arrows. */
function Handle({ portrait }: { portrait?: boolean }) {
  const line: CSSProperties = {
    flexGrow: 1,
    height: portrait ? 2 : '100%',
    width: portrait ? '100%' : 2,
    background: 'var(--text)',
    pointerEvents: 'auto',
  }
  const Arrows = portrait ? ChevronsUpDown : ChevronsLeftRight
  return (
    <div
      data-rcs="handle"
      style={{
        boxSizing: 'border-box',
        position: 'relative',
        display: 'inline-flex',
        flexDirection: portrait ? 'row' : 'column',
        placeItems: 'center',
        width: portrait ? '100%' : undefined,
        height: portrait ? undefined : '100%',
        cursor: portrait ? 'ns-resize' : 'ew-resize',
        pointerEvents: 'none',
      }}
    >
      <div style={line} />
      <div
        className="flex size-[52px] flex-none items-center justify-center rounded-full bg-primary text-on-primary shadow-primary"
        style={{ pointerEvents: 'auto' }}
      >
        <Arrows className="size-6" aria-hidden="true" />
      </div>
      <div style={line} />
    </div>
  )
}

/** A dark pill over the picture (the badge of the boards): "Original · 4.2 MB". */
const AT = {
  'top-left': 'top-3.5 left-3.5 bottom-auto',
  'top-right': 'top-3.5 right-3.5 left-auto bottom-auto',
  'bottom-left': 'bottom-3.5 left-3.5 top-auto',
} as const

function Label({ at, children }: { at: keyof typeof AT; children: ReactNode }) {
  return <span className={cn('v-badge pointer-events-none z-[var(--z-raised)] max-w-[calc(100%-1.75rem)] overflow-hidden px-3.5 whitespace-nowrap', AT[at])}>{children}</span>
}

function clock(s: number): string {
  const t = Math.max(0, Math.round(s))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

/**
 * The 5-second sample, original and smaller, side by side (docs/mockup/obsidian D-CompressStates): one Play for both,
 * one position bar, both clips in step.
 */
export function VideoCompare({
  beforeUrl,
  afterUrl,
  labelBefore,
  labelAfter,
}: {
  beforeUrl: string
  afterUrl: string
  labelBefore: string
  labelAfter: string
}) {
  const a = useRef<HTMLVideoElement>(null)
  const b = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)

  // Keep the second clip on the first one's time while playing.
  useEffect(() => {
    const v1 = a.current
    const v2 = b.current
    if (!v1 || !v2) return
    const sync = () => {
      if (Math.abs(v1.currentTime - v2.currentTime) > 0.15) v2.currentTime = v1.currentTime
      setTime(v1.currentTime)
    }
    const meta = () => setLength(Number.isFinite(v1.duration) ? v1.duration : 0)
    v1.addEventListener('timeupdate', sync)
    v1.addEventListener('seeked', sync)
    v1.addEventListener('loadedmetadata', meta)
    meta()
    return () => {
      v1.removeEventListener('timeupdate', sync)
      v1.removeEventListener('seeked', sync)
      v1.removeEventListener('loadedmetadata', meta)
    }
  }, [beforeUrl, afterUrl])

  const toggle = () => {
    const v1 = a.current
    const v2 = b.current
    if (!v1 || !v2) return
    if (v1.paused) {
      v2.currentTime = v1.currentTime
      void v1.play()
      void v2.play()
      setPlaying(true)
    } else {
      v1.pause()
      v2.pause()
      setPlaying(false)
    }
  }
  const seek = (t: number) => {
    const v1 = a.current
    const v2 = b.current
    if (!v1 || !v2) return
    v1.currentTime = t
    v2.currentTime = t
    setTime(t)
  }

  const share = length > 0 ? Math.min(100, (time / length) * 100) : 0
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5" data-testid="video-compare">
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
        {(
          [
            [a, beforeUrl, labelBefore],
            [b, afterUrl, labelAfter],
          ] as const
        ).map(([ref, src, label]) => (
          <div key={label} className="relative min-h-0 overflow-hidden rounded-control border border-hairline-strong bg-viewer-bg">
            <video ref={ref} src={src} muted loop playsInline className="size-full object-contain" aria-label={label} />
            <Label at="top-left">{label}</Label>
          </div>
        ))}
      </div>
      <div className="flex flex-none items-center gap-3.5">
        <IconButton aria-label={playing ? 'Pause both' : 'Play both'} size="phone" className="size-11" onClick={toggle}>
          {playing ? <Pause className="size-5" aria-hidden="true" /> : <Play className="size-5" aria-hidden="true" />}
        </IconButton>
        <div className="v-scrub relative has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-4 has-[input:focus-visible]:outline-gold" style={{ '--p': share } as CSSProperties}>
          <span />
          <i />
          <input
            type="range"
            aria-label="Position in the sample"
            min={0}
            max={length || 1}
            step={0.05}
            value={Math.min(time, length || 1)}
            onChange={(e) => seek(Number(e.target.value))}
            className="absolute inset-x-0 top-1/2 h-12 w-full -translate-y-1/2 cursor-pointer opacity-0"
          />
        </div>
        <span className="v-time">
          {clock(time)} / {clock(length)}
        </span>
      </div>
    </div>
  )
}
