import { CS, MAX_FILE, chunkCount, ctChunkLen, sizeCt } from '../crypto/constants'
import { encryptChunkParts, encryptLightChunkParts } from '../crypto/format'
import { concat, type Bytes } from '../crypto/random'
import { readSlice } from '../crypto/fingerprint'

export { chunkCount, sizeCt, ctChunkLen }

export type LockedChunk = {
  /** Chunk index. */
  i: number
  /** Number of chunks of the whole file. */
  n: number
  /** The 12-byte IV: the first part of what is sent. */
  iv: Bytes
  /** Ciphertext || tag: the second part. The body of the `PUT` is `iv || ct`. */
  ct: Bytes
  /** Length of `iv || ct` (plain length + 28). */
  length: number
}

/** The piece as ONE contiguous `iv || ciphertext || tag` (a copy; for tests and anything that needs a flat array). */
export function lockedBytes(c: Pick<LockedChunk, 'iv' | 'ct'>): Bytes {
  return concat(c.iv, c.ct)
}

/**
 * The piece as one request body, byte for byte `iv || ct`, built from the two parts without joining them in the page's
 * own memory. A Blob can be sent again as it is, so a retry sends the same bytes.
 */
export function lockedBlob(c: Pick<LockedChunk, 'iv' | 'ct'>): Blob {
  return new Blob([c.iv, c.ct], { type: 'application/octet-stream' })
}

export type LockOptions = {
  signal?: AbortSignal
  /** Chunk indexes the server already has (a resumed upload): they are not read or locked again. */
  skip?: ReadonlySet<number>
  /** These are the pieces of the file's light copy with this id (PROTOCOL 4.7), not of the file itself. */
  light?: string
}

/**
 * Locks a file piece by piece. Reads the Blob one 4 MiB slice at a time, so memory use stays small whatever the
 * file's size (PROTOCOL 4.2).
 */
export async function* encryptedChunks(
  file: Blob,
  fileKey: CryptoKey,
  fileId: string,
  opts: LockOptions = {},
): AsyncGenerator<LockedChunk, void, void> {
  if (file.size > MAX_FILE) throw new RangeError('File is larger than 20 GB')
  const n = chunkCount(file.size)
  for (let i = 0; i < n; i++) {
    opts.signal?.throwIfAborted()
    if (opts.skip?.has(i)) continue
    const plain = await readSlice(file, i * CS, Math.min((i + 1) * CS, file.size))
    const { iv, ct } = opts.light
      ? await encryptLightChunkParts(fileKey, plain, fileId, opts.light, i, n)
      : await encryptChunkParts(fileKey, plain, fileId, i, n)
    opts.signal?.throwIfAborted()
    yield { i, n, iv, ct, length: iv.length + ct.length }
  }
}
