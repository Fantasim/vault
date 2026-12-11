// PROTOCOL 4.3: the keyed fingerprint used to refuse duplicates.
//   h_i = SHA-256(plain chunk i)
//   fp  = b64u(HMAC-SHA-512(fpKey, "vault/v1/fp|" || uint64be(size) || h_0 || ... || h_{n-1}))

import { b64u } from './b64u'
import { CS, MAX_FILE, chunkCount } from './constants'
import { type Bytes, concat } from './random'

const subtle = crypto.subtle
const enc = new TextEncoder()

export type FingerprintOptions = {
  /** Called after each chunk with the plain bytes read so far. */
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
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

/** Reads the file chunk by chunk (never whole), so a 20 GB file costs 4 MiB of memory. */
export async function fingerprint(fpKey: CryptoKey, file: Blob, opts: FingerprintOptions = {}): Promise<string> {
  if (file.size > MAX_FILE) throw new RangeError('File is larger than 20 GB')
  const n = chunkCount(file.size)
  const hashes: Uint8Array[] = []
  for (let i = 0; i < n; i++) {
    opts.signal?.throwIfAborted()
    const plain = await readSlice(file, i * CS, Math.min((i + 1) * CS, file.size))
    hashes.push(new Uint8Array(await subtle.digest('SHA-256', plain)))
    opts.onProgress?.(Math.min((i + 1) * CS, file.size), file.size)
  }
  opts.signal?.throwIfAborted()
  return fingerprintFromHashes(fpKey, file.size, hashes)
}
