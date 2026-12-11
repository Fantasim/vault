// PROTOCOL 3: account keys. Password -> PBKDF2 -> HKDF -> kek (wraps the master key) and auth (sign-in proof).

import { b64u } from './b64u'
import { IV_LEN, MAX_ITER, MIN_ITER, PBKDF2_ITER, SALT_LEN } from './constants'
import { type Bytes, concat, newIv, randomBytes, toBytes } from './random'

const subtle = crypto.subtle
const enc = new TextEncoder()
const NO_SALT = new Uint8Array(0)

export type Kdf = { salt: string; iter: number }
export type SessionKeys = { metaKey: CryptoKey; fpKey: CryptoKey }

export class VaultCryptoError extends Error {
  constructor(
    public code: 'bad_kdf' | 'cannot_unlock' | 'corrupt' | 'too_big',
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'VaultCryptoError'
  }
}

/** Number of PBKDF2 rounds used for new accounts and the lowest accepted value; lowered by tests only. */
const limits = { iter: PBKDF2_ITER, minIter: MIN_ITER }
export const __testing = {
  setIterations(n: number | null) {
    limits.iter = n ?? PBKDF2_ITER
    limits.minIter = n ?? MIN_ITER
  },
}

/** Usernames are case-folded by the browser before use anywhere (PROTOCOL 3). */
export function foldUsername(username: string): string {
  return username.trim().toLowerCase()
}

export function normalizePassword(password: string): Bytes {
  return toBytes(enc.encode(password.normalize('NFKC')))
}

function checkKdf(kdf: Kdf): void {
  if (!Number.isInteger(kdf.iter) || kdf.iter < limits.minIter || kdf.iter > MAX_ITER) {
    throw new VaultCryptoError('bad_kdf', 'The server sent unsafe password settings.')
  }
  let salt: Uint8Array
  try {
    salt = b64u.decode(kdf.salt)
  } catch {
    throw new VaultCryptoError('bad_kdf', 'The server sent an unreadable salt.')
  }
  if (salt.length < 8) throw new VaultCryptoError('bad_kdf', 'The server sent an unsafe salt.')
}

async function pbkdf2Base(password: string, kdf: Kdf): Promise<Bytes> {
  checkKdf(kdf)
  const pk = await subtle.importKey('raw', normalizePassword(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64u.decode(kdf.salt), iterations: kdf.iter },
    pk,
    256,
  )
  return toBytes(bits)
}

function hkdfParams(info: string): HkdfParams {
  return { name: 'HKDF', hash: 'SHA-512', salt: NO_SALT, info: enc.encode(info) }
}

async function hkdfKey(ikm: Uint8Array): Promise<CryptoKey> {
  return subtle.importKey('raw', toBytes(ikm), 'HKDF', false, ['deriveBits', 'deriveKey'])
}

export async function hkdfBits(ikm: Uint8Array, info: string, bits = 256): Promise<Bytes> {
  return toBytes(await subtle.deriveBits(hkdfParams(info), await hkdfKey(ikm), bits))
}

async function hkdfAesKey(ikm: Uint8Array, info: string): Promise<CryptoKey> {
  return subtle.deriveKey(hkdfParams(info), await hkdfKey(ikm), { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
}

async function hkdfHmacKey(ikm: Uint8Array, info: string): Promise<CryptoKey> {
  return subtle.deriveKey(hkdfParams(info), await hkdfKey(ikm), { name: 'HMAC', hash: 'SHA-512', length: 256 }, false, [
    'sign',
  ])
}

/** metaKey and fpKey from the master key; both non-extractable. */
export async function keysFromMaster(master: Uint8Array): Promise<SessionKeys> {
  const [metaKey, fpKey] = await Promise.all([
    hkdfAesKey(master, 'vault/v1/meta'),
    hkdfHmacKey(master, 'vault/v1/fp'),
  ])
  return { metaKey, fpKey }
}

function masterAad(username: string): Bytes {
  return toBytes(enc.encode('vault/v1/master|' + foldUsername(username)))
}

async function wrapMasterWith(kek: CryptoKey, master: Uint8Array, username: string): Promise<string> {
  const iv = newIv()
  const ct = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: masterAad(username) }, kek, toBytes(master)),
  )
  return b64u.encode(concat(iv, ct))
}

async function unwrapMasterWith(kek: CryptoKey, wrapMaster: string, username: string): Promise<Bytes> {
  let raw: Uint8Array
  try {
    raw = b64u.decode(wrapMaster)
  } catch {
    throw new VaultCryptoError('corrupt')
  }
  if (raw.length < IV_LEN + 16) throw new VaultCryptoError('corrupt')
  try {
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: toBytes(raw.subarray(0, IV_LEN)), additionalData: masterAad(username) },
      kek,
      toBytes(raw.subarray(IV_LEN)),
    )
    return toBytes(plain)
  } catch {
    throw new VaultCryptoError('cannot_unlock', 'That password does not open this account.')
  }
}

async function kekAndAuth(password: string, kdf: Kdf): Promise<{ kek: CryptoKey; auth: string }> {
  const base = await pbkdf2Base(password, kdf)
  try {
    const [kek, authBytes] = await Promise.all([hkdfAesKey(base, 'vault/v1/kek'), hkdfBits(base, 'vault/v1/auth')])
    return { kek, auth: b64u.encode(authBytes) }
  } finally {
    base.fill(0)
  }
}

export async function createAccount(
  username: string,
  password: string,
): Promise<{ kdf: Kdf; auth: string; wrapMaster: string; keys: SessionKeys }> {
  const kdf: Kdf = { salt: b64u.encode(randomBytes(SALT_LEN)), iter: limits.iter }
  const { kek, auth } = await kekAndAuth(password, kdf)
  const master = randomBytes(32)
  try {
    const wrapMaster = await wrapMasterWith(kek, master, username)
    const keys = await keysFromMaster(master)
    return { kdf, auth, wrapMaster, keys }
  } finally {
    master.fill(0)
  }
}

export async function startLogin(
  username: string,
  password: string,
  kdf: Kdf,
): Promise<{ auth: string; unlock(wrapMaster: string): Promise<SessionKeys> }> {
  const { kek, auth } = await kekAndAuth(password, kdf)
  return {
    auth,
    async unlock(wrapMaster: string): Promise<SessionKeys> {
      const master = await unwrapMasterWith(kek, wrapMaster, username)
      try {
        return await keysFromMaster(master)
      } finally {
        master.fill(0)
      }
    },
  }
}

/** Checks the old password by opening the master key, then locks the SAME master under the new password. */
export async function changePassword(
  username: string,
  oldPassword: string,
  oldKdf: Kdf,
  wrapMaster: string,
  newPassword: string,
): Promise<{ oldAuth: string; kdf: Kdf; auth: string; wrapMaster: string }> {
  const old = await kekAndAuth(oldPassword, oldKdf)
  const master = await unwrapMasterWith(old.kek, wrapMaster, username)
  try {
    const kdf: Kdf = { salt: b64u.encode(randomBytes(SALT_LEN)), iter: limits.iter }
    const next = await kekAndAuth(newPassword, kdf)
    return { oldAuth: old.auth, kdf, auth: next.auth, wrapMaster: await wrapMasterWith(next.kek, master, username) }
  } finally {
    master.fill(0)
  }
}
