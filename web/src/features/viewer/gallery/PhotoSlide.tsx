import { Image as ImageIcon, Minimize2 } from 'lucide-react'
import { useEffect, useState, type CSSProperties } from 'react'
import { formatBytes } from '@/components/format'
import type { LibFile } from '@/features/library/types'
import * as lib from '../lib'
import { OpeningRing, ProblemScreen, TooLarge } from '../Screens'
import { tooLargeToShow } from '../limits'
import { useThumb } from '../useThumb'
import { usePhotoUrl } from './usePhotoUrl'

/**
 * One photo in the gallery: the blurred thumbnail with a ring first, then the real file, as large as the stage allows.
 * `near` slides (next and previous) load ahead; farther ones do not. A photo that cannot be shown says why on glass.
 */
export function PhotoSlide({
  file,
  rect,
  active,
  near,
  zoom,
  onDownload,
}: {
  file: LibFile
  rect: { width: number; height: number }
  active: boolean
  near: boolean
  /** The zoom level of the open photo (1 = fitted) */
  zoom: number
  onDownload: () => void
}) {
  const tooLarge = tooLargeToShow(file)
  const thumb = useThumb(file)
  const photo = usePhotoUrl(file, near && !tooLarge)
  const [broken, setBroken] = useState(false)
  const [natural, setNatural] = useState<number>()

  // A file without a thumbnail gets one the first time it is opened (made from the real file, sent up locked).
  useEffect(() => {
    if (active && !file.thumb && photo.status === 'ready') void lib.backfillThumb(file)
  }, [active, file, photo.status])

  const box = { width: rect.width, height: rect.height }
  if (tooLarge) {
    return (
      <div className="vw-msgbox v-glass" style={box}>
        <TooLarge file={file} onDownload={onDownload} big />
      </div>
    )
  }
  if (photo.status === 'error' || broken) {
    return (
      <div className="vw-msgbox v-glass" style={box}>
        <ProblemScreen
          problem={photo.status === 'error' ? photo.problem : 'damaged'}
          onRetry={() => {
            setBroken(false)
            photo.retry()
          }}
          onDownload={onDownload}
          big
        />
      </div>
    )
  }
  const ready = photo.status === 'ready'
  const ratio = natural ?? (file.w && file.h ? file.w / file.h : 4 / 3)
  const measure = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget
    if (img.naturalWidth && img.naturalHeight) setNatural(img.naturalWidth / img.naturalHeight)
  }
  return (
    <div className="vw-fitbox" style={box}>
      <div className="vw-fit" style={{ '--ar': ratio } as CSSProperties}>
        {ready ? (
          <img src={photo.url} alt={file.name} draggable={false} onLoad={measure} onError={() => setBroken(true)} className="size-full object-cover" />
        ) : thumb ? (
          <img src={thumb} alt="" aria-hidden="true" draggable={false} onLoad={measure} className="size-full scale-110 object-cover blur-xl" />
        ) : null}
        {!ready ? <OpeningRing label={`Opening · ${formatBytes(photo.status === 'loading' ? photo.done : 0)} of ${formatBytes(file.size)}`} /> : null}
        {zoom <= 1 && (file.smaller || (ready && photo.converted)) ? (
          <div className="vw-badges">
            {file.smaller ? (
              <span className="v-badge">
                <Minimize2 size={16} strokeWidth={1.75} aria-hidden="true" />
                Made smaller
              </span>
            ) : null}
            {ready && photo.converted ? (
              <span className="v-badge" title="Shown as a converted picture. Download gives the original.">
                <ImageIcon size={16} strokeWidth={1.75} aria-hidden="true" />
                Converted to show
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
