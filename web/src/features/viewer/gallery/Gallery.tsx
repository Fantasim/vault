import 'yet-another-react-lightbox/styles.css'
import Lightbox, { ACTION_SWIPE, useController, useLightboxDispatch, useLightboxState, type Slide, type ZoomRef } from 'yet-another-react-lightbox'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import { Download, Maximize, ZoomIn, ZoomOut } from 'lucide-react'
import { useMemo, useRef, useState, type SyntheticEvent } from 'react'
import { PortalContainer } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import type { LibFile } from '@/features/library/types'
import {
  BarActions,
  BarIcon,
  CloseButton,
  DetailsPanel,
  DetailsSheet,
  FloatingBar,
  Filmstrip,
  ICON,
  PhoneDock,
  StepButton,
  VisitorDock,
  VisitorFileName,
  VisitorSave,
  standardActions,
  useFileActions,
} from '../chrome'
import { useVisitor } from '../mode'
import * as lib from '../lib'
import { useDetailsPanel } from '../store'
import { useThumb } from '../useThumb'
import { useIsPhone } from '@/lib/viewport'
import { PhotoSlide } from './PhotoSlide'
import { ControlsSlot } from './VideoControls'
import { VideoSlide } from './VideoSlide'

declare module 'yet-another-react-lightbox' {
  interface SlideTypes {
    'vault-photo': { type: 'vault-photo'; file: LibFile }
    'vault-video': { type: 'vault-video'; file: LibFile }
  }
}

function fileOf(slide: Slide | undefined): LibFile | undefined {
  return slide && (slide.type === 'vault-photo' || slide.type === 'vault-video') ? slide.file : undefined
}

/** The pointer and wheel belong to the buttons of the chrome: they must not start a swipe or a zoom of the picture. */
const KEEP: Partial<Record<'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onWheel', (e: SyntheticEvent) => void>> = {
  onPointerDown: (e) => e.stopPropagation(),
  onPointerMove: (e) => e.stopPropagation(),
  onPointerUp: (e) => e.stopPropagation(),
  onPointerCancel: (e) => e.stopPropagation(),
  onWheel: (e) => e.stopPropagation(),
}

/** The darkened, blurred copy of the picture that fills the whole window behind it. */
function Ground({ file }: { file: LibFile }) {
  const url = useThumb(file)
  return (
    <div className="vw-ground" aria-hidden="true">
      {url ? <img src={url} alt="" /> : null}
    </div>
  )
}

function Chrome({
  file,
  files,
  zoomRef,
  zoom,
  setSlot,
  setRoot,
}: {
  file: LibFile
  files: LibFile[]
  zoomRef: { current: ZoomRef | null }
  zoom: number
  setSlot: (el: HTMLElement | null) => void
  setRoot: (el: HTMLElement | null) => void
}) {
  const { currentIndex } = useLightboxState()
  const dispatch = useLightboxDispatch()
  const { prev, next, close } = useController()
  const phone = useIsPhone()
  const panelOpen = useDetailsPanel((s) => s.open)
  const togglePanel = useDetailsPanel((s) => s.toggle)
  const [sheet, setSheet] = useState(false)
  const act = useFileActions(file)
  const path = lib.useFolderPath(file.folder)
  // A visitor of a shared link only looks and saves: no filmstrip, no Details, no Share, Move or Delete.
  const visitor = useVisitor()
  const where = [visitor ? 'Shared' : 'My files', ...path.map((f) => f.name)].join(' › ')
  const video = file.kind === 'video'
  const position = { n: currentIndex + 1, of: files.length }
  const details = phone ? { open: sheet, toggle: () => setSheet((o) => !o) } : { open: panelOpen, toggle: togglePanel }
  const pick = (i: number) => {
    if (i !== currentIndex) dispatch({ type: ACTION_SWIPE, increment: i - currentIndex })
  }
  const download = { id: 'download', label: visitor ? 'Save' : 'Download', icon: <Download {...ICON} aria-hidden="true" />, onClick: act.download }
  const zoomed = zoom > 1.001 && !video
  const panel = panelOpen && !visitor
  const own = visitor ? [] : standardActions(act, details)
  const strip = files.length > 1 && !visitor

  return (
    <>
      <Ground file={file} />
      <div className="vw-chrome" ref={(el) => setRoot(el?.closest<HTMLElement>('.v-viewer') ?? null)} {...KEEP}>
        <div className="sr-only" data-testid="gallery-header">
          <span>{file.name}</span>
          <span>
            {where} · {position.n} of {position.of}
          </span>
        </div>
        <CloseButton onClick={close} />
        {visitor && !phone ? <VisitorFileName file={file} /> : null}
        {phone ? <span className="vw-chip v-tip v-float">{video ? file.name : `${position.n} of ${position.of}`}</span> : null}
        {phone ? null : (
          <>
            {currentIndex > 0 ? <StepButton dir={-1} label="Previous" onClick={() => prev()} /> : null}
            {currentIndex < files.length - 1 ? <StepButton dir={1} label="Next" onClick={() => next()} /> : null}
          </>
        )}
        {phone ? (
          <>
            {video ? (
              <div className="vw-scrubbar v-viewerbar v-float">
                <div ref={setSlot} className="vw-slot" />
              </div>
            ) : strip ? (
              <div className="vw-strip-row">
                <Filmstrip files={files} index={currentIndex} onPick={pick} reach={3} />
              </div>
            ) : null}
            {visitor ? (
              <VisitorDock onSave={act.download} />
            ) : (
              <PhoneDock onDownload={act.download} onShare={act.share} onMove={act.move} onDelete={() => void act.remove()} details={details} />
            )}
          </>
        ) : (
          <FloatingBar wide={video}>
            {video ? (
              <>
                <div ref={setSlot} className="vw-slot" />
                {visitor ? (
                  <>
                    <span className="v-sep" aria-hidden="true" />
                    <VisitorSave onSave={act.download} />
                  </>
                ) : (
                  <BarActions actions={[...(panel ? [] : [download]), ...own]} lead />
                )}
              </>
            ) : zoomed ? (
              <>
                <BarIcon action={{ id: 'zoom-out', label: 'Zoom out', icon: <ZoomOut {...ICON} aria-hidden="true" />, onClick: () => zoomRef.current?.zoomOut() }} />
                <span className="v-time min-w-12 text-center">{Math.round(zoom * 100)}%</span>
                <BarIcon action={{ id: 'fit', label: 'Fit to screen', icon: <Maximize {...ICON} aria-hidden="true" />, onClick: () => zoomRef.current?.changeZoom(1) }} />
                {visitor ? (
                  <>
                    <span className="v-sep" aria-hidden="true" />
                    <VisitorSave onSave={act.download} />
                  </>
                ) : (
                  <BarActions actions={[...(panel ? [] : [download]), ...own.filter((a) => a.id === 'details')]} lead />
                )}
              </>
            ) : (
              <>
                {strip ? <Filmstrip files={files} index={currentIndex} onPick={pick} reach={12} /> : null}
                <BarActions
                  lead={strip}
                  actions={[
                    { id: 'zoom-in', label: 'Zoom in', icon: <ZoomIn {...ICON} aria-hidden="true" />, onClick: () => zoomRef.current?.zoomIn(), disabled: false },
                    ...(panel || visitor ? [] : [download]),
                    ...own,
                  ]}
                />
                {visitor ? (
                  <>
                    <span className="v-sep" aria-hidden="true" />
                    <VisitorSave onSave={act.download} />
                  </>
                ) : null}
              </>
            )}
          </FloatingBar>
        )}
        {!phone && panel ? <DetailsPanel file={file} position={position} extra={null} onDownload={act.download} /> : null}
        {phone && sheet && !visitor ? <DetailsSheet file={file} extra={null} onDownload={act.download} onClose={() => setSheet(false)} /> : null}
      </div>
    </>
  )
}

function GalleryChrome(props: Omit<Parameters<typeof Chrome>[0], 'file'>) {
  const { currentSlide } = useLightboxState()
  const file = fileOf(currentSlide)
  return file ? <Chrome file={file} {...props} /> : null
}

/**
 * The photo and video gallery (yet-another-react-lightbox): swipe, arrows, zoom, Escape. The picture fills a stage on a
 * blurred copy of itself; the filmstrip and the actions share ONE floating bar, the facts are in a panel on the right
 * (a sheet on a phone). The slides are the photos and videos of the sequence the user opened from.
 */
export function Gallery({
  files,
  index,
  onIndex,
  onClose,
}: {
  files: LibFile[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const phone = useIsPhone()
  const visitor = useVisitor()
  const panelOpen = useDetailsPanel((s) => s.open) && !visitor
  const zoomRef = useRef<ZoomRef>(null)
  const [zoom, setZoom] = useState(1)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const slides = useMemo<Slide[]>(
    () => files.map((file) => (file.kind === 'video' ? { type: 'vault-video' as const, file } : { type: 'vault-photo' as const, file })),
    [files],
  )
  const kind = files[index]?.kind === 'video' ? 'vw--video' : 'vw--photo'

  return (
    <PortalContainer.Provider value={root}>
    <ControlsSlot.Provider value={slot}>
      <Lightbox
        open
        close={onClose}
        index={index}
        slides={slides}
        className={cn('v-viewer vw vw--gallery', kind, !phone && panelOpen && 'vw--panel', visitor && 'vw--visitor')}
        on={{
          view: ({ index: i }) => {
            setZoom(1)
            onIndex(i)
          },
          zoom: ({ zoom: z }) => setZoom(z),
        }}
        plugins={[Zoom]}
        carousel={{ preload: 1, finite: true, padding: 0, spacing: 0 }}
        animation={{ fade: 150, swipe: 250 }}
        controller={{ closeOnBackdropClick: false, closeOnPullDown: true }}
        zoom={{ ref: zoomRef, supports: ['vault-photo'], maxZoom: 6, doubleClickMaxStops: 2, scrollToZoom: true }}
        labels={{ Close: 'Close', Previous: 'Previous', Next: 'Next' }}
        toolbar={{ buttons: [] }}
        render={{
          buttonPrev: () => null,
          buttonNext: () => null,
          slide: ({ slide, offset, rect, zoom: level }) => {
            const file = fileOf(slide)
            if (!file) return undefined
            const onDownload = () => void lib.downloadFile(file)
            return slide.type === 'vault-video' ? (
              <VideoSlide file={file} rect={rect} active={offset === 0} onDownload={onDownload} />
            ) : (
              <PhotoSlide file={file} rect={rect} active={offset === 0} near={Math.abs(offset) <= 1} zoom={offset === 0 ? (level ?? 1) : 1} onDownload={onDownload} />
            )
          },
          controls: () => <GalleryChrome files={files} zoomRef={zoomRef} zoom={zoom} setSlot={setSlot} setRoot={setRoot} />,
          iconLoading: () => null,
        }}
      />
    </ControlsSlot.Provider>
    </PortalContainer.Provider>
  )
}
