// The app's single service worker (built to /sw.js, scope "/"):
//  1. offline app shell: precaches the build's files and answers page navigations with index.html;
//  2. the file reader: decrypts and serves /stream/<token>/<name> (src/sw/handlers.ts, written by the crypto work);
//  3. never touches /api/*: file data and the index always come from the network (the page keeps its own cache).
// A new version waits until the member presses Reload ("A new version of Vault is ready"), except on the very first
// install, when there is no page to protect.
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { installStreamHandlers } from './handlers'
import { NAVIGATION_DENYLIST, isSkipWaiting, withoutInstallListener } from './scope'

declare global {
  interface Window {
    // Replaced at build time by vite-plugin-pwa with the list of files to precache.
    __WB_MANIFEST: Array<PrecacheEntry | string>
  }
}

// `self` is typed as a Window here because the app compiles the DOM library; in the worker it is the worker scope.
const scope = globalThis as unknown as ServiceWorkerGlobalScope

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: NAVIGATION_DENYLIST }))

installStreamHandlers(withoutInstallListener(scope))

scope.addEventListener('install', () => {
  // First install: nothing is open on an old build, so take over at once. Updates wait for the member.
  if (!scope.registration.active) void scope.skipWaiting()
})
scope.addEventListener('message', (event) => {
  if (isSkipWaiting(event.data)) void scope.skipWaiting()
})
