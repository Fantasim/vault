import 'yet-another-react-lightbox/styles.css'
import 'yet-another-react-lightbox/plugins/thumbnails.css'
import Lightbox, { useLightboxState, type Slide } from 'yet-another-react-lightbox'
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import { Download, FolderInput, Info, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { FileTile, Tip, toast } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import * as lib from '../lib'
import { useThumb } from '../useThumb'
import { InfoPanel } from './InfoPanel'
import { PhotoSlide } from './PhotoSlide'
import { VideoSlide } from './VideoSlide'

declare module 'yet-another-react-lightbox' {
  interface SlideTypes {
    'vault-photo': { type: 'vault-photo'; file: LibFile }
    'vault-video': { type: 'vault-video'; file: LibFile }
  }
}

function clock(sec: number): string {
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function fileOf(slide: Slide | undefined): LibFile | undefined {
  return slide && (slide.type === 'vault-photo' || slide.type === 'vault-video') ? slide.file : undefined
}

function Thumb({ file }: { file: LibFile }) {
  const url = useThumb(file)
  return (
    <div className="relative size-full overflow-hidden bg-raise">
      {url ? <img src={url} alt="" className="size-full object-cover" draggable={false} /> : <FileTile kind={file.kind} ext={file.ext} size="fill" />}
      {file.kind === 'video' && file.dur ? (
        <span className="absolute bottom-0.5 left-0.5 rounded-chip bg-bg/80 px-1 text-caption font-semibold text-text tabular-nums">{clock(file.dur)}</span>
      ) : null}
    </div>
  )
}

function Action({ label, onClick, children, text, pressed }: { label: string; onClick: () => void; children: ReactNode; text?: string; pressed?: boolean }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
        className="yarl__button inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-[0.9375rem] font-semibold"
      >
        {children}
        {text ? <span className="hidden md:inline">{text}</span> : null}
      </button>
    </Tip>
  )
}

function Toolbar({
  infoOpen,
  toggleInfo,
  onDownload,
  onDelete,
}: {
  infoOpen: boolean
  toggleInfo: () => void
  onDownload: (f: LibFile) => void
  onDelete: (f: LibFile) => void
}) {
  const { currentSlide } = useLightboxState()
  const file = fileOf(currentSlide)
  if (!file) return null
  return (
    <>
      <Action label="Download" text="Download" onClick={() => onDownload(file)}>
        <Download className="size-5" aria-hidden="true" />
      </Action>
      <Action label="Details" pressed={infoOpen} onClick={toggleInfo}>
        <Info className="size-5" aria-hidden="true" />
      </Action>
      <Action label="Move to…" onClick={() => lib.requestMove([file.id])}>
        <FolderInput className="size-5" aria-hidden="true" />
      </Action>
      <Action label="Delete" onClick={() => onDelete(file)}>
        <Trash2 className="size-5" aria-hidden="true" />
      </Action>
    </>
  )
}

function Header({ total }: { total: number }) {
  const { currentSlide, currentIndex } = useLightboxState()
  const file = fileOf(currentSlide)
  const path = lib.useFolderPath(file?.folder ?? '')
  if (!file) return null
  const where = ['My files', ...path.map((f) => f.name)].join(' › ')
  return (
    <div className="pointer-events-none absolute top-14 left-0 z-10 flex max-w-full flex-col px-4 py-2 md:top-0 md:max-w-[45%]" data-testid="gallery-header">
      <span className="truncate text-lg font-semibold text-text">{file.name}</span>
      <span className="truncate text-small text-text-2">
        {where} · <span className="tabular-nums">{currentIndex + 1} of {total}</span>
      </span>
    </div>
  )
}

/**
 * The photo and video gallery (yet-another-react-lightbox): swipe, arrows, zoom, filmstrip, Escape.
 * The slides are the photos and videos of the sequence the user opened from (a folder, or Photos).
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
  const [infoOpen, setInfoOpen] = useState(false)
  const slides = useMemo<Slide[]>(
    () => files.map((file) => (file.kind === 'video' ? { type: 'vault-video' as const, file } : { type: 'vault-photo' as const, file })),
    [files],
  )

  async function remove(file: LibFile) {
    try {
      await lib.trashItems({ files: [file.id], folders: [] })
      toast('Moved to Recently deleted', {
        action: { label: 'Undo', onClick: () => void lib.restoreItems({ files: [file.id], folders: [] }) },
      })
    } catch {
      toast("Couldn't delete it. Try again.")
    }
  }

  return (
    <Lightbox
      open
      close={onClose}
      index={index}
      slides={slides}
      on={{ view: ({ index: i }) => onIndex(i) }}
      plugins={[Zoom, Thumbnails]}
      carousel={{ preload: 1, finite: true, padding: 0, spacing: 0 }}
      animation={{ fade: 150, swipe: 250 }}
      controller={{ closeOnBackdropClick: false, closeOnPullDown: true }}
      zoom={{ supports: ['vault-photo'], maxZoom: 6, doubleClickMaxStops: 2, scrollToZoom: true }}
      thumbnails={{ position: 'bottom', width: 88, height: 66, gap: 10, border: 0, borderRadius: 8, padding: 0, vignette: false, showToggle: false }}
      styles={{ container: { backgroundColor: '#050806' }, thumbnailsContainer: { backgroundColor: '#050806' } }}
      labels={{ Close: 'Close', Previous: 'Previous', Next: 'Next' }}
      toolbar={{
        buttons: [
          <Toolbar key="vault-actions" infoOpen={infoOpen} toggleInfo={() => setInfoOpen((o) => !o)} onDownload={(f) => void lib.downloadFile(f)} onDelete={(f) => void remove(f)} />,
          'close',
        ],
      }}
      render={{
        slide: ({ slide, offset, rect }) => {
          const file = fileOf(slide)
          if (!file) return undefined
          const onDownload = () => void lib.downloadFile(file)
          return slide.type === 'vault-video' ? (
            <VideoSlide file={file} rect={rect} active={offset === 0} onDownload={onDownload} />
          ) : (
            <PhotoSlide file={file} rect={rect} active={offset === 0} near={Math.abs(offset) <= 1} onDownload={onDownload} />
          )
        },
        thumbnail: ({ slide }) => {
          const file = fileOf(slide)
          return file ? <Thumb file={file} /> : null
        },
        controls: () => (
          <>
            <Header total={files.length} />
            {infoOpen ? <InfoPanel onClose={() => setInfoOpen(false)} onLeave={onClose} /> : null}
          </>
        ),
        iconLoading: () => null,
      }}
    />
  )
}

