// Numbers fixed by docs/PROTOCOL.md. Changing any of them breaks every stored file.

/** Plaintext bytes per chunk: 4 MiB. */
export const CS = 4 * 1024 * 1024
/** Bytes a chunk grows by when locked: 12-byte IV + 16-byte GCM tag. */
export const OVERHEAD = 28
export const IV_LEN = 12
export const TAG_LEN = 16
export const PBKDF2_ITER = 600_000
/** Never accept a server-supplied iteration count below this (a hostile server could weaken the key). */
export const MIN_ITER = 600_000
export const MAX_ITER = 20_000_000
export const SALT_LEN = 16
/** 20 GB per file (PROTOCOL 6.3). */
export const MAX_FILE = 20 * 1024 ** 3
/** Thumbnails: long side at most 320 px and at most 64 KiB once locked. */
export const THUMB_MAX_BYTES = 64 * 1024
export const THUMB_MAX_SIDE = 320

export function chunkCount(size: number): number {
  return Math.max(1, Math.ceil(size / CS))
}

/** Stored (locked) size of a whole file: size + 28 per chunk. Quotas count this. */
export function sizeCt(size: number): number {
  return size + OVERHEAD * chunkCount(size)
}

/** Plaintext length of chunk i of a file of `size` bytes. */
export function plainChunkLen(i: number, size: number): number {
  const n = chunkCount(size)
  if (i < 0 || i >= n) throw new RangeError('chunk index out of range')
  if (size === 0) return 0
  return i === n - 1 ? size - i * CS : CS
}

/** Locked length of chunk i. */
export function ctChunkLen(i: number, size: number): number {
  return plainChunkLen(i, size) + OVERHEAD
}
