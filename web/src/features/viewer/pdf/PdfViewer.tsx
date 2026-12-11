import { Minus, Plus, Search, X } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, IconButton, Spinner } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { ViewerBar } from '../BytesGate'
import { probeProblem, type OpenProblem } from '../errors'
import { ProblemScreen } from '../Screens'
import { PdfPage, PdfThumb } from './PdfPage'
import { loadPdfjs } from './pdfjs'
import { findInDocument, type FindResult } from './find'

type Phase =
  | { status: 'loading' }
  | { status: 'password'; wrong: boolean; submit: (pw: string) => void }
  | { status: 'ready'; doc: PDFDocumentProxy }
  | { status: 'error'; problem: OpenProblem }

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]

/** PDF.js over the unlocked file: pages by range, page rail, zoom, find, password prompt (never stored). */
export function PdfViewer({ file, url, onDownload }: { file: LibFile; url: string; onDownload: () => void }) {
  const [phase, setPhase] = useState<Phase>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    let doc: PDFDocumentProxy | undefined
    let task: { destroy(): Promise<void> } | undefined
    setPhase({ status: 'loading' })
    ;(async () => {
      try {
        const pdfjs = await loadPdfjs()
        const t = pdfjs.getDocument({
          url,
          rangeChunkSize: 1024 * 1024,
          disableAutoFetch: true,
          withCredentials: false,
        })
        task = t
        t.onPassword = (update: (pw: string) => void, reason: number) => {
          if (cancelled) return
          setPhase({
            status: 'password',
            wrong: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
            submit: (pw) => {
              setPhase({ status: 'loading' })
              update(pw)
            },
          })
        }
        doc = await t.promise
        if (!cancelled) setPhase({ status: 'ready', doc })
      } catch (e) {
        if (cancelled) return
        const name = e instanceof Error ? e.name : ''
        if (name === 'InvalidPDFException' || name === 'FormatError') setPhase({ status: 'error', problem: 'damaged' })
        else setPhase({ status: 'error', problem: await probeProblem(url) })
      }
    })()
    return () => {
      cancelled = true
      void task?.destroy()
    }
  }, [url, attempt])

  if (phase.status === 'loading') {
    return (
      <div className="flex min-h-full items-center justify-center gap-3 text-text-2" role="status">
        <Spinner className="size-6 text-mint" />
        <span>Opening the PDF…</span>
      </div>
    )
  }
  if (phase.status === 'password') return <PasswordPrompt wrong={phase.wrong} onSubmit={phase.submit} />
  if (phase.status === 'error') {
    return <ProblemScreen problem={phase.problem} onRetry={() => setAttempt((n) => n + 1)} onDownload={onDownload} />
  }
  return <PdfPages doc={phase.doc} file={file} />
}

function PasswordPrompt({ wrong, onSubmit }: { wrong: boolean; onSubmit: (pw: string) => void }) {
  const [pw, setPw] = useState('')
  return (
    <form
      className="mx-auto flex min-h-full max-w-sm flex-col items-center justify-center gap-4 px-6 text-center"
      onSubmit={(e) => {
        e.preventDefault()
        if (pw) onSubmit(pw)
      }}
    >
      <h2 className="text-2xl font-bold">This PDF has its own password</h2>
      <label htmlFor="pdf-password" className="font-semibold">
        Password for this PDF
      </label>
      <input
        id="pdf-password"
        type="password"
        autoComplete="off"
        autoFocus
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? 'pdf-password-error' : undefined}
        className="min-h-12 w-full rounded-control border border-border-strong bg-surface px-4 text-text"
      />
      {wrong ? (
        <p id="pdf-password-error" role="alert" className="text-danger">
          That is not the password for this PDF. Try again.
        </p>
      ) : null}
      <Button type="submit" disabled={!pw} block>
        Open
      </Button>
      <p className="text-small text-muted">Vault never keeps this password.</p>
    </form>
  )
}

function PdfPages({ doc, file }: { doc: PDFDocumentProxy; file: LibFile }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const [zoom, setZoom] = useState(1)
  const [current, setCurrent] = useState(1)
  const [firstSize, setFirstSize] = useState<{ w: number; h: number } | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<FindResult | null>(null)
  const [at, setAt] = useState(0)
  const pageCount = doc.numPages

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    void doc.getPage(1).then((p) => {
      if (cancelled) return
      const v = p.getViewport({ scale: 1 })
      setFirstSize({ w: v.width, h: v.height })
    })
    return () => {
      cancelled = true
    }
  }, [doc])

  const scale = useMemo(() => {
    if (!firstSize) return 1
    const fit = Math.max(0.3, (width - 32) / firstSize.w)
    return fit * zoom
  }, [firstSize, width, zoom])

  const goto = useCallback((n: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`)
    el?.scrollIntoView({ block: 'start' })
    setCurrent(n)
  }, [])

  // Which page is in view: the one that covers the most of the top half of the scroller.
  useEffect(() => {
    const root = scroller.current
    if (!root) return
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        if (vis) setCurrent(Number((vis.target as HTMLElement).dataset.page))
      },
      { root, threshold: [0.25, 0.5, 0.75] },
    )
    root.querySelectorAll('[data-page]').forEach((n) => io.observe(n))
    return () => io.disconnect()
  }, [pageCount, scale])

  async function runFind(q: string) {
    setQuery(q)
    if (q.trim().length < 2) {
      setFound(null)
      return
    }
    const r = await findInDocument(doc, q)
    setFound(r)
    setAt(0)
    if (r.pages[0]) goto(r.pages[0])
  }

  function step(delta: number) {
    if (!found || found.pages.length === 0) return
    const next = (at + delta + found.pages.length) % found.pages.length
    setAt(next)
    goto(found.pages[next]!)
  }

  const zoomIdx = ZOOMS.findIndex((z) => z >= zoom - 0.001)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewerBar>
        <span className="rounded-full bg-raise px-3 py-0.5 font-semibold text-text tabular-nums" data-testid="pdf-page-count">
          {current} / {pageCount}
        </span>
        <span className="flex items-center gap-1">
          <IconButton aria-label="Zoom out" disabled={zoomIdx <= 0} onClick={() => setZoom(ZOOMS[Math.max(0, zoomIdx - 1)]!)}>
            <Minus className="size-5" aria-hidden="true" />
          </IconButton>
          <span className="w-14 text-center tabular-nums">{Math.round(zoom * 100)} %</span>
          <IconButton aria-label="Zoom in" disabled={zoomIdx >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zoomIdx + 1)]!)}>
            <Plus className="size-5" aria-hidden="true" />
          </IconButton>
        </span>
        {findOpen ? (
          <form
            className="flex flex-wrap items-center gap-2"
            role="search"
            onSubmit={(e) => {
              e.preventDefault()
              step(1)
            }}
          >
            <label htmlFor="pdf-find" className="sr-only">
              Find in this PDF
            </label>
            <input
              id="pdf-find"
              autoFocus
              value={query}
              onChange={(e) => void runFind(e.target.value)}
              placeholder="Find in this PDF"
              className="min-h-10 w-48 rounded-sm border border-border-strong bg-surface px-3 text-text"
            />
            <span aria-live="polite" className="tabular-nums">
              {found ? (found.pages.length ? `${at + 1} of ${found.pages.length} pages` : 'Not found') : ''}
            </span>
            <Button size="sm" variant="ghost" onClick={() => step(-1)}>
              Previous
            </Button>
            <Button size="sm" variant="ghost" onClick={() => step(1)}>
              Next
            </Button>
            <IconButton
              aria-label="Close find"
              onClick={() => {
                setFindOpen(false)
                setFound(null)
                setQuery('')
              }}
            >
              <X className="size-5" aria-hidden="true" />
            </IconButton>
          </form>
        ) : (
          <Button variant="ghost" size="sm" icon={<Search className="size-4" aria-hidden="true" />} onClick={() => setFindOpen(true)}>
            Find
          </Button>
        )}
      </ViewerBar>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Pages" className="hidden w-28 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-surface p-3 md:flex">
          {Array.from({ length: pageCount }, (_, i) => (
            <PdfThumb key={i} doc={doc} n={i + 1} active={current === i + 1} onPick={goto} />
          ))}
        </nav>
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto bg-bg px-4 py-4" tabIndex={0} aria-label={`${file.name}, ${pageCount} pages`}>
          <div className="mx-auto flex w-fit flex-col gap-4">
            {Array.from({ length: pageCount }, (_, i) => (
              <PdfPage key={i} doc={doc} n={i + 1} scale={scale} fallback={firstSize} highlight={found && found.pages.includes(i + 1) ? query : ''} />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

