import { expect, test } from '@playwright/test'
import { startServer, type Server } from '../support/server'

test.describe.configure({ mode: 'serial' })
let srv: Server
test.beforeAll(async () => {
  srv = await startServer()
})
test.afterAll(async () => srv?.stop())

test('the page carries a strict content security policy and the usual headers', async ({ request }) => {
  const r = await request.get(srv.url + '/')
  expect(r.status()).toBe(200)
  const h = r.headers()
  const csp = h['content-security-policy'] ?? ''
  expect(csp).toContain("default-src 'self'")
  expect(csp).toMatch(/script-src 'self'/)
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/)
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/)
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).toContain("object-src 'none'")
  expect(h['x-content-type-options']).toBe('nosniff')
  expect(h['referrer-policy']).toBe('no-referrer')
  expect(h['cache-control']).toMatch(/no-cache|no-store/)
})

test('hashed assets cache for a year, the service worker and the page never do', async ({ request }) => {
  const html = await (await request.get(srv.url + '/')).text()
  const asset = /\/assets\/[^"']+\.js/.exec(html)?.[0]
  expect(asset, 'index.html should reference a built script').toBeTruthy()
  const a = await request.get(srv.url + asset!)
  expect(a.headers()['cache-control']).toMatch(/immutable|max-age=31536000/)
  const sw = await request.get(srv.url + '/sw.js')
  expect(sw.status()).toBe(200)
  expect(sw.headers()['cache-control']).toMatch(/no-cache|no-store/)
  expect(sw.headers()['content-type']).toMatch(/javascript/)
})

test('unknown pages fall back to the app, unknown API routes do not', async ({ request }) => {
  const page = await request.get(srv.url + '/f/some-folder')
  expect(page.status()).toBe(200)
  expect(await page.text()).toContain('<div id="root">')
  const api = await request.get(srv.url + '/api/nope')
  expect(api.status()).toBe(404)
  expect(api.headers()['content-type'] ?? '').not.toContain('text/html')
})

test('mutations need the X-Vault header, and everything private needs a session', async ({ request }) => {
  const noHeader = await request.post(srv.url + '/api/login', { data: { username: 'x', auth: 'y' } })
  expect(noHeader.status()).toBe(403)
  const withHeader = await request.post(srv.url + '/api/login', { headers: { 'X-Vault': '1' }, data: { username: 'x', auth: 'y' } })
  expect(withHeader.status()).toBe(401)
  expect((await withHeader.json()).error).toBe('bad_login')
  // the QR-code claim needs no session but the header, and answers one thing for any code it does not know
  const claim = { id: 'AAAAAAAAAAAAAAAAAAAAAA', auth: 'A'.repeat(43) }
  expect((await request.post(srv.url + '/api/device-link/claim', { data: claim })).status()).toBe(403)
  const unknown = await request.post(srv.url + '/api/device-link/claim', { headers: { 'X-Vault': '1' }, data: claim })
  expect(unknown.status()).toBe(404)
  expect((await unknown.json()).error).toBe('bad_device_link')
  expect((await request.delete(srv.url + '/api/me/device-link', { headers: { 'X-Vault': '1' } })).status()).toBe(401)
  for (const path of ['/api/me', '/api/index?since=0', '/api/usage', '/api/uploads', '/api/me/device-link']) {
    expect((await request.get(srv.url + path)).status(), path).toBe(401)
  }
  for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/cache']) {
    expect([401, 404], path).toContain((await request.get(srv.url + path)).status())
  }
  expect((await request.get(srv.url + '/api/files/AAAAAAAAAAAAAAAAAAAAAA/chunks/0')).status()).toBe(401)
})

test('the kdf endpoint gives the same shape for names that do not exist', async ({ request }) => {
  const a = await (await request.get(srv.url + '/api/kdf?username=nobody-here')).json()
  const b = await (await request.get(srv.url + '/api/kdf?username=nobody-here')).json()
  expect(a).toEqual(b) // stable fake salt: no way to tell a real name from a made-up one by changing answers
  expect(a.iter).toBeGreaterThanOrEqual(600000)
  expect(typeof a.salt).toBe('string')
})

test('state tells the browser it is the first run, and health is open', async ({ request }) => {
  const s = await (await request.get(srv.url + '/api/state')).json()
  expect(s.first).toBe(true)
  expect(s.user).toBeNull()
  expect((await request.get(srv.url + '/healthz')).status()).toBe(200)
})
