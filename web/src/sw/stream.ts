// PROTOCOL 7: answers `GET /stream/<token>/<name>` by fetching and unlocking only the chunks a (Range) request
// needs. Nothing here touches the DOM or the service worker globals, so it can be tested with a fake fetch.

import { ctChunkLen } from '../lib/crypto/constants'
import { decryptChunk, decryptLightChunk } from '../lib/crypto/format'
import { rangeToChunks } from '../lib/files/range'
import { ChunkCache } from './chunkCache'
import { contentDisposition, safeContentType } from './contentType'
import { parseRange } from './rangeHeader'
import { type StreamInfo, TokenRegistry } from './tokens'

export class StreamError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
    this.name = 'StreamError'
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type StreamDeps = {
  registry: TokenRegistry
  cache?: ChunkCache
  /** Defaults to the global fetch. */
  fetch?: FetchLike
}

const MSG = {
  expired: 'This link has expired. Open the file again.',
  signIn: 'Please sign in again.',
  gone: "This file isn't available any more.",
  busy: 'Vault is busy. Try again in a moment.',
  unreachable: "Couldn't reach Vault. Check your connection and try again.",
  storage: "Vault's storage did not answer. Try again in a moment.",
  damaged: 'This file failed its check: part of it was changed or damaged.',
  shareAgain: 'This link needs to be opened again.',
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "sandbox; default-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
}

function textResponse(status: number, message: string, extra: Record<string, string> = {}): Response {
  return new Response(message, {
    status,
    headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...extra },
  })
}

function statusToError(status: number): StreamError {
  if (status === 401 || status === 403) return new StreamError(401, MSG.signIn)
  if (status === 404) return new StreamError(404, MSG.gone)
  if (status === 429) return new StreamError(429, MSG.busy)
  return new StreamError(502, MSG.storage)
}

type ReadOptions = { download: boolean; via: string | null }

function loadChunk(info: StreamInfo, i: number, opts: ReadOptions, deps: StreamDeps): Promise<Uint8Array> {
  // A download neither reads nor fills the cache (it goes through once, and must not push out what is being viewed).
  if (opts.download || !deps.cache) return fetchChunk(info, i, opts, deps)
  // A shared link's chunks are kept apart from the member's (a sign-out clears both anyway).
  const key = info.share ? `s:${info.share.id}:${info.fileId}:${i}` : info.light ? `l:${info.light}:${i}` : `${info.fileId}:${i}`
  return deps.cache.load(key, () => fetchChunk(info, i, opts, deps))
}

/**
 * Where a chunk comes from: the member's own route with the session cookie, or a shared link's route with its grant
 * and no cookie at all (PROTOCOL 6.6, 7). A shared link answers 401 for a grant that ran out (the page renews it: the
 * viewer's Try again reads with the new one) and 404 when the share or the file is gone; both say "open it again".
 */
function chunkRequest(info: StreamInfo, i: number, headers: Record<string, string>, download: boolean): [string, RequestInit] {
  const cache: RequestCache = download ? 'no-store' : 'default'
  if (info.share) {
    return [
      `/api/s/${encodeURIComponent(info.share.id)}/files/${encodeURIComponent(info.fileId)}/chunks/${i}`,
      { credentials: 'omit', cache: 'no-store', headers: { ...headers, 'X-Vault-Share': info.share.grant } },
    ]
  }
  const from = info.light ? `/light/${encodeURIComponent(info.light)}` : ''
  return [`/api/files/${encodeURIComponent(info.fileId)}${from}/chunks/${i}`, { credentials: 'same-origin', cache, headers }]
}

async function fetchChunk(info: StreamInfo, i: number, opts: ReadOptions, deps: StreamDeps): Promise<Uint8Array> {
  const headers: Record<string, string> = {}
  if (opts.download) {
    headers['X-Vault-Intent'] = 'download'
    if (opts.via === 'folder' || opts.via === 'single') headers['X-Vault-Via'] = opts.via
  }
  let resp: Response
  const [url, init] = chunkRequest(info, i, headers, opts.download)
  try {
    resp = await (deps.fetch ?? fetch)(url, init)
  } catch {
    throw new StreamError(503, MSG.unreachable)
  }
  if (!resp.ok) {
    if (info.share && (resp.status === 401 || resp.status === 404)) throw new StreamError(404, MSG.shareAgain)
    throw statusToError(resp.status)
  }
  let sealed: Uint8Array
  try {
    sealed = new Uint8Array(await resp.arrayBuffer())
  } catch {
    throw new StreamError(503, MSG.unreachable)
  }
  if (sealed.length !== ctChunkLen(i, info.size)) throw new StreamError(422, MSG.damaged)
  let plain: Uint8Array
  try {
    plain = info.light
      ? await decryptLightChunk(info.fileKey, sealed, info.fileId, info.light, i, info.chunks)
      : await decryptChunk(info.fileKey, sealed, info.fileId, i, info.chunks)
  } catch {
    throw new StreamError(422, MSG.damaged)
  }
  return plain
}

function parseStreamPath(pathname: string): { token: string; name: string } | null {
  const m = /^\/stream\/([A-Za-z0-9_-]{8,64})\/(.*)$/.exec(pathname)
  if (!m) return null
  let name = m[2] ?? ''
  try {
    name = decodeURIComponent(name)
  } catch {
    /* keep the raw segment */
  }
  return { token: m[1]!, name }
}

export async function handleStreamRequest(request: Request, deps: StreamDeps): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return textResponse(405, 'Method not allowed', { Allow: 'GET, HEAD' })
  }
  const url = new URL(request.url)
  const parsed = parseStreamPath(url.pathname)
  if (!parsed) return textResponse(404, MSG.expired)
  const info = deps.registry.get(parsed.token)
  if (!info) return textResponse(404, MSG.expired)

  const download = url.searchParams.get('dl') === '1'
  const via = url.searchParams.get('via')
  const range = parseRange(request.headers.get('range'), info.size)
  if (range.kind === 'unsatisfiable') {
    return textResponse(416, 'That part of the file does not exist.', { 'Content-Range': `bytes */${info.size}` })
  }

  const start = range.kind === 'range' ? range.start : 0
  const end = range.kind === 'range' ? range.end : info.size - 1
  const length = info.size === 0 ? 0 : end - start + 1

  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    'Accept-Ranges': 'bytes',
    'Content-Type': safeContentType(info.type, request.destination),
    'Content-Length': String(length),
    'Content-Disposition': contentDisposition(download ? 'attachment' : 'inline', info.name || parsed.name),
  }
  if (range.kind === 'range') headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`
  const status = range.kind === 'range' ? 206 : 200

  if (request.method === 'HEAD') return new Response(null, { status, headers })
  if (length === 0) return new Response(null, { status, headers })

  const opts: ReadOptions = { download, via }
  const spans = rangeToChunks(start, end, info.size, info.chunks)
  const loads = new Map<number, Promise<Uint8Array>>()
  const load = (idx: number): Promise<Uint8Array> | null => {
    const span = spans[idx]
    if (!span) return null
    let p = loads.get(idx)
    if (!p) {
      p = loadChunk(info, span.i, opts, deps)
      p.catch(() => {}) // the error is reported where the chunk is awaited
      loads.set(idx, p)
    }
    return p
  }

  // Unlock the first piece before answering, so a missing or damaged file gets a real status, not a cut-off body.
  let first: Uint8Array
  try {
    first = await load(0)!
  } catch (e) {
    const err = e instanceof StreamError ? e : new StreamError(502, MSG.storage)
    return textResponse(err.status, err.message)
  }

  let idx = 0
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) return
      if (idx >= spans.length) {
        controller.close()
        return
      }
      const span = spans[idx]!
      try {
        const plain = idx === 0 ? first : await load(idx)!
        load(idx + 1) // keep the next piece coming while this one is being sent
        loads.delete(idx)
        idx++
        controller.enqueue(plain.subarray(span.from, span.to))
        if (idx >= spans.length) controller.close()
      } catch (e) {
        controller.error(e)
      }
    },
    cancel() {
      cancelled = true
      loads.clear()
    },
  })
  return new Response(body, { status, headers })
}
