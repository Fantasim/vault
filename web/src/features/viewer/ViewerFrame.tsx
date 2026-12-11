import { Dialog } from '@base-ui/react/dialog'
import { ChevronLeft, ChevronRight, Download, Info, Maximize2, Minimize2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, FileTile, IconButton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import { FitContext, guessFit, isFull, type Fit } from './fit'
import * as lib from './lib'

const TYPING = 'input, textarea, select, [contenteditable="true"], .cm-editor, [role="search"], [role="radiogroup"]'

const WIDTH: Record<Fit['width'], string> = {
  sm: 'md:w-[min(46rem,calc(100vw-3rem))]',
  md: 'md:w-[min(66rem,calc(100vw-3rem))]',
  lg: 'md:w-[min(84rem,calc(100vw-3rem))]',
}

/**
 * Window around the viewers that are not the gallery: a bar with the name and the actions, the viewer below.
 * It is sized to what it shows (see fit.ts): a short note opens in a small window over the page, a long and wide
 * file or a PDF takes the whole screen, and the user can switch to the whole screen at any time. On a phone it is
 * always the whole screen. A dialog underneath, so focus stays inside, Escape closes it and focus returns.
 */
export function ViewerFrame({
  file,
  position,
  onClose,
  onStep,
  onDownload,
  children,
}: {
  file: LibFile
  /** "n of m" when the user can step through a sequence */
  position?: { n: number; of: number }
  onClose: () => void
  onStep?: (delta: number) => void
  onDownload: () => void
  children: ReactNode
}) {
  // Arrow keys step through the sequence from anywhere in the window (focus may be on plain content), except while
  // the user is typing or using a control that owns the arrows.
  // The listener is registered once and reads the latest `onStep` through a ref: it must never be absent between two
  // steps (re-registering after every render left a gap in which a quick key press was lost).
  const stepRef = useRef(onStep)
  stepRef.current = onStep
  const steppable = !!onStep
  useEffect(() => {
    if (!steppable) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.target instanceof Element && e.target.closest(TYPING)) return
      if (e.key === 'ArrowLeft') (e.preventDefault(), stepRef.current?.(-1))
      if (e.key === 'ArrowRight') (e.preventDefault(), stepRef.current?.(1))
    }
    // Capture phase: with focus on one of the header buttons the dialog stops the event before it bubbles to `document`.
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [steppable])
  const path = lib.useFolderPath(file.folder)
  const where = ['My files', ...path.map((f) => f.name)].join(' › ')

  // The size: a guess from the file until its viewer reports what it really holds; the user's "whole screen"
  // choice holds while they step through files.
  const [fit, setFit] = useState<{ id: string; fit: Fit }>(() => ({ id: file.id, fit: guessFit(file) }))
  const current = fit.id === file.id ? fit.fit : guessFit(file)
  const report = useCallback((f: Fit) => setFit({ id: file.id, fit: f }), [file.id])
  const [expanded, setExpanded] = useState(false)
  const full = expanded || isFull(current)
  return (
    <Dialog.Root open onOpenChange={(o) => (o ? undefined : onClose())}>
      <Dialog.Portal>
        <Dialog.Backdrop className="vault-backdrop fixed inset-0 z-50" />
        <Dialog.Popup
          aria-describedby={undefined}
          data-fit={full ? 'full' : current.tall ? 'tall' : 'fit'}
          data-testid="viewer-frame"
          className={cn(
            'vault-fade fixed inset-0 z-50 flex flex-col overflow-hidden bg-bg outline-none',
            !full &&
              cn(
                'md:inset-auto md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-dialog md:border md:border-border-strong md:shadow-float',
                WIDTH[current.width],
                current.tall ? 'md:h-[min(56rem,calc(100dvh-3rem))]' : 'md:max-h-[min(56rem,calc(100dvh-3rem))]',
              ),
          )}
        >
          <header className="flex min-h-16 items-center gap-2 border-b border-border bg-surface px-2 md:gap-3 md:px-4">
            <Dialog.Close render={<IconButton aria-label="Close" />}>
              <X className="size-6" aria-hidden="true" />
            </Dialog.Close>
            <FileTile kind={file.kind} ext={file.ext} size="sm" className="hidden sm:inline-flex" />
            <div className="flex min-w-0 flex-1 flex-col">
              <Dialog.Title className="truncate text-lg leading-tight font-semibold">{file.name}</Dialog.Title>
              <span className="line-clamp-2 text-small text-text-2 md:truncate">
                {where} · {formatBytes(file.size)}
                {position && position.of > 1 ? <span className="tabular-nums"> · {position.n} of {position.of}</span> : null}
              </span>
            </div>
            {onStep && position && position.of > 1 ? (
              <span className="flex items-center">
                <IconButton aria-label="Previous file" disabled={position.n <= 1} onClick={() => onStep(-1)}>
                  <ChevronLeft className="size-6" aria-hidden="true" />
                </IconButton>
                <IconButton aria-label="Next file" disabled={position.n >= position.of} onClick={() => onStep(1)}>
                  <ChevronRight className="size-6" aria-hidden="true" />
                </IconButton>
              </span>
            ) : null}
            <Button variant="primary" size="sm" onClick={onDownload} aria-label="Download" icon={<Download className="size-5" aria-hidden="true" />} className="max-md:size-11 max-md:min-h-11 max-md:px-0">
              <span className="hidden md:inline">Download</span>
            </Button>
            {isFull(current) ? null : (
              <IconButton
                aria-label={full ? 'Smaller window' : 'Whole screen'}
                aria-pressed={full}
                className="max-md:hidden"
                onClick={() => setExpanded(!full)}
              >
                {full ? <Minimize2 className="size-5" aria-hidden="true" /> : <Maximize2 className="size-5" aria-hidden="true" />}
              </IconButton>
            )}
            <IconButton aria-label="Details" onClick={() => lib.openDetails(file)}>
              <Info className="size-5" aria-hidden="true" />
            </IconButton>
          </header>
          <div key={file.id} className="flex min-h-0 flex-1 flex-col overflow-auto">
            <FitContext.Provider value={report}>{children}</FitContext.Provider>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
