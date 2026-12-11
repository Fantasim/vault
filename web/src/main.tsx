// First: a QR code from another device (#device=…) is a key for 10 minutes; out of the address before the router reads it.
import './app/device-code-start'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import { App } from './app/App'
import { captureInviteFromLocation } from './app/invite'
import { initInstallPrompt } from './app/pwa'
import './features/compress/register'
import { registerServiceWorker } from './pwa/register'
import { initAppearance } from './lib/state'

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
