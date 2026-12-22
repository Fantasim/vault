import PQueue from 'p-queue'
import { useEffect } from 'react'
import { create } from 'zustand'
import { onSignOut } from '@/features/library/cleanup'
import type { LibFile } from '@/features/library/types'
import { parseAudioTags, readAudioHead, titleFromName } from '@/features/viewer/audio/tags'
import * as lib from '@/features/viewer/lib'
import { readRange } from '@/features/viewer/ranges'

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
let listed = 0 // songs read only to list them, this visit

// Cover pictures are unlocked bytes held behind blob: addresses: they go, with the tags, when the member signs out.
onSignOut(() => {
  queue.clear()
  for (const info of Object.values(useTrackInfoStore.getState().byId)) if (info.cover) URL.revokeObjectURL(info.cover)
  useTrackInfoStore.setState({ byId: {} })
  started.clear()
  listed = 0
})

/**
 * Title, artist and cover of a track from its own tags, once per track per visit. The read costs the song's whole first
 * piece (4 MB: a locked piece opens only as a whole), so what it says is kept in the file's details for every device.
 * `opened`: the copy being played (its light copy carries the same tags and a small cover).
 */
export function ensureTrackInfo(file: LibFile, opened?: { url: string; size: number }): void {
  if (started.has(file.id)) return
  started.add(file.id)
  void queue.add(async () => {
    let forget: (() => void) | undefined
    try {
      let from = opened
      if (!from) {
        const s = await lib.openStream(file)
        from = { url: s.url, size: file.size }
        forget = s.forget
      }
      const { url, size } = from
      const t = await parseAudioTags(await readAudioHead(url, size), size, (a, b) => readRange(url, a, b - 1))
      void lib.saveTrackTags(file.id, t)
      useTrackInfoStore.getState().set(file.id, {
        // what this copy does not say, the kept details may
        title: t.title || file.title || titleFromName(file.name),
        artist: t.artist ?? file.artist,
        album: t.album ?? file.album,
        duration: t.duration ?? file.dur,
        cover: t.cover ? URL.createObjectURL(t.cover) : undefined,
      })
    } catch {
      useTrackInfoStore.getState().set(file.id, trackInfoOf(file))
    } finally {
      forget?.()
    }
  })
}

/** What to show for a track: its tags as read this visit, else as kept in its details, else its file name. */
export function trackInfoOf(file: LibFile, read?: TrackInfo): TrackInfo {
  return read ?? { title: file.title || titleFromName(file.name), artist: file.artist, album: file.album, duration: file.dur }
}

export function useTrackInfo(file: LibFile | undefined): TrackInfo | undefined {
  const info = useTrackInfoStore((s) => (file ? s.byId[file.id] : undefined))
  return file && trackInfoOf(file, info)
}

function savesData(): boolean {
  return Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData)
}

/**
 * Reads the tags of songs added before tags were kept in their details, at most `max` a visit. Never on a phone, nor
 * when the browser is asked to save data: there a song shows its file name until it is played, or a computer has read it.
 */
export function usePrefetchInfo(files: LibFile[], phone: boolean, max = 40): void {
  useEffect(() => {
    if (phone || savesData()) return
    for (const f of files) {
      if (listed >= max) return
      if (f.title !== undefined || started.has(f.id)) continue
      listed++
      ensureTrackInfo(f)
    }
  }, [files, phone, max])
}
