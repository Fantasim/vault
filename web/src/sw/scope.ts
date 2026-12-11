// Small pure helpers for the app's service worker (src/sw/app-sw.ts), kept apart so they can be tested without a worker.

/** Page → worker: "activate the waiting version now" (sent when the member presses Reload). */
export const SKIP_WAITING = 'vault-skip-waiting'

/**
 * The stream handlers (handlers.ts) call `skipWaiting()` on install, which would swap the worker under a page that is
 * still running the old build and lose its lazy chunks. The app wants to wait for the member's Reload, so it hands the
 * handlers this view of the worker scope in which `install` listeners are ignored. Everything else passes through.
 */
export function withoutInstallListener(scope: ServiceWorkerGlobalScope): ServiceWorkerGlobalScope {
  const view = {
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'install') return
      scope.addEventListener(type, listener, options)
    },
    removeEventListener: scope.removeEventListener.bind(scope),
    get clients() {
      return scope.clients
    },
    get location() {
      return scope.location
    },
    skipWaiting: () => scope.skipWaiting(),
  }
  return view as unknown as ServiceWorkerGlobalScope
}

/** True when a message from a page asks the worker to activate. */
export function isSkipWaiting(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === SKIP_WAITING
}

/** Paths the worker must never answer from the app shell: the API and the decrypting stream address. */
export const NAVIGATION_DENYLIST: RegExp[] = [/^\/api\//, /^\/stream\//, /^\/healthz$/]

/** Would a page navigation to this path get the cached app shell (index.html)? */
export function servesAppShell(pathname: string): boolean {
  return !NAVIGATION_DENYLIST.some((re) => re.test(pathname))
}
