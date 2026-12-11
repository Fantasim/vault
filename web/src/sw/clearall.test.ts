// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest'
import { newFileId, newFileKey } from '../lib/files'
import { clearLocalData } from '../lib/crypto/keystore'
import { forgetAllStreams, registerFileStream } from './client'
import { ChunkCache } from './chunkCache'
import { STREAM_MESSAGE, installStreamHandlers, parseStreamMessage } from './handlers'
import { TokenRegistry } from './tokens'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function info() {
  const { key } = await newFileKey()
  return { fileId: newFileId(), fileKey: key, size: 10, chunks: 1, type: 'text/plain', name: 'a.txt' }
}

describe('clear-all (sign-out and ended sessions)', () => {
  test('the message needs no token and nothing else', () => {
    expect(parseStreamMessage({ type: STREAM_MESSAGE, op: 'clear-all' })).toEqual({ type: STREAM_MESSAGE, op: 'clear-all' })
    expect(parseStreamMessage({ type: 'other', op: 'clear-all' })).toBeNull()
  })

  test('the worker drops every registration and every unlocked chunk, and acknowledges', async () => {
    const listeners: Record<string, (e: any) => void> = {}
    const scope = {
      location: { origin: 'https://files.test' },
      addEventListener: (type: string, fn: (e: any) => void) => (listeners[type] = fn),
      clients: { claim: async () => {} },
      skipWaiting: async () => {},
    } as unknown as ServiceWorkerGlobalScope
    const registry = new TokenRegistry()
    const cache = new ChunkCache(8)
    installStreamHandlers(scope, registry, cache)
    registry.register('tokentokentoken1', await info())
    registry.register('tokentokentoken2', await info())
    cache.set('f|0', new Uint8Array([1, 2, 3]))
    const acks: unknown[] = []
    listeners.message!({ data: { type: STREAM_MESSAGE, op: 'clear-all' }, ports: [{ postMessage: (m: unknown) => acks.push(m) }] })
    expect(registry.size).toBe(0)
    expect(cache.size).toBe(0)
    expect(acks).toEqual([{ ok: true }])
  })

  test('the page stops every renew timer and tells the worker, whichever way the device is wiped', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }) // IndexedDB and message ports keep real timers
    const posted: { op: string }[] = []
    const worker = {
      postMessage(msg: { op: string }, ports?: MessagePort[]) {
        posted.push(msg)
        ports?.[0]?.postMessage({ ok: true })
      },
    }
    vi.stubGlobal('navigator', { serviceWorker: { controller: worker, ready: Promise.resolve({}) } })
    await registerFileStream(await info())
    await registerFileStream(await info())
    posted.length = 0
    await clearLocalData() // the hook registered by client.ts runs forgetAllStreams
    expect(posted.map((m) => m.op)).toEqual(['forget', 'forget', 'clear-all'])
    posted.length = 0
    vi.advanceTimersByTime(30 * 60 * 1000)
    expect(posted).toEqual([]) // no renew timers are left
    forgetAllStreams() // harmless when nothing is registered
    expect(posted.map((m) => m.op)).toEqual(['clear-all'])
  })
})

describe('TokenRegistry.clear', () => {
  test('empties it', async () => {
    const r = new TokenRegistry()
    r.register('tokentokentoken1', await info())
    r.clear()
    expect(r.size).toBe(0)
    expect(r.get('tokentokentoken1')).toBeUndefined()
  })
})
