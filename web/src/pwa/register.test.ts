import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppUpdate } from '@/lib/state'
import { registerServiceWorker, watchRegistration, type ContainerLike, type RegistrationLike } from './register'

class FakeWorker extends EventTarget {
  state = 'installing'
  posted: unknown[] = []
  postMessage(m: unknown) {
    this.posted.push(m)
  }
}

class FakeReg implements RegistrationLike {
  waiting: FakeWorker | null = null
  installing: FakeWorker | null = null
  private listeners: (() => void)[] = []
  update = vi.fn().mockResolvedValue(undefined)
  addEventListener(_type: 'updatefound', l: () => void) {
    this.listeners.push(l)
  }
  foundUpdate(w: FakeWorker) {
    this.installing = w
    this.listeners.forEach((l) => l())
  }
}

class FakeContainer extends EventTarget implements ContainerLike {
  controller: unknown = null
  reg = new FakeReg()
  register = vi.fn(async (_url: string, _o: { scope: string }) => this.reg as RegistrationLike)
  override addEventListener(type: string, l: EventListenerOrEventListenerObject) {
    super.addEventListener(type, l)
  }
  controllerChange() {
    this.dispatchEvent(new Event('controllerchange'))
  }
  /** A new version is found and finishes installing while the page is open. */
  arrive(w: FakeWorker) {
    this.reg.foundUpdate(w)
    w.state = 'installed'
    this.reg.installing = null
    this.reg.waiting = w
    w.dispatchEvent(new Event('statechange'))
  }
}

beforeEach(() => useAppUpdate.getState().dismiss())
afterEach(() => vi.useRealTimers())

describe('watchRegistration', () => {
  it('offers a worker that was already waiting when an older one controls the page', () => {
    const reg = new FakeReg()
    const w = new FakeWorker()
    reg.waiting = w
    const offer = vi.fn()
    watchRegistration(reg, () => true, offer)
    expect(offer).toHaveBeenCalledTimes(1)
    offer.mock.calls[0]![0]() // the member presses Reload
    expect(w.posted).toEqual([{ type: 'vault-skip-waiting' }])
  })

  it('does not bother the member on the very first visit (no controller yet)', () => {
    const reg = new FakeReg()
    reg.waiting = new FakeWorker()
    const offer = vi.fn()
    watchRegistration(reg, () => false, offer)
    expect(offer).not.toHaveBeenCalled()
  })

  it('offers a new version once it has finished installing', () => {
    const reg = new FakeReg()
    const offer = vi.fn()
    watchRegistration(reg, () => true, offer)
    expect(offer).not.toHaveBeenCalled()
    const w = new FakeWorker()
    reg.foundUpdate(w)
    w.state = 'installing'
    w.dispatchEvent(new Event('statechange'))
    expect(offer).not.toHaveBeenCalled()
    reg.waiting = w
    w.state = 'installed'
    w.dispatchEvent(new Event('statechange'))
    expect(offer).toHaveBeenCalledTimes(1)
  })
})

describe('registerServiceWorker', () => {
  it('does nothing in development or without service workers', async () => {
    const c = new FakeContainer()
    expect(await registerServiceWorker({ container: c, production: false })).toBeNull()
    expect(c.register).not.toHaveBeenCalled()
    expect(await registerServiceWorker({ container: undefined, production: true, checkEveryMs: 0 })).toBeNull()
  })

  it('registers /sw.js at the site root', async () => {
    const c = new FakeContainer()
    const reg = await registerServiceWorker({ container: c, production: true, checkEveryMs: 0, visibility: undefined })
    expect(reg).toBe(c.reg)
    expect(c.register).toHaveBeenCalledWith('/sw.js', { scope: '/' })
  })

  it('carries on without a worker when registration fails', async () => {
    const c = new FakeContainer()
    c.register.mockRejectedValue(new Error('blocked'))
    expect(await registerServiceWorker({ container: c, production: true, checkEveryMs: 0 })).toBeNull()
  })

  it('switches at once to a version that was already waiting when the page loaded (a plain reload picks it up)', async () => {
    useAppUpdate.getState().dismiss()
    const c = new FakeContainer()
    c.controller = {}
    const w = new FakeWorker()
    c.reg.waiting = w
    const reloadPage = vi.fn()
    await registerServiceWorker({ container: c, production: true, checkEveryMs: 0, reloadPage })
    expect(w.posted).toEqual([{ type: 'vault-skip-waiting' }])
    expect(useAppUpdate.getState().reload).toBeNull() // no banner
    c.controllerChange()
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('turns a version that arrives while the page is open into "A new version of Vault is ready", and reloads once it takes over', async () => {
    useAppUpdate.getState().dismiss()
    const c = new FakeContainer()
    c.controller = {}
    const reloadPage = vi.fn()
    await registerServiceWorker({ container: c, production: true, checkEveryMs: 0, reloadPage })
    expect(useAppUpdate.getState().reload).toBeNull()
    const w = new FakeWorker()
    c.arrive(w)
    const reload = useAppUpdate.getState().reload
    expect(reload).toBeTypeOf('function')
    // nothing reloads by itself
    c.controllerChange()
    expect(reloadPage).not.toHaveBeenCalled()
    reload!()
    expect(w.posted).toEqual([{ type: 'vault-skip-waiting' }])
    c.controllerChange()
    c.controllerChange()
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('does not reload when the first worker claims a page that was already open', async () => {
    const c = new FakeContainer()
    const reloadPage = vi.fn()
    await registerServiceWorker({ container: c, production: true, checkEveryMs: 0, reloadPage })
    c.controller = {}
    c.controllerChange()
    expect(reloadPage).not.toHaveBeenCalled()
    expect(useAppUpdate.getState().reload).toBeNull()
  })

  it('looks for a new version every so often while the page stays open', async () => {
    vi.useFakeTimers()
    const c = new FakeContainer()
    await registerServiceWorker({ container: c, production: true, checkEveryMs: 1000, visibility: undefined })
    await vi.advanceTimersByTimeAsync(3100)
    expect(c.reg.update).toHaveBeenCalledTimes(3)
  })

  it('also looks when the member comes back to the tab after a while', async () => {
    vi.useFakeTimers()
    const c = new FakeContainer()
    const vis = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
    await registerServiceWorker({ container: c, production: true, checkEveryMs: 0, visibility: vis })
    vis.visibilityState = 'visible'
    vis.dispatchEvent(new Event('visibilitychange'))
    expect(c.reg.update).not.toHaveBeenCalled() // only a moment ago
    await vi.advanceTimersByTimeAsync(11 * 60 * 1000)
    vis.dispatchEvent(new Event('visibilitychange'))
    expect(c.reg.update).toHaveBeenCalledTimes(1)
  })
})

describe('the update store', () => {
  it('holds the reload action until it is dismissed', () => {
    const fn = vi.fn()
    useAppUpdate.getState().offer(fn)
    expect(useAppUpdate.getState().reload).toBe(fn)
    useAppUpdate.getState().dismiss()
    expect(useAppUpdate.getState().reload).toBeNull()
  })
})
