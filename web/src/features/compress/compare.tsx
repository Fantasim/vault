import { ReactCompareSlider, ReactCompareSliderHandle, ReactCompareSliderImage, useReactCompareSliderContext } from 'react-compare-slider'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Minus, Pause, Play, Plus } from 'lucide-react'
import { Button, IconButton, Segmented } from '@/components/ui'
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
}: {
  beforeUrl: string
  afterUrl: string
  origW: number
  origH: number
  zoom: Zoom
  onZoom: (z: Zoom) => void
  labelBefore: string
  labelAfter: string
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
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-control border border-border bg-bg" data-testid="compare-frame">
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
            keyboardIncrement="5%"
            style={{ width: '100%', height: '100%' }}
            itemOne={<ReactCompareSliderImage src={beforeUrl} alt={`Original: ${labelBefore}`} style={{ objectFit: 'fill' }} />}
            itemTwo={<ReactCompareSliderImage src={afterUrl} alt={`Smaller: ${labelAfter}`} style={{ objectFit: 'fill' }} />}
          />
        </div>
      </div>

      <Label side="left">{labelBefore}</Label>
      <Label side="right">{labelAfter}</Label>

      <div className="absolute right-3 bottom-3 z-10 flex items-center gap-1 rounded-full border border-border-strong bg-raise/90 p-1 shadow-float backdrop-blur">
        <IconButton aria-label="Zoom out" className="size-10" onClick={() => change(stepZoom(scale, -1, real))}>
          <Minus className="size-5" aria-hidden="true" />
        </IconButton>
        <span className="hidden min-w-14 text-center text-small tabular-nums text-text-2 sm:inline" aria-live="polite">
          {zoomLabel(scale, real)}
        </span>
        <IconButton aria-label="Zoom in" className="size-10" onClick={() => change(stepZoom(scale, 1, real))}>
          <Plus className="size-5" aria-hidden="true" />
        </IconButton>
        <Button size="sm" variant={isFit ? 'primary' : 'ghost'} aria-pressed={isFit} className="min-h-10" onClick={() => change('fit')}>
          Fit
        </Button>
        <Button size="sm" variant={atReal ? 'primary' : 'ghost'} aria-pressed={atReal} className="min-h-10" onClick={() => change(real)}>
          100 %
        </Button>
      </div>
    </div>
  )
}

function Label({ side, children }: { side: 'left' | 'right'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'pointer-events-none absolute top-3 z-10 max-w-[calc(50%-1.25rem)] rounded-md bg-ink/85 px-2.5 py-1.5 text-caption leading-tight font-semibold text-text',
        side === 'left' ? 'left-3' : 'right-3',
      )}
    >
      {children}
    </span>
  )
}

function clock(s: number): string {
  const t = Math.max(0, Math.round(s))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

type View = 'original' | 'compare' | 'smaller'
const POSITION: Record<View, number> = { original: 100, compare: 50, smaller: 0 }

/** Moves the dividing line when the view switch changes (it lives inside the slider, where its controls are). */
function SliderHandle({ view }: { view: View }) {
  const { setPosition } = useReactCompareSliderContext()
  useEffect(() => setPosition(POSITION[view]), [view, setPosition])
  return <ReactCompareSliderHandle buttonStyle={view === 'compare' ? undefined : { opacity: 0 }} linesStyle={view === 'compare' ? undefined : { opacity: 0 }} />
}

/**
 * The 5-second sample, original and smaller, as one picture split by a line: drag the line (mouse or finger) to see
 * either side of the same frame. The switch above shows one of them whole, which is easier on a small screen.
 * Both clips play in step.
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
  const [view, setView] = useState<View>('compare')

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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-control border border-border bg-bg" data-testid="video-compare">
        <ReactCompareSlider
          disabled={view !== 'compare'}
          keyboardIncrement="5%"
          style={{ width: '100%', height: '100%' }}
          handle={<SliderHandle view={view} />}
          itemOne={<video ref={a} src={beforeUrl} muted loop playsInline className="size-full object-contain" aria-label={labelBefore} />}
          itemTwo={<video ref={b} src={afterUrl} muted loop playsInline className="size-full object-contain" aria-label={labelAfter} />}
        />
        {view !== 'smaller' ? <Label side="left">{labelBefore}</Label> : null}
        {view !== 'original' ? <Label side={view === 'smaller' ? 'left' : 'right'}>{labelAfter}</Label> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
        <IconButton aria-label={playing ? 'Pause both' : 'Play both'} tone="mint" onClick={toggle}>
          {playing ? <Pause className="size-5" aria-hidden="true" /> : <Play className="size-5" aria-hidden="true" />}
        </IconButton>
        <input
          type="range"
          aria-label="Position in the sample"
          min={0}
          max={length || 1}
          step={0.05}
          value={Math.min(time, length || 1)}
          onChange={(e) => seek(Number(e.target.value))}
          className="h-11 min-w-32 flex-1 accent-mint"
        />
        <span className="shrink-0 text-small tabular-nums text-muted">
          {clock(time)} / {clock(length)}
        </span>
        <Segmented
          aria-label="What to show"
          value={view}
          onValueChange={setView}
          className="max-sm:w-full max-sm:[&>*]:flex-1"
          options={[
            { value: 'original', label: 'Original' },
            { value: 'compare', label: 'Compare', tip: 'Drag the line to compare' },
            { value: 'smaller', label: 'Smaller' },
          ]}
        />
      </div>
    </div>
  )
}
