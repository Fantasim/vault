import { Music, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { IconButton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import type { LibFile } from '@/features/library/types'
import { type TrackInfo } from './info'
import { REPEAT_LABEL } from './queue'
import { usePlayer } from './store'
import './music.css'

export function clock(sec: number | undefined): string {
  if (sec === undefined || !Number.isFinite(sec)) return '–:––'
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/** "49 min" / "1 h 12 min" for a playlist. */
export function totalLength(seconds: number): string {
  const min = Math.round(seconds / 60)
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

export function Cover({ info, className, iconClass }: { info?: Pick<TrackInfo, 'cover'>; className?: string; iconClass?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden bg-music-tint text-music', className)}>
      {info?.cover ? <img src={info.cover} alt="" className="size-full object-cover" draggable={false} /> : <Music className={cn('size-1/2', iconClass)} aria-hidden="true" />}
    </span>
  )
}

/** Three little bars that move while a track plays (still when paused). */
export function Equalizer({ active, className }: { active: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('vault-eq inline-flex h-4 items-end gap-0.5 text-mint', active && 'is-playing', className)}>
      <i />
      <i />
      <i />
    </span>
  )
}

export function Scrubber({ className }: { className?: string }) {
  const position = usePlayer((s) => s.position)
  const duration = usePlayer((s) => s.duration)
  const seek = usePlayer((s) => s.seek)
  return (
    <div className={cn('flex items-center gap-3 text-small text-muted tabular-nums', className)}>
      <span className="w-12 text-right">{clock(position)}</span>
      <input
        type="range"
        aria-label="Position in the track"
        aria-valuetext={`${clock(position)} of ${clock(duration)}`}
        min={0}
        max={Math.max(1, Math.floor(duration))}
        step={1}
        value={Math.min(Math.floor(position), Math.max(1, Math.floor(duration)))}
        disabled={!duration}
        onChange={(e) => seek(Number(e.target.value))}
        className="h-2 min-w-0 flex-1 cursor-pointer accent-mint"
      />
      <span className="w-12">{clock(duration)}</span>
    </div>
  )
}

export function Controls({ large, className }: { large?: boolean; className?: string }) {
  const playing = usePlayer((s) => s.playing)
  const loading = usePlayer((s) => s.loading)
  const shuffle = usePlayer((s) => s.queue.shuffle)
  const repeat = usePlayer((s) => s.queue.repeat)
  const { toggle, next, prev, toggleShuffle, cycleRepeat } = usePlayer.getState()
  const Rep = repeat === 'one' ? Repeat1 : Repeat
  return (
    <div className={cn('flex items-center justify-center gap-1 md:gap-2', className)}>
      <IconButton aria-label={shuffle ? 'Shuffle: on' : 'Shuffle: off'} aria-pressed={shuffle} onClick={toggleShuffle} className={shuffle ? 'text-mint' : 'text-text-2'}>
        <Shuffle className="size-5" aria-hidden="true" />
      </IconButton>
      <IconButton aria-label="Previous track" onClick={prev}>
        <SkipBack className="size-6" aria-hidden="true" />
      </IconButton>
      <IconButton
        aria-label={playing ? 'Pause' : 'Play'}
        tone="mint"
        onClick={toggle}
        aria-busy={loading || undefined}
        className={large ? 'size-16' : 'size-12'}
      >
        {playing ? <Pause className={large ? 'size-7' : 'size-6'} aria-hidden="true" /> : <Play className={large ? 'size-7' : 'size-6'} aria-hidden="true" />}
      </IconButton>
      <IconButton aria-label="Next track" onClick={() => next()}>
        <SkipForward className="size-6" aria-hidden="true" />
      </IconButton>
      <IconButton aria-label={REPEAT_LABEL[repeat]} aria-pressed={repeat !== 'off'} onClick={cycleRepeat} className={repeat !== 'off' ? 'text-mint' : 'text-text-2'}>
        <Rep className="size-5" aria-hidden="true" />
      </IconButton>
    </div>
  )
}

export function Volume({ className }: { className?: string }) {
  const volume = usePlayer((s) => s.volume)
  const setVolume = usePlayer((s) => s.setVolume)
  return (
    <label className={cn('flex items-center gap-2 text-text-2', className)}>
      <Volume2 className="size-5 shrink-0" aria-hidden="true" />
      <span className="sr-only">Volume</span>
      <input type="range" min={0} max={100} value={Math.round(volume * 100)} onChange={(e) => setVolume(Number(e.target.value) / 100)} className="h-2 w-28 cursor-pointer accent-mint" />
    </label>
  )
}

export function Failed({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-small text-amber">
      {children}
    </p>
  )
}

export function trackSeconds(file: LibFile, info?: TrackInfo): number | undefined {
  return file.dur ?? info?.duration
}
