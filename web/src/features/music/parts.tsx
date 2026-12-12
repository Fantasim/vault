import { Music, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2 } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { IconButton, Tip } from '@/components/ui'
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

/** The cover picture of a track, or a music note on a glass tile when it has none. Give it a size and a radius. */
export function Cover({ info, className, iconClass }: { info?: Pick<TrackInfo, 'cover'>; className?: string; iconClass?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden bg-track text-text', className)}>
      {info?.cover ? <img src={info.cover} alt="" className="size-full object-cover" draggable={false} /> : <Music className={cn('size-1/2', iconClass)} strokeWidth={1.5} aria-hidden="true" />}
    </span>
  )
}

/** The neutral equaliser that marks the track playing: three bars that move while it plays (still when paused). */
export function Equalizer({ active, className }: { active: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('vault-eq inline-flex size-5 items-end justify-center gap-[3px]', active && 'is-playing', className)}>
      <i />
      <i />
      <i />
    </span>
  )
}

const share = (value: number, max: number) => ({ '--p': Math.min(100, Math.max(0, (value / max) * 100)) }) as CSSProperties

/** The position in the track: a slider with the played time before it and the length after it (`stacked`: the times under it). */
export function Scrubber({ className, stacked }: { className?: string; stacked?: boolean }) {
  const position = usePlayer((s) => s.position)
  const duration = usePlayer((s) => s.duration)
  const seek = usePlayer((s) => s.seek)
  const max = Math.max(1, Math.floor(duration))
  const slider = (
    <input
      type="range"
      aria-label="Position in the track"
      aria-valuetext={`${clock(position)} of ${clock(duration)}`}
      min={0}
      max={max}
      step={1}
      value={Math.min(Math.floor(position), max)}
      disabled={!duration}
      onChange={(e) => seek(Number(e.target.value))}
      className="vault-range min-w-0 flex-1"
      style={share(Math.min(Math.floor(position), max), max)}
    />
  )
  if (stacked) {
    return (
      <div className={cn('flex flex-col gap-3', className)}>
        <div className="flex">{slider}</div>
        <div className="flex justify-between">
          <span className="v-time">{clock(position)}</span>
          <span className="v-time">{clock(duration)}</span>
        </div>
      </div>
    )
  }
  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <span className="v-time hidden w-11 text-right lg:block">{clock(position)}</span>
      {slider}
      <span className="v-time hidden w-11 lg:block">{clock(duration)}</span>
    </div>
  )
}

const fill = 'fill-current'

/** Previous, play or pause, next. `large` is the phone's full screen (88 px play button). */
export function Controls({ large, className }: { large?: boolean; className?: string }) {
  const playing = usePlayer((s) => s.playing)
  const loading = usePlayer((s) => s.loading)
  const { toggle, next, prev } = usePlayer.getState()
  const side = large ? 'size-16' : ''
  const icon = large ? 28 : 24
  return (
    <div className={cn('flex items-center justify-center', large ? 'gap-5' : 'gap-1', className)}>
      <IconButton variant="quiet" aria-label="Previous track" tipSide="top" onClick={prev} className={side}>
        <SkipBack size={icon} className={fill} aria-hidden="true" />
      </IconButton>
      <IconButton
        variant={large ? 'primary' : 'active'}
        aria-label={playing ? 'Pause' : 'Play'}
        tipSide="top"
        onClick={toggle}
        aria-busy={loading || undefined}
        className={cn('rounded-full', large ? 'size-[88px]' : 'size-[60px]')}
      >
        {playing ? <Pause size={large ? 32 : 28} className={fill} aria-hidden="true" /> : <Play size={large ? 32 : 28} className={fill} aria-hidden="true" />}
      </IconButton>
      <IconButton variant="quiet" aria-label="Next track" tipSide="top" onClick={() => next()} className={side}>
        <SkipForward size={icon} className={fill} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

/** Shuffle: an icon with a tooltip in the computer's bar, an icon over a word in the phone's bar (`phone`). */
export function ShuffleButton({ phone }: { phone?: boolean }) {
  const shuffle = usePlayer((s) => s.queue.shuffle)
  const toggleShuffle = usePlayer((s) => s.toggleShuffle)
  const label = shuffle ? 'Shuffle: on' : 'Shuffle: off'
  if (phone) {
    return (
      <button type="button" aria-label={label} aria-pressed={shuffle} onClick={toggleShuffle} className={cn('v-act', shuffle && 'v-iconbtn--active')}>
        <Shuffle size={22} aria-hidden="true" />
        Shuffle
      </button>
    )
  }
  return (
    <IconButton variant="quiet" aria-label={label} aria-pressed={shuffle} tip="Shuffle" tipSide="top" onClick={toggleShuffle}>
      <Shuffle size={24} aria-hidden="true" />
    </IconButton>
  )
}

const REPEAT_WORD = { off: 'Repeat', playlist: 'Repeat playlist', one: 'Repeat this track' } as const

/** Repeat: off, the playlist, or this track. The word is shown when there is room (`phone`: always). */
export function RepeatButton({ phone }: { phone?: boolean }) {
  const repeat = usePlayer((s) => s.queue.repeat)
  const cycleRepeat = usePlayer((s) => s.cycleRepeat)
  const Icon = repeat === 'one' ? Repeat1 : Repeat
  const on = repeat !== 'off'
  if (phone) {
    return (
      <button type="button" aria-label={REPEAT_LABEL[repeat]} aria-pressed={on} onClick={cycleRepeat} className={cn('v-act', on && 'v-iconbtn--active')}>
        <Icon size={22} aria-hidden="true" />
        {REPEAT_WORD[repeat]}
      </button>
    )
  }
  return (
    <Tip label={REPEAT_LABEL[repeat]} side="top">
      <div className="v-seg">
        <button type="button" aria-label={REPEAT_LABEL[repeat]} aria-pressed={on} onClick={cycleRepeat} className="max-[1359px]:px-0">
          <Icon size={22} aria-hidden="true" />
          <span className="hidden min-[1360px]:inline">{REPEAT_WORD[repeat]}</span>
        </button>
      </div>
    </Tip>
  )
}

/** The volume slider with its speaker icon. */
export function Volume({ className }: { className?: string }) {
  const volume = usePlayer((s) => s.volume)
  const setVolume = usePlayer((s) => s.setVolume)
  return (
    <label className={cn('flex items-center gap-2 text-text-muted', className)}>
      <Volume2 size={24} aria-hidden="true" />
      <span className="sr-only">Volume</span>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(volume * 100)}
        onChange={(e) => setVolume(Number(e.target.value) / 100)}
        className="vault-range w-[88px]"
        style={share(volume, 1)}
      />
    </label>
  )
}

export function Failed({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p role="alert" className={cn('text-small text-warn', className)}>
      {children}
    </p>
  )
}

/**
 * A track's length. The one read from its tags in this visit wins over the one written down when the file was added:
 * files added before the length of constant-bitrate MP3s was worked out from the whole file carry a wrong one.
 */
export function trackSeconds(file: LibFile, info?: TrackInfo): number | undefined {
  return info?.duration ?? file.dur
}
