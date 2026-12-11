import { parseBuffer, selectCover } from 'music-metadata'
import { readRange } from '../ranges'

export type AudioTags = {
  title?: string
  artist?: string
  album?: string
  year?: number
  track?: number
  /** Seconds, when the file says */
  duration?: number
  /** Cover picture as a blob, when the file has one */
  cover?: Blob
}

const HEAD = 1536 * 1024

/**
 * Title, artist, album and cover from the start of the file (where ID3 and most tags live): one ranged read, not the
 * whole file. Never throws; a file without readable tags just gives {}.
 */
export async function readAudioTags(url: string, size: number, signal?: AbortSignal): Promise<AudioTags> {
  try {
    const bytes = await readRange(url, 0, Math.min(size, HEAD) - 1, signal)
    const meta = await parseBuffer(bytes, undefined, { duration: false, skipPostHeaders: true })
    const cover = selectCover(meta.common.picture)
    return {
      title: meta.common.title || undefined,
      artist: meta.common.artist || undefined,
      album: meta.common.album || undefined,
      year: meta.common.year || undefined,
      track: meta.common.trackNumber ?? undefined,
      duration: meta.format.duration || undefined,
      cover: cover ? new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.format }) : undefined,
    }
  } catch {
    return {}
  }
}

/** "Clair de lune.flac" -> "Clair de lune": the name to show when the file has no title tag. */
export function titleFromName(name: string): string {
  const i = name.lastIndexOf('.')
  return (i > 0 ? name.slice(0, i) : name).replace(/[_]+/g, ' ').replace(/^\d{1,3}\s*[-.]\s*/, '').trim() || name
}
