import PQueue from 'p-queue'
import { useEffect } from 'react'
import { create } from 'zustand'
import { onSignOut } from '@/features/library/cleanup'
import type { LibFile } from '@/features/library/types'
import { readAudioTags, titleFromName } from '@/features/viewer/audio/tags'
import * as lib from '@/features/viewer/lib'

export interface TrackInfo {
  title: string
  artist?: string
  album?: string
  /** Seconds, from the tags when the library does not know it */
  duration?: number
  /** blob: address of the cover picture */
  cover?: string
}

interface InfoState {
  byId: Record<string, TrackInfo>
  set(id: string, info: TrackInfo): void
}

export const useTrackInfoStore = create<InfoState>((set) => ({
  byId: {},
  set: (id, info) => set((s) => ({ byId: { ...s.byId, [id]: info } })),
}))

const queue = new PQueue({ concurrency: 2 })
const started = new Set<string>()

// Cover pictures are unlocked bytes held behind blob: addresses: they go, with the tags, when the member signs out.
onSignOut(() => {
  queue.clear()
  for (const info of Object.values(useTrackInfoStore.getState().byId)) if (info.cover) URL.revokeObjectURL(info.cover)
  useTrackInfoStore.setState({ byId: {} })
  started.clear()
})

/** Title, artist and cover of a track from its own tags: one small ranged read, queued, once per track per visit. */
export function ensureTrackInfo(file: LibFile, knownUrl?: string): void {
  if (started.has(file.id)) return
  started.add(file.id)
  void queue.add(async () => {
    let forget: (() => void) | undefined
    try {
      let url = knownUrl
      if (!url) {
        const s = await lib.openStream(file)
        url = s.url
        forget = s.forget
      }
      const t = await readAudioTags(url, file.size)
      useTrackInfoStore.getState().set(file.id, {
        title: t.title ?? titleFromName(file.name),
        artist: t.artist,
        album: t.album,
        duration: t.duration,
        cover: t.cover ? URL.createObjectURL(t.cover) : undefined,
      })
    } catch {
      useTrackInfoStore.getState().set(file.id, { title: titleFromName(file.name) })
    } finally {
      forget?.()
    }
  })
}

/** What to show for a track: tag data when read, else the file name. */
export function useTrackInfo(file: LibFile | undefined): TrackInfo | undefined {
  const info = useTrackInfoStore((s) => (file ? s.byId[file.id] : undefined))
  if (!file) return undefined
  return info ?? { title: titleFromName(file.name) }
}

/** Starts reading the tags of a playlist's first tracks as soon as it is on screen. */
export function usePrefetchInfo(files: LibFile[], max = 40): void {
  useEffect(() => {
    files.slice(0, max).forEach((f) => ensureTrackInfo(f))
  }, [files, max])
}
