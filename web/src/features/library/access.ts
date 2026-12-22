import PQueue from 'p-queue'
import { api } from '@/lib/api'
import { decryptThumb, encryptThumb } from '@/lib/crypto'
import { onSignOut } from './cleanup'
import { makeThumbnail } from '@/features/thumbs'
import { getFileKey } from './keys'
import { shareSource } from './source'
import { readWhole } from './read'
import { mutateLibrary } from './store'
import type { LibFile } from './types'

export { getFileKey } from './keys'
export { readWhole, plainStream } from './read'
export { downloadFile, downloadMany } from './downloads'
export { openStream, plainFailed } from './stream'

// ---- thumbnails ----
const THUMB_CACHE_MAX = 1000
const thumbUrls = new Map<string, string>()
const inflight = new Map<string, Promise<string | undefined>>()
// Created on first use: p-queue needs Node's or a browser's own event classes, not a test double's.
let queue: PQueue | null = null
const thumbQueue = () => (queue ??= new PQueue({ concurrency: 6 }))
const backfilled = new Set<string>()

onSignOut(() => {
  for (const u of thumbUrls.values()) URL.revokeObjectURL(u)
  thumbUrls.clear()
  inflight.clear()
  backfilled.clear()
})

function sniff(b: Uint8Array): string {
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp'
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png'
  return 'image/jpeg'
}

/** The decrypted thumbnail as a blob: URL (cached), or undefined when the file has none. */
export function loadThumbUrl(file: LibFile): Promise<string | undefined> {
  if (!file.thumb) return Promise.resolve(undefined)
  const k = file.id
  const hit = thumbUrls.get(k)
  if (hit) {
    thumbUrls.delete(k)
    thumbUrls.set(k, hit) // most recently used goes last
    return Promise.resolve(hit)
  }
  let p = inflight.get(k)
  if (!p) {
    p = thumbQueue()
      .add(async () => {
        const shared = shareSource()
        const [sealed, key] = await Promise.all([shared ? shared.thumb(file.id) : api.thumb(file.id), getFileKey(file)])
        const plain = await decryptThumb(key, new Uint8Array(sealed), file.id)
        const url = URL.createObjectURL(new Blob([plain as Uint8Array<ArrayBuffer>], { type: sniff(plain) }))
        thumbUrls.set(k, url)
        while (thumbUrls.size > THUMB_CACHE_MAX) {
          const oldest = thumbUrls.keys().next().value as string
          URL.revokeObjectURL(thumbUrls.get(oldest)!)
          thumbUrls.delete(oldest)
        }
        return url
      })
      .catch(() => undefined)
      .finally(() => inflight.delete(k)) as Promise<string | undefined>
    inflight.set(k, p)
  }
  return p
}

const BACKFILL_MAX: Partial<Record<LibFile['kind'], number>> = { photo: 64 * 1024 ** 2, video: 300 * 1024 ** 2 }

/**
 * A file with no thumbnail (older file, or a viewer that can now make one) gets one made from the real file the first
 * time it is opened, then sent up locked. Once per file per visit; failures are silent.
 */
export async function backfillThumb(file: LibFile): Promise<boolean> {
  const max = BACKFILL_MAX[file.kind]
  if (shareSource()) return false // a visitor of a shared link never adds anything
  if (file.thumb || !max || file.size > max || backfilled.has(file.id)) return false
  backfilled.add(file.id)
  try {
    const blob = await readWhole(file, { max })
    const t = await makeThumbnail(blob, file.name, file.type)
    if (!t) return false
    const key = await getFileKey(file)
    const sealed = await encryptThumb(key, new Uint8Array(await t.blob.arrayBuffer()), file.id)
    await api.putThumb(file.id, sealed as Uint8Array<ArrayBuffer>)
    mutateLibrary((d) => {
      const f = d.files.get(file.id)
      if (f) d.files.set(file.id, { ...f, thumb: true })
    })
    return true
  } catch {
    return false
  }
}
