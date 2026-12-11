import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { loadPdfjs } from './pdfjs'
import { normalise } from './find'

/** True while the element is near the visible area of its scroller (so far-away pages free their canvases). */
function useNear(ref: { current: Element | null }, margin = '800px'): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((e) => setNear(e.some((x) => x.isIntersecting)), { rootMargin: margin })
    io.observe(el)
    return () => io.disconnect()
  }, [ref, margin])
  return near
}

export function PdfPage({
  doc,
  n,
  scale,
  fallback,
  highlight,
}: {
  doc: PDFDocumentProxy
  n: number
  scale: number
  fallback: { w: number; h: number } | null
  highlight: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const near = useNear(box)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const w = size?.w ?? (fallback ? fallback.w * scale : 600)
  const h = size?.h ?? (fallback ? fallback.h * scale : 800)

  useEffect(() => {
    if (!near) return
    let cancelled = false
    let task: RenderTask | undefined
    let layer: { cancel(): void } | undefined
    void (async () => {
      const [pdfjs, page] = await Promise.all([loadPdfjs(), doc.getPage(n)])
      if (cancelled) return
      const viewport = page.getViewport({ scale })
      const ratio = window.devicePixelRatio || 1
      const c = canvas.current
      if (!c) return
      c.width = Math.floor(viewport.width * ratio)
      c.height = Math.floor(viewport.height * ratio)
      c.style.width = `${Math.floor(viewport.width)}px`
      c.style.height = `${Math.floor(viewport.height)}px`
      setSize({ w: viewport.width, h: viewport.height })
      task = page.render({
        canvas: c,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      })
      try {
        await task.promise
      } catch {
        return // cancelled by a zoom change or by leaving
      }
      const host = text.current
      if (cancelled || !host) return
      host.replaceChildren()
      host.style.setProperty('--total-scale-factor', String(scale))
      host.style.setProperty('--scale-factor', String(scale))
      const tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: host, viewport })
      layer = tl
      try {
        await tl.render()
      } catch {
        /* a page without text is fine */
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
      layer?.cancel()
    }
  }, [near, doc, n, scale])

  // Mark the words that match the search on the pages that contain them.
  useEffect(() => {
    const host = text.current
    if (!host) return
    const q = normalise(highlight)
    host.querySelectorAll('span').forEach((s) => {
      s.classList.toggle('pdf-hit', q.length > 1 && normalise(s.textContent ?? '').includes(q))
    })
  })

  return (
    <div ref={box} data-page={n} className="relative bg-white shadow-float" style={{ width: w, height: h }} aria-label={`Page ${n}`}>
      <canvas ref={canvas} className={near ? 'block' : 'hidden'} />
      <div ref={text} className="pdf-text absolute inset-0 overflow-hidden" />
    </div>
  )
}

export function PdfThumb({ doc, n, active, onPick }: { doc: PDFDocumentProxy; n: number; active: boolean; onPick: (n: number) => void }) {
  const box = useRef<HTMLButtonElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const near = useNear(box, '400px')
  useEffect(() => {
    if (!near) return
    let cancelled = false
    let task: RenderTask | undefined
    void (async () => {
      const page = await doc.getPage(n)
      const v1 = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: 88 / v1.width })
      const c = canvas.current
      if (cancelled || !c) return
      c.width = Math.floor(viewport.width)
      c.height = Math.floor(viewport.height)
      task = page.render({ canvas: c, viewport })
      try {
        await task.promise
      } catch {
        /* cancelled */
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [near, doc, n])
  return (
    <button
      ref={box}
      type="button"
      onClick={() => onPick(n)}
      aria-label={`Go to page ${n}`}
      aria-current={active ? 'page' : undefined}
      className={`flex min-h-24 flex-col items-center gap-1 rounded-sm p-1 ${active ? 'bg-mint-deep ring-2 ring-mint' : 'hover:bg-white/5'}`}
    >
      <canvas ref={canvas} className="bg-white" />
      <span className="text-caption text-text-2 tabular-nums">{n}</span>
    </button>
  )
}
