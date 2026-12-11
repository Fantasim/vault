import '@videojs/react/audio/skin.css'
import { Audio, AudioPlayer, AudioSkin } from '@videojs/react/audio'
import { Music } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { LibFile } from '@/features/library/types'
import { formatBytes } from '@/components/format'
import { Message, Opening, ProblemScreen } from '../Screens'
import { probeProblem, type OpenProblem } from '../errors'
import { useFileStream } from '../useFileStream'
import { readAudioTags, titleFromName, type AudioTags } from './tags'

/** One music file opened from a folder: cover and tags from the file itself, the player below. */
export function AudioViewer({ file, onDownload }: { file: LibFile; onDownload: () => void }) {
  const stream = useFileStream(file)
  const [tags, setTags] = useState<AudioTags>({})
  const [cover, setCover] = useState<string>()
  const [fault, setFault] = useState<OpenProblem | 'codec' | null>(null)
  const url = stream.status === 'ready' ? stream.stream.url : null

  useEffect(() => {
    if (!url) return
    const ctl = new AbortController()
    void readAudioTags(url, file.size, ctl.signal).then((t) => !ctl.signal.aborted && setTags(t))
    return () => ctl.abort()
  }, [url, file.size])

  useEffect(() => {
    if (!tags.cover) return setCover(undefined)
    const u = URL.createObjectURL(tags.cover)
    setCover(u)
    return () => URL.revokeObjectURL(u)
  }, [tags.cover])

  if (stream.status === 'error') return <ProblemScreen problem={stream.problem} onRetry={stream.retry} onDownload={onDownload} />
  if (fault) {
    return fault === 'codec' ? (
      <Message testId="cannot-play" tone="amber" icon={<Music className="size-10" aria-hidden="true" />} title="This browser can't play this music">
        <p>Download it to play it in another app.</p>
      </Message>
    ) : (
      <ProblemScreen problem={fault} onRetry={() => (setFault(null), stream.retry())} onDownload={onDownload} />
    )
  }
  if (!url) return <Opening />
  const title = tags.title ?? titleFromName(file.name)
  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center gap-6 px-5 py-8">
      <div className="flex aspect-square w-full max-w-72 items-center justify-center overflow-hidden rounded-panel bg-music-tint text-music">
        {cover ? <img src={cover} alt="" className="size-full object-cover" /> : <Music className="size-20" aria-hidden="true" />}
      </div>
      <div className="flex flex-col items-center gap-1 text-center">
        <h2 className="text-2xl font-bold text-balance" data-testid="audio-title">{title}</h2>
        {tags.artist ? <p className="text-lg text-text-2">{tags.artist}</p> : null}
        {tags.album || tags.year ? (
          <p className="text-text-2">{[tags.album, tags.year].filter(Boolean).join(' · ')}</p>
        ) : null}
        <p className="text-small text-muted">{file.ext.toUpperCase()} · {formatBytes(file.size)}</p>
      </div>
      <div className="w-full">
        <AudioPlayer>
          <AudioSkin>
            <Audio
              src={url}
              preload="metadata"
              aria-label={title}
              onError={() => void probeProblem(url).then((p) => setFault(p === 'other' ? 'codec' : p))}
            />
          </AudioSkin>
        </AudioPlayer>
      </div>
    </div>
  )
}
