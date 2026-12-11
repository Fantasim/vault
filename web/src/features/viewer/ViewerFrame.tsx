import { Dialog } from '@base-ui/react/dialog'
import { Download } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PortalContainer } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import type { LibFile } from '@/features/library/types'
import { BarActions, BarIcon, CloseButton, DetailsPanel, DetailsSheet, FloatingBar, ICON, PhoneDock, StepButton, VisitorDock, VisitorFileName, VisitorSave, standardActions, useFileActions } from './chrome'
import { useVisitor } from './mode'
import { useIsPhone } from '@/lib/viewport'
import { ViewerSlotsContext, type BarAction } from './extras'
import type { Extra } from './facts'
import * as lib from './lib'
import { useDetailsPanel } from './store'

const TYPING = 'input, textarea, select, [contenteditable="true"], .cm-editor, [role="search"], [role="radiogroup"]'

/**
 * Window around every viewer that is not the gallery (docs/mockup/obsidian: D-ViewPdf, D-ViewText, M-Docs): the file
 * on a document surface that scrolls inside it, one floating bar at the bottom, the facts in a panel on the right
 * (a sheet on a phone). The viewer fills the surface, reports what it found in the file ("3 pages") and the
 * icons it wants in the bar. A dialog underneath, so focus stays inside, Escape closes it and focus returns.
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
    // Capture phase: with focus on one of the buttons the dialog stops the event before it bubbles to `document`.
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [steppable])

  const phone = useIsPhone()
  const panelOpen = useDetailsPanel((s) => s.open)
  const togglePanel = useDetailsPanel((s) => s.toggle)
  const [sheet, setSheet] = useState(false)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const [extra, setExtra] = useState<Extra | null>(null)
  const [lists, setLists] = useState<Record<string, BarAction[]>>({})
  const slots = useMemo(() => ({ setExtra, setActions: (key: string, list: BarAction[]) => setLists((l) => ({ ...l, [key]: list })) }), [])
  const actions = Object.values(lists).flat()
  const path = lib.useFolderPath(file.folder)
  const visitor = useVisitor()
  const where = [visitor ? 'Shared' : 'My files', ...path.map((f) => f.name)].join(' › ')
  const act = useFileActions(file)
  // A visitor of a shared link only looks and saves: no Details (the owner's facts and download history), no Share,
  // Move or Delete.
  const showPanel = !phone && panelOpen && !visitor
  const details = phone ? { open: sheet, toggle: () => setSheet((o) => !o) } : { open: panelOpen, toggle: togglePanel }
  const hasPrev = !!position && !!onStep && position.n > 1
  const hasNext = !!position && !!onStep && position.n < position.of

  return (
    <Dialog.Root open onOpenChange={(o) => (o ? undefined : onClose())}>
      <Dialog.Portal>
        <Dialog.Popup
          ref={setRoot}
          aria-describedby={undefined}
          data-testid="viewer-frame"
          className={cn('v-viewer vw vw--doc vault-fade fixed inset-0 z-[var(--z-viewer)] outline-none', showPanel && 'vw--panel', visitor && 'vw--visitor')}
        >
          <Dialog.Title className={phone ? 'vw-title t-title' : 'sr-only'}>{file.name}</Dialog.Title>
          <span className="sr-only" data-testid="viewer-where">
            {where}
            {position && position.of > 1 ? ` · ${position.n} of ${position.of}` : ''}
          </span>
          <PortalContainer.Provider value={root}>
            <div className="vw-stage">
              <div key={file.id} className="d-surface">
                <ViewerSlotsContext.Provider value={slots}>{children}</ViewerSlotsContext.Provider>
              </div>
            </div>
          <Dialog.Close render={<CloseButton />} />
          {visitor && !phone ? <VisitorFileName file={file} /> : null}
          {phone ? null : (
            <>
              {hasPrev ? <StepButton dir={-1} label="Previous file" onClick={() => onStep?.(-1)} /> : null}
              {hasNext ? <StepButton dir={1} label="Next file" onClick={() => onStep?.(1)} /> : null}
              <FloatingBar>
                {showPanel || visitor ? null : (
                  <BarIcon action={{ id: 'download', label: 'Download', icon: <Download {...ICON} aria-hidden="true" />, onClick: onDownload }} />
                )}
                {actions.map((a) => (
                  <BarIcon key={a.id} action={a} />
                ))}
                {visitor ? (
                  <>
                    {actions.length ? <span className="v-sep" aria-hidden="true" /> : null}
                    <VisitorSave onSave={onDownload} />
                  </>
                ) : (
                  <BarActions actions={standardActions(act, details)} lead={actions.length > 0 || !panelOpen} />
                )}
              </FloatingBar>
            </>
          )}
          {phone ? (
            visitor ? (
              <VisitorDock onSave={onDownload} />
            ) : (
              <PhoneDock onDownload={onDownload} onShare={act.share} onMove={act.move} onDelete={() => void act.remove()} details={details} />
            )
          ) : null}
          {showPanel ? <DetailsPanel file={file} position={position} extra={extra} onDownload={onDownload} /> : null}
          {phone && sheet && !visitor ? <DetailsSheet file={file} extra={extra} onDownload={onDownload} onClose={() => setSheet(false)} /> : null}
          </PortalContainer.Provider>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
