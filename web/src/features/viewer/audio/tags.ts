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
 * The length of a track whose tags were read from only the START of the file. An MP3 at a constant bitrate carries no
 * length: the reader works it out from the bytes it was given, so from a 1.5 MB start it says about 1:38 whatever the
 * song. Here the same sum is done with the whole file's size. A file that says its own length (a variable-bitrate MP3
 * with its header, FLAC, M4A, WAV) is left as read.
 */
export function wholeDuration(
  format: { duration?: number; bitrate?: number; container?: string; codecProfile?: string },
  readBytes: number,
  fileBytes: number,
): number | undefined {
  const d = format.duration || undefined
  if (!d || fileBytes <= readBytes) return d
  if (format.container !== 'MPEG' || format.codecProfile !== 'CBR' || !format.bitrate) return d
  const bytesPerSecond = format.bitrate / 8
  // what the reader counted as sound in the part it was given; the rest of that part is tags and the cover picture
  const before = Math.max(0, readBytes - d * bytesPerSecond)
  return (fileBytes - before) / bytesPerSecond
}

/** The start of a song, where ID3 and most tags live. Throws when it could not be read. */
export function readAudioHead(url: string, size: number, signal?: AbortSignal): Promise<Uint8Array> {
  return readRange(url, 0, Math.min(size, HEAD) - 1, signal)
}

/** Title, artist, album and cover from the start of a file of `size` bytes. Never throws; no readable tags gives {}. */
export async function parseAudioTags(bytes: Uint8Array, size: number): Promise<AudioTags> {
  try {
    const meta = await parseBuffer(bytes, undefined, { duration: false, skipPostHeaders: true })
    const cover = selectCover(meta.common.picture)
    return {
      title: meta.common.title || undefined,
      artist: meta.common.artist || undefined,
      album: meta.common.album || undefined,
      year: meta.common.year || undefined,
      track: meta.common.trackNumber ?? undefined,
      duration: wholeDuration(meta.format, bytes.byteLength, size),
      cover: cover ? new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.format }) : undefined,
    }
  } catch {
    return {}
  }
}

/** The tags of an opened file: one ranged read, not the whole file. Never throws. */
export async function readAudioTags(url: string, size: number, signal?: AbortSignal): Promise<AudioTags> {
  try {
    return await parseAudioTags(await readAudioHead(url, size, signal), size)
  } catch {
    return {}
  }
}

/** The tags of a song that is on this device (being added). Never throws. */
export async function readFileTags(file: Blob): Promise<AudioTags> {
  try {
    return await parseAudioTags(new Uint8Array(await file.slice(0, HEAD).arrayBuffer()), file.size)
  } catch {
    return {}
  }
}

/** "Clair de lune.flac" -> "Clair de lune": the name to show when the file has no title tag. */
export function titleFromName(name: string): string {
  const i = name.lastIndexOf('.')
  return (i > 0 ? name.slice(0, i) : name).replace(/[_]+/g, ' ').replace(/^\d{1,3}\s*[-.]\s*/, '').trim() || name
}
