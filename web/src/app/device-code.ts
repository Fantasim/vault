import { b64u, DEVICE_SECRET_LEN } from '@/lib/crypto'
import { useSession } from '@/lib/state'

// The QR code of "Sign in on another device" opens `https://<host>/#device=<secret>` (PROTOCOL 3.1). The fragment never
// reaches the server. The secret is a full key to the account for 10 minutes, so it is read once at start-up, taken
// out of the address bar and the history entry before anything else, and kept in this module only: never in a store,
// a URL, a log or an error.

let secret: Uint8Array | null = null

const FRAGMENT = /^#device=([A-Za-z0-9_-]{43})$/

/** The secret of a `#device=` fragment, or null when it is not exactly one (32 bytes, spelled the one canonical way). */
export function parseDeviceFragment(hash: string): Uint8Array | null {
  const m = FRAGMENT.exec(hash)
  if (!m) return null
  let bytes: Uint8Array
  try {
    bytes = b64u.decode(m[1]!)
  } catch {
    return null
  }
  if (bytes.length !== DEVICE_SECRET_LEN || b64u.encode(bytes) !== m[1]) {
    bytes.fill(0)
    return null
  }
  return bytes
}

/**
 * At start-up: when the address carries `#device=…`, replace the history entry with the same address without it
 * (so neither the address bar nor Back nor the history shows it), then remember the secret here and tell the sign-in
 * screens a code is waiting.
 */
export function captureDeviceCodeFromLocation(win: Window = window): void {
  const hash = win.location.hash
  if (!hash.startsWith('#device=')) return
  win.history.replaceState(null, '', win.location.pathname + win.location.search)
  secret = parseDeviceFragment(hash)
  useSession.getState().setDeviceCode(secret ? 'pending' : 'bad')
}

/**
 * A code opened in a tab where Vault is already running only changes the fragment (no page load): catch that too.
 * The fragment navigation fires popstate, then hashchange; the capture-phase popstate listener runs before the
 * router's own, so the router never sees the fragment.
 */
export function watchDeviceCodes(win: Window = window): () => void {
  const check = () => captureDeviceCodeFromLocation(win)
  win.addEventListener('popstate', check, { capture: true })
  win.addEventListener('hashchange', check)
  return () => {
    win.removeEventListener('popstate', check, { capture: true })
    win.removeEventListener('hashchange', check)
  }
}

/** The waiting secret (still owned here: do not keep it). */
export function deviceSecret(): Uint8Array | null {
  return secret
}

/** The code was refused: wipe the secret now (the screen saying so stays until the person moves on). */
export function wipeDeviceSecret(): void {
  secret?.fill(0)
  secret = null
}

/** Done with the code (signed in, refused, or put aside): wipe the secret and leave the code screens. */
export function forgetDeviceCode(): void {
  wipeDeviceSecret()
  useSession.getState().setDeviceCode(null)
}
