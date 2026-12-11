import { CS, chunkCount } from '../crypto/constants'

export type ChunkSpan = {
  /** Chunk index. */
  i: number
  /** First plaintext byte of the wanted range inside this chunk. */
  from: number
  /** One past the last wanted byte inside this chunk. */
  to: number
}

/**
 * Which chunks (and which part of each) hold the plaintext bytes `start..end` (both inclusive) of a file of
 * `size` bytes made of `chunks` chunks. Pure. Throws RangeError when the range does not fit the file.
 */
export function rangeToChunks(start: number, end: number, size: number, chunks: number = chunkCount(size)): ChunkSpan[] {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= size) {
    throw new RangeError('range outside the file')
  }
  if (chunks !== chunkCount(size)) throw new RangeError('chunk count does not match the size')
  const first = Math.floor(start / CS)
  const last = Math.floor(end / CS)
  const spans: ChunkSpan[] = []
  for (let i = first; i <= last; i++) {
    const base = i * CS
    spans.push({ i, from: Math.max(start, base) - base, to: Math.min(end + 1, base + CS) - base })
  }
  return spans
}
