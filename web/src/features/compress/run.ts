// Applies the member's choice to a batch: photos two at a time, videos one at a time, with progress for the UI and the
// upload panel (progress.ts). Returns the entries to add: smaller copies where it worked, originals everywhere else.
import type { AddEntry } from '@/features/upload/pre-add'
import { planBatch, type Choice } from './levels'
import { AbortedError, shrinkPhoto, throwIfAborted, type ShrinkResult } from './photo'
import { progressKey, useMakeSmaller } from './progress'
import { shrinkVideo, videoEncodingAvailable, type ShrinkVideoResult } from './video'

export interface RunDeps {
  shrinkPhoto: (file: File, level: 'high' | 'medium' | 'small', signal?: AbortSignal) => Promise<ShrinkResult>
  shrinkVideo: (
    file: File,
    level: '1080' | '720',
    signal?: AbortSignal,
    onProgress?: (f: number) => void,
  ) => Promise<ShrinkVideoResult>
  videoEncodingAvailable: () => Promise<boolean>
}

export const defaultDeps: RunDeps = { shrinkPhoto, shrinkVideo, videoEncodingAvailable }

export const NOTE_NO_GAIN = 'No real gain, keeping the original'
export const NOTE_FAILED = "Couldn't make this one smaller, keeping the original"
export const NOTE_NO_ENCODER = "This browser can't make videos smaller, keeping the original"

/** Runs `fn` over `items` with at most `limit` at a time; stops starting new work once aborted. */
export async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      throwIfAborted(signal)
      const i = next++
      out[i] = await fn(items[i] as T, i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** Puts every file of the plan in the progress list as "waiting" (so the list shows before the first one starts). */
export function announce(entries: AddEntry[], choice: Choice): void {
  const plan = planBatch(entries)
  const { set } = useMakeSmaller.getState()
  const todo = [...(choice.photo === 'original' ? [] : plan.photos), ...(choice.video === 'original' ? [] : plan.videos)]
  for (const e of todo) set(progressKey(e.file), { name: e.file.name, stage: 'waiting', pct: 0, from: e.file.size })
}

export async function applyChoice(
  entries: AddEntry[],
  choice: Choice,
  signal: AbortSignal,
  deps: RunDeps = defaultDeps,
): Promise<AddEntry[]> {
  const plan = planBatch(entries)
  const result = new Map<AddEntry, AddEntry>()
  const { set } = useMakeSmaller.getState()
  announce(entries, choice)

  if (choice.photo !== 'original') {
    const level = choice.photo
    await mapPool(
      plan.photos,
      2,
      async (e) => {
        const key = progressKey(e.file)
        set(key, { stage: 'making', pct: 5 })
        const r = await deps.shrinkPhoto(e.file, level, signal)
        if (r.kind === 'smaller') {
          set(key, { stage: 'done', pct: 100, to: r.file.size })
          result.set(e, { ...e, file: r.file, source: e.file, smaller: true, w: r.w, h: r.h, taken: r.taken ?? e.taken })
        } else {
          set(key, { stage: 'kept', pct: 100, note: r.reason === 'no-gain' ? NOTE_NO_GAIN : NOTE_FAILED })
          result.set(e, { ...e, w: r.origW ?? e.w, h: r.origH ?? e.h, taken: r.taken ?? e.taken })
        }
        return null
      },
      signal,
    )
  }

  if (choice.video !== 'original' && plan.videos.length > 0) {
    const level = choice.video
    const canEncode = await deps.videoEncodingAvailable()
    for (const e of plan.videos) {
      throwIfAborted(signal)
      const key = progressKey(e.file)
      if (!canEncode) {
        set(key, { stage: 'kept', pct: 100, note: NOTE_NO_ENCODER })
        continue
      }
      set(key, { stage: 'making', pct: 0 })
      const r = await deps.shrinkVideo(e.file, level, signal, (f) => set(key, { stage: 'making', pct: Math.round(f * 100) }))
      if (r.kind === 'smaller') {
        set(key, { stage: 'done', pct: 100, to: r.file.size })
        result.set(e, { ...e, file: r.file, source: e.file, smaller: true, w: r.w, h: r.h, dur: r.dur, taken: r.taken ?? e.taken })
      } else {
        const note = r.reason === 'no-gain' ? NOTE_NO_GAIN : r.reason === 'unsupported' ? NOTE_FAILED : NOTE_FAILED
        set(key, { stage: 'kept', pct: 100, note })
        result.set(e, { ...e, w: r.w ?? e.w, h: r.h ?? e.h, dur: r.dur ?? e.dur, taken: r.taken ?? e.taken })
      }
    }
  }

  return entries.map((e) => result.get(e) ?? e)
}

export { AbortedError }
