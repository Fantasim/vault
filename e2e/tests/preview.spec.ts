import { chmodSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, member, setUpAdmin, withServer } from '../support/app'
import { itemAction } from '../support/vault'
import { addFiles, api, closeViewer, fileButton, login, openFile, setSmallerPref, showDetails, trackChunkReads, viewer } from '../support/media'
import type { Page } from '@playwright/test'
import * as fx from '../fixtures/make'
import * as more from '../fixtures/more'

// Every kind of file is added through the real UI, locked in the browser, stored on the real server and opened again.
const test = withServer()
const admin = member('louis')

const needFfmpeg = !more.hasFfmpeg

async function pwned(page: Page): Promise<unknown> {
  return page.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned)
}

test('add one file of every kind', async ({ page, server }) => {
  test.setTimeout(240_000)
  await setSmallerPref(page, 'keep') // this test is about opening files, not about making them smaller
  await setUpAdmin(page, server, admin)
  const files: (fx.Fixture | string)[] = [
    fx.text('notes.txt'),
    fx.code('main.go'),
    fx.json('route.json'),
    more.csvBig(100_000, 'orders.csv'),
    more.hostileMarkdown('trip.md'),
    more.pdfPages(3, 'report.pdf'),
    more.svgWithScript('logo.svg'),
    more.htmlFile('page.html'),
    fx.unknown('tax.docx'),
    more.heic('IMG_0001.heic'),
  ]
  if (!needFfmpeg) {
    files.push(
      more.ffJpeg('IMG_1.jpg', 800, 600, { noise: 10, seed: 1, taken: '2026:07:14 18:42:00' }),
      more.ffJpeg('IMG_2.jpg', 800, 600, { noise: 10, seed: 2, taken: '2026:07:15 10:00:00' }),
      more.ffJpeg('IMG_3.jpg', 800, 600, { noise: 10, seed: 3, taken: '2026:07:16 12:30:00' }),
      more.webm('trip.webm', 36),
      more.mp3Tagged('song.mp3', 'Clair de lune', 'Claude Debussy', 'Suite bergamasque'),
    )
  }
  const locked = more.pdfWithPassword('open-sesame-7', 'locked.pdf')
  if (locked) files.push(locked)
  const z = more.zipDeflated('export.zip')
  if (z) files.push(z)
  const zs = more.zipDeflated('secret.zip', 'zip-secret-1')
  if (zs) files.push(zs)
  await addFiles(page, files, { timeout: 200_000 })
  for (const name of ['notes.txt', 'orders.csv', 'report.pdf']) await expect(fileButton(page, name)).toBeVisible()
})

test('a text file opens with its real content, a counter and Escape closes it', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'notes.txt')
  await expect(viewer(page)).toBeVisible()
  await expect(page.getByText('plain notes')).toBeVisible()
  await expect(viewer(page).getByText(/\d+ of \d+/).first()).toBeVisible() // the counter, also said once more for screen readers
  await closeViewer(page)
})

test('code shows line numbers and colours, wrap can be switched, and the file is read-only', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'main.go')
  const code = page.getByTestId('code-view')
  await expect(code).toBeVisible()
  await expect(code.locator('.cm-lineNumbers')).toBeVisible()
  await expect(code.getByText('package main')).toBeVisible()
  await expect(code.locator('.cm-line span').first()).toBeAttached() // syntax tokens are wrapped in spans
  await expect(code.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true')
  await code.locator('.cm-content').click()
  await page.keyboard.type('zzz')
  await expect(code.getByText('zzz')).toHaveCount(0) // typing changes nothing: it is a viewer
  const wrap = page.getByRole('button', { name: 'Wrap long lines' })
  await expect(wrap).toHaveAttribute('aria-pressed', 'false')
  await wrap.click()
  await expect(wrap).toHaveAttribute('aria-pressed', 'true')
})

test('JSON opens as text with fold marks and can be shown as a tree', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'route.json')
  // it opens as text with fold marks; "Show as tree" switches to the tree and back
  await expect(page.getByTestId('code-view')).toBeVisible()
  await expect(page.getByTestId('code-view').getByText('"km": 464')).toBeVisible()
  const asTree = page.getByRole('button', { name: 'Show as tree' })
  await expect(asTree).toHaveAttribute('aria-pressed', 'false')
  await asTree.click()
  await expect(asTree).toHaveAttribute('aria-pressed', 'true')
  const tree = page.getByTestId('json-tree')
  await expect(tree).toBeVisible()
  await expect(tree.getByText('km')).toBeVisible()
  await expect(tree.getByText('Nice')).toHaveCount(0) // folded until opened
  await tree.getByText('stops').click()
  await expect(tree.getByText('Nice')).toBeVisible()
  await asTree.click()
  await expect(page.getByTestId('code-view')).toBeVisible()
})

test('a CSV of 100 000 rows is a virtual table: few rows exist, the last one is reachable', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'orders.csv')
  await expect(page.getByTestId('csv-count')).toContainText(/100.?000 rows/)
  const table = page.getByRole('region', { name: 'Table' })
  await expect(table.getByRole('cell', { name: 'cust-1', exact: true })).toBeVisible()
  expect(await table.getByRole('row').count()).toBeLessThan(200)
  await table.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(table.getByRole('cell', { name: 'cust-100000', exact: true })).toBeVisible()
})

test('markdown never runs scripts, drops javascript: links and remote pictures, and has a source view', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'trip.md')
  const md = page.getByTestId('markdown')
  await expect(md.getByRole('heading', { name: 'Trip notes' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Pictures from the internet are not loaded' })).toBeVisible()
  expect(await pwned(page)).toBeUndefined()
  await expect(md.locator('script, img, iframe, [onerror]')).toHaveCount(0)
  await expect(md.locator('a[href^="javascript:" i]')).toHaveCount(0)
  await page.getByRole('radio', { name: 'Source' }).click()
  await expect(page.getByTestId('code-view').getByText('<script>window.__pwned=1</script>')).toBeVisible()
  expect(await pwned(page)).toBeUndefined()
})

test('HTML is shown as code and never runs', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'page.html')
  await expect(page.getByTestId('code-view').getByText('<h1>Hello</h1>')).toBeVisible()
  await expect(page.locator('h1', { hasText: 'Hello' })).toHaveCount(0)
  expect(await pwned(page)).toBeUndefined()
})

test('an SVG is only ever a picture: its script never runs', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'logo.svg')
  await expect(page.getByRole('dialog').locator('img').first()).toBeVisible()
  await expect.poll(() => page.getByRole('dialog').locator('img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  expect(await pwned(page)).toBeUndefined()
})

test('a Word document says Vault cannot show it and offers Download', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'tax.docx')
  await expect(page.getByRole('heading', { name: "Vault can't show this kind of file yet" })).toBeVisible()
  const download = page.waitForEvent('download')
  await viewer(page).getByRole('button', { name: /^Download/ }).last().click()
  expect((await download).suggestedFilename()).toBe('tax.docx')
})

test('a PDF shows its pages, one after the other', async ({ page }) => {
  await login(page, admin)
  await openFile(page, 'report.pdf')
  await expect(page.getByTestId('pdf-page-count')).toContainText('3')
  await expect(page.getByText('Page 1 of 3').first()).toBeVisible({ timeout: 30_000 })
  const pane = page.getByLabel('report.pdf, 3 pages')
  await pane.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(page.getByText('Page 3 of 3').first()).toBeVisible()
})

test('a PDF with its own password asks for it, refuses a wrong one and opens with the right one', async ({ page }) => {
  test.skip(!more.hasGs, 'Ghostscript is needed to make the encrypted PDF')
  await login(page, admin)
  await openFile(page, 'locked.pdf')
  await expect(page.getByRole('heading', { name: 'This PDF has its own password' })).toBeVisible()
  const field = page.getByLabel('Password for this PDF')
  await field.fill('wrong-password-1')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await field.fill('open-sesame-7')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByText('Page 1 of 1').first()).toBeVisible({ timeout: 30_000 })
})

test('a ZIP lists its folders without downloading everything, opens an entry and downloads one', async ({ page }) => {
  test.skip(!more.hasZip, 'the zip command is needed')
  await login(page, admin)
  await openFile(page, 'export.zip')
  const list = page.getByTestId('zip-list')
  await expect(list.getByRole('button', { name: 'readme.txt', exact: true })).toBeVisible()
  await list.getByRole('button', { name: 'Open folder 2019' }).click()
  // a tap or click on a file selects it, and its Open and Download icons appear on its row
  await list.getByRole('button', { name: 'notes.md', exact: true }).click()
  await list.getByRole('button', { name: 'Open notes.md', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Inside' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to the archive' }).click()
  const dl = page.waitForEvent('download')
  await list.getByRole('button', { name: 'notes.md', exact: true }).click()
  await list.getByRole('button', { name: 'Download notes.md', exact: true }).click()
  expect((await dl).suggestedFilename()).toBe('notes.md')
})

test('a ZIP entry with its own password is download-only', async ({ page }) => {
  test.skip(!more.hasZip, 'the zip command is needed')
  await login(page, admin)
  await openFile(page, 'secret.zip')
  const list = page.getByTestId('zip-list')
  await list.getByRole('button', { name: 'readme.txt', exact: true }).click()
  await list.getByRole('button', { name: 'Open readme.txt', exact: true }).click()
  // no preview: the screen says it has its own password and offers only the download
  await expect(page.getByText('This item has its own password')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download this file' }).first()).toBeVisible()
  await expect(page.getByTestId('code-view')).toHaveCount(0)
})

test('a photo opens as the real file in the gallery: arrows, counter, filmstrip, Escape', async ({ page }) => {
  test.skip(needFfmpeg, 'ffmpeg is needed for the photo fixtures')
  await login(page, admin)
  await openFile(page, 'IMG_1.jpg')
  const gallery = page.getByRole('dialog').first()
  await expect(gallery).toBeVisible()
  // the original, not the 320 px thumbnail
  await expect.poll(() => gallery.locator('img').evaluateAll((imgs) => Math.max(...imgs.map((i) => (i as HTMLImageElement).naturalWidth)))).toBeGreaterThanOrEqual(800)
  await expect(page.getByTestId('gallery-header')).toContainText('IMG_1.jpg')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('gallery-header')).toContainText('IMG_2.jpg')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('gallery-header')).toContainText('IMG_3.jpg')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('gallery-header')).toContainText('IMG_2.jpg')
  await showDetails(page)
  await expect(page.getByTestId('gallery-info')).toContainText(/15 July 2026/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a HEIC photo is converted for display and still downloads as the original', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari shows HEIC natively; the conversion path is for Chrome and Firefox')
  await login(page, admin)
  await openFile(page, 'IMG_0001.heic')
  const gallery = page.getByRole('dialog').first()
  await expect(page.getByText('Converted to show')).toBeVisible({ timeout: 60_000 }) // its badge (the title says: Shown as a converted picture. Download gives the original.)
  const dl = page.waitForEvent('download')
  await gallery.getByRole('button', { name: 'Download', exact: true }).click()
  const d = await dl
  expect(d.suggestedFilename()).toBe('IMG_0001.heic')
  const bytes = readFileSync((await d.path())!)
  expect(bytes.subarray(4, 12).toString('latin1')).toBe('ftypheic')
})

test('music shows its tags', async ({ page }) => {
  test.skip(needFfmpeg, 'the tagged MP3 fixture needs the video fixtures run first')
  await login(page, admin)
  await openFile(page, 'song.mp3')
  await expect(page.getByTestId('audio-title')).toHaveText('Clair de lune')
  await expect(page.getByText('Claude Debussy').first()).toBeVisible()
})

test('a video starts without downloading the whole file, and seeking works', async ({ page, browserName }) => {
  test.skip(needFfmpeg, 'ffmpeg is needed for the video fixture')
  const tracker = trackChunkReads(page)
  await login(page, admin)
  tracker.clear()
  await openFile(page, 'trip.webm')
  const video = page.locator('video').first()
  await expect(video).toBeAttached()
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 60_000 }).toBeGreaterThanOrEqual(1)
  // Playwright reports the service worker's chunk requests only in Chromium
  const reportsWorker = browserName === 'chromium'
  if (reportsWorker) {
    const total = 4 // 36 s at about 3 Mbit/s is 4 pieces of 4 MB
    expect(new Set(tracker.reads.map((r) => r.i)).size).toBeLessThan(total) // not the whole file just to start
  }
  await video.evaluate((v: HTMLVideoElement, t) => {
    v.currentTime = t
  }, 30)
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.seeking === false && Math.abs(v.currentTime - 30) < 1.5), { timeout: 60_000 }).toBe(true)
  if (reportsWorker) {
    expect(Math.max(...tracker.reads.map((r) => r.i))).toBeGreaterThanOrEqual(2) // a piece near the end was requested for the seek (or was already read)
    expect(tracker.reads.every((r) => r.intent === undefined)).toBe(true) // watching is not a download
  }
  // a jump with the keyboard is said to screen readers ("Seeked to…"), never written next to the picture
  await page.keyboard.press('ArrowLeft')
  const said = page.locator('.media-status-announcer, [aria-live]').filter({ hasText: /Seeked|seconds/ })
  for (const box of await said.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height })))) {
    expect(box.w).toBeLessThanOrEqual(1)
    expect(box.h).toBeLessThanOrEqual(1)
  }
})

test('a text file over 50 MB says too large and never reads a chunk', async ({ page, server }) => {
  test.setTimeout(240_000)
  void server
  await login(page, admin)
  await addFiles(page, [more.bigTextPath(51, 'server-2026.log')], { timeout: 200_000 })
  const tracker = trackChunkReads(page)
  tracker.clear()
  await openFile(page, 'server-2026.log')
  await expect(page.getByRole('heading', { name: 'Too large to show here' })).toBeVisible()
  await expect(page.getByText(/Download it to open it\./)).toBeVisible()
  expect(tracker.reads).toHaveLength(0)
  await expect(viewer(page).getByRole('button', { name: /^Download/ }).first()).toBeVisible()
})

test('a damaged piece is reported as a damaged file, not shown as garbage', async ({ page, server }) => {
  await login(page, admin)
  const before = new Set(listObjects(server.filesDir))
  await addFiles(page, [{ name: 'fragile.txt', mimeType: 'text/plain', buffer: Buffer.from('this will be damaged\n'.repeat(50)) }])
  const added = listObjects(server.filesDir).filter((p) => !before.has(p))
  expect(added).toHaveLength(1)
  const raw = readFileSync(added[0]!)
  const at = Math.floor(raw.length / 2)
  raw[at] = raw[at]! ^ 0xff
  writeFileSync(added[0]!, raw)
  await openFile(page, 'fragile.txt')
  await expect(page.getByText(/This file failed its check/)).toBeVisible()
  await expect(page.getByText('this will be damaged')).toHaveCount(0)
})

test('storage that cannot be reached gives a plain message and Try again works once it is back', async ({ page, server }) => {
  await login(page, admin)
  await addFiles(page, [{ name: 'later.txt', mimeType: 'text/plain', buffer: Buffer.from('still here after the outage\n') }])
  chmodSync(server.filesDir, 0o000)
  try {
    await openFile(page, 'later.txt')
    await expect(page.getByText(/Couldn.t reach where your files are kept/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  } finally {
    chmodSync(server.filesDir, 0o755)
  }
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('still here after the outage')).toBeVisible()
})

test('opening fills the server cache and a download neither fills nor counts', async ({ page, browser, server, isMobile }) => {
  await login(page, admin)
  const stats = async (p: Page) => (await api<{ used: number; pieces: number; hits: number; misses: number }>(p, 'GET', '/api/admin/cache')).body
  const s0 = await stats(page)

  // open a file nobody opened yet: its chunk is read from storage and kept
  await addFiles(page, [{ name: 'cache-me.txt', mimeType: 'text/plain', buffer: Buffer.from('keep this chunk close\n'.repeat(100)) }])
  await openFile(page, 'cache-me.txt')
  await expect(page.getByText('keep this chunk close').first()).toBeVisible()
  const s1 = await stats(page)
  expect(s1.pieces).toBe(s0.pieces + 1)
  await closeViewer(page)

  // a new browser context has no decrypted chunk of its own: the second open is served from the server cache
  const ctx = await browser.newContext({ baseURL: server.url })
  const other = await ctx.newPage()
  await login(other, admin)
  await openFile(other, 'cache-me.txt')
  await expect(other.getByText('keep this chunk close').first()).toBeVisible()
  const s2 = await stats(other)
  expect(s2.hits).toBeGreaterThan(s1.hits)
  expect(s2.pieces).toBe(s1.pieces)
  await closeViewer(other)

  // a download of a file that is not in the cache leaves the cache alone (nothing added, nothing counted)
  await addFiles(other, [{ name: 'download-only.txt', mimeType: 'text/plain', buffer: Buffer.from('never opened, only downloaded\n'.repeat(100)) }])
  await ctx.close()
  const ctx2 = await browser.newContext({ baseURL: server.url, acceptDownloads: true })
  const third = await ctx2.newPage()
  await login(third, admin)
  const before = await stats(third)
  const [got] = await Promise.all([third.waitForEvent('download'), itemAction(third, isMobile, 'download-only.txt', 'Download')])
  expect(got.suggestedFilename()).toBe('download-only.txt')
  expect(readFileSync((await got.path())!).toString()).toContain('never opened, only downloaded')
  const after = await stats(third)
  expect(after.pieces).toBe(before.pieces)
  expect(after.hits).toBe(before.hits)
  expect(after.misses).toBe(before.misses)
  await ctx2.close()
})

function listObjects(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e)
      if (statSync(p).isDirectory()) walk(p)
      else out.push(p)
    }
  }
  walk(dir)
  return out.filter((p) => !p.includes('/backups/'))
}
