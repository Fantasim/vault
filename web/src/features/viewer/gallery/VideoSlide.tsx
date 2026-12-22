import '@videojs/react/video/skin.css'
import { BufferingIndicator, Container } from '@videojs/react'
import { Video, VideoPlayer, usePlayer } from '@videojs/react/video'
import { WifiOff } from 'lucide-react'
import { useContext, useEffect, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Spinner } from '@/components/ui'
import type { LibFile } from '@/features/library/types'
import { LessDataButton } from '@/features/light/LessDataButton'
import { lightFailed, playsLight, useLessData } from '@/features/light/play'
import * as lib from '../lib'
import { CannotPlay, OpeningRing, ProblemScreen } from '../Screens'
import { probeProblem, type OpenProblem } from '../errors'
import { useFileStream } from '../useFileStream'
import { useVisitor } from '../mode'
import { useThumb } from '../useThumb'
import { useIsPhone } from '@/lib/viewport'
import { BigPlay, ControlsSlot, VideoControls, VideoKeys } from './VideoControls'

function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/** "Paused: no connection": when the network goes while the video waits for its next piece, it stops and says so. */
function NoConnection() {
  const online = useOnline()
  const waiting = usePlayer((s) => s.waiting)
  const store = usePlayer()
  const shown = !online && waiting
  useEffect(() => {
    if (shown) store.pause()
  }, [shown, store])
  if (!shown) return null
  return (
    <>
      <span className="vw-scrim" aria-hidden="true" />
      <div className="v-toast v-float vw-offline" role="status">
        <span className="flex text-warn">
          <WifiOff size={22} strokeWidth={1.75} aria-hidden="true" />
        </span>
        Paused: no connection
      </div>
    </>
  )
}

/**
 * A video through the file reader: starts at once and jumps anywhere, because only the pieces being watched are
 * fetched and unlocked. Only the current slide opens its stream. Its controls are drawn in the floating bar (the
 * slot), the picture, the big play button and the waiting ring in the stage.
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
  const visitor = useVisitor()
  const [less] = useLessData()
  const [, retryOriginal] = useReducer((n: number) => n + 1, 0)
  const light = playsLight(file, less)
  const stream = useFileStream(active ? file : undefined, light)
  // Switching between the video and its light copy goes on from the same moment.
  const at = useRef({ id: file.id, time: 0, playing: false })
  if (at.current.id !== file.id || !active) at.current = { id: file.id, time: 0, playing: false }
  const poster = useThumb(file)
  const [fault, setFault] = useState<'codec' | OpenProblem | null>(null)
  const [natural, setNatural] = useState<number>()
  const slot = useContext(ControlsSlot)
  const phone = useIsPhone()
  const url = stream.status === 'ready' ? stream.stream.url : null

  useEffect(() => setFault(null), [file.id, active])
  useEffect(() => {
    if (active && !file.thumb) void lib.backfillThumb(file)
  }, [active, file])

  const box = { width: rect.width, height: rect.height }
  const ratio = natural ?? (file.w && file.h ? file.w / file.h : 16 / 9)
  if (!active) {
    return (
      <div className="vw-fitbox" style={box}>
        <div className="vw-fit" style={{ '--ar': ratio } as React.CSSProperties}>
          {poster ? <img src={poster} alt="" aria-hidden="true" className="size-full object-cover opacity-70" onLoad={(e) => setNatural(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} /> : null}
        </div>
      </div>
    )
  }
  if (stream.status === 'error') {
    return (
      <div className="vw-msgbox v-glass" style={box}>
        <ProblemScreen problem={stream.problem} onRetry={stream.retry} onDownload={onDownload} big />
      </div>
    )
  }
  if (fault) {
    return (
      <div className="vw-msgbox v-glass" style={box}>
        {fault === 'codec' ? <CannotPlay onDownload={onDownload} big /> : <ProblemScreen problem={fault} onRetry={() => (setFault(null), stream.retry())} onDownload={onDownload} big />}
      </div>
    )
  }
  if (!url) {
    return (
      <div className="vw-fitbox" style={box}>
        <div className="vw-fit" style={{ '--ar': ratio } as React.CSSProperties}>
          {poster ? <img src={poster} alt="" aria-hidden="true" className="size-full scale-110 object-cover blur-xl" /> : null}
          <OpeningRing label="Opening the video" />
        </div>
      </div>
    )
  }
  return (
    <VideoPlayer>
      <div className="vw-fitbox" style={box}>
        <Container className="vw-video">
          <div className="vw-fit" style={{ '--ar': ratio } as React.CSSProperties}>
            <Video
              src={url}
              poster={poster}
              playsInline
              preload="metadata"
              aria-label={file.name}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget
                if (v.videoWidth && v.videoHeight) setNatural(v.videoWidth / v.videoHeight)
                const { time, playing } = at.current
                if (time > 0) v.currentTime = Math.min(time, v.duration || time)
                if (playing) void v.play().catch(() => undefined)
              }}
              onTimeUpdate={(e) => {
                if (e.currentTarget.readyState === 0) return // the other copy is being opened: its clock says 0
                at.current.time = e.currentTarget.currentTime
                at.current.playing = !e.currentTarget.paused
              }}
              onPause={(e) => {
                if (e.currentTarget.readyState > 0) at.current.playing = false
              }}
              onError={() => {
                if (stream.status === 'ready' && stream.stream.plain) return lib.plainFailed(file), stream.retry()
                if (light) {
                  // A light copy that does not play: the original takes over.
                  lightFailed(file)
                  retryOriginal()
                  return
                }
                // The element only says "failed": ask the file reader why (a damaged piece, no connection) or
                // conclude this browser cannot play this encoding.
                void probeProblem(url).then((p) => setFault(p === 'other' ? 'codec' : p))
              }}
            />
          </div>
          <BigPlay />
          <BufferingIndicator
            className="vw-buffering"
            render={(props, state) => (
              <div {...props}>
                {state.visible ? (
                  <span className="vw-ring v-float" role="status" aria-label="Waiting for the next piece">
                    <Spinner className="size-9 text-text" />
                  </span>
                ) : null}
              </div>
            )}
          />
          <NoConnection />
          <div className="vw-fsbar v-viewerbar v-float">
            <VideoControls compact extra={visitor ? null : <LessDataButton file={file} small />} />
          </div>
          <VideoKeys />
        </Container>
      </div>
      {slot ? createPortal(<VideoControls compact={phone} extra={visitor ? null : <LessDataButton file={file} small={phone} />} />, slot) : null}
    </VideoPlayer>
  )
}
