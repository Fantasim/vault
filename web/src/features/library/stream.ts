import { registerFileStream, type FileStream } from '@/sw/client'
import { getFileKey } from './keys'
import type { LibFile } from './types'

/**
 * A same-origin address of the unlocked file, answered by the service worker; supports Range requests.
 * Call `forget()` when the viewer closes.
 */
export async function openStream(file: LibFile): Promise<FileStream> {
  const fileKey = await getFileKey(file)
  return registerFileStream({
    fileId: file.id,
    fileKey,
    size: file.size,
    chunks: file.chunks,
    type: file.type,
    name: file.name,
  })
}
