// PROTOCOL 4.2: how a file, its name and its thumbnail are locked. Every AAD binds the item's own id, so a locked
// piece cannot be moved to another file, another position or another kind of field without being detected.

import { b64u } from './b64u'
import { CS, IV_LEN, OVERHEAD } from './constants'
import { VaultCryptoError } from './account'
import { type Bytes, asBytes, concat, newIv, randomBytes, toBytes } from './random'

const subtle = crypto.subtle
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8', { fatal: true })

export type FileMeta = {
  name: string
  type: string
  size: number
  mtime?: number
  taken?: number
  w?: number
  h?: number
  dur?: number
  smaller?: boolean
  /** Music, from the song's own tags. `title` is "" when they were read and there is none. */
  title?: string
  artist?: string
  album?: string
}

/** Pads with spaces so the length is a multiple of 64 (hides the exact name length). */
export function pad64(bytes: Uint8Array): Bytes {
  const padded = Math.max(64, Math.ceil(bytes.length / 64) * 64)
  const out = new Uint8Array(padded).fill(0x20)
  out.set(bytes)
  return out
}

/** The AAD of a sealed piece: "vault/v1/<kind>|part|part...". Shared with share.ts (PROTOCOL 4.6). */
export function aad(kind: string, ...parts: (string | number)[]): Bytes {
  return toBytes(enc.encode(['vault/v1/' + kind, ...parts].join('|')))
}

/** The two parts of a locked item: `iv || ct` (ct ends with the 16-byte tag) is what is stored and sent. */
export type SealedParts = { iv: Bytes; ct: Bytes }

async function sealParts(key: CryptoKey, plain: Uint8Array, additionalData: Bytes): Promise<SealedParts> {
  const iv = newIv()
  // WebCrypto copies its input, so the plain bytes are handed over as they are (no extra 4 MiB copy per chunk).
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, asBytes(plain)))
  return { iv, ct }
}

/** Small sealed things (names, keys, thumbnails) are one contiguous `iv || ct`. Shared with share.ts (PROTOCOL 4.6). */
export async function seal(key: CryptoKey, plain: Uint8Array, additionalData: Bytes): Promise<Bytes> {
  const { iv, ct } = await sealParts(key, plain, additionalData)
  return concat(iv, ct)
}

/** Opens iv || AES-GCM; throws `corrupt` when anything was changed. */
export async function open(key: CryptoKey, sealed: Uint8Array, additionalData: Bytes): Promise<Bytes> {
  if (sealed.length < OVERHEAD) throw new VaultCryptoError('corrupt', 'This item is too short to be valid.')
  try {
    // A view of the sealed bytes, and the fresh buffer decrypt returns, are used as they are: two 4 MiB copies fewer
    // per chunk than copying both (this runs for every chunk streamed, viewed or downloaded).
    return new Uint8Array(
      await subtle.decrypt(
        { name: 'AES-GCM', iv: toBytes(sealed.subarray(0, IV_LEN)), additionalData },
        key,
        asBytes(sealed.subarray(IV_LEN)),
      ),
    )
  } catch {
    throw new VaultCryptoError('corrupt', 'Part of this file failed its check.')
  }
}

// ---- file key ----------------------------------------------------------------------------------

export function newFileKeyBytes(): Bytes {
  return randomBytes(32)
}

/** Imports raw file key bytes as a non-extractable AES-GCM key. */
export function importFileKey(raw: Uint8Array): Promise<CryptoKey> {
  return subtle.importKey('raw', toBytes(raw), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function encryptFileKey(metaKey: CryptoKey, rawFileKey: Uint8Array, fileId: string): Promise<string> {
  return b64u.encode(await seal(metaKey, rawFileKey, aad('fkey', fileId)))
}

/** Opens `key_wrap` into a non-extractable file key. */
export async function decryptFileKey(metaKey: CryptoKey, keyWrap: string, fileId: string): Promise<CryptoKey> {
  const raw = await open(metaKey, b64u.decode(keyWrap), aad('fkey', fileId))
  try {
    if (raw.length !== 32) throw new VaultCryptoError('corrupt')
    return await importFileKey(raw)
  } finally {
    raw.fill(0)
  }
}

/** A file's key as text, to hand to the server: only for a file that goes in an unlocked folder (PROTOCOL 4.8). */
export async function fileKeyForServer(metaKey: CryptoKey, keyWrap: string, fileId: string): Promise<string> {
  const raw = await open(metaKey, b64u.decode(keyWrap), aad('fkey', fileId))
  try {
    if (raw.length !== 32) throw new VaultCryptoError('corrupt')
    return b64u.encode(raw)
  } finally {
    raw.fill(0)
  }
}

// ---- meta and folder names ------------------------------------------------------------------------

export async function encryptMeta(metaKey: CryptoKey, meta: FileMeta, fileId: string): Promise<string> {
  const json = pad64(enc.encode(JSON.stringify(meta)))
  return b64u.encode(await seal(metaKey, json, aad('meta', fileId)))
}

export async function decryptMeta(metaKey: CryptoKey, meta: string, fileId: string): Promise<FileMeta> {
  const plain = await open(metaKey, b64u.decode(meta), aad('meta', fileId))
  try {
    const parsed = JSON.parse(dec.decode(plain)) as FileMeta
    if (typeof parsed.name !== 'string') throw new Error('no name')
    return parsed
  } catch {
    throw new VaultCryptoError('corrupt', 'The details of this file could not be read.')
  }
}

/**
 * `unlocked`: the name of an unlocked folder (PROTOCOL 4.8) is sealed as one. Only the member's devices can do that, so the
 * server cannot pretend that a folder was unlocked and be given keys.
 */
export async function encryptFolderName(metaKey: CryptoKey, name: string, folderId: string, unlocked = false): Promise<string> {
  return b64u.encode(await seal(metaKey, pad64(enc.encode(name)), aad(unlocked ? 'folder-open' : 'folder', folderId)))
}

export async function decryptFolderName(metaKey: CryptoKey, sealedName: string, folderId: string, unlocked = false): Promise<string> {
  const plain = await open(metaKey, b64u.decode(sealedName), aad(unlocked ? 'folder-open' : 'folder', folderId))
  try {
    return dec.decode(plain).replace(/ +$/, '')
  } catch {
    throw new VaultCryptoError('corrupt', 'A folder name could not be read.')
  }
}

// ---- chunks and thumbnails ----------------------------------------------------------------------

/** iv || ciphertext+tag. `i` is the chunk's index and `n` the number of chunks of the file. */
export async function encryptChunk(
  fileKey: CryptoKey,
  plain: Uint8Array,
  fileId: string,
  i: number,
  n: number,
): Promise<Bytes> {
  if (plain.length > CS) throw new RangeError('a chunk holds at most 4 MiB')
  return seal(fileKey, plain, aad('chunk', fileId, i, n))
}

/**
 * The same as `encryptChunk`, without joining the two parts: for sending a piece, where `iv` and `ct` go out as one body
 * (no 4 MiB copy per piece). `concat(iv, ct)` is exactly what `encryptChunk` returns.
 */
export async function encryptChunkParts(
  fileKey: CryptoKey,
  plain: Uint8Array,
  fileId: string,
  i: number,
  n: number,
): Promise<SealedParts> {
  if (plain.length > CS) throw new RangeError('a chunk holds at most 4 MiB')
  return sealParts(fileKey, plain, aad('chunk', fileId, i, n))
}

export function decryptChunk(fileKey: CryptoKey, sealed: Uint8Array, fileId: string, i: number, n: number): Promise<Bytes> {
  return open(fileKey, sealed, aad('chunk', fileId, i, n))
}

/**
 * A piece of a light copy (PROTOCOL 4.7): same file key, but bound to the light copy's own id, so it can never pass for a
 * piece of the original or of another attempt.
 */
export async function encryptLightChunkParts(fileKey: CryptoKey, plain: Uint8Array, fileId: string, lightId: string, i: number, n: number): Promise<SealedParts> {
  if (plain.length > CS) throw new RangeError('a chunk holds at most 4 MiB')
  return sealParts(fileKey, plain, aad('light', fileId, lightId, i, n))
}

export function decryptLightChunk(fileKey: CryptoKey, sealed: Uint8Array, fileId: string, lightId: string, i: number, n: number): Promise<Bytes> {
  return open(fileKey, sealed, aad('light', fileId, lightId, i, n))
}

export function encryptThumb(fileKey: CryptoKey, image: Uint8Array, fileId: string): Promise<Bytes> {
  return seal(fileKey, image, aad('thumb', fileId))
}

export function decryptThumb(fileKey: CryptoKey, sealed: Uint8Array, fileId: string): Promise<Bytes> {
  return open(fileKey, sealed, aad('thumb', fileId))
}
