// @vitest-environment node
import { afterEach, describe, expect, test } from 'vitest'
import { newFileKey, newFileId, encryptedChunks, lockedBlob, lockedBytes } from '@/lib/files'
import { encryptChunk } from '@/lib/crypto/format'
import { __setIvSourceForTests } from '@/lib/crypto/random'
import { api } from './api'
import { setFetch } from './client'

afterEach(() => {
  setFetch(null)
  __setIvSourceForTests(null)
})

const fixedIv = () => new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1, 2])

function pattern(size: number): Uint8Array {
  const out = new Uint8Array(size)
  for (let i = 0; i < size; i++) out[i] = (i * 31 + 7) % 256
  return out
}

async function bodyBytes(body: unknown): Promise<Uint8Array> {
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer())
  return new Uint8Array(body as Uint8Array)
}

describe('a locked piece on the wire', () => {
  test('the body sent is byte for byte iv || ct, the same as concat(iv, ct) of the same seal', async () => {
    __setIvSourceForTests(fixedIv)
    const { key } = await newFileKey()
    const id = newFileId()
    const plain = pattern(5000)
    const flat = await encryptChunk(key, plain, id, 0, 1) // the old way: one contiguous array
    const sent: { body: unknown; headers: Record<string, string>; url: string }[] = []
    setFetch(async (url, init) => {
      sent.push({ url, body: init?.body, headers: init?.headers as Record<string, string> })
      return new Response(null, { status: 204 })
    })
    for await (const c of encryptedChunks(new Blob([plain as BlobPart]), key, id)) {
      expect(c.iv).toEqual(fixedIv())
      expect(c.length).toBe(flat.length)
      expect(lockedBytes(c)).toEqual(flat)
      await api.putChunk('u1', c.i, lockedBlob(c))
    }
    expect(sent).toHaveLength(1)
    expect(sent[0]!.url).toBe('/api/uploads/u1/chunks/0')
    expect(sent[0]!.headers['Content-Type']).toBe('application/octet-stream')
    expect(await bodyBytes(sent[0]!.body)).toEqual(flat)
  })

  test('a retry sends the same piece again with identical bytes', async () => {
    const { key } = await newFileKey()
    const id = newFileId()
    const bodies: Uint8Array[] = []
    let attempt = 0
    setFetch(async (_url, init) => {
      bodies.push(await bodyBytes(init?.body))
      return attempt++ === 0 ? new Response(JSON.stringify({ error: 'server' }), { status: 503 }) : new Response(null, { status: 204 })
    })
    for await (const c of encryptedChunks(new Blob([pattern(3000) as BlobPart]), key, id)) {
      const body = lockedBlob(c) // built once, as the engine does, and sent on every attempt
      await expect(api.putChunk('u1', c.i, body)).rejects.toThrow()
      await api.putChunk('u1', c.i, body)
      expect(body.size).toBe(c.length)
      expect(bodies).toHaveLength(2)
      expect(bodies[1]).toEqual(bodies[0])
      expect(bodies[0]).toEqual(lockedBytes(c))
    }
  })

  test('a flat Uint8Array is still accepted as a body', async () => {
    const seen: unknown[] = []
    setFetch(async (_u, init) => {
      seen.push(init?.body)
      return new Response(null, { status: 204 })
    })
    await api.putChunk('u1', 0, new Uint8Array([1, 2, 3]))
    expect(await bodyBytes(seen[0])).toEqual(new Uint8Array([1, 2, 3]))
  })
})
