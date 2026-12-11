import { useEffect, useState } from 'react'
import { formatBytes } from '@/components/format'
import { Spinner } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import * as lib from '../lib'
import { ProblemScreen, TooLarge } from '../Screens'
import { tooLargeToShow } from '../limits'
import { useThumb } from '../useThumb'
import { usePhotoUrl } from './usePhotoUrl'

/**
 * One photo in the gallery: the blurred thumbnail with "Opening · 2.1 of 4.2 MB" first, then the real file.
 * `near` slides (next and previous) load ahead; farther ones do not.
 */
export function PhotoSlide({
  file,
  rect,
  active,
  near,
  onDownload,
}: {
  file: LibFile
  rect: { width: number; height: number }
  active: boolean
  near: boolean
  onDownload: () => void
}) {
  const tooLarge = tooLargeToShow(file)
  const thumb = useThumb(file)
  const photo = usePhotoUrl(file, near && !tooLarge)
  const [broken, setBroken] = useState(false)

  // A file without a thumbnail gets one the first time it is opened (made from the real file, sent up locked).
  useEffect(() => {
    if (active && !file.thumb && photo.status === 'ready') void lib.backfillThumb(file)
  }, [active, file, photo.status])

  if (tooLarge) {
    return (
      <div className="flex size-full items-center justify-center overflow-auto" style={{ width: rect.width, height: rect.height }}>
        <TooLarge file={file} onDownload={onDownload} />
      </div>
    )
  }
  if (photo.status === 'error' || broken) {
    return (
      <div className="flex size-full items-center justify-center overflow-auto" style={{ width: rect.width, height: rect.height }}>
        <ProblemScreen
          problem={photo.status === 'error' ? photo.problem : 'damaged'}
          onRetry={() => {
            setBroken(false)
            photo.retry()
          }}
          onDownload={onDownload}
        />
      </div>
    )
  }
  const ready = photo.status === 'ready'
  return (
    <div className="relative flex items-center justify-center" style={{ width: rect.width, height: rect.height }}>
      {ready ? (
        <img
          src={photo.url}
          alt={file.name}
          draggable={false}
          onError={() => setBroken(true)}
          className="max-h-full max-w-full object-contain"
          style={{ width: rect.width, height: rect.height }}
        />
      ) : thumb ? (
        <img
          src={thumb}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="max-h-full max-w-full scale-105 object-contain blur-xl"
          style={{ width: rect.width, height: rect.height }}
        />
      ) : null}
      {!ready ? (
        <div
          className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-raise/90 px-4 py-2 text-small shadow-float"
          role={active ? 'status' : undefined}
        >
          <Spinner className="size-4 text-mint" />
          <span className="tabular-nums">
            Opening · {formatBytes(photo.status === 'loading' ? photo.done : 0)} of {formatBytes(file.size)}
          </span>
        </div>
      ) : photo.converted ? (
        <p className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-raise/90 px-4 py-1.5 text-small text-text-2">
          Shown as a converted picture. Download gives the original.
        </p>
      ) : null}
    </div>
  )
}
