import { createDecipheriv, hkdfSync, pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import { png, text } from '../fixtures/make'
import { readZip } from '../support/zip'
import {
  ADMIN,
  addMember,
  apiIndex,
  apiJson,
  closeUploadPanel,
  addFiles,
  downloadBytes,
  dropTree,
  expect,
  fileItem,
  goHome,
  itemAction,
  member,
  openFolder,
  sha256,
  waitAdded,
  walk,
  withVault,
} from '../support/vault'

// Sharing a file or a folder with a link (PROTOCOL 4.6, 6.6), through the real screens: the member makes the link in the
// Share dialog, a fresh browser with no account opens it, sees the files and saves them; then everything that must
// stop it does, and the server never receives or keeps the link's secret, the password, the link's key, a file key or
// a name.
const test = withVault()

const PHOTO = png(160, 120, [40, 120, 220], 'beach-QW9.png')
const NOTE = { ...text('notes-QW9.txt'), buffer: Buffer.from('the boat leaves at nine, QW9 marker\n') }
const DAY = { ...text('day1-QW9.txt'), buffer: Buffer.from('first day of the trip\n') }
const SUNSET = png(90, 60, [230, 120, 40], 'sunset-QW9.png')
const TRIP = 'Trip QW9'
const SUB = 'Day One QW9'
const PASSWORD = 'otter lantern 42'

interface ShareRow {
  id: string
  root: string
  kind: string
  files: number
  opens: number
  stopped_at?: number
  expires_at?: number
  salt?: string
}

/** The Share dialog: how long, an optional password, Create link; returns the link from the read-only field. */
async function shareFromMenu(page: Page, phone: boolean, name: string, opts: { duration?: string; password?: string } = {}): Promise<string> {
  await itemAction(page, phone, name, 'Share')
  const dialog = page.getByRole('dialog', { name: 'Share' })
  await expect(dialog).toBeVisible()
  if (opts.duration) await dialog.getByRole('radio', { name: opts.duration }).click()
  if (opts.password) {
    await dialog.getByRole('switch', { name: 'Ask for a password' }).click()
    await dialog.getByLabel('Password for the link').fill(opts.password)
    await expect(dialog.getByText("You'll have to tell them the password yourself.")).toBeVisible()
  }
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const ready = page.getByRole('dialog', { name: 'Link ready' })
  await expect(ready.getByText('Anyone with this link can open it. You can stop it at any time.')).toBeVisible()
  const link = await ready.getByLabel('Link').inputValue()
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/)
  await ready.getByRole('button', { name: 'Done' }).click()
  await expect(ready).toHaveCount(0)
  return link
}

const idOf = (link: string) => new URL(link).pathname.slice(3)
const secretOf = (link: string) => Buffer.from(new URL(link).hash.slice(1), 'base64url')

/** What the visitor's browser derives, worked out in Node from the link (and the password), to check the server. */
function linkKeys(link: string, salt?: string, password?: string) {
  const sk = secretOf(link)
  const pw = salt && password ? pbkdf2Sync(Buffer.from(password.normalize('NFKC')), Buffer.from(salt, 'base64url'), 600_000, 32, 'sha256') : Buffer.alloc(0)
  const ikm = Buffer.concat([sk, pw])
  return {
    sk,
    pw,
    shareKey: Buffer.from(hkdfSync('sha512', ikm, Buffer.alloc(0), 'vault/v1/share', 32)),
    auth: Buffer.from(hkdfSync('sha512', ikm, Buffer.alloc(0), 'vault/v1/share-auth', 32)).toString('base64url'),
  }
}

/** A grant, asked like the visitor's page does (no cookie). */
async function grantFor(req: APIRequestContext, id: string, auth: string): Promise<{ grant: string; items: { file: string }[] }> {
  const r = await req.post(`/api/s/${id}/open`, { headers: { 'X-Vault': '1' }, data: { auth } })
  expect(r.status(), await r.text()).toBe(200)
  return (await r.json()) as { grant: string; items: { file: string }[] }
}

/** A fresh browser of the same kind, with no account. */
async function visitor(newPage: () => Promise<{ context: BrowserContext; page: Page }>) {
  return newPage()
}

/** The picture of a photo in the viewer has really been drawn. */
async function seesPicture(page: Page, name: string) {
  const img = page.getByRole('dialog').getByRole('img', { name })
  await expect(img).toBeVisible()
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
}

/** The master key and a file's own key, worked out in Node from the password, exactly as the browser does. */
async function fileKeyOf(page: Page, fileId: string, keyWrap: string): Promise<Buffer> {
  const me = await (await page.request.get('/api/me')).json()
  const base = pbkdf2Sync(Buffer.from(ADMIN.password.normalize('NFKC')), Buffer.from(me.kdf.salt, 'base64url'), me.kdf.iter, 32, 'sha256')
  const kek = Buffer.from(hkdfSync('sha512', base, Buffer.alloc(0), 'vault/v1/kek', 32))
  const open = (key: Buffer, sealed: Buffer, aad: string) => {
    const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12))
    d.setAAD(Buffer.from(aad))
    d.setAuthTag(sealed.subarray(sealed.length - 16))
    return Buffer.concat([d.update(sealed.subarray(12, sealed.length - 16)), d.final()])
  }
  const master = open(kek, Buffer.from(me.wrap_master, 'base64url'), 'vault/v1/master|' + me.user.username)
  const metaKey = Buffer.from(hkdfSync('sha512', master, Buffer.alloc(0), 'vault/v1/meta', 32))
  return open(metaKey, Buffer.from(keyWrap, 'base64url'), 'vault/v1/fkey|' + fileId)
}

function spellings(b: Buffer): string[] {
  return [b.toString('base64url'), b.toString('base64'), b.toString('hex')]
}

/** Every request a context makes (method, address, body, headers), to check what the server could have seen. */
function record(context: BrowserContext): string[] {
  const seen: string[] = []
  context.on('request', (r) => {
    // the address bar's own navigation to the link: a fragment is never sent (the server's log is checked apart)
    if (r.isNavigationRequest() && r.url().includes('#')) return
    // the file reader's own addresses (/stream/<token>/<name>) are answered by the service worker inside the browser
    // and never reach the server (PROTOCOL 7); the worker's requests to the server are recorded like any other
    if (new URL(r.url()).pathname.startsWith('/stream/')) return
    seen.push([r.method(), r.url(), r.postData() ?? '', JSON.stringify(r.headers())].join(' '))
  })
  return seen
}

let photoLink = ''
let folderLink = ''
let letterLink = ''

test('a member shares a photo; a browser with no account sees it and saves the same bytes', async ({ admin, phone, newPage }) => {
  await goHome(admin)
  await addFiles(admin, [PHOTO])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  photoLink = await shareFromMenu(admin, phone, PHOTO.name)
  // The tile shows it is shared (a neutral mark), and Share on it again shows that link instead of a blank form.
  await expect(fileItem(admin, PHOTO.name).getByRole('img', { name: 'Shared by link' })).toBeVisible()
  await itemAction(admin, phone, PHOTO.name, 'Share')
  const again = admin.getByRole('dialog', { name: 'Share' })
  await expect(again.getByLabel('Link')).toHaveValue(photoLink)
  await expect(again.getByRole('button', { name: 'Stop sharing' })).toBeVisible()
  await again.getByRole('button', { name: 'Close' }).click()

  const { page: v } = await visitor(newPage)
  await v.goto(photoLink)
  await seesPicture(v, PHOTO.name)
  // Read-only: Save, nothing of the owner's.
  const viewer = v.getByRole('dialog').first()
  for (const owner of ['Move to…', 'Delete', 'Details', 'Share']) await expect(viewer.getByRole('button', { name: owner, exact: true })).toHaveCount(0)
  const [d] = await Promise.all([v.waitForEvent('download'), viewer.getByRole('button', { name: 'Save', exact: true }).click()])
  expect(d.suggestedFilename()).toBe(PHOTO.name)
  expect(sha256(await downloadBytes(d))).toBe(sha256(PHOTO.buffer))
  // The link stays in the address (it is meant to be kept), and nowhere else the page could leak it.
  expect(v.url()).toBe(photoLink)
  const secret = new URL(photoLink).hash.slice(1)
  expect(await v.title()).not.toContain(secret)
  const kept = await v.evaluate(() => JSON.stringify([history.state, { ...localStorage }, { ...sessionStorage }, document.title]))
  expect(kept.includes(secret)).toBe(false)
  // Behind the viewer: the name, the size and the one Save, the Sealed badge, and the footer line.
  await viewer.getByRole('button', { name: 'Close' }).first().click()
  await expect(v.getByRole('dialog')).toHaveCount(0)
  await expect(v.getByRole('heading', { level: 1, name: PHOTO.name })).toBeVisible()
  await expect(v.getByRole('button', { name: 'Save' })).toBeVisible()
  await expect(v.getByText('Shared from Vault. Only people with this link can open it.')).toBeVisible()
  await expect(v.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  // The member sees it was opened, from where, in the file's downloads as "Through a shared link".
  const shares = await apiJson<ShareRow[]>(admin, '/api/shares')
  const mine = shares.find((s) => s.id === idOf(photoLink))!
  expect(mine.opens).toBeGreaterThanOrEqual(1)
  const file = (await apiIndex(admin)).files.find((f) => f.ext === 'png')!
  const hist = await apiJson<{ how: string; this_device: boolean }[]>(admin, `/api/files/${file.id}/downloads`)
  expect(hist.some((h) => h.how === 'link' && !h.this_device)).toBe(true)
})

test('a shared folder: enter a subfolder, open a file, and Save all as one zip', async ({ admin, phone, newPage }) => {
  await goHome(admin)
  await dropTree(admin, [
    {
      name: TRIP,
      children: [
        { name: DAY.name, bytes: DAY.buffer, type: 'text/plain' },
        { name: SUB, children: [{ name: NOTE.name, bytes: NOTE.buffer, type: 'text/plain' }, { name: SUNSET.name, bytes: SUNSET.buffer, type: 'image/png' }] },
      ],
    },
  ])
  await admin.getByRole('dialog', { name: `Add the folder ${TRIP}?` }).getByRole('button', { name: 'Add folder' }).click()
  await waitAdded(admin, /added/)
  await closeUploadPanel(admin)
  folderLink = await shareFromMenu(admin, phone, TRIP, { duration: '30 days' })
  const { page: v } = await visitor(newPage)
  await v.goto(folderLink)
  await expect(v.getByRole('heading', { level: 1, name: TRIP })).toBeVisible()
  await expect(v.getByText(/^3 files · /)).toBeVisible()
  await v.getByRole('button', { name: `Open folder ${SUB}` }).click()
  await v.getByRole('button', { name: `Open ${NOTE.name}` }).click()
  await expect(v.getByRole('dialog').getByText('the boat leaves at nine')).toBeVisible()
  await v.keyboard.press('Escape')
  await expect(v.getByRole('dialog')).toHaveCount(0)
  await v.getByRole('button', { name: `Back to ${TRIP}` }).click()
  await v.evaluate(() => {
    ;(window as any).showSaveFilePicker = undefined
  })
  const [z] = await Promise.all([v.waitForEvent('download'), v.getByRole('button', { name: 'Save all' }).click()])
  expect(z.suggestedFilename()).toBe(`${TRIP}.zip`)
  const entries = readZip(await downloadBytes(z))
  const by = Object.fromEntries(entries.map((e) => [e.name, e.data]))
  expect(Object.keys(by).sort()).toEqual([`${TRIP}/${DAY.name}`, `${TRIP}/${SUB}/${NOTE.name}`, `${TRIP}/${SUB}/${SUNSET.name}`].sort())
  expect(sha256(by[`${TRIP}/${SUB}/${NOTE.name}`]!)).toBe(sha256(NOTE.buffer))
  expect(sha256(by[`${TRIP}/${SUB}/${SUNSET.name}`]!)).toBe(sha256(SUNSET.buffer))
})

test('a file added to a shared folder shows for the visitor once the member\'s browser has caught up', async ({ admin, newPage }) => {
  const id = idOf(folderLink)
  await goHome(admin)
  await openFolder(admin, TRIP)
  const later = { ...text('later-QW9.txt'), buffer: Buffer.from('added after the link was made\n') }
  await addFiles(admin, [later])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  // The member's open page sends the new row by itself (no action), a few seconds after its list changed.
  await expect.poll(async () => (await apiJson<{ items: string[] }>(admin, `/api/shares/${id}`)).items.length, { timeout: 30_000 }).toBe(4)
  const { page: v } = await visitor(newPage)
  await v.goto(folderLink)
  await expect(v.getByRole('button', { name: `Open ${later.name}` })).toBeVisible()
})

test('moving a file out of the shared folder, or deleting it, ends its sharing at once', async ({ admin, newPage, playwright, server }) => {
  const id = idOf(folderLink)
  const keys = linkKeys(folderLink)
  const req = await playwright.request.newContext({ baseURL: server.url }) // no cookie: a visitor
  const { grant } = await grantFor(req, id, keys.auth)
  const idx = await apiIndex(admin)
  const note = idx.files.find((f) => f.size === NOTE.buffer.length + 28)!
  const day = idx.files.find((f) => f.size === DAY.buffer.length + 28)!
  expect((await req.get(`/api/s/${id}/files/${note.id}/chunks/0`, { headers: { 'X-Vault-Share': grant } })).status()).toBe(200)

  const { page: v } = await visitor(newPage)
  await v.goto(folderLink)
  await expect(v.getByRole('button', { name: `Open ${DAY.name}` })).toBeVisible()
  // Moved out (to the top level) by the member: refused at once, with the grant the visitor holds.
  const move = await admin.request.post('/api/move', { headers: { 'X-Vault': '1' }, data: { files: [note.id], folders: [], to: '' } })
  expect(move.status()).toBe(204)
  expect((await req.get(`/api/s/${id}/files/${note.id}/chunks/0`, { headers: { 'X-Vault-Share': grant } })).status()).toBe(404)
  // Deleted: refused at once too; the visitor's next try makes it leave the page.
  const del = await admin.request.post('/api/trash', { headers: { 'X-Vault': '1' }, data: { files: [day.id], folders: [] } })
  expect(del.status()).toBe(204)
  expect((await req.get(`/api/s/${id}/files/${day.id}/chunks/0`, { headers: { 'X-Vault-Share': grant } })).status()).toBe(404)
  await v.getByRole('button', { name: `Open ${DAY.name}` }).click()
  // The read fails, the page asks again, and the file leaves the list (the viewer moves on to the next file, as it does
  // for a member's file deleted elsewhere).
  await expect(v.getByRole('dialog').getByText(DAY.name)).toHaveCount(0)
  await expect(v.getByRole('dialog').getByText('added after the link was made')).toBeVisible()
  await v.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click()
  await expect(v.getByRole('dialog')).toHaveCount(0)
  await expect(v.getByRole('button', { name: `Open ${DAY.name}` })).toHaveCount(0)
  await expect(v.getByRole('button', { name: `Open folder ${SUB}` })).toBeVisible()
  await req.dispose()
})

test('a link with a password: a wrong one is refused with the tries left, the right one opens', async ({ admin, phone, newPage }) => {
  await goHome(admin)
  const doc = { ...text('letter-QW9.txt'), buffer: Buffer.from('dear grandma\n') }
  await addFiles(admin, [doc])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const link = await shareFromMenu(admin, phone, doc.name, { password: PASSWORD })
  letterLink = link
  const { page: v } = await visitor(newPage)
  await v.goto(link)
  await expect(v.getByRole('heading', { name: 'This link has a password' })).toBeVisible()
  await v.getByLabel('Password', { exact: true }).fill('not the password')
  await v.getByRole('button', { name: 'Open' }).click()
  await expect(v.getByText(/That password does not open this link\. 4 tries left/)).toBeVisible()
  await v.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await v.getByRole('button', { name: 'Open' }).click()
  await expect(v.getByRole('dialog').getByText('dear grandma')).toBeVisible()
})

test('a link that ran out, and a link that was stopped while open, say "This link no longer works"', async ({ admin, phone, newPage, server }) => {
  // Ran out: the end date is put in the past (the server is not given a test hook for it).
  await goHome(admin)
  const old = { ...text('old-QW9.txt'), buffer: Buffer.from('old news\n') }
  await addFiles(admin, [old])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const expiring = await shareFromMenu(admin, phone, old.name, { duration: '1 day' })
  const db = new DatabaseSync(`${server.dataDir}/vault.db`)
  try {
    db.prepare('UPDATE shares SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, idOf(expiring))
  } finally {
    db.close()
  }
  const { page: v } = await visitor(newPage)
  await v.goto(expiring)
  await expect(v.getByRole('heading', { name: 'This link no longer works' })).toBeVisible()
  await expect(v.getByText('Ask the person who sent it for a new one.')).toBeVisible()

  // Stopped from Shared links while a visitor has the folder open: their next read fails, and the page says so.
  const { page: w } = await visitor(newPage)
  await w.goto(folderLink)
  await expect(w.getByRole('button', { name: `Open folder ${SUB}` })).toBeVisible()
  if (phone) {
    await admin.goto('/more')
    await admin.getByRole('link', { name: /Shared links/ }).click()
  } else {
    await admin.goto('/settings')
    await admin.getByRole('link', { name: 'Open Shared links' }).click()
  }
  await expect(admin.getByRole('heading', { level: 1, name: 'Shared links' })).toBeVisible()
  const row = admin.getByRole('list', { name: 'Shared links' }).getByRole('listitem').filter({ hasText: TRIP })
  await expect(row).toContainText(/Folder · \d+ files/)
  await expect(row).toContainText(/days left/)
  await row.getByRole('button', { name: 'Stop' }).click()
  const ask = admin.getByRole('dialog', { name: 'Stop this link?' })
  await expect(ask).toContainText('What they already saved stays with them.')
  await ask.getByRole('button', { name: 'Stop the link' }).click()
  await expect(admin.getByRole('list', { name: 'Ended links' })).toContainText(TRIP)
  // The next read: the folder's pictures (or, if it has none drawn yet, the photo itself).
  await w.getByRole('button', { name: `Open folder ${SUB}` }).click()
  const ended = w.getByRole('heading', { name: 'This link no longer works' })
  if (!(await ended.isVisible().catch(() => false))) await w.getByRole('button', { name: `Open ${SUNSET.name}` }).click({ timeout: 5000 }).catch(() => undefined)
  await expect(ended).toBeVisible()
})

test('the link opened in a browser signed in as another member shows the plain visitor page', async ({ admin, browser, server }) => {
  const marie = member('marie')
  const { page: m } = await addMember(admin, browser, server, marie)
  await m.goto(photoLink)
  await seesPicture(m, PHOTO.name)
  await m.getByRole('dialog').first().getByRole('button', { name: 'Close' }).first().click()
  await expect(m.getByRole('dialog')).toHaveCount(0)
  await expect(m.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  await expect(m.getByText('Shared from Vault. Only people with this link can open it.')).toBeVisible()
  // ...and marie's own Vault is untouched in another tab.
  const own = await m.context().newPage()
  await own.goto('/')
  await expect(own.getByRole('navigation', { name: 'Main' }).first()).toBeVisible()
  await expect(own.getByTestId('files-page')).toBeVisible()
  await own.close()
})

test('the public routes refuse without a grant, with a forged one, and with a grant of another share', async ({ admin, playwright, server }) => {
  const req = await playwright.request.newContext({ baseURL: server.url })
  const a = idOf(photoLink)
  const photo = (await apiIndex(admin)).files.find((f) => f.ext === 'png' && f.size === PHOTO.buffer.length + 28)!
  const { grant } = await grantFor(req, a, linkKeys(photoLink).auth)
  const path = `/api/s/${a}/files/${photo.id}/chunks/0`
  expect((await req.get(path, { headers: { 'X-Vault-Share': grant } })).status()).toBe(200)
  for (const [what, g] of [
    ['none', ''],
    ['forged', Buffer.alloc(40, 7).toString('base64url')],
  ] as const) {
    const r = await req.get(path, g ? { headers: { 'X-Vault-Share': g } } : {})
    expect(r.status(), what).toBe(401)
    expect((await r.json()).error).toBe('bad_grant')
  }
  // A grant of another share (the letter's, with its password) does not open this one, and the other way round.
  const shares = await apiJson<ShareRow[]>(admin, '/api/shares')
  const letter = shares.find((s) => s.id === idOf(letterLink))!
  const letterGrant = (await grantFor(req, letter.id, linkKeys(letterLink, letter.salt, PASSWORD).auth)).grant
  const letterFile = (await apiJson<{ items: string[] }>(admin, `/api/shares/${letter.id}`)).items[0]!
  for (const [what, p, g, want] of [
    ["the letter's grant on the photo's link", path, letterGrant, 401],
    ["the photo's grant on the letter's link", `/api/s/${letter.id}/files/${letterFile}/chunks/0`, grant, 401],
    ["the photo through the letter's link, with the letter's grant", `/api/s/${letter.id}/files/${photo.id}/chunks/0`, letterGrant, 404],
  ] as const) {
    const r = await req.get(p, { headers: { 'X-Vault-Share': g } })
    expect(r.status(), what).toBe(want)
  }
  expect((await req.get(`/api/s/${letter.id}/files/${letterFile}/chunks/0`, { headers: { 'X-Vault-Share': letterGrant } })).status()).toBe(200)
  // A wrong proof is refused (and counted), never a grant.
  const wrong = await req.post(`/api/s/${a}/open`, { headers: { 'X-Vault': '1' }, data: { auth: Buffer.alloc(32).toString('base64url') } })
  expect(wrong.status()).toBe(401)
  const folderShare = shares.find((s) => s.id === idOf(folderLink))!
  expect(folderShare.stopped_at).toBeTruthy()
  // Unknown, stopped and run-out links all get the same answer.
  const bodies = new Set<string>()
  for (const id of [folderShare.id, 'AAAAAAAAAAAAAAAAAAAAAA']) {
    const res = await req.get(`/api/s/${id}`)
    expect(res.status()).toBe(404)
    bodies.add(await res.text())
  }
  expect(bodies.size).toBe(1)
  // No cookie is ever set on these routes.
  const info = await req.get(`/api/s/${a}`)
  expect(info.headers()['set-cookie']).toBeUndefined()
  await req.dispose()
})

test('the server never receives or keeps the link\'s secret, the password, the link\'s key, a file key or a name', async ({ admin, phone, newPage, server }) => {
  const memberSeen = record(admin.context())
  await goHome(admin)
  const secretDoc = { ...text('zephyr-QW9-private.txt'), buffer: Buffer.from('ZEPHYR-CONTENT-QW9 nobody may read this\n') }
  await addFiles(admin, [secretDoc])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const link = await shareFromMenu(admin, phone, secretDoc.name, { password: PASSWORD })
  const id = idOf(link)
  const { page: v, context } = await visitor(newPage)
  const visitorSeen = record(context)
  await v.goto(link)
  await v.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await v.getByRole('button', { name: 'Open' }).click()
  await expect(v.getByRole('dialog').getByText('nobody may read this')).toBeVisible()

  const share = (await apiJson<ShareRow[]>(admin, '/api/shares')).find((s) => s.id === id)!
  const keys = linkKeys(link, share.salt, PASSWORD)
  const file = (await apiIndex(admin)).files.find((f) => f.size === secretDoc.buffer.length + 28)!
  const fileKey = await fileKeyOf(admin, file.id, file.key_wrap)
  const secrets = [
    ...spellings(keys.sk),
    ...spellings(keys.pw),
    ...spellings(keys.shareKey),
    ...spellings(fileKey),
    PASSWORD,
    encodeURIComponent(PASSWORD),
    secretDoc.name,
    'zephyr',
    'ZEPHYR-CONTENT',
  ]
  const requests = [...memberSeen, ...visitorSeen].join('\n')
  expect(requests.length).toBeGreaterThan(1000)
  for (const s of secrets) expect(requests.includes(s), `a request carried "${s.slice(0, 12)}…"`).toBe(false)
  // ...but the proof did go, which shows the search looks at bodies
  expect(requests.includes(keys.auth)).toBe(true)
  const disk = Buffer.concat([...walk(server.dataDir), ...walk(server.filesDir)].map((p) => readFileSync(p))).toString('latin1')
  for (const s of secrets) expect(disk.includes(s), `the server's disk holds "${s.slice(0, 12)}…"`).toBe(false)
  const log = server.log()
  for (const s of [...secrets, id, keys.auth]) expect(log.includes(s), `the log holds "${s.slice(0, 12)}…"`).toBe(false)
  expect(log).toContain('/api/s/…')
  expect(log).toContain('/s/…')
})
