import { useAppUpdate } from '@/lib/state'
import { SKIP_WAITING } from '../sw/scope'

/** The few members of ServiceWorkerRegistration the watcher uses (so tests can pass a fake). */
export interface RegistrationLike {
  waiting: { postMessage(m: unknown): void } | null
  installing: (EventTarget & { state: string }) | null
  addEventListener(type: 'updatefound', l: () => void): void
  update(): Promise<unknown>
}

export interface ContainerLike {
  controller: unknown
  register(url: string, o: { scope: string }): Promise<RegistrationLike>
  addEventListener(type: 'controllerchange', l: () => void): void
}

/**
 * Calls `onWaiting(activate, atLoad)` whenever a new worker sits waiting while an older one controls the page.
 * `activate()` asks the waiting worker to take over. `atLoad` is true when it was already waiting as the page loaded.
 */
export function watchRegistration(
  reg: RegistrationLike,
  hasController: () => boolean,
  onWaiting: (activate: () => void, atLoad: boolean) => void,
): void {
  const check = (atLoad: boolean) => {
    const w = reg.waiting
    if (w && hasController()) onWaiting(() => w.postMessage({ type: SKIP_WAITING }), atLoad)
  }
  check(true)
  reg.addEventListener('updatefound', () => {
    const w = reg.installing
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed') check(false)
    })
  })
}

export interface RegisterOptions {
  container?: ContainerLike
  production?: boolean
  offer?: (reload: () => void) => void
  reloadPage?: () => void
  /** How often to look for a new version while the page stays open */
  checkEveryMs?: number
  visibility?: { addEventListener(type: 'visibilitychange', l: () => void): void; visibilityState: string }
}

/**
 * Registers /sw.js (scope "/") and wires the update flow. A version already waiting when the page loads is switched to
 * at once (nothing is under way yet, and a plain reload of the page would otherwise never pick it up). A version that
 * arrives while the page stays open becomes "A new version of Vault is ready" with a Reload button. Either way the
 * page is refreshed once the new worker has taken control.
 * Does nothing in development or where service workers do not exist.
 */
export async function registerServiceWorker(opts: RegisterOptions = {}): Promise<RegistrationLike | null> {
  const container: ContainerLike | undefined =
    opts.container ?? (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? (navigator.serviceWorker as unknown as ContainerLike) : undefined)
  const production = opts.production ?? import.meta.env.PROD
  if (!container || !production) return null
  const offer = opts.offer ?? ((r: () => void) => useAppUpdate.getState().offer(r))
  const reloadPage = opts.reloadPage ?? (() => window.location.reload())

  let reg: RegistrationLike
  try {
    reg = await container.register('/sw.js', { scope: '/' })
  } catch {
    return null // the app works without it; only the offline shell and downloads-by-stream are lost
  }

  let reloading = false
  let activating = false
  container.addEventListener('controllerchange', () => {
    // The first install claims the page too; only reload when a waiting version was activated on purpose.
    if (!activating || reloading) return
    reloading = true
    reloadPage()
  })
  watchRegistration(
    reg,
    () => Boolean(container.controller),
    (activate, atLoad) => {
      const go = () => {
        activating = true
        activate()
      }
      if (atLoad) go()
      else offer(go)
    },
  )

  const every = opts.checkEveryMs ?? 60 * 60 * 1000
  if (every > 0) setInterval(() => void reg.update().catch(() => undefined), every)
  const vis = opts.visibility ?? (typeof document !== 'undefined' ? document : undefined)
  let last = Date.now()
  vis?.addEventListener('visibilitychange', () => {
    if (vis.visibilityState === 'visible' && Date.now() - last > 10 * 60 * 1000) {
      last = Date.now()
      void reg.update().catch(() => undefined)
    }
  })
  return reg
}
