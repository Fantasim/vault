// "Is there a connection?" for code that is not a React component (the upload queue). Tests drive it with setOnline().
let forced: boolean | null = null
const listeners = new Set<(online: boolean) => void>()

export function isOnline(): boolean {
  if (forced !== null) return forced
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

export function setOnline(v: boolean | null): void {
  forced = v
  if (v !== null) for (const l of listeners) l(v)
}

export function onOnlineChange(fn: (online: boolean) => void): () => void {
  listeners.add(fn)
  let off = () => {}
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const on = () => fn(true)
    const down = () => fn(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', down)
    off = () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', down)
    }
  }
  return () => {
    listeners.delete(fn)
    off()
  }
}

/** Resolves when the connection is back (immediately if it is there). Polls too, since `online` events can be missed. */
export function waitOnline(signal?: AbortSignal, probe?: () => Promise<boolean>): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false
    let timer: ReturnType<typeof setInterval> | undefined
    const finish = (err?: unknown) => {
      if (done) return
      done = true
      off()
      if (timer) clearInterval(timer)
      signal?.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else resolve()
    }
    const onAbort = () => finish(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    const off = onOnlineChange((o) => {
      if (o) finish()
    })
    if (isOnline() && !probe) return finish()
    signal?.addEventListener('abort', onAbort)
    if (probe) {
      timer = setInterval(() => {
        void probe().then((ok) => ok && finish())
      }, 4000)
    }
  })
}
