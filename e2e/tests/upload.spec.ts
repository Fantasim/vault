import { readFileSync, statSync } from 'node:fs'
import { duplicatePair, png, randomFile, text } from '../fixtures/make'
import { joinWithInvite, signIn } from '../support/app'
import {
  ADMIN,
  addFiles,
  addMember,
  apiIndex,
  apiJson,
  closeUploadPanel,
  createFolderUI,
  downloadBytes,
  dropTree,
  expect,
  fileItem,
  folderItem,
  goHome,
  inviteBytes,
  itemAction,
  member,
  openFolder,
  sha256,
  uploadHead,
  waitAdded,
  waitForFiles,
  walk,
  readAll,
  withVault,
} from '../support/vault'

// Adding files against the real server: the panel's words, resuming, duplicates, space limits, folders.
const test = withVault()
const MiB = 1024 * 1024
const CHUNK_URL = /\/api\/uploads\/[^/]+\/chunks\/\d+$/

/** A small text file whose bytes are unique, so it is never a duplicate of another test's file. */
const unique = (name: string, marker = 'content') => ({ ...text(name), buffer: Buffer.from(`${marker} ${name} ${Math.random()} ${Date.now()}`) })

const panel = (page: import('@playwright/test').Page) => page.getByRole('complementary', { name: 'Adding files' })
const row = (page: import('@playwright/test').Page, name: string) => panel(page).locator('li', { hasText: name })

test('a small file is locked and sent: the server stores it as ciphertext, 28 bytes bigger', async ({ admin, server }) => {
  const marker = 'PLAINTEXT-MARKER-4f9a1c'
  const secret = { ...text('secret notes.txt'), buffer: Buffer.from(`${marker} the quick brown fox`) }
  await goHome(admin)
  await addFiles(admin, [secret])
  await waitAdded(admin, /^All 1 file added/)
  await expect(row(admin, 'secret notes.txt')).toContainText('Done')
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'secret notes.txt')).toBeVisible()
  const objects = walk(server.filesDir)
  expect(objects.length).toBeGreaterThan(0)
  expect(readAll(objects).includes(Buffer.from(marker))).toBe(false)
  const idx = await apiIndex(admin)
  const f = idx.files[0]!
  expect(f.size).toBe(secret.buffer.length + 28)
  expect(f.chunks).toBe(1)
  expect(objects.some((p) => statSync(p).size === secret.buffer.length + 28)).toBe(true)
})

test('a 12 MiB file (three pieces) goes up and comes back identical', async ({ admin, server, phone }) => {
  const big = randomFile(12 * MiB, 'twelve.bin', 'e2e-twelve')
  const pieces = () => walk(server.filesDir).filter((p) => p.includes('/v1/')).length // file pieces (backups live elsewhere)
  const before = pieces()
  await addFiles(admin, [big])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  expect(pieces()).toBe(before + 3)
  const f = (await apiIndex(admin)).files.find((x) => x.chunks === 3)!
  expect(f.size).toBe(12 * MiB + 3 * 28)
  // download it back through the real Download menu (the service worker unlocks it piece by piece)
  const [download] = await Promise.all([admin.waitForEvent('download'), itemAction(admin, phone, 'twelve.bin', 'Download')])
  expect(download.suggestedFilename()).toBe('twelve.bin')
  const got = await downloadBytes(download)
  expect(got.length).toBe(big.buffer.length)
  expect(sha256(got)).toBe(sha256(big.buffer))
})

test('a picture gets a thumbnail that shows in the grid and is kept on the server', async ({ admin, server }) => {
  await addFiles(admin, [png(96, 64, [30, 140, 220], 'sky.png')])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const card = fileItem(admin, 'sky.png')
  await expect(card.locator('img')).toBeVisible()
  await expect(card.locator('img')).toHaveAttribute('src', /^blob:/)
  const f = (await apiIndex(admin)).files.find((x) => x.ext === 'png' && x.thumb)
  expect(f).toBeTruthy()
  const thumbs = walk(`${server.dataDir}/thumbs`)
  expect(thumbs.length).toBeGreaterThan(0)
  // what the server holds is not an image: a PNG starts with the bytes 89 50 4E 47
  const head = readFileSync(thumbs[0]!).subarray(0, 4)
  expect(head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false)
  const res = await admin.request.get(`/api/files/${f!.id}/thumb`)
  expect(res.status()).toBe(200)
  expect(res.headers()['cache-control']).toContain('immutable')
})

test('the same content under another name is refused as Already in <folder>', async ({ admin }) => {
  const [a, b] = duplicatePair()
  await goHome(admin)
  await createFolderUI(admin, 'Pictures')
  await openFolder(admin, 'Pictures')
  await addFiles(admin, [a])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await goHome(admin)
  await addFiles(admin, [b])
  await waitAdded(admin, /already there/)
  await expect(uploadHead(admin)).toHaveText('0 added · 1 already there')
  await expect(row(admin, b.name)).toContainText('Already in Pictures')
  await expect(row(admin, b.name)).toHaveAttribute('data-state', 'duplicate')
  await closeUploadPanel(admin)
  await expect(fileItem(admin, b.name)).toHaveCount(0)
})

test('the same file whose original is in Recently deleted: Restore it instead', async ({ admin, phone }) => {
  const [a] = duplicatePair()
  await openFolder(admin, 'Pictures')
  await itemAction(admin, phone, 'original.png', 'Delete')
  await admin.getByRole('dialog', { name: 'Delete 1 file?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(fileItem(admin, 'original.png')).toHaveCount(0)
  await goHome(admin)
  await addFiles(admin, [{ ...a, name: 'again.png' }])
  await waitAdded(admin, /already there/)
  await expect(row(admin, 'again.png')).toContainText('In Recently deleted · Restore it instead')
  await row(admin, 'again.png').getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(row(admin, 'again.png')).toContainText('Restored from Recently deleted.')
  await closeUploadPanel(admin)
  await openFolder(admin, 'Pictures')
  await expect(fileItem(admin, 'original.png')).toBeVisible()
  await goHome(admin)
})

test('the same name in the folder: Keep both numbers the new one, Cancel leaves it out', async ({ admin }) => {
  await goHome(admin)
  await addFiles(admin, [unique('report.txt', 'first')])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await addFiles(admin, [unique('report.txt', 'second')])
  const dialog = admin.getByRole('dialog', { name: 'Same name' })
  await expect(dialog).toContainText('There is already a report.txt here.')
  await expect(dialog).toContainText('report (2).txt')
  await dialog.getByRole('button', { name: 'Keep both' }).click()
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'report (2).txt')).toBeVisible()
  await expect(fileItem(admin, 'report.txt')).toBeVisible()
  // Cancel: the third copy is left out and nothing is added
  await addFiles(admin, [unique('report.txt', 'third')])
  await admin.getByRole('dialog', { name: 'Same name' }).getByRole('button', { name: 'Cancel' }).click()
  await waitAdded(admin, /left out/)
  await expect(row(admin, 'report.txt')).toContainText('Left out: there was already a file with this name.')
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'report (3).txt')).toHaveCount(0)
})

test('a dropped folder keeps its structure; the server only sees ids', async ({ admin, phone }) => {
  test.skip(phone, 'whole folders are added from a computer: the phone sheet says so')
  await goHome(admin)
  await dropTree(admin, [
    {
      name: 'Italy 2025',
      children: [
        { name: 'readme.txt', bytes: Buffer.from('italy readme ' + Math.random()) },
        { name: 'Rome', children: [{ name: 'forum.txt', bytes: Buffer.from('forum ' + Math.random()) }, { name: 'colosseum.txt', bytes: Buffer.from('colosseum ' + Math.random()) }] },
        { name: 'Naples', children: [{ name: 'pompeii.txt', bytes: Buffer.from('pompeii ' + Math.random()) }] },
      ],
    },
  ])
  const ask = admin.getByRole('dialog', { name: 'Add the folder Italy 2025?' })
  await expect(ask).toContainText(/2 folders, 4 files, .* will be added inside My files/)
  await ask.getByRole('button', { name: 'Add folder' }).click()
  await waitAdded(admin, /^All 4 files added/)
  await closeUploadPanel(admin)
  await openFolder(admin, 'Italy 2025')
  await expect(folderItem(admin, 'Rome')).toBeVisible()
  await expect(folderItem(admin, 'Naples')).toBeVisible()
  await expect(fileItem(admin, 'readme.txt')).toBeVisible()
  await openFolder(admin, 'Rome')
  await expect(fileItem(admin, 'forum.txt')).toBeVisible()
  await expect(fileItem(admin, 'colosseum.txt')).toBeVisible()
  const dump = JSON.stringify(await apiIndex(admin))
  expect(dump).not.toContain('Italy')
  expect(dump).not.toContain('Rome')
  await goHome(admin)
  // Cancel on the question adds nothing
  await dropTree(admin, [{ name: 'Nope', children: [{ name: 'a.txt', bytes: Buffer.from('nope ' + Math.random()) }] }])
  await admin.getByRole('dialog', { name: 'Add the folder Nope?' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(folderItem(admin, 'Nope')).toHaveCount(0)
})

test('a file over 20 GB is refused before it is read, with Skip; the server refuses it too', async ({ admin, phone }) => {
  test.skip(phone, 'dropping is a computer action; the engine rule is the same and is covered on the computer project')
  await goHome(admin)
  await dropTree(admin, [{ name: 'Holiday raw.mov', bytes: Buffer.from('tiny'), type: 'video/quicktime', fakeSize: 24e9 }])
  // videos are offered "make smaller" first; keeping the original leads to the size gate
  await admin.getByRole('dialog', { name: 'Make smaller' }).getByRole('button', { name: 'Keep originals' }).click()
  await waitAdded(admin, /1 too big/)
  await expect(row(admin, 'Holiday raw.mov')).toContainText('Holiday raw.mov is 24 GB: the limit is 20 GB.')
  await expect(row(admin, 'Holiday raw.mov')).toHaveAttribute('data-state', 'too-big')
  await expect(row(admin, 'Holiday raw.mov').getByRole('button', { name: 'Make it smaller' })).toBeVisible()
  await row(admin, 'Holiday raw.mov').getByRole('button', { name: 'Skip' }).click()
  await expect(row(admin, 'Holiday raw.mov')).toContainText('Left out.')
  await closeUploadPanel(admin)
  // the API says the same, before any data is sent
  const chunks = Math.ceil((21 * 1024 ** 3) / (4 * MiB))
  const res = await admin.request.post('/api/uploads', {
    headers: { 'X-Vault': '1' },
    data: { id: 'AAAAAAAAAAAAAAAAAAAAAA', folder: '', size: 21 * 1024 ** 3, chunks, fp: 'f'.repeat(86), key_wrap: 'k'.repeat(80), meta: 'm'.repeat(100), ext: 'mov', kind: 'video' },
  })
  expect(res.status()).toBe(413)
  expect((await res.json()).error).toBe('too_big')
})

test('the connection drops mid-way: Paused: no connection, then it carries on by itself', async ({ admin, phone }) => {
  await goHome(admin)
  const big = randomFile(12 * MiB, 'flaky.bin', 'e2e-flaky')
  let blocked = true
  await admin.route(CHUNK_URL, (r) => (blocked && r.request().method() === 'PUT' ? r.abort('connectionfailed') : r.continue()))
  await addFiles(admin, [big])
  await expect(row(admin, 'flaky.bin')).toContainText('Paused: no connection', { timeout: 30_000 })
  await expect(row(admin, 'flaky.bin')).toHaveAttribute('data-state', 'paused')
  blocked = false
  await waitAdded(admin, /^All 1 file added/)
  await admin.unroute(CHUNK_URL)
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'flaky.bin')).toBeVisible()
  // and the bytes are right
  const [d] = await Promise.all([admin.waitForEvent('download'), itemAction(admin, phone, 'flaky.bin', 'Download')])
  expect(sha256(await downloadBytes(d))).toBe(sha256(big.buffer))
})

test('going offline while sending shows Paused and resumes when back online', async ({ admin }) => {
  await goHome(admin)
  const big = randomFile(24 * MiB, 'offline.bin', 'e2e-offline')
  // hold every piece after the second until we say so, so the upload is certainly still busy when the network goes
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let seen = 0
  await admin.route(CHUNK_URL, async (r) => {
    if (r.request().method() === 'PUT' && ++seen > 2) await gate
    await r.continue().catch(() => undefined)
  })
  await addFiles(admin, [big])
  await expect(row(admin, 'offline.bin')).toContainText(/Locking and sending/, { timeout: 30_000 })
  await expect.poll(() => seen, { timeout: 30_000 }).toBeGreaterThan(2)
  await admin.context().setOffline(true)
  release()
  await expect(row(admin, 'offline.bin')).toContainText('Paused: no connection', { timeout: 30_000 })
  await admin.context().setOffline(false)
  await waitAdded(admin, /^All 1 file added/)
  await admin.unroute(CHUNK_URL)
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'offline.bin')).toBeVisible()
})

test('closing the tab mid-way, then adding the same file again, sends only the missing pieces', async ({ admin }) => {
  await goHome(admin)
  const big = randomFile(40 * MiB, 'ten-pieces.bin', 'e2e-ten') // ten 4 MiB pieces
  let allowed = 4
  await admin.route(CHUNK_URL, (r) => {
    if (r.request().method() !== 'PUT') return r.continue()
    if (allowed-- > 0) return r.continue()
    return r.abort('connectionfailed')
  })
  await addFiles(admin, [big])
  await expect(row(admin, 'ten-pieces.bin')).toContainText('Paused: no connection', { timeout: 60_000 })
  // the server holds four pieces of an unfinished upload
  const unfinished = await apiJson<{ chunks: number; have: number[] }[]>(admin, '/api/uploads')
  expect(unfinished.length).toBe(1)
  expect(unfinished[0]!.chunks).toBe(10)
  expect(unfinished[0]!.have.length).toBe(4)
  await admin.unroute(CHUNK_URL)

  // the tab goes away and comes back: nothing in the page remembers the upload
  await admin.reload()
  await waitForFiles(admin)
  await expect(admin.getByText('1 file was only partly sent. Add it again to continue, or clear them.')).toBeVisible()
  const puts: number[] = []
  admin.on('request', (req) => {
    const m = /\/api\/uploads\/[^/]+\/chunks\/(\d+)$/.exec(req.url())
    if (m && req.method() === 'PUT') puts.push(Number(m[1]))
  })
  await addFiles(admin, [big])
  await expect(row(admin, 'ten-pieces.bin')).toContainText(/Continuing · 40 % already sent|Locking and sending|Done/, { timeout: 60_000 })
  await waitAdded(admin, /^All 1 file added/)
  expect(puts.sort((a, b) => a - b)).toEqual([4, 5, 6, 7, 8, 9])
  await closeUploadPanel(admin)
  expect((await apiJson<unknown[]>(admin, '/api/uploads')).length).toBe(0)
  await expect(fileItem(admin, 'ten-pieces.bin')).toBeVisible()
})

test('leaving the page while files are being added asks first, but a download does not', async ({ admin, newPage, server, phone, browserName }) => {
  await goHome(admin)
  await addFiles(admin, [unique('leave-me.txt')])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const { page, context } = await newPage()
  await page.goto('/')
  await signIn(page, ADMIN)
  await waitForFiles(page)
  // Hold every piece so the upload stays busy. The held requests are kept and let through at the end: a request that
  // is simply never answered stays pending in Firefox after unroute, until the app's 4-minute piece timeout.
  const held: import('@playwright/test').Route[] = []
  await page.route(CHUNK_URL, (r) => void held.push(r))
  await addFiles(page, [randomFile(12 * MiB, 'busy.bin', 'e2e-busy')])
  await expect(row(page, 'busy.bin')).toContainText(/Locking and sending/, { timeout: 30_000 })
  // starting a download is not leaving: no question while the adding goes on
  let questions = 0
  const count = (d: import('@playwright/test').Dialog) => {
    questions++
    void d.dismiss()
  }
  page.on('dialog', count)
  // a phone's adding panel covers the list: fold it away to reach the file
  if (phone) await page.getByRole('complementary', { name: 'Adding files' }).getByRole('button', { name: 'Hide the list' }).click()
  const [dl] = await Promise.all([page.waitForEvent('download'), itemAction(page, phone, 'leave-me.txt', 'Download')])
  expect((await downloadBytes(dl)).length).toBeGreaterThan(0)
  expect(questions).toBe(0)
  page.off('dialog', count)
  // the download holds the question off for a few seconds; after that, leaving asks again
  await expect
    .poll(() => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented }), { timeout: 15_000 })
    .toBe(true)
  const asked = new Promise<string>((resolve) =>
    page.once('dialog', async (d) => {
      resolve(d.type())
      await d.dismiss() // stay
    }),
  )
  await page.close({ runBeforeUnload: true })
  expect(await asked).toBe('beforeunload')
  expect(page.isClosed()).toBe(false)
  await page.unroute(CHUNK_URL)
  // Then the held pieces go through and the adding ends. Firefox under Playwright never completes an upload request
  // that was held by a route, even once let through, so this last step is checked in Chromium only.
  if (browserName !== 'firefox') {
    for (const r of held.splice(0)) await r.continue().catch(() => undefined)
    await waitAdded(page, /^All 1 file added/)
  }
  await context.close()
  void server
})

test('the adding panel fits the screen, also on a phone', async ({ admin }) => {
  await goHome(admin)
  await addFiles(admin, [unique('fits.txt')])
  await waitAdded(admin, /^All 1 file added/)
  const box = await panel(admin).boundingBox()
  const vp = admin.viewportSize()!
  expect(box).toBeTruthy()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width)
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height)
  await closeUploadPanel(admin)
})

test('over the space a member has: Not enough space, Add what fits, and the meter stays honest', async ({ admin, browser, server }) => {
  const code = await inviteBytes(admin, 100 * MiB, 'small space')
  const ann = member('ann')
  const { context, page } = await joinWithInvite(browser, server, code, ann)
  await waitForFiles(page)
  const a = randomFile(60 * MiB, 'first.bin', 'e2e-ann-1')
  const b = randomFile(60 * MiB, 'second.bin', 'e2e-ann-2')
  await addFiles(page, [a])
  await waitAdded(page, /^All 1 file added/)
  await closeUploadPanel(page)
  await addFiles(page, [b])
  const dialog = page.getByRole('dialog', { name: 'Not enough space' })
  await expect(dialog).toContainText(/These files need 6\d(\.\d)? MB and you have \d+(\.\d)? MB left\. Ask Louis for more, or add fewer files\./)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await waitAdded(page, /left out/)
  await expect(row(page, 'second.bin')).toContainText('Left out: not enough space.')
  await closeUploadPanel(page)
  // nothing of it was sent
  const me = await apiJson<{ used: number; quota: number }>(page, '/api/me')
  expect(me.used).toBe(60 * MiB + 15 * 28)
  expect(me.quota).toBe(100 * MiB)
  // the server enforces it even if the page is bypassed
  const res = await page.request.post('/api/uploads', {
    headers: { 'X-Vault': '1' },
    data: { id: 'BBBBBBBBBBBBBBBBBBBBBB', folder: '', size: 60 * MiB, chunks: 15, fp: 'n'.repeat(86), key_wrap: 'k'.repeat(80), meta: 'm'.repeat(100), ext: 'bin', kind: 'other' },
  })
  expect(res.status()).toBe(507)
  expect((await res.json()).error).toBe('quota_full')
  await context.close()
})

test('a paused member picks a file anyway: the page says the account is paused and sends nothing', async ({ admin, browser, server }) => {
  const kim = member('kim')
  const { context, page } = await addMember(admin, browser, server, kim)
  const users = await apiJson<{ id: number; username: string }[]>(admin, '/api/admin/users')
  const id = users.find((u) => u.username === 'kim')!.id
  expect((await admin.request.post(`/api/admin/users/${id}/disabled`, { headers: { 'X-Vault': '1' }, data: { disabled: true } })).status()).toBe(204)
  await page.reload()
  await waitForFiles(page)
  await expect(page.getByRole('button', { name: 'Add files' }).first()).toBeDisabled()
  await addFiles(page, [unique('nope.txt')])
  await expect(panel(page)).toContainText("Your account is paused: you can't add files right now.")
  expect((await apiJson<unknown[]>(page, '/api/uploads')).length).toBe(0)
  expect((await apiIndex(page)).files.length).toBe(0)
  await context.close()
})

test('the panel on the phone: summary line, Show in folder, Close', async ({ admin }) => {
  await goHome(admin)
  await addFiles(admin, [unique('p1.txt'), unique('p2.txt')])
  await waitAdded(admin, /^All 2 files added/)
  await expect(panel(admin).getByRole('link', { name: 'Show in folder' })).toBeVisible()
  await closeUploadPanel(admin)
  await expect(fileItem(admin, 'p1.txt')).toBeVisible()
})
