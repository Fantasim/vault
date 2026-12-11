import { b64u } from '../crypto/b64u'
import { importFileKey, newFileKeyBytes } from '../crypto/format'
import { randomBytes } from '../crypto/random'

/** 16 random bytes as base64url (22 characters). Made in the browser so it can be bound into the locking (PROTOCOL 4.1). */
export function newId(): string {
  return b64u.encode(randomBytes(16))
}
export const newFileId = newId
export const newFolderId = newId

export const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/

/** A fresh file key: the raw bytes (to lock into `key_wrap`) and the non-extractable key (to lock the chunks). */
export async function newFileKey(): Promise<{ raw: Uint8Array<ArrayBuffer>; key: CryptoKey }> {
  const raw = newFileKeyBytes()
  const key = await importFileKey(raw)
  return { raw, key }
}
