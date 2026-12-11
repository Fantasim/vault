import { CS, MAX_FILE, chunkCount, ctChunkLen, sizeCt } from '../crypto/constants'
import { encryptChunk } from '../crypto/format'
import { readSlice } from '../crypto/fingerprint'

export { chunkCount, sizeCt, ctChunkLen }

export type LockedChunk = {
  /** Chunk index. */
  i: number
  /** Number of chunks of the whole file. */
  n: number
  /** iv || ciphertext || tag, ready to `PUT`. */
  bytes: Uint8Array<ArrayBuffer>
}

export type LockOptions = {
  signal?: AbortSignal
  /** Chunk indexes the server already has (a resumed upload): they are not read or locked again. */
  skip?: ReadonlySet<number>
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
    const bytes = await encryptChunk(fileKey, plain, fileId, i, n)
    opts.signal?.throwIfAborted()
    yield { i, n, bytes }
  }
}
