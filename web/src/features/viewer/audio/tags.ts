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

/** Reads bytes [from, to) of the song. */
type ReadPart = (from: number, to: number) => Promise<Uint8Array>

/** The details of an MP4 can be this long: more than that is not tags and a cover. */
const MOOV_MAX = 8 * 1024 * 1024

/**
 * An M4A is a row of boxes: the details ("moov") and the sound ("mdat"), in either order. The reader refuses a file whose
 * last box is cut, so it is given the boxes that are whole, and the details are fetched when they come after the sound.
 * Anything that is not an MP4 comes back as it is.
 */
export async function wholeBoxes(bytes: Uint8Array, size: number, read?: ReadPart): Promise<Uint8Array> {
  const typeAt = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at + 4, at + 8))
  if (bytes.byteLength >= size || bytes.byteLength < 16 || typeAt(bytes, 0) !== 'ftyp') return bytes
  const kept: Uint8Array[] = []
  let at = 0
  for (let n = 0; n < 64 && at + 8 <= size; n++) {
    let head = bytes.subarray(at, at + 16)
    if (head.byteLength < 16) {
      if (!read) break
      head = await read(at, Math.min(size, at + 16))
      if (head.byteLength < 8) break
    }
    const v = new DataView(head.buffer, head.byteOffset, head.byteLength)
    let len = v.getUint32(0)
    if (len === 1 && head.byteLength >= 16) len = Number(v.getBigUint64(8))
    if (len === 0) len = size - at
    if (len < 8) break
    const type = typeAt(head, 0)
    const end = at + len
    if (type === 'ftyp' || type === 'moov') {
      if (end <= bytes.byteLength) kept.push(bytes.subarray(at, end))
      else if (read && len <= MOOV_MAX && end <= size) kept.push(await read(at, end))
      if (type === 'moov') break
    }
    at = end
  }
  const out = new Uint8Array(kept.reduce((n, k) => n + k.byteLength, 0))
  let to = 0
  for (const k of kept) {
    out.set(k, to)
    to += k.byteLength
  }
  return out
}

/**
 * Title, artist, album and cover from the start of a file of `size` bytes (`read` fetches more of it, for an M4A whose
 * details are at its end). Never throws; no readable tags gives {}.
 */
export async function parseAudioTags(bytes: Uint8Array, size: number, read?: ReadPart): Promise<AudioTags> {
  try {
    const meta = await parseBuffer(await wholeBoxes(bytes, size, read), undefined, { duration: false, skipPostHeaders: true })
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
    return await parseAudioTags(await readAudioHead(url, size, signal), size, (from, to) => readRange(url, from, to - 1, signal))
  } catch {
    return {}
  }
}

/** The tags of a song that is on this device (being added). Never throws. */
export async function readFileTags(file: Blob): Promise<AudioTags> {
  try {
    const read: ReadPart = async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer())
    return await parseAudioTags(await read(0, HEAD), file.size, read)
  } catch {
    return {}
  }
}

/** "Clair de lune.flac" -> "Clair de lune": the name to show when the file has no title tag. */
export function titleFromName(name: string): string {
  const i = name.lastIndexOf('.')
  return (i > 0 ? name.slice(0, i) : name).replace(/[_]+/g, ' ').replace(/^\d{1,3}\s*[-.]\s*/, '').trim() || name
}
