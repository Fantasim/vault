// Shared by the tests of the library, uploads and screens. Real locking, fake server.
import { keysFromMaster } from '@/lib/crypto/account'
import { CS, chunkCount, sizeCt } from '@/lib/crypto/constants'
import { encryptChunk, encryptFileKey, encryptFolderName, encryptMeta } from '@/lib/crypto/format'
import { randomBytes } from '@/lib/crypto/random'
import { newFileId, newFileKey, newFolderId } from '@/lib/files'
import { extOf, kindForExt } from '@/components/ui/kinds'
import { useSession } from '@/lib/state/session'
import type { SessionKeys } from '@/lib/crypto'
import { createFakeServer, type FakeServer, type FakeServerOptions } from './fake-server'
import { __resetLibraryForTests, startLibrary, syncNow } from './store'

export async function testKeys(): Promise<SessionKeys> {
  return keysFromMaster(randomBytes(32))
}

export interface Rig {
  server: FakeServer
  keys: SessionKeys
}

/** A fake server plus keys, installed as fetch and as the session's keys. Library not started yet. */
export async function makeRig(opts: FakeServerOptions = {}): Promise<Rig> {
  __resetLibraryForTests()
  const server = createFakeServer(opts)
  server.install()
  const keys = await testKeys()
  useSession.getState().setKeys(keys)
  return { server, keys }
}

export async function startedRig(opts: FakeServerOptions = {}): Promise<Rig> {
  const rig = await makeRig(opts)
  await startLibrary('u1', rig.keys.metaKey)
  await syncNow()
  return rig
}

export async function seedFolder(rig: Rig, name: string, parent = ''): Promise<string> {
  const id = newFolderId()
  const enc = await encryptFolderName(rig.keys.metaKey, name, id)
  rig.server.folders.set(id, { id, parent, name: enc, rev: ++rig.server.rev })
  return id
}

export interface SeedFileOptions {
  name: string
  content?: Uint8Array
  folder?: string
  taken?: number
  type?: string
  deleted?: boolean
}

/** A finished file on the fake server with real locked chunks. */
export async function seedFile(rig: Rig, o: SeedFileOptions): Promise<{ id: string; content: Uint8Array }> {
  const content = o.content ?? new TextEncoder().encode(`content of ${o.name}`)
  const id = newFileId()
  const { raw, key } = await newFileKey()
  const n = chunkCount(content.length)
  for (let i = 0; i < n; i++) {
    const sealed = await encryptChunk(key, content.slice(i * CS, Math.min((i + 1) * CS, content.length)), id, i, n)
    rig.server.chunks.set(`${id}/${i}`, sealed)
  }
  const ext = extOf(o.name)
  rig.server.seedFile({
    id,
    folder: o.folder ?? '',
    size: sizeCt(content.length),
    chunks: n,
    meta: await encryptMeta(
      rig.keys.metaKey,
      { name: o.name, type: o.type ?? 'application/octet-stream', size: content.length, taken: o.taken },
      id,
    ),
    key_wrap: await encryptFileKey(rig.keys.metaKey, raw, id),
    ext,
    kind: kindForExt(ext),
    deleted_at: o.deleted ? Date.now() : undefined,
    fp: `fp-${id}`,
  })
  return { id, content }
}
