import { Container } from '@videojs/react'
import { Audio, AudioPlayer } from '@videojs/react/audio'
import { Download, Music } from 'lucide-react'
import { useEffect, useReducer, useState } from 'react'
import type { LibFile } from '@/features/library/types'
import { lightFailed, playsLight, useLessData } from '@/features/light/play'
import { Button } from '@/components/ui'
import { DocHead, DocMessage, Opening, ProblemScreen } from '../Screens'
import { probeProblem, type OpenProblem } from '../errors'
import { plainFailed } from '../lib'
import { useFileStream } from '../useFileStream'
import { useSaveWord } from '../mode'
import { AudioKeys, VideoControls } from '../gallery/VideoControls'
import { readAudioTags, titleFromName, type AudioTags } from './tags'

/** One music file opened from a folder: cover and tags from the file itself, the player below. */
export function AudioViewer({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  const word = useSaveWord()
  const [less] = useLessData()
  const [, retryOriginal] = useReducer((n: number) => n + 1, 0)
  const light = playsLight(file, less)
  const stream = useFileStream(file, light)
  const size = light && file.light ? file.light.size : file.size
  const [tags, setTags] = useState<AudioTags>({})
  const [cover, setCover] = useState<string>()
  const [fault, setFault] = useState<OpenProblem | 'codec' | null>(null)
  const url = stream.status === 'ready' ? stream.stream.url : null

  useEffect(() => {
    if (!url) return
    const ctl = new AbortController()
    void readAudioTags(url, size, ctl.signal).then((t) => !ctl.signal.aborted && setTags(t))
    return () => ctl.abort()
  }, [url, size])

  useEffect(() => {
    if (!tags.cover) return setCover(undefined)
    const u = URL.createObjectURL(tags.cover)
    setCover(u)
    return () => URL.revokeObjectURL(u)
  }, [tags.cover])

  if (stream.status === 'error') return <ProblemScreen problem={stream.problem} file={file} onRetry={stream.retry} onDownload={onDownload} />
  if (fault) {
    return fault === 'codec' ? (
      <DocMessage
        file={file}
        testId="cannot-play"
        icon={<Music />}
        title="This browser can't play this music"
        action={
          <Button variant="primary" onClick={onDownload} icon={<Download size={22} strokeWidth={2} aria-hidden="true" />}>
            {word}
          </Button>
        }
      >
        {word} it to play it in another app.
      </DocMessage>
    ) : (
      <ProblemScreen problem={fault} file={file} onRetry={() => (setFault(null), stream.retry())} onDownload={onDownload} />
    )
  }
  if (!url) return <Opening file={file} />
  const title = tags.title ?? titleFromName(file.name)
  return (
    <>
      <DocHead file={file} />
      <div className="d-scroll v-scroll">
        <div className="vw-audio">
          <div className="vw-cover">
            {cover ? <img src={cover} alt="" className="size-full object-cover" /> : <Music size={64} strokeWidth={1.25} aria-hidden="true" />}
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <h2 className="t-title text-balance" data-testid="audio-title">
              {title}
            </h2>
            {tags.artist ? <p className="t-body-lg v-muted">{tags.artist}</p> : null}
            {tags.album || tags.year ? <p className="v-muted">{[tags.album, tags.year].filter(Boolean).join(' · ')}</p> : null}
          </div>
          <div className="w-full">
            <AudioPlayer>
              <Container className="vw-audio-player v-viewerbar v-float">
                <Audio
                  src={url}
                  preload="metadata"
                  aria-label={title}
                  onError={() => {
                    if (stream.status === 'ready' && stream.stream.plain) return plainFailed(file), stream.retry()
                    if (light) return lightFailed(file), retryOriginal()
                    void probeProblem(url).then((p) => setFault(p === 'other' ? 'codec' : p))
                  }}
                />
                <VideoControls speed={false} fullscreen={false} />
                <AudioKeys />
              </Container>
            </AudioPlayer>
          </div>
        </div>
      </div>
    </>
  )
}
