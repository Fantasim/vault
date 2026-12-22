import { registerFileStream, type FileStream } from '@/sw/client'
import { chunkCount } from '@/lib/files'
import { getFileKey } from './keys'
import { shareSource } from './source'
import type { LibFile } from './types'

/** `plain`: it comes ready to play from the server (unlocked folders), not through the service worker. */
export type OpenedFile = Pick<FileStream, 'url' | 'forget'> & { plain?: boolean }

// Unlocked files the server would not send (their folder was locked elsewhere meanwhile): read the locked way from now on.
const refused = new Set<string>()
export function plainFailed(file: LibFile): void {
  refused.add(file.id)
}

/**
 * A same-origin address of the unlocked file that supports Range requests. Call `forget()` when the viewer closes. With
 * `light` the light copy is read when the file has one (never by a visitor of a shared link, who only gets the original).
 *
 * A song or a video of an unlocked folder comes straight from the server (PROTOCOL 6.9): the player then fetches only what
 * it plays, where the service worker has to fetch and unlock whole pieces of 4 MB.
 */
export async function openStream(file: LibFile, o: { light?: boolean } = {}): Promise<OpenedFile> {
  if (file.open && (file.kind === 'music' || file.kind === 'video') && !shareSource() && !refused.has(file.id)) {
    const light = o.light && file.light ? `/light/${file.light.id}` : ''
    return { url: `/api/files/${file.id}${light}/plain`, plain: true, forget: () => undefined }
  }
  return lockedStream(file, o)
}

/** The same through the service worker, which fetches the locked pieces and unlocks them here. It can also save the file. */
export async function lockedStream(file: LibFile, o: { light?: boolean } = {}): Promise<FileStream> {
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
