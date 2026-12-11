import { readFileSync } from 'node:fs'
import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, allAdded, closeViewerAndSheets, fileButton, login, picker, showDetails, smallerRadio } from '../support/media'
import * as more from '../fixtures/more'

// "Make photos and videos smaller": the real dialog, the real browser encoder, the real server.
const test = withServer()
const admin = member('louis')

const needFfmpeg = !more.hasFfmpeg
const big = () => more.ffJpeg('big.jpg', 4000, 3000, { noise: 20, q: 3, seed: 5, taken: '2026:07:14 18:42:00', gps: { lat: 48.85, lon: 2.35 } })
const tiny = () => more.ffJpeg('tiny.jpg', 200, 150, { q: 5, seed: 7 })

const dialog = (page: import('@playwright/test').Page) => page.getByRole('dialog', { name: 'Make smaller' })

/**
 * "Made smaller" is no longer a badge on the tile (photo tiles carry no text): it is a fact in the file's Details, so each
 * check opens the photo and reads its Details (the panel keeps the way it was left, so it is opened only if it is closed).
 */
async function madeSmaller(page: import('@playwright/test').Page, name: string): Promise<boolean> {
  await page.getByRole('button', { name: `Open ${name}`, exact: true }).click()
  await showDetails(page)
  const info = page.getByTestId('gallery-info')
  await expect(info).toContainText('Size') // the facts are there (a phone shows them in a sheet)
  const yes = (await info.innerText()).includes('Made smaller')
  await closeViewerAndSheets(page)
  return yes
}

test('the dialog shows before/after sizes and a comparison; the High result is smaller, added with its badge and its date', async ({ page, server }) => {
  test.skip(needFfmpeg, 'ffmpeg is needed for the photo fixtures')
  test.setTimeout(180_000)
  await setUpAdmin(page, server, admin)
  const original = big()
  await picker(page).setInputFiles([original, tiny()].map((f) => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer })))
  const d = dialog(page)
  await expect(d).toBeVisible()
  await expect(d).toContainText('2 photos')
  // the list shows before → after for each photo, and keeps the tiny one as it is
  const rows = d.getByRole('list', { name: 'Photos' })
  await expect(rows.getByRole('listitem').filter({ hasText: 'big.jpg' })).toContainText('→')
  await expect(rows.getByRole('listitem').filter({ hasText: 'tiny.jpg' })).toContainText('No real gain, keeping the original')
  // a comparison slider with both labels
  // (the pixel size of the result, 3840 × 2880, is checked in Details once it is added)
  await expect(d.getByText(/Original · [\d.]+ MB/)).toBeVisible()
  await expect(d.getByText(/High · [\d.]+ (MB|KB)/)).toBeVisible()
  // Medium and Small change the totals
  const levels = d.getByRole('radiogroup', { name: 'Photo size' })
  await expect(levels.getByRole('radio', { name: /High/ })).toBeChecked()
  const saving = d.getByText(/Saves about|Nothing saved with the originals/)
  const high = await saving.innerText()
  await levels.getByText('Small', { exact: true }).click()
  await expect.poll(async () => saving.innerText()).not.toBe(high)
  await levels.getByRole('radio', { name: /^High/ }).click()
  // the explanations sit behind the (i) button, not in the view
  await expect(d).not.toContainText('Location and camera details are removed')
  await d.getByRole('button', { name: 'About smaller photos' }).click()
  await expect(page.getByText('Smaller photos keep their date. Location and camera details are removed.')).toBeVisible()
  await d.getByRole('button', { name: 'About smaller photos' }).click()
  await d.getByRole('button', { name: 'Make smaller' }).click()
  await expect(allAdded(page, 2)).toBeVisible({ timeout: 120_000 })
  await page.getByRole('complementary', { name: 'Adding files' }).getByRole('button', { name: 'Close', exact: true }).click()

  // in the library: the smaller one has the badge, the tiny one does not
  expect(await madeSmaller(page, 'big.jpg')).toBe(true)
  expect(await madeSmaller(page, 'tiny.jpg')).toBe(false)

  // open it: date taken kept, smaller than the original
  await page.getByRole('button', { name: 'Open big.jpg' }).click()
  // the download is a JPEG without location or camera details (no EXIF block at all)
  const dl = page.waitForEvent('download')
  await page.getByRole('dialog').first().getByRole('button', { name: 'Download', exact: true }).click()
  const file = readFileSync((await (await dl).path())!)
  expect(file.subarray(0, 2).toString('hex')).toBe('ffd8')
  expect(file.includes(Buffer.from('Exif\0\0', 'latin1'))).toBe(false)
  await showDetails(page)
  const info = page.getByTestId('gallery-info')
  await expect(info).toContainText('14 July 2026')
  await expect(info).toContainText('Made smaller')
  await expect(info).toContainText(/3840 × 2880/)
  const sizeText = await info.innerText()
  const m = /Size:?([\d.]+)(KB|MB)/.exec(sizeText.replace(/\s+/g, ''))
  expect(m, sizeText).toBeTruthy()
  const bytes = Number(m![1]) * (m![2] === 'MB' ? 1e6 : 1000)
  expect(bytes).toBeLessThan(original.buffer.length * 0.8)

  await page.keyboard.press('Escape')
})

test('adding the ORIGINAL afterwards is refused as already there, made smaller', async ({ page }) => {
  test.skip(needFfmpeg, 'needs the first test')
  await login(page, admin)
  const original = big()
  await picker(page).setInputFiles([{ name: 'big-again.jpg', mimeType: original.mimeType, buffer: original.buffer }])
  const d = dialog(page)
  await expect(d).toBeVisible()
  await d.getByRole('button', { name: 'Keep originals' }).click()
  const panel = page.getByRole('complementary', { name: 'Adding files' })
  await expect(panel.getByText(/Already in .*made smaller/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: 'Open big-again.jpg' })).toHaveCount(0)
})

test('Keep originals adds the original bytes without the badge', async ({ page }) => {
  test.skip(needFfmpeg, 'needs the first test')
  await login(page, admin)
  const other = more.ffJpeg('other.jpg', 1600, 1200, { noise: 20, q: 3, seed: 9 })
  await picker(page).setInputFiles([{ name: other.name, mimeType: other.mimeType, buffer: other.buffer }])
  await dialog(page).getByRole('button', { name: 'Keep originals' }).click()
  await expect(allAdded(page, 1)).toBeVisible({ timeout: 60_000 })
  await page.getByRole('complementary', { name: 'Adding files' }).getByRole('button', { name: 'Close', exact: true }).click()
  expect(await madeSmaller(page, 'other.jpg')).toBe(false)
  await page.getByRole('button', { name: 'Open other.jpg' }).click()
  await showDetails(page)
  await expect(page.getByTestId('gallery-info')).not.toContainText('Made smaller') // the original: no such fact
  await expect(page.getByTestId('gallery-info')).toContainText('1600 × 1200')
})

test('Remember my choice changes the setting, and then the dialog no longer asks', async ({ page }) => {
  test.skip(needFfmpeg, 'needs the first test')
  await login(page, admin)
  const p = more.ffJpeg('remember.jpg', 2400, 1800, { noise: 20, q: 3, seed: 21 })
  await picker(page).setInputFiles([{ name: p.name, mimeType: p.mimeType, buffer: p.buffer }])
  const d = dialog(page)
  await expect(d).toBeVisible()
  await d.getByRole('checkbox', { name: 'Remember my choice' }).click()
  await d.getByRole('button', { name: 'Make smaller' }).click()
  await expect(allAdded(page, 1)).toBeVisible({ timeout: 120_000 })
  await page.getByRole('complementary', { name: 'Adding files' }).getByRole('button', { name: 'Close', exact: true }).click()
  expect(await madeSmaller(page, 'remember.jpg')).toBe(true)
  await page.goto('/settings')
  await expect(await smallerRadio(page, 'smaller')).toBeChecked()

  // the next photo is made smaller without any question
  await page.goto('/')
  const next = more.ffJpeg('silent.jpg', 2400, 1800, { noise: 20, q: 3, seed: 22 })
  await picker(page).setInputFiles([{ name: next.name, mimeType: next.mimeType, buffer: next.buffer }])
  await expect(allAdded(page, 1)).toBeVisible({ timeout: 120_000 })
  await expect(dialog(page)).toHaveCount(0)
  await page.getByRole('complementary', { name: 'Adding files' }).getByRole('button', { name: 'Close', exact: true }).click()
  expect(await madeSmaller(page, 'silent.jpg')).toBe(true)
})

test('"Always keep originals" skips the dialog and adds the original', async ({ page }) => {
  test.skip(needFfmpeg, 'needs the first test')
  await login(page, admin)
  await page.goto('/settings')
  await (await smallerRadio(page, 'keep')).click()
  await page.goto('/')
  const p = more.ffJpeg('plain.jpg', 1200, 900, { noise: 20, q: 3, seed: 31 })
  await picker(page).setInputFiles([{ name: p.name, mimeType: p.mimeType, buffer: p.buffer }])
  await expect(allAdded(page, 1)).toBeVisible({ timeout: 60_000 })
  await expect(dialog(page)).toHaveCount(0)
  await page.getByRole('complementary', { name: 'Adding files' }).getByRole('button', { name: 'Close', exact: true }).click()
  expect(await madeSmaller(page, 'plain.jpg')).toBe(false)
})

test('videos: the dialog shows either the comparison and levels or the plain message that this browser cannot make them smaller', async ({ page }) => {
  test.skip(needFfmpeg, 'ffmpeg is needed for the video fixture')
  test.setTimeout(180_000)
  await login(page, admin)
  const v = more.mp4Large('boat.mp4', 4)
  await picker(page).setInputFiles([{ name: v.name, mimeType: v.mimeType, buffer: v.buffer }])
  const d = dialog(page)
  await expect(d).toBeVisible()
  // this build of the browser decides: levels with a sample comparison, or the plain message
  const levels = d.getByRole('radiogroup', { name: 'Video size' })
  const cannot = d.getByText(/This browser can.t make videos smaller/)
  await expect(levels.or(cannot)).toBeVisible({ timeout: 90_000 })
  if (await levels.isVisible()) {
    await expect(levels.getByText('1080p')).toBeVisible()
    await expect(levels.getByText('720p')).toBeVisible()
  }
  await d.getByRole('button', { name: 'Keep originals' }).click()
  await expect(allAdded(page, 1)).toBeVisible({ timeout: 60_000 })
  await expect(fileButton(page, 'boat.mp4')).toBeVisible()
  void addFiles
})

test('the comparison fills the window, opens at real pixels, zooms, and the buttons never scroll away', async ({ page, isMobile }) => {
  test.skip(needFfmpeg, 'needs the first test')
  test.setTimeout(180_000)
  await login(page, admin)
  const f = big()
  await picker(page).setInputFiles([{ name: 'fill.jpg', mimeType: f.mimeType, buffer: f.buffer }])
  const d = dialog(page)
  await expect(d).toBeVisible()
  const vp = page.viewportSize()!
  const box = (await d.boundingBox())!
  // a large window over the page on a laptop (the 960 px wide dialog of the board), the whole width on a phone
  expect(box.width).toBeGreaterThan(Math.min(vp.width, 960) * 0.95)
  expect(box.height).toBeGreaterThan(Math.min(vp.height, 640) * 0.9)
  // the comparison itself is large: more than half of the window's height
  const frame = d.getByTestId('compare-frame')
  await expect(frame).toBeVisible({ timeout: 60_000 })
  // (on a phone the comparison is the strip at the top of the sheet, as on the board)
  expect((await frame.boundingBox())!.height).toBeGreaterThan(vp.width < 700 ? 150 : vp.height * 0.4)
  // the choices and both buttons are on screen without scrolling the page or the dialog
  for (const name of ['Keep originals', 'Make smaller']) {
    const b = (await d.getByRole('button', { name }).boundingBox())!
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(b.y + b.height).toBeLessThanOrEqual(vp.height + 1)
  }
  await expect(d.getByRole('radiogroup', { name: 'Photo size' })).toBeInViewport()
  // opens at real pixels (100 %); Fit and the plus/minus buttons change it
  const zoom = d.getByRole('button', { name: '100 %', exact: true })
  await expect(zoom).toHaveAttribute('aria-pressed', 'true')
  await d.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect(d.getByRole('button', { name: 'Fit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  // a computer has the plus and minus buttons; a phone has only Fit and 100 % (and pinches)
  if (isMobile) await d.getByRole('button', { name: '100 %', exact: true }).click()
  else await d.getByRole('button', { name: 'Zoom in' }).click()
  await expect(d.getByRole('button', { name: 'Fit', exact: true })).toHaveAttribute('aria-pressed', 'false')
  // the dividing line moves with the arrow keys while its handle has focus
  const handle = d.getByRole('slider')
  await handle.focus()
  const before = await handle.getAttribute('aria-valuenow')
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => handle.getAttribute('aria-valuenow')).not.toBe(before)
  await d.getByRole('button', { name: 'Keep originals' }).click()
})
