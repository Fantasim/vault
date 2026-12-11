import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, api, login, openFile, viewer } from '../support/media'
import * as fx from '../fixtures/make'

// The Home Screen app: manifest, icons, the service worker, and working with the network off.
const test = withServer()
const admin = member('louis')

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

async function swReady(page: import('@playwright/test').Page) {
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration('/'))?.active?.state), { timeout: 30_000 }).toBe('activated')
}

test('seed: an admin with two files', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  await addFiles(page, [fx.text('notes.txt'), fx.json('route.json')])
})

test('the manifest and every icon are served and valid', async ({ page, request }) => {
  await page.goto('/')
  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(href).toBeTruthy()
  const res = await request.get(href!)
  expect(res.status()).toBe(200)
  const m = (await res.json()) as { name: string; short_name: string; display: string; theme_color: string; background_color: string; start_url: string; icons: { src: string; sizes: string; type: string; purpose?: string }[] }
  expect(m.name).toBe('Vault')
  expect(m.short_name).toBe('Vault')
  expect(m.display).toBe('standalone')
  expect(m.theme_color.toLowerCase()).toBe('#070809') // the dark ground of Obsidian
  expect(m.start_url).toBeTruthy()
  const sizes = m.icons.map((i) => i.sizes)
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']))
  expect(m.icons.some((i) => (i.purpose ?? '').includes('maskable'))).toBe(true)
  for (const icon of m.icons) {
    const r = await request.get(new URL(icon.src, page.url()).toString())
    expect(r.status(), icon.src).toBe(200)
    expect(r.headers()['content-type']).toContain('image/')
    expect((await r.body()).length).toBeGreaterThan(100)
  }
  // iPhone needs its own touch icon and the standalone meta tag
  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
  expect(touch).toBeTruthy()
  expect((await request.get(new URL(touch!, page.url()).toString())).status()).toBe(200)
  // one tag says the colour of the theme that is on (the dark ground or the pale one of Obsidian)
  const theme = await page.locator('html').getAttribute('data-theme')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', theme === 'dark' ? '#070809' : '#f2f2f0')
})

test('the service worker is active at the root and controls the page after a reload', async ({ page }) => {
  await login(page, admin)
  await swReady(page)
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 }).toBe(true)
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration('/'))?.scope)
  expect(scope).toBe(new URL(page.url()).origin + '/')
})

test('the stream route never reaches the server and nothing private is cached', async ({ page, server }) => {
  await login(page, admin)
  await swReady(page)
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  // a stream URL answered by the worker (unknown token → an error from the worker, not the app page)
  const status = await page.evaluate(async () => (await fetch('/stream/does-not-exist/file.txt')).status)
  expect(status).toBeGreaterThanOrEqual(400)
  expect(server.log()).not.toContain('/stream/')
  // open a file through the worker, then look at what the worker keeps
  await openFile(page, 'notes.txt')
  await expect(page.getByText('plain notes')).toBeVisible()
  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(new URL(r.url).pathname)
    return urls
  })
  expect(cached.length).toBeGreaterThan(10) // the app shell
  expect(cached.filter((u) => u.startsWith('/api/') || u.startsWith('/stream/'))).toEqual([])
})

test('with the network off the app shell loads and the file list shows from this device; opening says it cannot reach the files; back online it works', async ({ page, context, browserName }) => {
  await login(page, admin)
  await swReady(page)
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await expect(page.getByRole('button', { name: 'Open notes.txt' })).toBeVisible()

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible({ timeout: 30_000 }) // the shell came from the worker
  await expect(page.getByText(/No connection/i).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open notes.txt' })).toBeVisible() // names from the local copy
  // Playwright's offline switch does not stop the service worker's own requests in Firefox: the part below needs Chromium
  if (browserName !== 'chromium') {
    await context.setOffline(false)
    return
  }
  await openFile(page, 'route.json')
  await expect(page.getByText(/Couldn.t reach where your files are kept/)).toBeVisible({ timeout: 30_000 })
  await expect(viewer(page).getByRole('button', { name: 'Try again' })).toBeVisible()

  await context.setOffline(false)
  await viewer(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('code-view')).toBeVisible({ timeout: 30_000 }) // JSON opens as text with fold marks first
  void api
})

test('on a phone browser that can install, Settings offers Install and calls the browser prompt', async ({ page }) => {
  await login(page, admin)
  await page.goto('/settings')
  // the browser would fire beforeinstallprompt; Playwright's does not, so send the same event
  await page.evaluate(() => {
    ;(window as unknown as { __prompted: number }).__prompted = 0
    const ev = new Event('beforeinstallprompt') as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
    ev.prompt = async () => {
      ;(window as unknown as { __prompted: number }).__prompted++
    }
    ev.userChoice = Promise.resolve({ outcome: 'dismissed' })
    window.dispatchEvent(ev)
  })
  const install = page.getByRole('button', { name: /Install Vault/ })
  await expect(install).toBeVisible()
  await install.click()
  // it asks first ("Install Vault" with Not now and Install), then calls the browser's own prompt
  await page.getByRole('dialog', { name: 'Install Vault' }).getByRole('button', { name: 'Install', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1)
})

test('on an iPhone the Install button shows the Add to Home Screen steps', async ({ browser, server }) => {
  const context = await browser.newContext({ baseURL: server.url, userAgent: IPHONE_UA, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await login(page, admin)
  await page.goto('/settings')
  await page.getByRole('button', { name: /Install Vault/ }).click()
  await expect(page.getByText(/Add to Home Screen/).first()).toBeVisible()
  await expect(page.getByText(/Share/).first()).toBeVisible()
  await context.close()
})

test.skip('a new version waits for Reload', async () => {
  // Needs two builds of the app served one after the other; the waiting-worker path and the banner are covered by the
  // unit tests in web/src/pwa (update store, registration) and the Reload button in web/src/app/shell.
})
