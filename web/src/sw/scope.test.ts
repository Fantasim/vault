// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { NAVIGATION_DENYLIST, SKIP_WAITING, isSkipWaiting, servesAppShell, withoutInstallListener } from './scope'

function fakeScope() {
  const added: [string, unknown][] = []
  const scope = {
    addEventListener: vi.fn((type: string, l: unknown) => void added.push([type, l])),
    removeEventListener: vi.fn(),
    clients: { claim: vi.fn() },
    location: { origin: 'https://files.arysociety.com' },
    skipWaiting: vi.fn().mockResolvedValue(undefined),
  }
  return { scope: scope as unknown as ServiceWorkerGlobalScope, raw: scope, added }
}

describe('withoutInstallListener', () => {
  it('drops install listeners so the stream handlers cannot swap the worker under an open page', () => {
    const { scope, added } = fakeScope()
    const view = withoutInstallListener(scope)
    view.addEventListener('install', () => undefined)
    expect(added).toEqual([])
  })

  it('passes every other listener through, options included', () => {
    const { scope, raw } = fakeScope()
    const view = withoutInstallListener(scope)
    const fetchListener = () => undefined
    view.addEventListener('fetch', fetchListener, { passive: true })
    view.addEventListener('message', fetchListener)
    view.addEventListener('activate', fetchListener)
    expect(raw.addEventListener).toHaveBeenCalledWith('fetch', fetchListener, { passive: true })
    expect(raw.addEventListener).toHaveBeenCalledWith('message', fetchListener, undefined)
    expect(raw.addEventListener).toHaveBeenCalledWith('activate', fetchListener, undefined)
  })

  it('still gives the handlers what they read from the scope', async () => {
    const { scope, raw } = fakeScope()
    const view = withoutInstallListener(scope)
    expect(view.clients).toBe(raw.clients)
    expect(view.location.origin).toBe('https://files.arysociety.com')
    await view.skipWaiting()
    expect(raw.skipWaiting).toHaveBeenCalledTimes(1)
  })
})

describe('isSkipWaiting', () => {
  it('recognises the page asking to activate', () => {
    expect(isSkipWaiting({ type: SKIP_WAITING })).toBe(true)
  })
  it('ignores everything else, including stream messages', () => {
    for (const d of [null, undefined, 'vault-skip-waiting', 42, {}, { type: 'vault-stream', op: 'register' }, { type: 'other' }])
      expect(isSkipWaiting(d)).toBe(false)
  })
})

describe('what the worker answers with the app shell', () => {
  it('serves page navigations', () => {
    for (const p of ['/', '/f/abc', '/photos', '/music', '/bin', '/settings', '/admin', '/more']) expect(servesAppShell(p)).toBe(true)
  })
  it('never touches the API, the file stream address or the health check', () => {
    for (const p of ['/api/me', '/api/files/x/chunks/0', '/stream/token/name.pdf', '/healthz']) expect(servesAppShell(p)).toBe(false)
    expect(NAVIGATION_DENYLIST.length).toBeGreaterThanOrEqual(3)
  })
})
