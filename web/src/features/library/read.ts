import { api } from '@/lib/api'
import { decryptChunk } from '@/lib/crypto'
import { getFileKey } from './keys'
import { shareSource } from './source'
import type { LibFile } from './types'

export interface ReadOptions {
  /** Marks the reads as a download (download history, never cached by the server) */
  download?: boolean
  via?: 'single' | 'folder'
  signal?: AbortSignal
  /** Called with plain bytes after each chunk */
  onBytes?: (n: number) => void
  /** Chunks fetched ahead of the reader (default 2) */
  prefetch?: number
}

async function plainChunk(file: LibFile, key: CryptoKey, i: number, o: ReadOptions): Promise<Uint8Array> {
  const shared = shareSource()
  const sealed = new Uint8Array(
    shared
      ? await shared.chunk(file.id, i, { download: o.download, signal: o.signal })
      : await api.chunk(file.id, i, { download: o.download, via: o.via, signal: o.signal }),
  )
  return decryptChunk(key, sealed, file.id, i, file.chunks)
}

/** The unlocked file as a stream, one chunk at a time, with a little read-ahead. Memory stays at a few chunks. */
export function plainStream(file: LibFile, o: ReadOptions = {}): ReadableStream<Uint8Array> {
  const ahead = Math.max(1, o.prefetch ?? 2)
  let next = 0
  let key: Promise<CryptoKey> | null = null
  const pending: Promise<Uint8Array>[] = []
  const fill = () => {
    key ??= getFileKey(file)
    while (pending.length < ahead && next < file.chunks) {
      const i = next++
      const p = key.then((k) => plainChunk(file, k, i, o))
      p.catch(() => undefined) // the error is raised when the reader reaches this chunk
      pending.push(p)
    }
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      o.signal?.throwIfAborted()
      fill()
      const p = pending.shift()
      if (!p) {
        controller.close()
        return
      }
      const bytes = await p
      o.onBytes?.(bytes.length)
      controller.enqueue(bytes)
      fill()
    },
    cancel() {
      pending.length = 0
    },
  })
}

/** The whole file as a Blob (for thumbnails and small previews). Refuses anything over `max` plain bytes. */
export async function readWhole(file: LibFile, o: ReadOptions & { max?: number } = {}): Promise<Blob> {
  if (o.max !== undefined && file.size > o.max) throw new RangeError('This file is too large to open here.')
  const parts: Uint8Array<ArrayBuffer>[] = []
  const reader = plainStream(file, o).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value as Uint8Array<ArrayBuffer>)
  }
  return new Blob(parts, { type: file.type })
}
