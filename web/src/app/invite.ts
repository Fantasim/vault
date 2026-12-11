import { useSession } from '@/lib/state'

const CODE = /^[A-Za-z0-9_-]{4,64}$/

/** Pulls `#join=CODE` out of an address fragment ("" when there is none or it is not a code). */
export function parseJoinFragment(hash: string): string {
  const m = /^#?join=([^&]*)$/.exec(hash)
  if (!m || !m[1]) return ''
  let code: string
  try {
    code = decodeURIComponent(m[1])
  } catch {
    return ''
  }
  return CODE.test(code) ? code : ''
}

/**
 * The invitation link is `https://<host>/#join=CODE`. The fragment never reaches the server: read it once,
 * keep the code in memory only, and take it out of the address bar.
 */
export function captureInviteFromLocation(win: Window = window): void {
  const code = parseJoinFragment(win.location.hash)
  if (!code) return
  useSession.getState().setInvite(code)
  win.history.replaceState(null, '', win.location.pathname + win.location.search)
}
