import { createDecipheriv, hkdfSync, pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import jsQR from 'jsqr'
import type { BrowserContext, Page } from '@playwright/test'
import { ADMIN, addMember, createFolderUI, expect, folderItem, goHome, member, waitForFiles, walk, withVault } from '../support/vault'

// Signing in on another device with a QR code (PROTOCOL 3.1), through the real screens: the code on screen is decoded
// from a screenshot like a camera would, the link signs a fresh browser in, and the server never receives the code's
// secret, the master key, or anything they could be worked out from.
const test = withVault()

const FOLDER = 'Garden photos 2026'

/**
 * Every request a browser context makes, with its body and headers, to check what the server could have seen. The
 * one navigation the test itself makes to the code's link (`opened`) is left out: a fragment is never sent, and the
 * server's own log is checked separately.
 */
function record(context: BrowserContext, opened?: string): string[] {
  const seen: string[] = []
  context.on('request', (r) => {
    if (opened && r.url() === opened && r.isNavigationRequest()) return
    seen.push([r.method(), r.url(), r.postData() ?? '', JSON.stringify(r.headers())].join(' '))
  })
  return seen
}

async function openDialog(page: Page) {
  await page.goto('/settings')
  await page.getByRole('button', { name: /sign in on another device/i }).click()
  const dialog = page.getByRole('dialog', { name: 'Sign in on another device' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function showCode(page: Page, password = ADMIN.password) {
  const dialog = await openDialog(page)
  await dialog.getByLabel('Password', { exact: true }).fill(password)
  await dialog.getByRole('button', { name: 'Show the code' }).click()
  await expect(dialog.getByRole('img', { name: 'QR code to sign in on another device' })).toBeVisible()
  return dialog
}

/**
 * Reads the code on screen like a phone camera: a screenshot, decoded as it is and at three quarters of its size
 * (about 3 pixels a module on a computer; a phone camera sees it much larger than that).
 */
async function scan(page: Page): Promise<string> {
  const png = await page.getByTestId('device-qr').screenshot()
  const blank = await page.context().newPage() // a page without the app's CSP, to turn the PNG into pixels
  try {
    const texts: string[] = []
    for (const scale of [1, 0.75]) {
      const img = await blank.evaluate(
        async ({ b64, scale }) => {
          const el = new Image()
          el.src = 'data:image/png;base64,' + b64
          await el.decode()
          const w = Math.round(el.width * scale)
          const h = Math.round(el.height * scale)
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          const g = c.getContext('2d')!
          g.imageSmoothingQuality = 'high'
          g.drawImage(el, 0, 0, w, h)
          return { w, h, data: Array.from(g.getImageData(0, 0, w, h).data) }
        },
        { b64: png.toString('base64'), scale },
      )
      const found = jsQR(new Uint8ClampedArray(img.data), img.w, img.h)
      expect(found, `the code decodes at ${Math.round(scale * 100)} %`).not.toBeNull()
      texts.push(found!.data)
    }
    expect(texts[1]).toBe(texts[0])
    return texts[0]!
  } finally {
    await blank.close()
  }
}

/** The master key, worked out in Node from the password, exactly as the browser does (to search for it). */
async function masterOf(page: Page, password: string): Promise<Buffer> {
  const me = await (await page.request.get('/api/me')).json()
  const base = pbkdf2Sync(Buffer.from(password.normalize('NFKC')), Buffer.from(me.kdf.salt, 'base64url'), me.kdf.iter, 32, 'sha256')
  const kek = Buffer.from(hkdfSync('sha512', base, Buffer.alloc(0), 'vault/v1/kek', 32))
  const raw = Buffer.from(me.wrap_master, 'base64url')
  const d = createDecipheriv('aes-256-gcm', kek, raw.subarray(0, 12))
  d.setAAD(Buffer.from('vault/v1/master|' + me.user.username))
  d.setAuthTag(raw.subarray(raw.length - 16))
  return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()])
}

/** Nothing the page keeps (history state, local and session storage) holds the code. */
async function keptNowhere(page: Page, secret: string) {
  const kept = await page.evaluate(() =>
    JSON.stringify([history.state, location.href, { ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]),
  )
  expect(kept.includes(secret), 'the page kept the code').toBe(false)
  expect(kept.includes('device=')).toBe(false)
}

/** Every way a secret could be spelled in a request, a log or a file. */
function spellings(b: Buffer): string[] {
  return [b.toString('base64url'), b.toString('base64'), b.toString('hex')]
}

let link = ''

test('a member signs in on a second browser with the code and sees their files', async ({ admin, newPage, server, browserName }) => {
  await goHome(admin)
  await createFolderUI(admin, FOLDER)
  const adminSeen = record(admin.context())

  const dialog = await showCode(admin)
  await expect(dialog.getByText('Anyone who scans this code can open your files for the next 10 minutes. Show it only to your own device.')).toBeVisible()
  link = await scan(admin)
  expect(link).toMatch(new RegExp(`^${server.url}/#device=[A-Za-z0-9_-]{43}$`))
  if (browserName === 'chromium') {
    // "Copy link" gives the same link (for a device without a camera)
    await admin.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url })
    await dialog.getByRole('button', { name: 'Copy link' }).click()
    expect(await admin.evaluate(() => navigator.clipboard.readText())).toBe(link)
  }

  const { page, context } = await newPage()
  const phoneSeen = record(context, link)
  await page.goto(link)
  // the account is named first, and nothing of it shows until Continue
  await expect(page.getByRole('heading', { name: `Signed in as ${ADMIN.name}` })).toBeVisible()
  await expect(page.getByText(`This device now opens ${ADMIN.name}'s files.`)).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  await expect(page.getByText(FOLDER)).toHaveCount(0)
  await page.getByRole('button', { name: 'Continue' }).click()
  await waitForFiles(page)
  // the code is gone from the address bar and from history
  expect(page.url()).toBe(server.url + '/')
  expect(await page.evaluate(() => location.hash)).toBe('')
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2) // about:blank, then this page: no extra entry
  await keptNowhere(page, link.split('#device=')[1]!)
  // the names open on the new device: its keys are the member's
  await expect(folderItem(page, FOLDER)).toBeVisible()
  expect((await (await page.request.get('/api/me')).json()).user.username).toBe(ADMIN.name)

  // the signed-in device is told
  await expect(dialog.getByRole('heading', { name: 'Signed in on the other device' })).toBeVisible({ timeout: 10_000 })
  await dialog.getByRole('button', { name: 'Done' }).click()

  // What the server could have seen: never the secret, the master key, the password, or the link itself.
  const secret = Buffer.from(link.split('#device=')[1]!, 'base64url')
  expect(secret.length).toBe(32)
  const master = await masterOf(admin, ADMIN.password)
  const dlId = Buffer.from(hkdfSync('sha512', secret, Buffer.alloc(0), 'vault/v1/dl-id', 16)).toString('base64url')
  const dlAuth = Buffer.from(hkdfSync('sha512', secret, Buffer.alloc(0), 'vault/v1/dl-auth', 32)).toString('base64url')
  const dlKek = Buffer.from(hkdfSync('sha512', secret, Buffer.alloc(0), 'vault/v1/dl-kek', 32))
  const forbidden = [...spellings(secret), ...spellings(master), ...spellings(dlKek), ADMIN.password, '#device', 'device=']
  for (const req of [...adminSeen, ...phoneSeen]) {
    for (const f of forbidden) expect(req.includes(f), `a request carried a secret: ${req.slice(0, 120)}`).toBe(false)
  }
  // the claim carried exactly the id and the proof
  const claim = phoneSeen.find((r) => r.startsWith('POST ') && r.includes('/api/device-link/claim'))!
  expect(claim).toContain(JSON.stringify({ id: dlId, auth: dlAuth }))
  // the server's disk and log: no secret, no master key; the id and proof are not in its log either; the wrapped key
  // is gone now that the link was used
  const disk = Buffer.concat(walk(server.dataDir).map((p) => readFileSync(p))).toString('latin1')
  for (const f of [...spellings(secret), ...spellings(master), ...spellings(dlKek), dlAuth]) expect(disk.includes(f)).toBe(false)
  for (const f of [...spellings(secret), ...spellings(master), dlId, dlAuth]) expect(server.log().includes(f)).toBe(false)
  const db = new DatabaseSync(`${server.dataDir}/vault.db`, { readOnly: true })
  try {
    const rows = db.prepare('SELECT id, wrap, used_at FROM device_links').all() as { id: string; wrap: string; used_at: number | null }[]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).toBe(dlId)
    expect(rows[0]!.wrap).toBe('')
    expect(rows[0]!.used_at).toBeGreaterThan(0)
  } finally {
    db.close()
  }
  await context.close()
})

test('"This is not me" on the new device signs out and keeps nothing', async ({ admin, newPage }) => {
  const dialog = await showCode(admin)
  const url = await scan(admin)
  const { page, context } = await newPage()
  await page.goto(url)
  await expect(page.getByRole('heading', { name: `Signed in as ${ADMIN.name}` })).toBeVisible()
  await page.getByRole('button', { name: 'This is not me: sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  expect((await page.request.get('/api/me')).status()).toBe(401)
  // no keys and nothing remembered about the account on this device
  const kept = await page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name ?? '')
    let keys = 0
    if (names.includes('vault-keys')) {
      keys = await new Promise<number>((res, rej) => {
        const open = indexedDB.open('vault-keys')
        open.onerror = () => rej(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('keys')) return res(0)
          const r = db.transaction('keys').objectStore('keys').count()
          r.onsuccess = () => {
            res(r.result)
            db.close()
          }
          r.onerror = () => rej(r.error)
        }
      })
    }
    return { keys, local: JSON.stringify({ ...localStorage }) }
  })
  expect(kept.keys).toBe(0)
  expect(kept.local).not.toContain(ADMIN.name)
  // the code was used all the same: the signed-in device says so
  await expect(dialog.getByRole('heading', { name: 'Signed in on the other device' })).toBeVisible({ timeout: 10_000 })
  await dialog.getByRole('button', { name: 'Done' }).click()
  await context.close()
})

test('the code works once', async ({ newPage }) => {
  expect(link).not.toBe('')
  const { page, context } = await newPage()
  await page.goto(link)
  await expect(page.getByRole('heading', { name: 'This code no longer works' })).toBeVisible()
  await expect(page.getByText('Codes work once, for 10 minutes. Show a new one on your signed-in device.')).toBeVisible()
  expect(page.url()).not.toContain('device')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  expect((await page.request.get('/api/me')).status()).toBe(401)
  await context.close()
})

test('closing the dialog cancels the code', async ({ admin, newPage }) => {
  const dialog = await showCode(admin)
  const url = await scan(admin)
  expect((await (await admin.request.get('/api/me/device-link')).json()).open).toBe(true)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await (await admin.request.get('/api/me/device-link')).json()).open).toBe(false)
  const { page, context } = await newPage()
  await page.goto(url)
  await expect(page.getByRole('heading', { name: 'This code no longer works' })).toBeVisible()
  await context.close()
})

test('an expired code is refused with the message', async ({ admin, newPage, server }) => {
  const dialog = await showCode(admin)
  const url = await scan(admin)
  // ten minutes later, as far as the server knows
  const db = new DatabaseSync(`${server.dataDir}/vault.db`)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    db.prepare('UPDATE device_links SET expires_at = ?').run(Date.now() - 1000)
  } finally {
    db.close()
  }
  const { page, context } = await newPage()
  await page.goto(url)
  await expect(page.getByRole('heading', { name: 'This code no longer works' })).toBeVisible()
  // the signed-in device stops showing it
  await expect(dialog.getByRole('img', { name: /QR code/ })).toHaveCount(0, { timeout: 10_000 })
  await expect(dialog.getByRole('button', { name: 'Show a new code' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click()
  await context.close()
})

test('a wrong password shows no code and asks nothing of the server', async ({ admin }) => {
  const seen = record(admin.context())
  const dialog = await openDialog(admin)
  await dialog.getByLabel('Password', { exact: true }).fill('not the password, not at all')
  await dialog.getByRole('button', { name: 'Show the code' }).click()
  await expect(dialog.getByText('Wrong password.')).toBeVisible()
  await expect(dialog.getByRole('img', { name: /QR code/ })).toHaveCount(0)
  expect(seen.filter((r) => r.startsWith('POST ') || r.startsWith('DELETE '))).toEqual([])
  await dialog.getByRole('button', { name: 'Cancel' }).click()
})

test('a browser signed in as someone else asks before switching', async ({ admin, browser, server, newPage }) => {
  void newPage
  const marie = await addMember(admin, browser, server, member('marie'))
  await showCode(admin)
  const url = await scan(admin)
  await marie.page.goto(url) // Vault already open in that tab: only the fragment changes, no page load
  await expect(marie.page.getByRole('heading', { name: 'Sign out of marie and sign in with this code?' })).toBeVisible()
  expect(marie.page.url()).not.toContain('device')
  await keptNowhere(marie.page, url.split('#device=')[1]!)
  await marie.page.getByRole('button', { name: 'Sign out and continue' }).click()
  await marie.page.getByRole('button', { name: 'Continue' }).click()
  await waitForFiles(marie.page)
  await expect(folderItem(marie.page, FOLDER)).toBeVisible()
  await keptNowhere(marie.page, url.split('#device=')[1]!)
  expect((await (await marie.page.request.get('/api/me')).json()).user.username).toBe(ADMIN.name)
  await admin.keyboard.press('Escape')
})

test('the entry is in Settings and, on a phone, in More', async ({ admin, phone }) => {
  await admin.goto('/settings')
  await expect(admin.getByRole('button', { name: /sign in on another device/i })).toBeEnabled()
  if (phone) {
    await admin.goto('/more')
    await expect(admin.getByRole('navigation', { name: 'More' }).getByRole('button', { name: /sign in on another device/i })).toBeVisible()
  }
  // not while offline
  await admin.context().setOffline(true)
  await admin.evaluate(() => window.dispatchEvent(new Event('offline')))
  await expect(admin.getByRole('button', { name: /sign in on another device/i }).first()).toBeDisabled()
  await admin.context().setOffline(false)
  await admin.evaluate(() => window.dispatchEvent(new Event('online')))
})
