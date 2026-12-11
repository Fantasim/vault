// @vitest-environment node
import { describe, expect, test, vi } from 'vitest'
import { CS, OVERHEAD, ctChunkLen } from '../lib/crypto/constants'
import { encryptedChunks, lockedBytes, newFileId, newFileKey } from '../lib/files'
import { ChunkCache } from './chunkCache'
import { contentDisposition, safeContentType, safeFileName } from './contentType'
import { parseStreamMessage, STREAM_MESSAGE } from './handlers'
import { parseRange } from './rangeHeader'
import { type FetchLike, handleStreamRequest } from './stream'
import { TOKEN_TTL_MS, TokenRegistry } from './tokens'

function pattern(size: number): Uint8Array {
  const out = new Uint8Array(size)
  let x = 777
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out[i] = x >> 16
  }
  return out
}

const TOKEN = 'tok_0123456789abcdef'
const ORIGIN = 'https://files.test'

type Calls = { url: string; headers: Record<string, string>; cache?: RequestCache }[]

async function setup(size: number, opts: { type?: string; name?: string } = {}) {
  const data = pattern(size)
  const { key } = await newFileKey()
  const fileId = newFileId()
  const sealed = new Map<number, Uint8Array>()
  let n = 0
  for await (const c of encryptedChunks(new Blob([data as BlobPart]), key, fileId)) {
    sealed.set(c.i, lockedBytes(c))
    n = c.n
  }
  const calls: Calls = []
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, cache: init?.cache })
    const m = new RegExp(`^/api/files/${fileId}/chunks/(\\d+)$`).exec(url)
    const chunk = m ? sealed.get(Number(m[1])) : undefined
    if (!chunk) return new Response('no', { status: 404 })
    return new Response(chunk as BodyInit, { status: 200 })
  }
  const registry = new TokenRegistry()
  registry.register(TOKEN, {
    fileId,
    fileKey: key,
    size,
    chunks: n,
    type: opts.type ?? 'application/octet-stream',
    name: opts.name ?? 'data.bin',
  })
  const cache = new ChunkCache(8)
  const deps = { registry, cache, fetch: fetchImpl }
  const get = (path = `/stream/${TOKEN}/data.bin`, headers: Record<string, string> = {}, method = 'GET') =>
    handleStreamRequest(new Request(ORIGIN + path, { headers, method }), deps)
  return { data, calls, registry, cache, deps, get, sealed, fileId, n }
}

const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer())
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0

describe('parseRange', () => {
  test.each([
    [null, 100, { kind: 'none' }],
    ['', 100, { kind: 'none' }],
    ['bytes=0-9', 100, { kind: 'range', start: 0, end: 9 }],
    ['bytes=90-', 100, { kind: 'range', start: 90, end: 99 }],
    ['bytes=90-500', 100, { kind: 'range', start: 90, end: 99 }],
    ['bytes=-10', 100, { kind: 'range', start: 90, end: 99 }],
    ['bytes=-500', 100, { kind: 'range', start: 0, end: 99 }],
    ['bytes=100-', 100, { kind: 'unsatisfiable' }],
    ['bytes=100-120', 100, { kind: 'unsatisfiable' }],
    ['bytes=-0', 100, { kind: 'unsatisfiable' }],
    ['bytes=0-0', 0, { kind: 'unsatisfiable' }],
    ['bytes=5-2', 100, { kind: 'none' }],
    ['bytes=0-1,5-6', 100, { kind: 'none' }],
    ['items=0-1', 100, { kind: 'none' }],
    ['bytes=-', 100, { kind: 'none' }],
    ['bytes=abc-', 100, { kind: 'none' }],
    ['BYTES = 3 - 4', 100, { kind: 'range', start: 3, end: 4 }],
  ])('%s of %i', (header, size, expected) => {
    expect(parseRange(header, size)).toEqual(expected)
  })
})

describe('token registry', () => {
  const info = (n = 1) => ({ fileId: 'A'.repeat(22), fileKey: {} as CryptoKey, size: n, chunks: 1, type: '', name: '' })

  test('expires after 10 minutes without use, and use keeps it alive', () => {
    let now = 1000
    const r = new TokenRegistry(() => now)
    r.register('t1', info())
    now += TOKEN_TTL_MS - 1
    expect(r.get('t1')).toBeDefined() // used: the clock restarts
    now += TOKEN_TTL_MS - 1
    expect(r.renew('t1')).toBe(true)
    now += TOKEN_TTL_MS + 1
    expect(r.get('t1')).toBeUndefined()
    expect(r.renew('t1')).toBe(false)
  })

  test('forget and sweep', () => {
    let now = 0
    const r = new TokenRegistry(() => now)
    r.register('a', info())
    r.register('b', info())
    r.forget('a')
    expect(r.get('a')).toBeUndefined()
    now += TOKEN_TTL_MS + 1
    r.sweep()
    expect(r.size).toBe(0)
  })
})

describe('content types', () => {
  test('media and documents are kept, anything runnable is not served as a page', () => {
    expect(safeContentType('image/jpeg')).toBe('image/jpeg')
    expect(safeContentType('video/mp4; codecs=avc1')).toBe('video/mp4')
    expect(safeContentType('audio/flac')).toBe('audio/flac')
    expect(safeContentType('application/pdf')).toBe('application/pdf')
    expect(safeContentType('application/json')).toBe('application/json')
    expect(safeContentType('text/html')).toBe('text/plain; charset=utf-8')
    expect(safeContentType('text/javascript')).toBe('text/plain; charset=utf-8')
    expect(safeContentType('application/xhtml+xml')).toBe('application/octet-stream')
    expect(safeContentType('application/x-msdownload')).toBe('application/octet-stream')
    expect(safeContentType('')).toBe('application/octet-stream')
  })

  test('svg is a picture only inside <img>', () => {
    expect(safeContentType('image/svg+xml', 'image')).toBe('image/svg+xml')
    expect(safeContentType('image/svg+xml', 'document')).toBe('application/octet-stream')
    expect(safeContentType('image/svg+xml', 'iframe')).toBe('application/octet-stream')
    expect(safeContentType('image/svg+xml')).toBe('application/octet-stream')
  })

  test('file names in headers are safe', () => {
    expect(safeFileName('a/b\\c"d.txt')).toBe('a_b_c_d.txt')
    expect(safeFileName('\u0000\u0007x')).toBe('x')
    expect(safeFileName('   ')).toBe('file')
    // a lone surrogate would make encodeURIComponent throw and the file could never be opened or downloaded
    expect(() => contentDisposition('attachment', 'bad\uD800.txt')).not.toThrow()
    expect(contentDisposition('attachment', 'bad\uD800.txt')).toContain('%EF%BF%BD')
    expect(contentDisposition('attachment', 'Été.pdf')).toBe(`attachment; filename="_t_.pdf"; filename*=UTF-8''%C3%89t%C3%A9.pdf`)
    expect(contentDisposition('inline', "it's (1).txt")).toContain("filename*=UTF-8''it%27s%20%281%29.txt")
  })
})

describe('stream: whole file and ranges', () => {
  test('no Range: 200 with the whole file, exact length, safe headers', async () => {
    const t = await setup(2 * CS + 123, { type: 'application/zip', name: 'archive.zip' })
    const r = await t.get()
    expect(r.status).toBe(200)
    expect(r.headers.get('Content-Length')).toBe(String(2 * CS + 123))
    expect(r.headers.get('Accept-Ranges')).toBe('bytes')
    expect(r.headers.get('Content-Type')).toBe('application/zip')
    expect(r.headers.get('Content-Security-Policy')).toBe("sandbox; default-src 'none'")
    expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(r.headers.get('Cache-Control')).toBe('private, no-store')
    expect(r.headers.get('Content-Disposition')).toMatch(/^inline;/)
    expect(same(await bytes(r), t.data)).toBe(true)
  })

  test('206 slices are exact inside a chunk, across boundaries, at both ends', async () => {
    const size = 3 * CS - 50
    const t = await setup(size)
    const cases: [number, number][] = [
      [0, 0],
      [0, 99],
      [CS - 3, CS + 4],
      [CS, CS],
      [2 * CS - 1, 2 * CS],
      [size - 10, size - 1],
      [5, size - 1],
      [0, size - 1],
    ]
    for (const [a, b] of cases) {
      const r = await t.get(undefined, { Range: `bytes=${a}-${b}` })
      expect(r.status, `${a}-${b}`).toBe(206)
      expect(r.headers.get('Content-Range')).toBe(`bytes ${a}-${b}/${size}`)
      expect(r.headers.get('Content-Length')).toBe(String(b - a + 1))
      expect(same(await bytes(r), t.data.subarray(a, b + 1)), `${a}-${b}`).toBe(true)
    }
  })

  test('open-ended and suffix ranges', async () => {
    const size = 2 * CS + 10
    const t = await setup(size)
    const open = await t.get(undefined, { Range: `bytes=${CS + 5}-` })
    expect(open.status).toBe(206)
    expect(same(await bytes(open), t.data.subarray(CS + 5))).toBe(true)
    const suffix = await t.get(undefined, { Range: 'bytes=-1000' })
    expect(suffix.headers.get('Content-Range')).toBe(`bytes ${size - 1000}-${size - 1}/${size}`)
    expect(same(await bytes(suffix), t.data.subarray(size - 1000))).toBe(true)
  })

  test('a request only fetches the chunks it needs', async () => {
    const t = await setup(5 * CS)
    await bytes(await t.get(undefined, { Range: `bytes=${2 * CS + 5}-${2 * CS + 50}` }))
    const fetched = t.calls.map((c) => c.url.split('/').pop())
    expect(fetched).toEqual(['2'])
  })

  test('ranges of the same chunk asked at once share one fetch and one unlock', async () => {
    const t = await setup(2 * CS)
    const ranges = ['bytes=0-1023', 'bytes=1024-2047', `bytes=${CS - 100}-${CS - 1}`]
    const answers = await Promise.all(ranges.map((Range) => t.get(undefined, { Range })))
    for (const [k, r] of answers.entries()) {
      const [a, b] = ranges[k]!.slice(6).split('-').map(Number) as [number, number]
      expect(same(await bytes(r), t.data.subarray(a, b + 1))).toBe(true)
    }
    expect(t.calls.map((c) => c.url.split('/').pop())).toEqual(['0'])
    expect(t.cache.size).toBe(1)
  })

  test('a chunk that arrives after clear-all is not kept', async () => {
    const t = await setup(CS)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow: FetchLike = async (url, init) => {
      await gate
      return t.deps.fetch(url, init)
    }
    const pending = handleStreamRequest(new Request(`${ORIGIN}/stream/${TOKEN}/data.bin`, { headers: { Range: 'bytes=0-9' } }), {
      ...t.deps,
      fetch: slow,
    })
    t.cache.clear()
    release()
    expect((await pending).status).toBe(206)
    expect(t.cache.size).toBe(0)
  })

  test('416 for ranges past the end, with the size', async () => {
    const t = await setup(1000)
    for (const range of ['bytes=1000-', 'bytes=5000-6000', 'bytes=-0']) {
      const r = await t.get(undefined, { Range: range })
      expect(r.status).toBe(416)
      expect(r.headers.get('Content-Range')).toBe('bytes */1000')
    }
    expect(t.calls).toHaveLength(0)
  })

  test('empty file: 200 with nothing; any range is 416', async () => {
    const t = await setup(0)
    const r = await t.get()
    expect(r.status).toBe(200)
    expect(r.headers.get('Content-Length')).toBe('0')
    expect((await bytes(r)).length).toBe(0)
    expect((await t.get(undefined, { Range: 'bytes=0-0' })).status).toBe(416)
  })

  test('HEAD answers headers only and fetches nothing', async () => {
    const t = await setup(CS + 1)
    const r = await t.get(undefined, {}, 'HEAD')
    expect(r.status).toBe(200)
    expect(r.headers.get('Content-Length')).toBe(String(CS + 1))
    expect(t.calls).toHaveLength(0)
  })

  test('only GET and HEAD', async () => {
    const t = await setup(10)
    expect((await t.get(undefined, {}, 'POST')).status).toBe(405)
  })

  test('a 20 GB-sized file is planned without reading it (header maths only)', async () => {
    const t = await setup(10)
    t.registry.register('big_token_0123456789', { ...t.registry.get(TOKEN)!, size: 20 * 1024 ** 3, chunks: 5120 })
    const r = await t.get('/stream/big_token_0123456789/x', {}, 'HEAD')
    expect(r.headers.get('Content-Length')).toBe(String(20 * 1024 ** 3))
  })
})

describe('stream: tokens and names', () => {
  test('unknown, expired and malformed addresses are 404 with plain words', async () => {
    const t = await setup(10)
    const r = await t.get('/stream/doesnotexist_token/x')
    expect(r.status).toBe(404)
    expect(await r.text()).toMatch(/expired/)
    expect((await t.get('/stream/')).status).toBe(404)
    expect((await t.get('/stream/ab/x')).status).toBe(404)
    expect((await t.get('/elsewhere')).status).toBe(404)
  })

  test('a token that expired is gone', async () => {
    let now = 0
    const t = await setup(10)
    const registry = new TokenRegistry(() => now)
    registry.register(TOKEN, t.registry.get(TOKEN)!)
    now += TOKEN_TTL_MS + 1
    const r = await handleStreamRequest(new Request(ORIGIN + `/stream/${TOKEN}/x`), { ...t.deps, registry })
    expect(r.status).toBe(404)
  })

  test('the name in the address is only a hint; the registered name is used in headers', async () => {
    const t = await setup(10, { name: 'Real name.txt', type: 'text/plain' })
    const r = await t.get(`/stream/${TOKEN}/other.exe?dl=1`)
    expect(r.headers.get('Content-Disposition')).toContain('Real name.txt')
    expect(r.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
  })
})

describe('stream: downloads', () => {
  test('?dl=1 is an attachment, sends the download intent, and bypasses the browser cache', async () => {
    const t = await setup(CS + 5)
    const r = await t.get(`/stream/${TOKEN}/data.bin?dl=1&via=folder`)
    expect(r.headers.get('Content-Disposition')).toMatch(/^attachment;/)
    await bytes(r)
    expect(t.calls.length).toBe(2)
    for (const c of t.calls) {
      expect(c.headers['X-Vault-Intent']).toBe('download')
      expect(c.headers['X-Vault-Via']).toBe('folder')
      expect(c.cache).toBe('no-store')
    }
  })

  test('opening sends no intent; an unknown `via` is dropped', async () => {
    const t = await setup(100)
    await bytes(await t.get())
    expect(t.calls[0]!.headers['X-Vault-Intent']).toBeUndefined()
    const d = await setup(100)
    await bytes(await d.get(`/stream/${TOKEN}/x?dl=1&via=evil`))
    expect(d.calls[0]!.headers['X-Vault-Via']).toBeUndefined()
  })

  test('opened chunks are cached in memory, downloads never fill the cache', async () => {
    const t = await setup(2 * CS)
    await bytes(await t.get(undefined, { Range: 'bytes=0-9' }))
    await bytes(await t.get(undefined, { Range: 'bytes=10-19' }))
    expect(t.calls).toHaveLength(1)
    const d = await setup(2 * CS)
    await bytes(await d.get(`/stream/${TOKEN}/x?dl=1`))
    expect(d.cache.size).toBe(0)
  })

  test('a download streams chunk by chunk (the second is not fetched until needed plus one ahead)', async () => {
    const t = await setup(6 * CS)
    const r = await t.get(`/stream/${TOKEN}/x?dl=1`)
    // before anyone reads the body, only the first chunk (and at most one ahead) was asked for
    expect(t.calls.length).toBeLessThanOrEqual(2)
    const reader = r.body!.getReader()
    await reader.read()
    expect(t.calls.length).toBeLessThan(6)
    await reader.cancel()
  })
})

describe('stream: problems get a status and plain words', () => {
  test('a damaged chunk is a 422 before any byte is sent', async () => {
    const t = await setup(2 * CS)
    const bad = t.sealed.get(0)!.slice()
    bad[100] = bad[100]! ^ 1
    t.sealed.set(0, bad)
    const r = await t.get()
    expect(r.status).toBe(422)
    expect(await r.text()).toMatch(/failed its check/)
  })

  test('a chunk of the wrong length is a 422', async () => {
    const t = await setup(CS)
    t.sealed.set(0, t.sealed.get(0)!.subarray(0, 100))
    expect((await t.get()).status).toBe(422)
  })

  test('chunk swapped from another position is a 422', async () => {
    const t = await setup(2 * CS)
    t.sealed.set(1, t.sealed.get(0)!)
    expect(ctChunkLen(0, 2 * CS)).toBe(ctChunkLen(1, 2 * CS))
    expect((await t.get(undefined, { Range: `bytes=${CS}-${CS + 5}` })).status).toBe(422)
  })

  test('401, 404, 429, 500 and a network error map to sensible statuses', async () => {
    for (const [serverStatus, expected] of [
      [401, 401],
      [403, 401],
      [404, 404],
      [429, 429],
      [500, 502],
      [503, 502],
    ] as const) {
      const t = await setup(10)
      const deps = { ...t.deps, fetch: async () => new Response('x', { status: serverStatus }) }
      const r = await handleStreamRequest(new Request(ORIGIN + `/stream/${TOKEN}/x`), deps)
      expect(r.status, String(serverStatus)).toBe(expected)
      expect((await r.text()).length).toBeGreaterThan(5)
    }
    const t = await setup(10)
    const offline = { ...t.deps, fetch: async () => { throw new TypeError('network') } }
    const r = await handleStreamRequest(new Request(ORIGIN + `/stream/${TOKEN}/x`), offline)
    expect(r.status).toBe(503)
    expect(await r.text()).toMatch(/connection/)
  })

  test('a failure in a later chunk errors the body instead of sending wrong bytes', async () => {
    const t = await setup(3 * CS)
    const bad = t.sealed.get(2)!.slice()
    bad[50] = bad[50]! ^ 1
    t.sealed.set(2, bad)
    const r = await t.get()
    expect(r.status).toBe(200)
    await expect(bytes(r)).rejects.toBeDefined()
  })
})

describe('chunk cache', () => {
  test('evicts the least recently used', () => {
    const c = new ChunkCache(2)
    c.set('a', new Uint8Array(1))
    c.set('b', new Uint8Array(1))
    c.get('a')
    c.set('c', new Uint8Array(1))
    expect(c.get('b')).toBeUndefined()
    expect(c.get('a')).toBeDefined()
    expect(c.size).toBe(2)
  })
})

describe('messages from the page', () => {
  const key = {} as CryptoKey
  test('only well-formed messages are accepted', async () => {
    const { key: realKey } = await newFileKey()
    const info = { fileId: 'A'.repeat(22), fileKey: realKey, size: 10, chunks: 1, type: 'text/plain', name: 'a.txt' }
    expect(parseStreamMessage({ type: STREAM_MESSAGE, op: 'register', token: TOKEN, info })).not.toBeNull()
    expect(parseStreamMessage({ type: STREAM_MESSAGE, op: 'renew', token: TOKEN })).not.toBeNull()
    expect(parseStreamMessage({ type: STREAM_MESSAGE, op: 'forget', token: TOKEN })).not.toBeNull()
    for (const bad of [
      null,
      'x',
      { type: 'other', op: 'renew', token: TOKEN },
      { type: STREAM_MESSAGE, op: 'renew', token: 'a b' },
      { type: STREAM_MESSAGE, op: 'renew', token: 'x' },
      { type: STREAM_MESSAGE, op: 'destroy', token: TOKEN },
      { type: STREAM_MESSAGE, op: 'register', token: TOKEN, info: { ...info, fileKey: 'not a key' } },
      { type: STREAM_MESSAGE, op: 'register', token: TOKEN, info: { ...info, fileId: '../etc/passwd' } },
      { type: STREAM_MESSAGE, op: 'register', token: TOKEN, info: { ...info, size: -1 } },
      { type: STREAM_MESSAGE, op: 'register', token: TOKEN, info: { ...info, chunks: 0 } },
      { type: STREAM_MESSAGE, op: 'register', token: TOKEN, info: { ...info, size: 1.5 } },
    ]) {
      expect(parseStreamMessage(bad), JSON.stringify(bad)).toBeNull()
    }
    void key
  })
})

describe('overhead constant', () => {
  test('a chunk is its plain length + 28', () => {
    expect(ctChunkLen(0, 100)).toBe(100 + OVERHEAD)
  })
})

vi.setConfig({ testTimeout: 30000 })
