// Page side of the stream service worker: registers one file and gives back an address the page (or a <video>,
// <img>, PDF.js, zip.js, a download link) can read with ordinary requests.

import { b64u } from '../lib/crypto/b64u'
import { onClearLocalData } from '../lib/crypto/keystore'
import { randomBytes } from '../lib/crypto/random'
import { wellFormed } from '../lib/names'
import { STREAM_MESSAGE, type StreamMessage } from './handlers'
import { SKIP_WAITING } from './scope'
import type { StreamInfo } from './tokens'

export type FileStream = {
  /** Same-origin address of the unlocked file; supports Range requests. */
  url: string
  /** Address that downloads the file (attachment); `via` marks folder downloads in the download history. */
  downloadUrl(via?: 'single' | 'folder'): string
  /** Keep the registration alive (also done automatically every 4 minutes until `forget`). */
  renew(): void
  forget(): void
}

export class StreamUnavailableError extends Error {
  constructor() {
    super('The file reader is not ready. Reload the page and try again.')
    this.name = 'StreamUnavailableError'
  }
}

const RENEW_EVERY_MS = 4 * 60 * 1000
const ACK_TIMEOUT_MS = 5000
// Long enough for the browser to fetch and install a newer worker when it has to (see activeController).
const CONTROLLER_TIMEOUT_MS = 20000

async function activeController(): Promise<ServiceWorker> {
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
  if (!sw) throw new StreamUnavailableError()
  if (sw.controller) return sw.controller
  const reg = await sw.ready
  if (sw.controller) return sw.controller
  // No worker controls this page: the first visit, or a hard refresh (Ctrl+Shift+R), which loads the page past the
  // worker and also skips its update check. Files can only be opened through a worker that controls the page, so:
  //  - the active worker is asked to claim the page (a worker from before this request existed ignores it);
  //  - a newer worker, already waiting or found by an update check made now, is activated as soon as it is
  //    installed: it matches this page (loaded past the worker, so it runs the newest build) and claims the open
  //    pages when it activates. Another tab still on the old build then shows its update prompt as usual.
  return new Promise<ServiceWorker>((resolve, reject) => {
    const promote = (w: ServiceWorker | null | undefined) => {
      if (!w) return
      if (w.state === 'installed') w.postMessage({ type: SKIP_WAITING })
      else w.addEventListener('statechange', () => w.state === 'installed' && w.postMessage({ type: SKIP_WAITING }))
    }
    const onFound = () => promote(reg.installing)
    const done = () => {
      clearTimeout(timer)
      sw.removeEventListener('controllerchange', onChange)
      reg.removeEventListener?.('updatefound', onFound)
    }
    const timer = setTimeout(() => {
      done()
      reject(new StreamUnavailableError())
    }, CONTROLLER_TIMEOUT_MS)
    const onChange = () => {
      if (!sw.controller) return
      done()
      resolve(sw.controller)
    }
    sw.addEventListener('controllerchange', onChange)
    reg.addEventListener?.('updatefound', onFound)
    reg.active?.postMessage({ type: STREAM_MESSAGE, op: 'claim' } satisfies StreamMessage)
    promote(reg.waiting)
    promote(reg.installing)
    if (!reg.waiting) void reg.update?.().catch(() => undefined)
  })
}

function post(worker: ServiceWorker, msg: StreamMessage, wait: boolean): Promise<boolean> {
  if (!wait) {
    worker.postMessage(msg)
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    const ch = new MessageChannel()
    const timer = setTimeout(() => resolve(false), ACK_TIMEOUT_MS)
    ch.port1.onmessage = (e: MessageEvent<{ ok?: boolean }>) => {
      clearTimeout(timer)
      resolve(e.data?.ok !== false)
    }
    worker.postMessage(msg, [ch.port2])
  })
}

/** Every registration this page still renews, so sign-out can stop all of their timers at once. */
const active = new Set<() => void>()

/**
 * Sign-out and expired sessions: stop every renew timer, forget every registration page-side, and tell the worker to
 * drop its file keys and unlocked chunks. Hooked into clearLocalData, so every way of wiping the device does it.
 */
export function forgetAllStreams(): void {
  for (const forget of [...active]) forget()
  active.clear()
  const w = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null
  if (w) w.postMessage({ type: STREAM_MESSAGE, op: 'clear-all' } satisfies StreamMessage)
}
onClearLocalData(forgetAllStreams)

/** A shared link's page renewed its grant: the worker reads that share's files with the new one from now on. */
export async function setShareGrant(share: string, grant: string): Promise<void> {
  const w = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null
  if (w) await post(w, { type: STREAM_MESSAGE, op: 'share-grant', share, grant }, true)
}

export async function registerFileStream(info: StreamInfo): Promise<FileStream> {
  const worker = await activeController()
  const token = b64u.encode(randomBytes(16))
  const registered = await post(worker, { type: STREAM_MESSAGE, op: 'register', token, info }, true)
  if (!registered) throw new StreamUnavailableError()
  const base = `/stream/${token}/${encodeURIComponent(wellFormed(info.name || 'file'))}`
  let timer: ReturnType<typeof setInterval> | null = setInterval(() => renew(), RENEW_EVERY_MS)

  function current(): ServiceWorker | null {
    return navigator.serviceWorker?.controller ?? null
  }
  function renew() {
    const w = current()
    if (w) void post(w, { type: STREAM_MESSAGE, op: 'renew', token }, false)
  }
  function forget() {
    active.delete(forget)
    if (timer) clearInterval(timer)
    timer = null
    const w = current()
    if (w) void post(w, { type: STREAM_MESSAGE, op: 'forget', token }, false)
  }
  active.add(forget)
  return {
    url: base,
    downloadUrl: (via) => `${base}?dl=1${via ? `&via=${via}` : ''}`,
    renew,
    forget,
  }
}
