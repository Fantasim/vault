// Light copies (PROTOCOL 4.7): which songs and videos get one, and how small it is. No browser APIs here.
import type { LibFile } from '@/features/library/types'

/** Bits per second */
export const MUSIC_BITRATE = 96_000
export const VIDEO_BITRATE = 800_000
export const VIDEO_SOUND_BITRATE = 96_000
export const VIDEO_SHORT_SIDE = 480
export const VIDEO_MAX_FPS = 30
/** The server refuses a light copy over three quarters of the original. */
export const MAX_SHARE = 0.75
/** Smaller than this (half a piece) is not worth a second copy */
const SMALL = 2 * 1024 * 1024

type Rated = Pick<LibFile, 'kind' | 'size' | 'dur'>

const target = (kind: LibFile['kind']) => (kind === 'video' ? VIDEO_BITRATE + VIDEO_SOUND_BITRATE : MUSIC_BITRATE)

/** Would a light copy be clearly smaller than this file? A song or video that is already small gets none. */
export function worthLight(f: Rated): boolean {
  if (f.kind !== 'music' && f.kind !== 'video') return false
  if (f.size < SMALL) return false
  if (!f.dur || f.dur <= 0) return true
  return estimateLight(f) <= f.size * MAX_SHARE
}

/** About how many bytes its light copy will take. */
export function estimateLight(f: Rated): number {
  if (!f.dur || f.dur <= 0) return Math.round(f.size * 0.4)
  return Math.round((target(f.kind) / 8) * f.dur)
}

/** The songs and videos that still need one from a device (not in the bin, readable, worth it). `serverMakes`: not those of unlocked folders. */
export function needsLight(files: Iterable<LibFile>, skip: ReadonlySet<string> = new Set(), serverMakes = false): LibFile[] {
  const out: LibFile[] = []
  for (const f of files) if (!(serverMakes && f.open) && !f.light && !f.deletedAt && f.size > 0 && !skip.has(f.id) && worthLight(f)) out.push(f)
  return out
}
