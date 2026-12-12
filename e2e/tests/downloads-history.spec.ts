import { csv, randomFile, text } from '../fixtures/make'
import { readZip } from '../support/zip'
import { signIn } from '../support/app'
import {
  ADMIN,
  addFiles,
  addMember,
  apiIndex,
  apiJson,
  closeUploadPanel,
  createFolderUI,
  downloadBytes,
  endSelection,
  dropTree,
  expect,
  fileItem,
  goHome,
  itemAction,
  member,
  openFolder,
  sha256,
  waitAdded,
  waitForFiles,
  withVault,
} from '../support/vault'

// Downloads through the service worker, the per-file history (last 10, owner only) and what the disk cache does.
const test = withVault()
const MiB = 1024 * 1024
const unique = (name: string) => ({ ...text(name), buffer: Buffer.from(`${name} ${Math.random()} ${Date.now()}`) })

interface Entry {
  at: number
  device: string
  ip: string
  how: 'single' | 'folder' | 'page'
  sent: number
  size: number
  complete: boolean
  this_device: boolean
}
const history = (page: import('@playwright/test').Page, id: string) => apiJson<Entry[]>(page, `/api/files/${id}/downloads`)

async function idOf(page: import('@playwright/test').Page, ext: string, nth = 0) {
  const files = (await apiIndex(page)).files.filter((f) => f.ext === ext && !f.deleted_at)
  return files[nth]!.id
}

async function openDetails(page: import('@playwright/test').Page, phone: boolean, name: string) {
  await itemAction(page, phone, name, 'Details')
  // a region in the right column on a computer, a bottom sheet on a phone
  const dialog = phone ? page.getByRole('dialog', { name: 'Details' }) : page.getByRole('region', { name: 'Details' })
  await expect(dialog.getByRole('heading', { name: 'Last downloads' })).toBeVisible()
  return dialog
}

test('a single download gives the same bytes and is listed in Details as Complete, this device', async ({ admin, phone }) => {
  await goHome(admin)
  const a = unique('itinerary.txt')
  await addFiles(admin, [a])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const dialog0 = await openDetails(admin, phone, 'itinerary.txt')
  await expect(dialog0).toContainText('Never downloaded')
  await dialog0.getByRole('button', { name: 'Close' }).click()

  const [download] = await Promise.all([admin.waitForEvent('download'), itemAction(admin, phone, 'itinerary.txt', 'Download')])
  expect(download.suggestedFilename()).toBe('itinerary.txt')
  expect(sha256(await downloadBytes(download))).toBe(sha256(a.buffer))

  const dialog = await openDetails(admin, phone, 'itinerary.txt')
  const rows = dialog.locator('ul li')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Complete')
  await expect(rows.first()).toContainText('Single file')
  await expect(rows.first()).toContainText('This device')
  await expect(rows.first()).toContainText(/(Chrome|Firefox|Safari) on \w+/)
  await expect(rows.first()).toContainText('127.0.0.1')
  await expect(dialog.getByRole('button', { name: 'About the download list' })).toBeVisible()
  const [e] = await history(admin, await idOf(admin, 'txt'))
  expect(e).toMatchObject({ how: 'single', complete: true, this_device: true, sent: a.buffer.length + 28, size: a.buffer.length + 28 })
})

test('only the owner can read the history: another member gets 404', async ({ admin, browser, server }) => {
  const id = await idOf(admin, 'txt')
  const { context, page } = await addMember(admin, browser, server, member('eve'))
  const res = await page.request.get(`/api/files/${id}/downloads`)
  expect(res.status()).toBe(404)
  // the admin is not special: names and downloads of members are theirs alone
  const asAdmin = await admin.request.get(`/api/files/${id}/downloads`)
  expect(asAdmin.status()).toBe(200)
  await context.close()
})

test('a second device sees the first one\'s download as another device', async ({ admin, newPage, phone }) => {
  const { page: other, context } = await newPage()
  await other.goto('/')
  await signIn(other, ADMIN)
  await waitForFiles(other)
  const dialog = await openDetails(other, phone, 'itinerary.txt')
  const row = dialog.locator('ul li').first()
  await expect(row).toContainText('Complete')
  await expect(row).not.toContainText('This device')
  await context.close()
})

test('a download that stops early is listed as Partial, with how much left the server', async ({ admin, phone }) => {
  await goHome(admin)
  const big = randomFile(40 * MiB, 'partial.bin', 'e2e-partial') // ten pieces
  await addFiles(admin, [big])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const id = await idOf(admin, 'bin')
  // what a browser does when the person cancels: asks for some pieces with the download intent and stops
  for (let i = 0; i < 3; i++) {
    const r = await admin.request.get(`/api/files/${id}/chunks/${i}`, { headers: { 'X-Vault-Intent': 'download', 'X-Vault-Via': 'single' } })
    expect(r.status()).toBe(200)
    expect(r.headers()['cache-control']).toBe('no-store')
  }
  const [e] = await history(admin, id)
  expect(e).toMatchObject({ how: 'single', complete: false })
  expect(e!.sent).toBe(3 * (4 * MiB + 28))
  const dialog = await openDetails(admin, phone, 'partial.bin')
  await expect(dialog.locator('ul li').first()).toContainText('Partial, 30 %')
  await dialog.getByRole('button', { name: 'Close' }).click()
  // the rest of the pieces turn it into a complete download
  for (let i = 3; i < 10; i++) await admin.request.get(`/api/files/${id}/chunks/${i}`, { headers: { 'X-Vault-Intent': 'download' } })
  const after = await history(admin, id)
  expect(after.length).toBe(1)
  expect(after[0]!.complete).toBe(true)
})

test('a folder arrives as one .zip with every file in it, and each file notes "In a folder download"', async ({ admin, phone }) => {
  await goHome(admin)
  await createFolderUI(admin, 'Trip')
  await openFolder(admin, 'Trip')
  const a = unique('day1.txt')
  const b = { ...text('day2.csv'), name: 'day2.csv', buffer: csv(30).buffer }
  await addFiles(admin, [a, b])
  await waitAdded(admin, /^All 2 files added/)
  await closeUploadPanel(admin)
  await createFolderUI(admin, 'Photos')
  await openFolder(admin, 'Photos')
  const c = randomFile(5 * MiB, 'big.bin', 'e2e-zip-big') // two pieces
  await addFiles(admin, [c])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  await goHome(admin)
  // no file-save dialog in a test browser: use the in-memory path every browser without that dialog uses
  await admin.evaluate(() => {
    ;(window as any).showSaveFilePicker = undefined
  })
  const [download] = await Promise.all([admin.waitForEvent('download'), itemAction(admin, phone, 'Trip', 'Download')])
  expect(download.suggestedFilename()).toBe('Trip.zip')
  const entries = readZip(await downloadBytes(download))
  const names = entries.map((e) => e.name).sort()
  expect(names).toEqual(['Trip/Photos/big.bin', 'Trip/day1.txt', 'Trip/day2.csv'])
  const by = Object.fromEntries(entries.map((e) => [e.name, e.data]))
  expect(sha256(by['Trip/day1.txt']!)).toBe(sha256(a.buffer))
  expect(sha256(by['Trip/day2.csv']!)).toBe(sha256(b.buffer))
  expect(sha256(by['Trip/Photos/big.bin']!)).toBe(sha256(c.buffer))
  // the downloads panel says it is ready and that nothing is kept on the server
  const downloads = admin.getByRole('complementary', { name: 'Downloads', exact: true })
  await expect(downloads).toContainText('Trip.zip is ready')
  await downloads.getByRole('button', { name: 'Close' }).click() // on a phone it sits over the header
  // each file in the folder has the entry
  const idx = await apiIndex(admin)
  for (const ext of ['txt', 'csv', 'bin']) {
    const files = idx.files.filter((f) => f.ext === ext)
    const f = files[files.length - 1]!
    const h = await history(admin, f.id)
    expect(h.some((e) => e.how === 'folder' && e.complete)).toBe(true)
  }
  await openFolder(admin, 'Trip')
  const dialog = await openDetails(admin, phone, 'day1.txt')
  await expect(dialog).toContainText('In a folder download')
  await dialog.getByRole('button', { name: 'Close' }).click()
})

test('opening a big file in the page logs "Whole file read in the page"; a small one logs nothing', async ({ admin, phone }) => {
  await goHome(admin)
  const bigCsv = csv(320_000, 'ledger.csv') // about 9 MB: three pieces
  expect(bigCsv.buffer.length).toBeGreaterThan(8 * MiB)
  await addFiles(admin, [bigCsv, unique('tiny.txt')])
  await waitAdded(admin, /^All 2 files added/)
  await closeUploadPanel(admin)
  const csvId = (await apiIndex(admin)).files.find((f) => f.ext === 'csv' && f.chunks === 3)!.id
  await fileItem(admin, 'ledger.csv').getByRole('button', { name: 'Open ledger.csv' }).click()
  await expect.poll(async () => (await history(admin, csvId)).length, { timeout: 30_000 }).toBe(1)
  const [e] = await history(admin, csvId)
  expect(e).toMatchObject({ how: 'page' })
  await admin.keyboard.press('Escape')
  const dialog = await openDetails(admin, phone, 'ledger.csv')
  await expect(dialog.locator('ul li').first()).toContainText('Whole file read in the page')
  await dialog.getByRole('button', { name: 'Close' }).click()
  // a one-piece file opened in the page is never a "download"
  await endSelection(admin) // a phone keeps the item it just acted on selected
  await fileItem(admin, 'tiny.txt').getByRole('button', { name: 'Open tiny.txt' }).click()
  await expect(admin.getByRole('dialog').first()).toBeVisible()
  await admin.waitForTimeout(500)
  await admin.keyboard.press('Escape')
  const small = (await apiIndex(admin)).files.filter((f) => f.chunks === 1 && f.ext === 'txt')
  for (const f of small) {
    const h = await history(admin, f.id)
    expect(h.filter((x) => x.how === 'page').length).toBe(0)
  }
})

test('opening fills the disk cache and a second open is served from it; a download never fills or refreshes it', async ({ admin }) => {
  const cache = () => apiJson<{ used: number; pieces: number; hits: number; misses: number }>(admin, '/api/admin/cache')
  await goHome(admin)
  const doc = { ...csv(320_000, 'again.csv'), buffer: Buffer.concat([csv(320_000, 'x').buffer, Buffer.from('extra\n')]) }
  await addFiles(admin, [doc])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const id = (await apiIndex(admin)).files.find((f) => f.ext === 'csv' && f.size === doc.buffer.length + 3 * 28)!.id
  const c0 = await cache()
  await admin.request.get(`/api/files/${id}/chunks/0`)
  await admin.request.get(`/api/files/${id}/chunks/1`)
  const c1 = await cache()
  expect(c1.pieces).toBe(c0.pieces + 2) // two pieces now sit in the cache
  expect(c1.misses).toBe(c0.misses + 2)
  await admin.request.get(`/api/files/${id}/chunks/0`)
  const c2 = await cache()
  expect(c2.hits).toBe(c1.hits + 1) // the second read came from the disk cache
  expect(c2.pieces).toBe(c1.pieces)
  // a download of the third piece reads from the box and adds nothing
  await admin.request.get(`/api/files/${id}/chunks/2`, { headers: { 'X-Vault-Intent': 'download' } })
  const c3 = await cache()
  expect(c3.pieces).toBe(c2.pieces)
  // and a download of a piece that is cached neither counts as a hit nor refreshes it
  await admin.request.get(`/api/files/${id}/chunks/0`, { headers: { 'X-Vault-Intent': 'download' } })
  const c4 = await cache()
  expect(c4.pieces).toBe(c3.pieces)
  expect(c4.hits).toBe(c3.hits)
})

test('only the last 10 downloads of a file are kept', async ({ admin, phone }) => {
  await goHome(admin)
  await addFiles(admin, [unique('often.txt')])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  for (let i = 0; i < 12; i++) {
    const [d] = await Promise.all([admin.waitForEvent('download'), itemAction(admin, phone, 'often.txt', 'Download')])
    await downloadBytes(d)
  }
  const files = (await apiIndex(admin)).files
  const id = files[files.length - 1]!.id
  await expect.poll(async () => (await history(admin, id)).length).toBe(10)
  const h = await history(admin, id)
  expect(h[0]!.at).toBeGreaterThanOrEqual(h[9]!.at) // newest first
  const dialog = await openDetails(admin, phone, 'often.txt')
  await expect(dialog.locator('ul li')).toHaveCount(10)
})

test('the newest downloads of all files are listed on the folder screen (a page in More on a phone), with the other device marked', async ({ admin, newPage, phone }) => {
  await goHome(admin)
  const a = unique('recent-a.txt')
  await addFiles(admin, [a])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const open = async (page: import('@playwright/test').Page) => {
    if (phone) {
      await page.goto('/more')
      await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: /^Downloads/ }).click()
      await expect(page.getByRole('heading', { name: 'Downloads', level: 1 })).toBeVisible()
    } else {
      await expect(page.getByRole('region', { name: 'Recent downloads' }).getByRole('heading', { name: 'Downloads' })).toBeVisible()
    }
    return page.getByRole('list', { name: 'Recent downloads' })
  }
  const [d] = await Promise.all([admin.waitForEvent('download'), itemAction(admin, phone, 'recent-a.txt', 'Download')])
  await downloadBytes(d)
  if (phone) await goHome(admin)
  // the list refreshes when the download ends: this device, no mark
  const list = await open(admin)
  const mine = list.getByRole('button', { name: /^recent-a\.txt, .*, this device$/ })
  await expect(mine).toHaveCount(1)

  // a second device: the same download is listed there with the gold mark ("from another device")
  const { page: other, context } = await newPage()
  await other.goto('/')
  await signIn(other, ADMIN)
  await waitForFiles(other)
  const theirs = (await open(other)).getByRole('button', { name: /^recent-a\.txt, .*, from another device$/ })
  await expect(theirs).toHaveCount(1)
  // a row opens the file's Details
  await theirs.click()
  const details = phone ? other.getByRole('dialog', { name: 'Details' }) : other.getByRole('region', { name: 'Details' })
  await expect(details.getByRole('heading', { name: 'Last downloads' })).toBeVisible()
  await context.close()
})

test('a download shows in the file\'s Details as a card, with the address it came from', async ({ admin, phone }) => {
  await goHome(admin)
  await addFiles(admin, [unique('card.txt')])
  await waitAdded(admin, /^All 1 file added/)
  await closeUploadPanel(admin)
  const [d] = await Promise.all([admin.waitForEvent('download'), itemAction(admin, phone, 'card.txt', 'Download')])
  await downloadBytes(d)
  const dialog = await openDetails(admin, phone, 'card.txt')
  const cards = dialog.getByRole('list', { name: 'Last downloads' }).getByRole('listitem')
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('This device')
  await expect(cards.first()).toContainText('Complete')
  await expect(cards.first()).toContainText('127.0.0.1')
  // one card takes the whole width: nothing is cut and nothing overlaps
  const box = await cards.first().boundingBox()
  const list = await dialog.getByRole('list', { name: 'Last downloads' }).boundingBox()
  expect(box!.width).toBeGreaterThan(list!.width - 12)
})
