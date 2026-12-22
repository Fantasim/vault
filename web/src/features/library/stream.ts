import { registerFileStream, type FileStream } from '@/sw/client'
import { chunkCount } from '@/lib/files'
import { getFileKey } from './keys'
import { shareSource } from './source'
import type { LibFile } from './types'

/**
 * A same-origin address of the unlocked file, answered by the service worker; supports Range requests.
 * Call `forget()` when the viewer closes. With `light` the light copy is read when the file has one (never by a visitor
 * of a shared link, who only gets the original).
 */
export async function openStream(file: LibFile, o: { light?: boolean } = {}): Promise<FileStream> {
  const fileKey = await getFileKey(file)
  const shared = shareSource()
  if (o.light && file.light && !shared) {
    const type = file.kind === 'video' ? 'video/mp4' : 'audio/mp4'
    return registerFileStream({ fileId: file.id, fileKey, light: file.light.id, size: file.light.size, chunks: chunkCount(file.light.size), type, name: file.name })
  }
  return registerFileStream({
    // A visitor of a shared link: the worker reads through the share with its grant (PROTOCOL 7).
    ...(shared ? { share: { id: shared.id, grant: shared.grant() } } : {}),
    fileId: file.id,
    fileKey,
    size: file.size,
    chunks: file.chunks,
    type: file.type,
    name: file.name,
  })
}
