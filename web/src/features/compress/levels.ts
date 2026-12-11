// The pure rules of "make smaller": levels, sizes, the 20 % rule, names and estimates. No browser APIs here.
import { extOf } from '@/components/ui/kinds'
import type { AddEntry } from '@/features/upload/pre-add'

export type PhotoLevel = 'original' | 'high' | 'medium' | 'small'
export type VideoLevel = 'original' | '1080' | '720'

export interface PhotoSpec {
  label: string
  /** Longest side in pixels; larger photos are scaled down, smaller ones are never scaled up */
  maxSide: number
  /** JPEG quality, 0 to 1 */
  quality: number
  hint: string
}

export const PHOTO_LEVELS: Record<Exclude<PhotoLevel, 'original'>, PhotoSpec> = {
  high: { label: 'High', maxSide: 3840, quality: 0.85, hint: 'Looks the same on any screen. Recommended.' },
  medium: { label: 'Medium', maxSide: 2560, quality: 0.8, hint: 'Fine for screens and small prints.' },
  small: { label: 'Small', maxSide: 1920, quality: 0.75, hint: 'Good for sharing, saves the most space.' },
}
export const PHOTO_LEVEL_ORDER: PhotoLevel[] = ['original', 'high', 'medium', 'small']
export const DEFAULT_PHOTO_LEVEL: PhotoLevel = 'high'

export interface VideoSpec {
  label: string
  /** Shorter side in pixels (1080 = "1080p", also for phone videos held upright) */
  shortSide: number
  /** Target video bitrate, bits per second */
  bitrate: number
  hint: string
}

export const VIDEO_LEVELS: Record<Exclude<VideoLevel, 'original'>, VideoSpec> = {
  '1080': { label: '1080p', shortSide: 1080, bitrate: 8_000_000, hint: 'Recommended' },
  '720': { label: '720p', shortSide: 720, bitrate: 4_000_000, hint: 'Smallest' },
}
export const VIDEO_LEVEL_ORDER: VideoLevel[] = ['original', '1080', '720']
export const DEFAULT_VIDEO_LEVEL: VideoLevel = '1080'

/** A smaller copy must save at least this share, or the original is kept ("No real gain"). */
export const MIN_GAIN = 0.2
/** Length of the before/after video sample, in seconds. */
export const SAMPLE_SECONDS = 5

/** Scale (w, h) so the longest side is at most `maxSide`. Never scales up. */
export function fitWithin(w: number, h: number, maxSide: number): { w: number; h: number } {
  const long = Math.max(w, h)
  if (long <= maxSide) return { w, h }
  const f = maxSide / long
  return { w: Math.max(1, Math.round(w * f)), h: Math.max(1, Math.round(h * f)) }
}

/** Scale (w, h) so the shorter side is at most `shortSide`, with even sizes (video encoders need them). Never scales up. */
export function fitVideo(w: number, h: number, shortSide: number): { w: number; h: number } {
  const short = Math.min(w, h)
  const f = short > shortSide ? shortSide / short : 1
  const even = (n: number) => Math.max(2, Math.round((n * f) / 2) * 2)
  return { w: even(w), h: even(h) }
}

/** The smaller copy is kept only when it saves at least MIN_GAIN of the original. */
export function worthKeeping(originalBytes: number, smallerBytes: number): boolean {
  return originalBytes > 0 && smallerBytes <= originalBytes * (1 - MIN_GAIN)
}

/** 0.62 means "62 % smaller". */
export function savedShare(before: number, after: number): number {
  return before > 0 ? Math.max(0, 1 - after / before) : 0
}

function stem(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}
/** IMG_4822.heic becomes IMG_4822.jpg */
export function smallerPhotoName(name: string): string {
  return `${stem(name)}.jpg`
}
/** Boat trip.mov becomes Boat trip.mp4 */
export function smallerVideoName(name: string): string {
  return `${stem(name)}.mp4`
}

export const PHOTO_EXTS = ['jpg', 'jpeg', 'heic', 'heif', 'webp']
export const VIDEO_EXTS = ['mov', 'mp4', 'm4v']
/** Kept as they are: screenshots and drawings would blur, and these are usually small already. */
export const LEFT_ALONE_EXTS = ['png', 'gif', 'svg', 'avif']
export const HEIC_EXTS = ['heic', 'heif']

export type MediaClass = 'photo' | 'video' | 'other'

export function classifyFile(file: { name: string; type: string }): MediaClass {
  const ext = extOf(file.name)
  if (PHOTO_EXTS.includes(ext)) return 'photo'
  if (VIDEO_EXTS.includes(ext)) return 'video'
  if (!ext) {
    if (/^image\/(jpeg|heic|heif|webp)$/.test(file.type)) return 'photo'
    if (/^video\/(mp4|quicktime|x-m4v)$/.test(file.type)) return 'video'
  }
  return 'other'
}

export function isHeicName(name: string): boolean {
  return HEIC_EXTS.includes(extOf(name))
}

export interface BatchPlan {
  photos: AddEntry[]
  videos: AddEntry[]
  photoBytes: number
  videoBytes: number
}

/** Which entries could be made smaller. Entries that already carry a smaller copy are left out. */
export function planBatch(entries: AddEntry[]): BatchPlan {
  const photos: AddEntry[] = []
  const videos: AddEntry[] = []
  for (const e of entries) {
    if (e.source || e.smaller) continue
    const c = classifyFile(e.file)
    if (c === 'photo') photos.push(e)
    else if (c === 'video') videos.push(e)
  }
  const sum = (l: AddEntry[]) => l.reduce((n, e) => n + e.file.size, 0)
  return { photos, videos, photoBytes: sum(photos), videoBytes: sum(videos) }
}

/** What a whole batch would weigh if every file shrank like the samples did. */
export function extrapolate(totalBytes: number, sampleBefore: number, sampleAfter: number): number {
  if (sampleBefore <= 0) return totalBytes
  return Math.round(totalBytes * Math.min(1, sampleAfter / sampleBefore))
}

/** Size of a whole video from a short sample: bytes per second times length. */
export function estimateVideoBytes(sampleBytes: number, sampleSeconds: number, durationSeconds: number): number {
  if (sampleSeconds <= 0) return 0
  return Math.round((sampleBytes / sampleSeconds) * durationSeconds)
}

/** Time to make a whole video smaller from the time the sample took. */
export function estimateVideoSeconds(sampleWallSeconds: number, sampleSeconds: number, durationSeconds: number): number {
  if (sampleSeconds <= 0) return 0
  return (sampleWallSeconds / sampleSeconds) * durationSeconds
}

/** "under a minute", "about 3 minutes", "about 1 hour 20 minutes" */
export function describeDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 45) return 'under a minute'
  const min = Math.round(seconds / 60)
  if (min < 60) return `about ${min} ${min === 1 ? 'minute' : 'minutes'}`
  const h = Math.floor(min / 60)
  const m = min % 60
  const hours = `${h} ${h === 1 ? 'hour' : 'hours'}`
  return m === 0 ? `about ${hours}` : `about ${hours} ${m} minutes`
}

/** Where the 5-second sample starts: the middle of the video (never before 0). */
export function sampleStart(durationSeconds: number): number {
  return Math.max(0, durationSeconds / 2 - SAMPLE_SECONDS / 2)
}

/** "2:52 – 2:57" */
export function describeSampleRange(durationSeconds: number): string {
  const s = sampleStart(durationSeconds)
  const e = Math.min(durationSeconds, s + SAMPLE_SECONDS)
  const f = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
  return `${f(s)} – ${f(e)}`
}

export interface Choice {
  photo: PhotoLevel
  video: VideoLevel
  remember: boolean
}
