// First: a QR code from another device (#device=…) is a key for 10 minutes; out of the address before the router reads it.
import './app/device-code-start'
import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import { App } from './app/App'
import { captureInviteFromLocation } from './app/invite'
import { initInstallPrompt } from './app/pwa'
import './features/compress/register'
import { isShareVisitPath } from './features/share-visit/path'
import { registerServiceWorker } from './pwa/register'
import { applyTheme, initAppearance, resolveTheme } from './lib/state'

// The page of a shared link (/s/<id>#<key>) is its own little app: no account, no shell, nothing of a member's
// session. Its key stays in the address (the link is meant to be kept); nothing else here reads the fragment.
const ShareVisitApp = lazy(() => import('./features/share-visit/ShareVisitApp'))

if (isShareVisitPath(window.location.pathname)) {
  // The visitor's page follows the device's light or dark setting, whatever this browser's member chose.
  const follow = () => applyTheme(resolveTheme('device'))
  follow()
  if (typeof window.matchMedia === 'function') window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', follow)
  // The file reader is the service worker (PROTOCOL 7).
  void registerServiceWorker()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Suspense fallback={null}>
        <ShareVisitApp />
      </Suspense>
    </StrictMode>,
  )
} else {
  // The theme goes on <html> before the first render (the stylesheet also follows the system setting until then).
  initAppearance()
  // The invitation code travels in the address fragment: read it once, keep it in memory, remove it from the bar.
  captureInviteFromLocation()
  initInstallPrompt()
  void registerServiceWorker()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
