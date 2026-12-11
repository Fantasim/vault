import { ApiError } from '@/lib/api'
import { decryptFileKey } from '@/lib/crypto'
import { onSignOut } from './cleanup'
import { shareSource } from './source'
import { libraryContext } from './store'
import type { LibFile } from './types'

const cache = new Map<string, Promise<CryptoKey>>()
onSignOut(() => cache.clear())

/** Opens the file's own key with the member's meta key (unwraps `key_wrap`). Cached; the key stays non-extractable. */
export function getFileKey(file: Pick<LibFile, 'id' | 'keyWrap'>): Promise<CryptoKey> {
  const shared = shareSource()
  if (shared) return shared.fileKey(file.id) // a visitor of a shared link: the key comes from the share's row
  const k = `${file.id}|${file.keyWrap}`
  let p = cache.get(k)
  if (!p) {
    const c = libraryContext()
    if (!c) return Promise.reject(new ApiError(0, 'error', 'Vault is not ready yet. Try again in a moment.'))
    p = decryptFileKey(c.metaKey, file.keyWrap, file.id)
    p.catch(() => cache.delete(k))
    cache.set(k, p)
  }
  return p
}
