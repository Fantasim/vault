// Effects behind the dialog: batch size estimates, the before/after of the photo or video being looked at.
// Each effect stops when its inputs change or the dialog closes, and gives its object URLs back.
import { useEffect, useState } from 'react'
import { estimatePhotoTotals, previewPhoto, type PhotoPreview } from './estimate'
import {
  describeDuration,
  estimateVideoBytes,
  estimateVideoSeconds,
  worthKeeping,
  type PhotoLevel,
  type VideoLevel,
} from './levels'
import { AbortedError, decodeImage, encodedSize } from './photo'
import { makeSample, probeVideo, type VideoProbe } from './video'

type Shrinking = Exclude<PhotoLevel, 'original'>

/** Whole-batch sizes of the photos at every level (from a few samples). `null` while working. */
export function usePhotoTotals(files: File[]): Record<Shrinking, number> | null {
  const [totals, setTotals] = useState<Record<Shrinking, number> | null>(null)
  const key = files.map((f) => `${f.name}:${f.size}`).join('|')
  useEffect(() => {
    if (files.length === 0) return
    const ctl = new AbortController()
    setTotals(null)
    estimatePhotoTotals(files, ctl.signal)
      .then(setTotals)
      .catch(() => undefined)
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return totals
}

export interface RowSize {
  after: number
  noGain: boolean
}

/** Size after, for the first photos of the list, at the chosen level. */
export function usePhotoRows(files: File[], level: PhotoLevel): Record<number, RowSize> {
  const [rows, setRows] = useState<Record<number, RowSize>>({})
  const key = files.map((f) => `${f.name}:${f.size}`).join('|') + '@' + level
  useEffect(() => {
    setRows({})
    if (level === 'original' || files.length === 0) return
    const ctl = new AbortController()
    void (async () => {
      for (let i = 0; i < files.length; i++) {
        if (ctl.signal.aborted) return
        const f = files[i] as File
        try {
          const bitmap = await decodeImage(f, ctl.signal)
          try {
            const r = await encodedSize(bitmap, level, ctl.signal)
            if (!ctl.signal.aborted) setRows((prev) => ({ ...prev, [i]: { after: r.bytes, noGain: !worthKeeping(f.size, r.bytes) } }))
          } finally {
            bitmap.close?.()
          }
        } catch (err) {
          if (err instanceof AbortedError) return
        }
      }
    })()
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return rows
}

export type Loadable<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; value: T }

/** Before and after pictures of one photo at one level. */
export function usePhotoPreview(file: File | undefined, level: Shrinking): Loadable<PhotoPreview> {
  const [value, setValue] = useState<Loadable<PhotoPreview>>({ state: 'loading' })
  useEffect(() => {
    if (!file) return
    const ctl = new AbortController()
    let made: PhotoPreview | undefined
    setValue({ state: 'loading' })
    previewPhoto(file, level, ctl.signal)
      .then((p) => {
        made = p
        if (ctl.signal.aborted) p.urls.forEach((u) => URL.revokeObjectURL(u))
        else setValue({ state: 'ready', value: p })
      })
      .catch((err) => {
        if (!(err instanceof AbortedError)) setValue({ state: 'error' })
      })
    return () => {
      ctl.abort()
      made?.urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [file, level])
  return value
}

export interface VideoPreview {
  probe: VideoProbe
  beforeUrl: string
  afterUrl: string
  /** Estimated size of the whole video at this level, from the sample */
  bytes: number
  /** Time it would take on this device */
  duration: string
}

/** The 5-second sample of one video, original and smaller, with the whole video's size and time estimated from it. */
export function useVideoPreview(file: File | undefined, level: Exclude<VideoLevel, 'original'>, enabled: boolean): Loadable<VideoPreview> {
  const [value, setValue] = useState<Loadable<VideoPreview>>({ state: 'loading' })
  useEffect(() => {
    if (!file || !enabled) return
    const ctl = new AbortController()
    const urls: string[] = []
    setValue({ state: 'loading' })
    void (async () => {
      try {
        const probe = await probeVideo(file)
        if (!probe || ctl.signal.aborted) {
          if (!probe) setValue({ state: 'error' })
          return
        }
        const orig = await makeSample(file, probe, 'original', ctl.signal)
        const small = await makeSample(file, probe, level, ctl.signal)
        const beforeUrl = URL.createObjectURL(orig.file)
        const afterUrl = URL.createObjectURL(small.file)
        urls.push(beforeUrl, afterUrl)
        if (ctl.signal.aborted) return
        setValue({
          state: 'ready',
          value: {
            probe,
            beforeUrl,
            afterUrl,
            bytes: estimateVideoBytes(small.bytes, small.seconds, probe.duration),
            duration: describeDuration(estimateVideoSeconds(small.wallSeconds, small.seconds, probe.duration)),
          },
        })
      } catch (err) {
        if (!(err instanceof AbortedError) && !ctl.signal.aborted) setValue({ state: 'error' })
      }
    })()
    return () => {
      ctl.abort()
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [file, level, enabled])
  return value
}
