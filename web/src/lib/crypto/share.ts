// PROTOCOL 4.6: sharing a file or a folder with a link. The link carries its own secret after the # (it never reaches
// the server); an optional password is stretched with the server-kept salt and mixed in. Everything the visitor needs
// is sealed under a key derived from both, and only a proof derived the same way (s_auth) goes to the server.
//
//   sk         = 32 random bytes, only ever inside the link
//   pw         = "" or PBKDF2-SHA-256(NFKC(password), salt_s, 600 000, 256 bit)
//   ikm        = sk || pw
//   shareKey   = HKDF-SHA-512(ikm, "vault/v1/share")        non-extractable AES-GCM key
//   s_auth     = HKDF-SHA-512(ikm, "vault/v1/share-auth")   32 bytes, the proof
//   key_wrap_s = iv || AES-GCM(shareKey, fileKey,  aad "vault/v1/share-fkey|" + share_id + "|" + fileId)
//   meta_s     = iv || AES-GCM(shareKey, pad64(JSON), aad "vault/v1/share-meta|" + share_id + "|" + fileId)
//   title_s    = iv || AES-GCM(shareKey, pad64(name), aad "vault/v1/share-title|" + share_id)
//   owner_wrap = iv || AES-GCM(metaKey, ikm, aad "vault/v1/share-owner|" + share_id)
//
// Key discipline: shareKey and every file key a visitor opens are non-extractable. A member's file key exists as raw
// bytes only inside wrapFileKeyForShare (opened from key_wrap with metaKey, sealed again, wiped) and fileKeyForServer
// (format.ts, unlocked folders). ikm, sk and pw bytes
// are wiped as soon as the keys are derived; the secret leaves as the b64u text of the link (a string cannot be wiped).

import { VaultCryptoError, hkdfAesKey, hkdfBits, normalizePassword } from './account'
import { b64u } from './b64u'
import { IV_LEN, PBKDF2_ITER, SALT_LEN } from './constants'
import { type FileMeta, aad, importFileKey, open, pad64, seal } from './format'
import { type Bytes, concat, randomBytes, toBytes } from './random'

const subtle = crypto.subtle
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8', { fatal: true })

/** Length of the link's secret (sk). */
export const SHARE_SECRET_LEN = 32
/** Length of the stretched password (pw) mixed into ikm. */
const PW_LEN = 32

/** Iterations of the link password's PBKDF2 (fixed by the protocol); lowered by tests only. */
const limits = { iter: PBKDF2_ITER }
export const __shareTesting = {
  setIterations(n: number | null) {
    limits.iter = n ?? PBKDF2_ITER
  },
}

/** What a shared file's sealed details hold: the file's own meta, plus the folders between the shared folder and it. */
export type ShareMeta = FileMeta & { path?: string[] }

/** The two things derived from a link (and its password): the key that opens the rows, and the proof for the server. */
export type ShareKeys = { shareKey: CryptoKey; auth: string }

function decode(v: string): Bytes {
  try {
    return b64u.decode(v)
  } catch {
    throw new VaultCryptoError('corrupt')
  }
}

/** pw: the link's password stretched with salt_s (16 bytes from the server). Throws `bad_kdf` for a salt that is not one. */
export async function stretchSharePassword(password: string, salt: string): Promise<Bytes> {
  let s: Bytes
  try {
    s = b64u.decode(salt)
  } catch {
    throw new VaultCryptoError('bad_kdf', 'The server sent an unreadable salt.')
  }
  if (s.length !== SALT_LEN || b64u.encode(s) !== salt) throw new VaultCryptoError('bad_kdf', 'The server sent an unsafe salt.')
  const pk = await subtle.importKey('raw', normalizePassword(password), 'PBKDF2', false, ['deriveBits'])
  // The buffer WebCrypto returned, not a copy: the caller's fill(0) then wipes the only copy.
  return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: s, iterations: limits.iter }, pk, PW_LEN * 8))
}

/** shareKey (non-extractable) and s_auth from ikm = sk || pw. The caller wipes ikm. */
export async function deriveShareKeys(ikm: Uint8Array): Promise<ShareKeys> {
  if (ikm.length !== SHARE_SECRET_LEN && ikm.length !== SHARE_SECRET_LEN + PW_LEN) throw new VaultCryptoError('corrupt')
  const [shareKey, auth] = await Promise.all([hkdfAesKey(ikm, 'vault/v1/share'), hkdfBits(ikm, 'vault/v1/share-auth')])
  return { shareKey, auth: b64u.encode(auth) }
}

function ownerAad(shareId: string): Bytes {
  return aad('share-owner', shareId)
}

/**
 * A new link, made by the member's browser: a fresh secret, the password stretched with a fresh salt when there is
 * one, the keys, and owner_wrap (the link's key sealed for the member's other devices). `secret` is the b64u text that
 * goes after the # of the link; `salt` goes to the server only with a password.
 */
export async function createShareKeys(
  metaKey: CryptoKey,
  shareId: string,
  password?: string,
): Promise<{ secret: string; salt?: string; ownerWrap: string; keys: ShareKeys }> {
  const sk = randomBytes(SHARE_SECRET_LEN)
  let pw: Bytes | null = null
  let salt: string | undefined
  if (password) {
    salt = b64u.encode(randomBytes(SALT_LEN))
    pw = await stretchSharePassword(password, salt)
  }
  const ikm = pw ? concat(sk, pw) : toBytes(sk)
  try {
    const keys = await deriveShareKeys(ikm)
    const ownerWrap = b64u.encode(await seal(metaKey, ikm, ownerAad(shareId)))
    return { secret: b64u.encode(sk), salt, ownerWrap, keys }
  } finally {
    sk.fill(0)
    pw?.fill(0)
    ikm.fill(0)
  }
}

/**
 * Any of the member's devices: opens owner_wrap with metaKey to show the link again (`secret`) and to seal rows for
 * files added later (`keys`). The password itself is not in it, only what it stretched to.
 */
export async function openOwnerWrap(metaKey: CryptoKey, ownerWrap: string, shareId: string): Promise<{ secret: string; keys: ShareKeys }> {
  const ikm = await open(metaKey, decode(ownerWrap), ownerAad(shareId))
  try {
    if (ikm.length !== SHARE_SECRET_LEN && ikm.length !== SHARE_SECRET_LEN + PW_LEN) throw new VaultCryptoError('corrupt')
    return { secret: b64u.encode(ikm.subarray(0, SHARE_SECRET_LEN)), keys: await deriveShareKeys(ikm) }
  } finally {
    ikm.fill(0)
  }
}

/**
 * The visitor: the keys from the link's secret (and the password with the share's salt, when it has one). The
 * secret's bytes are the caller's (left as they were); every byte made here is wiped.
 */
export async function openShareLink(sk: Uint8Array, password?: { password: string; salt: string }): Promise<ShareKeys> {
  if (sk.length !== SHARE_SECRET_LEN) throw new VaultCryptoError('corrupt')
  const pw = password ? await stretchSharePassword(password.password, password.salt) : null
  const ikm = pw ? concat(sk, pw) : toBytes(sk)
  try {
    return await deriveShareKeys(ikm)
  } finally {
    pw?.fill(0)
    ikm.fill(0)
  }
}

/**
 * key_wrap_s for one of the member's files: its key opened from key_wrap with metaKey as raw bytes, sealed under the
 * link's key bound to this share and this file, and wiped. This is the only place a member's file key is ever raw.
 */
export async function wrapFileKeyForShare(
  metaKey: CryptoKey,
  keyWrap: string,
  fileId: string,
  shareKey: CryptoKey,
  shareId: string,
): Promise<string> {
  const raw = await open(metaKey, decode(keyWrap), aad('fkey', fileId))
  try {
    if (raw.length !== 32) throw new VaultCryptoError('corrupt')
    return b64u.encode(await seal(shareKey, raw, aad('share-fkey', shareId, fileId)))
  } finally {
    raw.fill(0)
  }
}

/** The visitor: a shared file's key from key_wrap_s, as a non-extractable key for the reader. */
export async function openShareFileKey(shareKey: CryptoKey, keyWrapS: string, shareId: string, fileId: string): Promise<CryptoKey> {
  const raw = await open(shareKey, decode(keyWrapS), aad('share-fkey', shareId, fileId))
  try {
    if (raw.length !== 32) throw new VaultCryptoError('corrupt')
    return await importFileKey(raw)
  } finally {
    raw.fill(0)
  }
}

export async function sealShareMeta(shareKey: CryptoKey, meta: ShareMeta, shareId: string, fileId: string): Promise<string> {
  const json = pad64(enc.encode(JSON.stringify(meta)))
  return b64u.encode(await seal(shareKey, json, aad('share-meta', shareId, fileId)))
}

export async function openShareMeta(shareKey: CryptoKey, metaS: string, shareId: string, fileId: string): Promise<ShareMeta> {
  const plain = await open(shareKey, decode(metaS), aad('share-meta', shareId, fileId))
  let parsed: ShareMeta
  try {
    parsed = JSON.parse(dec.decode(plain)) as ShareMeta
  } catch {
    throw new VaultCryptoError('corrupt', 'The details of this file could not be read.')
  }
  if (!parsed || typeof parsed.name !== 'string' || typeof parsed.size !== 'number') throw new VaultCryptoError('corrupt')
  if (parsed.path !== undefined && (!Array.isArray(parsed.path) || parsed.path.some((p) => typeof p !== 'string'))) {
    throw new VaultCryptoError('corrupt')
  }
  return parsed
}

export async function sealShareTitle(shareKey: CryptoKey, name: string, shareId: string): Promise<string> {
  return b64u.encode(await seal(shareKey, pad64(enc.encode(name)), aad('share-title', shareId)))
}

export async function openShareTitle(shareKey: CryptoKey, titleS: string, shareId: string): Promise<string> {
  const plain = await open(shareKey, decode(titleS), aad('share-title', shareId))
  try {
    return dec.decode(plain).replace(/ +$/, '')
  } catch {
    throw new VaultCryptoError('corrupt', 'The name of this link could not be read.')
  }
}

/** The secret of a link's fragment (`#<43 characters>`), or null when it is not exactly one, spelled the one canonical way. */
export function parseShareFragment(hash: string): Bytes | null {
  const m = /^#([A-Za-z0-9_-]{43})$/.exec(hash)
  if (!m) return null
  let bytes: Bytes
  try {
    bytes = b64u.decode(m[1]!)
  } catch {
    return null
  }
  if (bytes.length !== SHARE_SECRET_LEN || b64u.encode(bytes) !== m[1]) {
    bytes.fill(0)
    return null
  }
  return bytes
}

/** IV length, re-exported for the size checks of the share API (a key_wrap_s is IV_LEN + 32 + 16 bytes). */
export const SHARE_WRAP_BYTES = IV_LEN + 32 + 16
