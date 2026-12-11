import { create } from 'zustand'
import type { LibFile } from '@/features/library/types'
import { append, currentId, emptyQueue, makeQueue, nextRepeat, setShuffle, step, type Queue } from './queue'

export interface PlayerState {
  queue: Queue
  /** The audio element is playing (or about to) */
  playing: boolean
  /** Waiting for the file reader to open the track */
  loading: boolean
  /** Seconds */
  position: number
  duration: number
  volume: number
  /** The current track could not be played */
  failed: boolean
  /** Bumped by every command that asks the engine to (re)start the current track from the beginning */
  loadToken: number
  /** Bumped when a seek was asked for */
  seekTo: { to: number; n: number }

  /** Plays a playlist from `start`; `shuffle` plays it in random order. */
  play(files: LibFile[], start?: number, opts?: { shuffle?: boolean }): void
  toggle(): void
  next(auto?: boolean): void
  prev(): void
  seek(seconds: number): void
  setVolume(v: number): void
  toggleShuffle(): void
  cycleRepeat(): void
  /** "Add to queue": at the end; starts playing it when nothing is playing. */
  enqueue(file: LibFile): void
  stop(): void

  // engine reports
  _set(p: Partial<Pick<PlayerState, 'playing' | 'loading' | 'position' | 'duration' | 'failed'>>): void
}

/** Looks a file up by id (the engine and the store share this; replaced in tests). */
export const resolver: { alive: (id: string) => boolean } = { alive: () => true }

const VOL_KEY = 'vault.volume'
function readVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOL_KEY))
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : 1
  } catch {
    return 1
  }
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: emptyQueue(),
  playing: false,
  loading: false,
  position: 0,
  duration: 0,
  volume: readVolume(),
  failed: false,
  loadToken: 0,
  seekTo: { to: 0, n: 0 },

  play: (files, start = 0, opts = {}) => {
    if (files.length === 0) return
    const { queue } = get()
    const q = makeQueue(
      files.map((f) => f.id),
      start,
      opts.shuffle ?? false,
      queue.repeat,
    )
    set((s) => ({ queue: q, playing: true, loading: true, position: 0, duration: 0, failed: false, loadToken: s.loadToken + 1 }))
  },
  toggle: () => {
    const s = get()
    if (!currentId(s.queue)) return
    if (s.failed) return set((x) => ({ failed: false, playing: true, loading: true, loadToken: x.loadToken + 1 }))
    set({ playing: !s.playing })
  },
  next: (auto = false) => {
    const s = get()
    const q = step(s.queue, 1, auto, resolver.alive)
    if (!q) return set({ playing: false, position: 0 })
    set((x) => ({ queue: q, playing: true, loading: true, position: 0, duration: 0, failed: false, loadToken: x.loadToken + 1 }))
  },
  prev: () => {
    const s = get()
    // After a few seconds Previous replays the track, like every player does.
    if (s.position > 3) return set((x) => ({ seekTo: { to: 0, n: x.seekTo.n + 1 }, position: 0 }))
    const q = step(s.queue, -1, false, resolver.alive)
    if (!q) return
    set((x) => ({ queue: q, playing: true, loading: true, position: 0, duration: 0, failed: false, loadToken: x.loadToken + 1 }))
  },
  seek: (to) => set((x) => ({ seekTo: { to, n: x.seekTo.n + 1 }, position: to })),
  setVolume: (v) => {
    const volume = Math.min(1, Math.max(0, v))
    try {
      localStorage.setItem(VOL_KEY, String(volume))
    } catch {
      /* private window: not remembered */
    }
    set({ volume })
  },
  toggleShuffle: () => set((s) => ({ queue: setShuffle(s.queue, !s.queue.shuffle) })),
  cycleRepeat: () => set((s) => ({ queue: { ...s.queue, repeat: nextRepeat(s.queue.repeat) } })),
  enqueue: (file) => {
    const s = get()
    const q = append(s.queue, file.id)
    if (s.queue.pos < 0) {
      set((x) => ({ queue: q, playing: true, loading: true, position: 0, duration: 0, failed: false, loadToken: x.loadToken + 1 }))
    } else {
      set({ queue: q })
    }
  },
  stop: () => set((s) => ({ queue: emptyQueue(), playing: false, loading: false, position: 0, duration: 0, failed: false, loadToken: s.loadToken + 1 })),

  _set: (p) => set(p),
}))

export const selectCurrentId = (s: PlayerState): string | undefined => currentId(s.queue)

/** True while something is queued (the shell adds room under its content for the player). */
export function usePlayerActive(): boolean {
  return usePlayer((s) => selectCurrentId(s) !== undefined)
}
