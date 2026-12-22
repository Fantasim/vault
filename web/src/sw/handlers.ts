// Wires the stream logic into a service worker. `src/sw/sw.ts` is the thin entry; the app's own worker (with its
// offline caching) can call installStreamHandlers() too.

import { ChunkCache } from './chunkCache'
import { handleStreamRequest } from './stream'
import { type StreamInfo, TokenRegistry } from './tokens'

export const STREAM_MESSAGE = 'vault-stream'

export type StreamMessage =
  | { type: typeof STREAM_MESSAGE; op: 'register'; token: string; info: StreamInfo }
  | { type: typeof STREAM_MESSAGE; op: 'renew' | 'forget'; token: string }
  /** Sign-out or an ended session: forget every registration of the member and every unlocked chunk. */
  | { type: typeof STREAM_MESSAGE; op: 'clear-all' }
  /** A shared link's page has a new grant for that share (PROTOCOL 7). */
  | { type: typeof STREAM_MESSAGE; op: 'share-grant'; share: string; grant: string }
  /** A page the worker does not control yet (after a hard refresh, Ctrl+Shift+R) asks to be taken over. */
  | { type: typeof STREAM_MESSAGE; op: 'claim' }

const SHARE_ID = /^[A-Za-z0-9_-]{22}$/
const GRANT = /^[A-Za-z0-9_-]{40,80}$/

function isShare(x: unknown): boolean {
  if (x === undefined) return true
  if (!x || typeof x !== 'object') return false
  const s = x as Record<string, unknown>
  return typeof s.id === 'string' && SHARE_ID.test(s.id) && typeof s.grant === 'string' && GRANT.test(s.grant)
}

function isInfo(x: unknown): x is StreamInfo {
  if (!x || typeof x !== 'object') return false
  const i = x as Record<string, unknown>
  return (
    isShare(i.share) &&
    (i.light === undefined || (typeof i.light === 'string' && SHARE_ID.test(i.light) && i.share === undefined)) &&
    typeof i.fileId === 'string' &&
    /^[A-Za-z0-9_-]{22}$/.test(i.fileId) &&
    typeof CryptoKey !== 'undefined' &&
    i.fileKey instanceof CryptoKey &&
    Number.isSafeInteger(i.size) &&
    (i.size as number) >= 0 &&
    Number.isSafeInteger(i.chunks) &&
    (i.chunks as number) >= 1 &&
    typeof i.type === 'string' &&
    typeof i.name === 'string'
  )
}

export function parseStreamMessage(data: unknown): StreamMessage | null {
  if (!data || typeof data !== 'object') return null
  const m = data as Record<string, unknown>
  if (m.type === STREAM_MESSAGE && m.op === 'clear-all') return { type: STREAM_MESSAGE, op: 'clear-all' }
  if (m.type === STREAM_MESSAGE && m.op === 'claim') return { type: STREAM_MESSAGE, op: 'claim' }
  if (m.type === STREAM_MESSAGE && m.op === 'share-grant') {
    if (typeof m.share !== 'string' || !SHARE_ID.test(m.share) || typeof m.grant !== 'string' || !GRANT.test(m.grant)) return null
    return { type: STREAM_MESSAGE, op: 'share-grant', share: m.share, grant: m.grant }
  }
  if (m.type !== STREAM_MESSAGE || typeof m.token !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(m.token)) return null
  if (m.op === 'register') return isInfo(m.info) ? { type: STREAM_MESSAGE, op: 'register', token: m.token, info: m.info } : null
  if (m.op === 'renew' || m.op === 'forget') return { type: STREAM_MESSAGE, op: m.op, token: m.token }
  return null
}

export function installStreamHandlers(
  scope: ServiceWorkerGlobalScope,
  registry = new TokenRegistry(),
  cache = new ChunkCache(8),
): void {
  scope.addEventListener('install', () => {
    void scope.skipWaiting()
  })
  scope.addEventListener('activate', (event) => {
    event.waitUntil(scope.clients.claim())
  })
  scope.addEventListener('message', (event) => {
    const msg = parseStreamMessage(event.data)
    if (!msg) return
    let ok = true
    if (msg.op === 'claim') {
      event.waitUntil(scope.clients.claim())
      return
    }
    if (msg.op === 'clear-all') {
      registry.clear()
      cache.clear()
    } else if (msg.op === 'share-grant') registry.setGrant(msg.share, msg.grant)
    else if (msg.op === 'register') registry.register(msg.token, msg.info)
    else if (msg.op === 'renew') ok = registry.renew(msg.token)
    else registry.forget(msg.token)
    // The page waits for this acknowledgement before it uses the stream address.
    event.ports[0]?.postMessage({ ok })
    registry.sweep()
  })
  scope.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url)
    if (url.origin !== scope.location.origin || !url.pathname.startsWith('/stream/')) return
    event.respondWith(handleStreamRequest(event.request, { registry, cache }))
  })
}
