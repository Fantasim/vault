import '@videojs/react/video/skin.css'
import { Video, VideoPlayer, VideoSkin } from '@videojs/react/video'
import { useEffect, useState } from 'react'
import type { LibFile } from '@/features/library/types'
import * as lib from '../lib'
import { CannotPlay, Opening, ProblemScreen } from '../Screens'
import { probeProblem, type OpenProblem } from '../errors'
import { useFileStream } from '../useFileStream'
import { useThumb } from '../useThumb'

/**
 * A video through the file reader: starts at once and jumps anywhere, because only the pieces being watched are
 * fetched and unlocked. Only the current slide opens its stream.
 */
export function VideoSlide({
  file,
  rect,
  active,
  onDownload,
}: {
  file: LibFile
  rect: { width: number; height: number }
  active: boolean
  onDownload: () => void
}) {
  const stream = useFileStream(active ? file : undefined)
  const poster = useThumb(file)
  const [fault, setFault] = useState<'codec' | OpenProblem | null>(null)
  const url = stream.status === 'ready' ? stream.stream.url : null

  useEffect(() => setFault(null), [file.id, active])
  useEffect(() => {
    if (active && !file.thumb) void lib.backfillThumb(file)
  }, [active, file])

  const box = { width: rect.width, height: rect.height }
  if (!active) {
    return (
      <div className="flex items-center justify-center" style={box}>
        {poster ? <img src={poster} alt="" aria-hidden="true" className="max-h-full max-w-full object-contain opacity-70" /> : null}
      </div>
    )
  }
  if (stream.status === 'error') {
    return (
      <div className="overflow-auto" style={box}>
        <ProblemScreen problem={stream.problem} onRetry={stream.retry} onDownload={onDownload} />
      </div>
    )
  }
  if (fault) {
    return (
      <div className="overflow-auto" style={box}>
        {fault === 'codec' ? (
          <CannotPlay onDownload={onDownload} size={file.size} />
        ) : (
          <ProblemScreen problem={fault} onRetry={() => (setFault(null), stream.retry())} onDownload={onDownload} />
        )}
      </div>
    )
  }
  if (!url) {
    return (
      <div style={box}>
        <Opening />
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-2" style={box}>
      <div className="w-full max-w-5xl" style={{ maxHeight: rect.height - 56 }}>
        <VideoPlayer>
          <VideoSkin>
            <Video
              src={url}
              poster={poster}
              playsInline
              preload="metadata"
              aria-label={file.name}
              onError={() => {
                // The element only says "failed": ask the file reader why (a damaged piece, no connection) or
                // conclude this browser cannot play this encoding.
                void probeProblem(url).then((p) => setFault(p === 'other' ? 'codec' : p))
              }}
            />
          </VideoSkin>
        </VideoPlayer>
      </div>
      <p className="hidden text-small text-muted md:block">
        Starts at once and jumps anywhere: Vault unlocks only the part you watch.
      </p>
    </div>
  )
}
