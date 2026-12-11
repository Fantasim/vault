import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Lock, Search, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { ICON } from '../chrome'
import { probeProblem, type OpenProblem } from '../errors'
import { useReportActions, useReportExtra, type BarAction } from '../extras'
import { formatCount } from '../facts'
import { DocHead, Opening, ProblemScreen } from '../Screens'
import { ToolButton } from '../tools'
import { PdfPage } from './PdfPage'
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

  if (phase.status === 'loading') return <Opening file={file} label="Opening the PDF…" />
  if (phase.status === 'password') return <PasswordPrompt file={file} wrong={phase.wrong} onSubmit={phase.submit} />
  if (phase.status === 'error') {
    return <ProblemScreen problem={phase.problem} file={file} onRetry={() => setAttempt((n) => n + 1)} onDownload={onDownload} />
  }
  return <PdfPages doc={phase.doc} file={file} />
}

function PasswordPrompt({ file, wrong, onSubmit }: { file: LibFile; wrong: boolean; onSubmit: (pw: string) => void }) {
  const [pw, setPw] = useState('')
  return (
    <>
      <DocHead file={file} />
      <div className="d-scroll">
        <form
          className="d-msg"
          onSubmit={(e) => {
            e.preventDefault()
            if (pw) onSubmit(pw)
          }}
        >
          <span aria-hidden="true" className="d-msg-icon d-msg-icon--gold">
            <Lock />
          </span>
          <h2 className="t-heading">This PDF has its own password</h2>
          <div className="v-field w-[300px] max-w-full text-left">
            <label htmlFor="pdf-password" className="v-label">
              Password for this PDF
            </label>
            <div className="v-input">
              <input
                id="pdf-password"
                type="password"
                autoComplete="off"
                autoFocus
                placeholder="Password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                aria-invalid={wrong || undefined}
                aria-describedby={wrong ? 'pdf-password-error' : undefined}
              />
            </div>
            {wrong ? (
              <p id="pdf-password-error" role="alert" className="v-hint v-hint--error">
                That is not the password for this PDF. Try again.
              </p>
            ) : null}
          </div>
          <div className="v-actions">
            <Button type="submit" disabled={!pw}>
              Open
            </Button>
          </div>
        </form>
      </div>
    </>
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
    const fit = Math.max(0.3, (width - 48) / firstSize.w)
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
  useReportExtra({ icon: 'pages', text: `${formatCount(pageCount)} ${pageCount === 1 ? 'page' : 'pages'}` })
  const actions = useMemo<BarAction[]>(
    () => [
      {
        id: 'zoom-out',
        label: 'Zoom out',
        icon: <ZoomOut {...ICON} aria-hidden="true" />,
        disabled: zoomIdx <= 0,
        onClick: () => setZoom(ZOOMS[Math.max(0, zoomIdx - 1)]!),
      },
      {
        id: 'zoom-in',
        label: 'Zoom in',
        icon: <ZoomIn {...ICON} aria-hidden="true" />,
        disabled: zoomIdx >= ZOOMS.length - 1,
        onClick: () => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zoomIdx + 1)]!),
      },
    ],
    [zoomIdx],
  )
  useReportActions(actions)
  return (
    <>
      {findOpen ? (
        <form
          className="d-tools gap-2 pr-2 pl-3"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            step(1)
          }}
        >
          <label htmlFor="pdf-find" className="sr-only">
            Find in this PDF
          </label>
          <div className="v-input v-input--search h-11 w-[200px] px-3">
            <input id="pdf-find" autoFocus value={query} onChange={(e) => void runFind(e.target.value)} placeholder="Find in this PDF" />
          </div>
          <span aria-live="polite" className="small v-muted whitespace-nowrap tabular-nums">
            {found ? (found.pages.length ? `${at + 1} of ${found.pages.length}` : 'Not found') : ''}
          </span>
          <ToolButton label="Previous match" disabled={!found || found.pages.length === 0} onClick={() => step(-1)}>
            <ChevronUp {...ICON} aria-hidden="true" />
          </ToolButton>
          <ToolButton label="Next match" disabled={!found || found.pages.length === 0} onClick={() => step(1)}>
            <ChevronDown {...ICON} aria-hidden="true" />
          </ToolButton>
          <span className="grow" />
          <ToolButton
            label="Close find"
            onClick={() => {
              setFindOpen(false)
              setFound(null)
              setQuery('')
            }}
          >
            <X {...ICON} aria-hidden="true" />
          </ToolButton>
        </form>
      ) : (
        <div className="d-tools pr-2 pl-3">
          <ToolButton label="Previous page" disabled={current <= 1} onClick={() => goto(current - 1)}>
            <ChevronLeft {...ICON} aria-hidden="true" />
          </ToolButton>
          <span className="label min-w-14 text-center tabular-nums" data-testid="pdf-page-count">
            {formatCount(current)} / {formatCount(pageCount)}
          </span>
          <ToolButton label="Next page" disabled={current >= pageCount} onClick={() => goto(current + 1)}>
            <ChevronRight {...ICON} aria-hidden="true" />
          </ToolButton>
          <span className="grow" />
          <span className="v-muted small max-md:hidden tabular-nums">{Math.round(zoom * 100)} %</span>
          <ToolButton label="Find in file" onClick={() => setFindOpen(true)}>
            <Search {...ICON} aria-hidden="true" />
          </ToolButton>
        </div>
      )}
      <div ref={scroller} className="d-scroll d-desk vw-scrollbox" tabIndex={0} aria-label={`${file.name}, ${pageCount} pages`}>
        {Array.from({ length: pageCount }, (_, i) => (
          <PdfPage key={i} doc={doc} n={i + 1} scale={scale} fallback={firstSize} highlight={found && found.pages.includes(i + 1) ? query : ''} />
        ))}
      </div>
    </>
  )
}
