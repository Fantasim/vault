// Entry of the stream service worker. The app build adds its own offline caching around this
// (see the build notes in docs/PROTOCOL.md section 7 / the crypto fork's report).
import { installStreamHandlers } from './handlers'

// Not `declare const self: ServiceWorkerGlobalScope`: the app also compiles the DOM lib, where `self` is a Window.
installStreamHandlers(globalThis as unknown as ServiceWorkerGlobalScope)
