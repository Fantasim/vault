// PROTOCOL 4.3: the keyed fingerprint used to refuse duplicates.
//   h_i = SHA-256(plain chunk i)
//   fp  = b64u(HMAC-SHA-512(fpKey, "vault/v1/fp|" || uint64be(size) || h_0 || ... || h_{n-1}))

import { b64u } from './b64u'
import { CS, MAX_FILE, chunkCount } from './constants'
import { type Bytes, concat } from './random'
import { createSlots, type Slots } from './slots'

const subtle = crypto.subtle
const enc = new TextEncoder()

export type FingerprintOptions = {
  /** Called after each piece is hashed with the plain bytes done so far: in bytes, never going back, ending at the size. */
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
  /** A shared budget of pieces held at once (two fingerprints, or all of them, can draw on the same one). */
  slots?: Slots
}

export function uint64be(n: number): Bytes {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, BigInt(n))
  return out
}

/** The fingerprint from already-computed chunk hashes (also used by tests). */
export async function fingerprintFromHashes(fpKey: CryptoKey, size: number, hashes: Uint8Array[]): Promise<string> {
  const msg = concat(enc.encode('vault/v1/fp|'), uint64be(size), ...hashes)
  return b64u.encode(new Uint8Array(await subtle.sign('HMAC', fpKey, msg)))
}

export async function readSlice(blob: Blob, start: number, end: number): Promise<Bytes> {
  const part = blob.slice(start, end)
  const buf = typeof part.arrayBuffer === 'function' ? await part.arrayBuffer() : await new Response(part).arrayBuffer()
  return new Uint8Array(buf)
}

/**
 * Gives a piece's memory back as soon as it has been hashed, instead of leaving it for the garbage collector. Pieces
 * are read faster than the collector runs once several are in flight (measured: hundreds of MiB of dead 4 MiB buffers
 * piled up while hashing a 1 GiB file). Only after the digest has finished, so the hash never sees emptied bytes.
 */
function freePiece(piece: Uint8Array): void {
  try {
    ;(piece.buffer as ArrayBuffer & { transfer?: (length?: number) => ArrayBuffer }).transfer?.(0)
  } catch {
    // an engine without ArrayBuffer.transfer, or a buffer that cannot be detached: the collector frees it later
  }
}

/**
 * Reads the file piece by piece (never whole) and hashes several pieces at once, so a 20 GB file costs a few 4 MiB
 * pieces of memory: at most `slots.size` pieces are held at any time (this call's own budget unless `opts.slots` is
 * shared). The hashes are kept in piece order, so the result does not depend on which piece finishes first.
 */
export async function fingerprint(fpKey: CryptoKey, file: Blob, opts: FingerprintOptions = {}): Promise<string> {
  if (file.size > MAX_FILE) throw new RangeError('File is larger than 20 GB')
  const { signal } = opts
  const slots = opts.slots ?? createSlots()
  const n = chunkCount(file.size)
  const hashes = new Array<Uint8Array>(n)
  const running = new Set<Promise<void>>()
  let failure: { error: unknown } | undefined
  let done = 0

  // A promise that rejects as soon as the signal aborts, so the caller is not kept waiting for pieces already being read.
  let stop!: () => void
  const aborted = new Promise<never>((_, reject) => {
    const onAbort = () => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
    stop = () => signal?.removeEventListener('abort', onAbort)
  })
  aborted.catch(() => undefined)

  const hashPiece = async (i: number, release: () => void) => {
    try {
      signal?.throwIfAborted()
      const end = Math.min((i + 1) * CS, file.size)
      const plain = await readSlice(file, i * CS, end)
      signal?.throwIfAborted()
      hashes[i] = new Uint8Array(await subtle.digest('SHA-256', plain))
      freePiece(plain)
      done += end - i * CS
      opts.onProgress?.(done, file.size)
    } catch (e) {
      failure ??= { error: e }
    } finally {
      release()
    }
  }

  try {
    for (let i = 0; i < n; i++) {
      signal?.throwIfAborted()
      if (failure) break
      const release = await Promise.race([slots.take(signal), aborted])
      if (failure || signal?.aborted) {
        release()
        break
      }
      const p = hashPiece(i, release).then(() => void running.delete(p))
      running.add(p)
    }
    await Promise.race([Promise.all(running), aborted])
    if (failure) throw failure.error
    signal?.throwIfAborted()
    return await fingerprintFromHashes(fpKey, file.size, hashes)
  } finally {
    stop?.()
  }
}
