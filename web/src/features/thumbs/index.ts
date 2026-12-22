// Thumbnails (long side at most 320 px, at most 64 KiB, WebP or JPEG). Used by the upload engine when a file is added
// and by the "first time opened" backfill for files that have none. Never throws: a file that cannot be drawn simply
// gets no thumbnail and shows its type tile. The heavy code is loaded the first time one is made, not with the app.

export interface MadeThumb {
  blob: Blob
  w: number // source width
  h: number // source height
  dur?: number // seconds, for audio and video
  taken?: number // date taken (ms) read from the picture's own details, when it has one
}

export { fitWithin, encodeUnder, THUMB_MAX_BYTES, THUMB_MAX_SIDE } from './size'
export { parseExifDate } from './exifDate'
export { THUMB_READ_LIMIT } from './limits'

export async function makeThumbnail(
  file: Blob,
  name: string,
  _type: string,
  opts: { signal?: AbortSignal } = {},
): Promise<MadeThumb | null> {
  try {
    return await (await import('./make')).makeThumbnailNow(file, name, opts)
  } catch {
    return null
  }
}

/**
 * Size, length and date taken without making a thumbnail: what a batch needs for its details even when a thumbnail
 * is not wanted. Same limits and the same "never throws".
 */
export async function readMediaInfo(file: Blob, name: string): Promise<{ w?: number; h?: number; dur?: number; taken?: number }> {
  try {
    return await (await import('./make')).readMediaInfoNow(file, name)
  } catch {
    return {}
  }
}

/** Title, artist, album and length of a song being added, from its tags. Same "never throws". */
export async function readSongTags(file: Blob): Promise<{ title?: string; artist?: string; album?: string; duration?: number }> {
  try {
    return await (await import('../viewer/audio/tags')).readFileTags(file)
  } catch {
    return {}
  }
}

/** Date taken from a picture's own details, reading only its first bytes. */
export async function readTaken(file: Blob): Promise<number | undefined> {
  try {
    return await (await import('./media')).readTaken(file)
  } catch {
    return undefined
  }
}
