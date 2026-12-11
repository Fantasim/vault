// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest'
import { newFileId, newFileKey } from '../lib/files'
import { StreamUnavailableError, registerFileStream } from './client'
import { STREAM_MESSAGE, parseStreamMessage } from './handlers'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function info() {
  const { key } = await newFileKey()
  return { fileId: newFileId(), fileKey: key, size: 10, chunks: 1, type: 'text/plain', name: 'Packing list.md' }
}

function fakeWorker(ack = true) {
  const posted: unknown[] = []
  const worker = {
    postMessage(msg: unknown, ports?: MessagePort[]) {
      posted.push(msg)
      if (ack) ports?.[0]?.postMessage({ ok: true })
    },
  }
  return { worker, posted }
}

describe('registerFileStream', () => {
  test('registers with the worker, waits for its acknowledgement, and gives addresses', async () => {
    const { worker, posted } = fakeWorker()
    vi.stubGlobal('navigator', { serviceWorker: { controller: worker, ready: Promise.resolve({}) } })
    const stream = await registerFileStream(await info())
    expect(posted).toHaveLength(1)
    const msg = parseStreamMessage(posted[0])
    expect(msg?.op).toBe('register')
    expect(stream.url).toMatch(/^\/stream\/[A-Za-z0-9_-]{22}\/Packing%20list\.md$/)
    expect(stream.downloadUrl()).toBe(stream.url + '?dl=1')
    expect(stream.downloadUrl('folder')).toBe(stream.url + '?dl=1&via=folder')
    stream.forget()
    expect(posted).toHaveLength(2)
    expect((posted[1] as { op: string; type: string }).op).toBe('forget')
    expect((posted[1] as { type: string }).type).toBe(STREAM_MESSAGE)
  })

  test('a file name with a lone surrogate still gets a working address', async () => {
    const { worker } = fakeWorker()
    vi.stubGlobal('navigator', { serviceWorker: { controller: worker, ready: Promise.resolve({}) } })
    const i = await info()
    const stream = await registerFileStream({ ...i, name: 'bad\uD800name.txt' })
    expect(stream.url).toMatch(/\/bad%EF%BF%BDname\.txt$/)
    stream.forget()
  })

  test('renews every 4 minutes until forgotten', async () => {
    vi.useFakeTimers()
    const { worker, posted } = fakeWorker()
    vi.stubGlobal('navigator', { serviceWorker: { controller: worker, ready: Promise.resolve({}) } })
    const stream = await registerFileStream(await info())
    vi.advanceTimersByTime(4 * 60 * 1000 + 10)
    expect(posted.map((m) => (m as { op: string }).op)).toEqual(['register', 'renew'])
    stream.forget()
    vi.advanceTimersByTime(10 * 60 * 1000)
    expect(posted.map((m) => (m as { op: string }).op)).toEqual(['register', 'renew', 'forget'])
  })

  test('without service worker support it says so', async () => {
    vi.stubGlobal('navigator', {})
    await expect(registerFileStream(await info())).rejects.toBeInstanceOf(StreamUnavailableError)
  })

  test('a worker that does not answer is reported as unavailable', async () => {
    vi.useFakeTimers()
    const { worker } = fakeWorker(false)
    vi.stubGlobal('navigator', { serviceWorker: { controller: worker, ready: Promise.resolve({}) } })
    const pending = registerFileStream(await info())
    const assertion = expect(pending).rejects.toBeInstanceOf(StreamUnavailableError)
    await vi.advanceTimersByTimeAsync(6000)
    await assertion
  })

  test('on the first visit it waits until the worker takes control', async () => {
    const { worker } = fakeWorker()
    const listeners: (() => void)[] = []
    const sw: Record<string, unknown> = {
      controller: null,
      ready: Promise.resolve({}),
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      removeEventListener: () => {},
    }
    vi.stubGlobal('navigator', { serviceWorker: sw })
    const pending = registerFileStream(await info())
    await new Promise((r) => setTimeout(r, 10))
    sw.controller = worker
    listeners.forEach((fn) => fn())
    const stream = await pending
    expect(stream.url).toMatch(/^\/stream\//)
    stream.forget()
  })

  test('after a hard refresh (the page loaded past the worker) it asks the worker to take the page over', async () => {
    const { worker } = fakeWorker()
    const listeners: (() => void)[] = []
    const asked: unknown[] = []
    const sw: Record<string, unknown> = {
      controller: null,
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      removeEventListener: () => {},
    }
    // The active worker answers the claim request by taking control, as clients.claim() does.
    sw.ready = Promise.resolve({
      active: {
        postMessage(msg: unknown) {
          asked.push(msg)
          sw.controller = worker
          listeners.forEach((fn) => fn())
        },
      },
    })
    vi.stubGlobal('navigator', { serviceWorker: sw })
    const stream = await registerFileStream(await info())
    expect(parseStreamMessage(asked[0])).toEqual({ type: STREAM_MESSAGE, op: 'claim' })
    expect(stream.url).toMatch(/^\/stream\//)
    stream.forget()
  })

  test('when a newer worker waits for the update prompt, it is the one asked to take the page over', async () => {
    const { worker } = fakeWorker()
    const listeners: (() => void)[] = []
    const toActive: unknown[] = []
    const toWaiting: unknown[] = []
    const sw: Record<string, unknown> = {
      controller: null,
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      removeEventListener: () => {},
    }
    sw.ready = Promise.resolve({
      // The old active worker does not understand the claim request: it would never answer.
      active: { postMessage: (msg: unknown) => toActive.push(msg) },
      waiting: {
        state: 'installed',
        postMessage(msg: unknown) {
          toWaiting.push(msg)
          sw.controller = worker
          listeners.forEach((fn) => fn())
        },
      },
    })
    vi.stubGlobal('navigator', { serviceWorker: sw })
    const stream = await registerFileStream(await info())
    expect(toWaiting).toEqual([{ type: 'vault-skip-waiting' }])
    expect(parseStreamMessage(toActive[0])).toEqual({ type: STREAM_MESSAGE, op: 'claim' })
    stream.forget()
  })

  test('after a hard refresh with no newer worker known yet, it checks for one and activates it once installed', async () => {
    const { worker } = fakeWorker()
    const listeners: (() => void)[] = []
    const sw: Record<string, unknown> = {
      controller: null,
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      removeEventListener: () => {},
    }
    const regListeners: Record<string, () => void> = {}
    const fresh = {
      state: 'installing',
      onState: [] as (() => void)[],
      addEventListener(_: string, fn: () => void) {
        this.onState.push(fn)
      },
      postMessage() {
        sw.controller = worker
        listeners.forEach((fn) => fn())
      },
    }
    const reg: Record<string, unknown> = {
      active: { postMessage: () => {} }, // an old worker: ignores the claim request
      waiting: null,
      installing: null,
      addEventListener: (type: string, fn: () => void) => (regListeners[type] = fn),
      removeEventListener: () => {},
      async update() {
        reg.installing = fresh
        regListeners.updatefound?.()
        fresh.state = 'installed'
        fresh.onState.forEach((fn) => fn())
      },
    }
    sw.ready = Promise.resolve(reg)
    vi.stubGlobal('navigator', { serviceWorker: sw })
    const stream = await registerFileStream(await info())
    expect(stream.url).toMatch(/^\/stream\//)
    stream.forget()
  })
})
