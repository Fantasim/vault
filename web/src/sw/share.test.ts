// @vitest-environment node
// PROTOCOL 7: the file reader for a visitor of a shared link. The page registers files with {share, grant}; the worker
// reads /api/s/<share>/files/<file>/chunks/<i> with the grant and no cookie, takes a renewed grant, and a sign-out in
// another tab (clear-all) leaves a visitor's registrations alone.
import { describe, expect, test } from 'vitest'
import { encryptedChunks, lockedBytes, newFileId, newFileKey } from '../lib/files'
import { ChunkCache } from './chunkCache'
import { STREAM_MESSAGE, installStreamHandlers, parseStreamMessage } from './handlers'
import { type FetchLike, handleStreamRequest } from './stream'
import { TokenRegistry, type StreamInfo } from './tokens'

const SHARE = 'SSSSSSSSSSSSSSSSSSSSSA'
const GRANT = 'A'.repeat(54)
const GRANT2 = 'B'.repeat(54)
const ORIGIN = 'https://files.test'

async function sealedFile(text: string) {
  const { key } = await newFileKey()
  const fileId = newFileId()
  const sealed = new Map<number, Uint8Array>()
  let n = 0
  for await (const c of encryptedChunks(new Blob([text]), key, fileId)) {
    sealed.set(c.i, lockedBytes(c))
    n = c.n
  }
  const info: StreamInfo = { fileId, fileKey: key, size: text.length, chunks: n, type: 'text/plain', name: 'a.txt', share: { id: SHARE, grant: GRANT } }
  return { info, sealed, fileId }
}

type Call = { url: string; init: RequestInit }

describe('reading a shared file', () => {
  test('through the share route, with the grant, never with cookies; a new grant is used from then on', async () => {
    const f = await sealedFile('hello from a link')
    const calls: Call[] = []
    let answer: 'ok' | 401 | 404 = 'ok'
    const fetchImpl: FetchLike = async (url, init = {}) => {
      calls.push({ url, init })
      if (answer !== 'ok') return new Response('{"error":"x"}', { status: answer })
      return new Response(f.sealed.get(0)! as BodyInit)
    }
    const registry = new TokenRegistry()
    registry.register('tok_share_000001', f.info)
    const deps = { registry, cache: new ChunkCache(8), fetch: fetchImpl }
    const get = (q = '') => handleStreamRequest(new Request(`${ORIGIN}/stream/tok_share_000001/a.txt${q}`), deps)

    const r = await get()
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('hello from a link')
    expect(calls[0]!.url).toBe(`/api/s/${SHARE}/files/${f.fileId}/chunks/0`)
    expect(calls[0]!.init.credentials).toBe('omit')
    expect(calls[0]!.init.cache).toBe('no-store')
    expect((calls[0]!.init.headers as Record<string, string>)['X-Vault-Share']).toBe(GRANT)

    // A save carries the download intent, and is not served from the worker's memory.
    await (await get('?dl=1')).arrayBuffer()
    const h = calls[1]!.init.headers as Record<string, string>
    expect(h['X-Vault-Intent']).toBe('download')
    expect(h['X-Vault-Share']).toBe(GRANT)

    // The page renewed the grant.
    expect(registry.setGrant(SHARE, GRANT2)).toBe(1)
    expect(registry.setGrant('OTHERSHAREOTHERSHAREAA', GRANT2)).toBe(0)
    await (await get('?dl=1')).arrayBuffer()
    expect((calls[2]!.init.headers as Record<string, string>)['X-Vault-Share']).toBe(GRANT2)

    // A grant that ran out, or a share or file that is gone: "open it again" (the page then finds out which).
    for (const status of [401, 404] as const) {
      answer = status
      const bad = await get('?dl=1')
      expect(bad.status).toBe(404)
      expect(await bad.text()).toMatch(/opened again/)
    }
  })

  test('a member\'s chunk and a shared chunk of the same file id never share a cache entry', async () => {
    const f = await sealedFile('same id')
    const urls: string[] = []
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url)
      return new Response(f.sealed.get(0)! as BodyInit)
    }
    const registry = new TokenRegistry()
    registry.register('tok_share_000002', f.info)
    registry.register('tok_member_00002', { ...f.info, share: undefined })
    const deps = { registry, cache: new ChunkCache(8), fetch: fetchImpl }
    await (await handleStreamRequest(new Request(`${ORIGIN}/stream/tok_share_000002/a.txt`), deps)).text()
    await (await handleStreamRequest(new Request(`${ORIGIN}/stream/tok_member_00002/a.txt`), deps)).text()
    expect(urls).toEqual([`/api/s/${SHARE}/files/${f.fileId}/chunks/0`, `/api/files/${f.fileId}/chunks/0`])
  })
})

describe('messages', () => {
  test('a registration with a share needs a share id and a grant of the right shape', async () => {
    const f = await sealedFile('x')
    const reg = (info: unknown) => parseStreamMessage({ type: STREAM_MESSAGE, op: 'register', token: 'tok_share_000003', info })
    expect(reg(f.info)).not.toBeNull()
    expect(reg({ ...f.info, share: undefined })).not.toBeNull()
    for (const share of [null, 'x', { id: 'short', grant: GRANT }, { id: SHARE }, { id: SHARE, grant: 'bad grant!' }, { id: SHARE, grant: 'A'.repeat(200) }]) {
      expect(reg({ ...f.info, share }), JSON.stringify(share)).toBeNull()
    }
    expect(parseStreamMessage({ type: STREAM_MESSAGE, op: 'share-grant', share: SHARE, grant: GRANT })).toEqual({
      type: STREAM_MESSAGE,
      op: 'share-grant',
      share: SHARE,
      grant: GRANT,
    })
    expect(parseStreamMessage({ type: STREAM_MESSAGE, op: 'share-grant', share: SHARE })).toBeNull()
    expect(parseStreamMessage({ type: STREAM_MESSAGE, op: 'share-grant', share: '../x', grant: GRANT })).toBeNull()
  })

  test('a sign-out (clear-all) forgets the member\'s files and keeps a visitor\'s; share-grant reaches the worker', async () => {
    const listeners: Record<string, (e: unknown) => void> = {}
    const scope = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
      clients: { claim: async () => {} },
      skipWaiting: async () => {},
    } as unknown as ServiceWorkerGlobalScope
    const registry = new TokenRegistry()
    const cache = new ChunkCache(8)
    installStreamHandlers(scope, registry, cache)
    const shared = await sealedFile('a')
    const own = await sealedFile('b')
    registry.register('tok_share_000004', shared.info)
    registry.register('tok_member_00004', { ...own.info, share: undefined })
    cache.set('k', new Uint8Array([1]))
    const acks: unknown[] = []
    const port = { postMessage: (m: unknown) => acks.push(m) }
    listeners.message!({ data: { type: STREAM_MESSAGE, op: 'clear-all' }, ports: [port] })
    expect(registry.get('tok_member_00004')).toBeUndefined()
    expect(registry.get('tok_share_000004')).toBeDefined()
    expect(cache.size).toBe(0) // unlocked chunks all go; a visitor's page just reads them again
    listeners.message!({ data: { type: STREAM_MESSAGE, op: 'share-grant', share: SHARE, grant: GRANT2 }, ports: [port] })
    expect(registry.get('tok_share_000004')!.share!.grant).toBe(GRANT2)
    expect(acks).toEqual([{ ok: true }, { ok: true }])
  })
})
