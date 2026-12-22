import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, api, closeViewerAndSheets, login, openFile, setSmallerPref } from '../support/media'
import * as more from '../fixtures/more'

const test = withServer()
const admin = member('louis')
const shots = process.env.E2E_SHOTS // a folder: pictures of the screens, to look at

const cover = () =>
  more.cachedPath('cover-1200.jpg', (out) => {
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=1200x1200:rate=1:duration=1', '-frames:v', '1', out], { stdio: 'ignore' })
  })

/** Four minutes at 320 kbit/s with a cover: 9.6 MB, three pieces. */
const song = (n: number) =>
  more.cachedPath(`rich-${n}.mp3`, (out) => {
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', `sine=frequency=${200 + n * 20}:duration=240`, '-i', cover(), '-map', '0:a', '-map', '1:v', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '320k', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-id3v2_version', '3', '-metadata', `title=Rich Song ${n}`, '-metadata', 'artist=Test Artist', out],
      { stdio: 'ignore' },
    )
  })

type Row = { id: string; kind: string; size: number; light?: { id: string; size: number } }
const rows = async (page: Page) => (await api<{ files: Row[] }>(page, 'GET', '/api/index?since=0')).body.files

/** Bytes the service worker fetched, original and light apart. */
function trackBytes(page: Page) {
  const seen = { original: 0, light: 0 }
  page.context().on('response', (r) => {
    const m = /\/api\/files\/[^/]+\/(light\/[^/]+\/)?chunks\/\d+$/.exec(new URL(r.url()).pathname)
    if (m) seen[m[1] ? 'light' : 'original'] += Number(r.headers()['content-length'] ?? 0)
  })
  return seen
}
test.beforeEach(({ page }) => {
  page.on('console', (m) => m.text().startsWith('[light]') && console.log(m.text()))
})
const position = (p: Page) => p.getByLabel('Position in the track').filter({ visible: true }).first()
const goTo = (p: Page, name: string) => p.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).first().getByRole('link', { name, exact: true }).click()

test('a song gets a light copy, a phone plays that one, and the switch goes back to the original', async ({ page, server, browser, browserName, viewport, userAgent, isMobile, hasTouch }) => {
  test.skip(!more.hasFfmpeg, 'needs ffmpeg')
  test.setTimeout(180_000)
  await setSmallerPref(page, 'keep')
  await setUpAdmin(page, server, admin)
  await addFiles(page, [song(1)])
  // made in the background, from the file at hand
  await expect.poll(async () => (await rows(page))[0]?.light?.size ?? 0, { timeout: 90_000 }).toBeGreaterThan(0)
  const [row] = await rows(page)
  expect(row!.light!.size).toBeLessThan(row!.size * 0.4)
  expect(row!.light!.size).toBeGreaterThan(2_000_000) // four minutes at about 96 kbit/s, not silence

  const context = await browser.newContext({ baseURL: server.url, viewport, userAgent, isMobile, hasTouch }) // a fresh device
  const p = await context.newPage()
  await login(p, admin)
  const seen = trackBytes(p)
  await goTo(p, 'Music')
  await p.getByRole('button', { name: 'Play Rich Song 1' }).click()
  await expect.poll(() => p.evaluate(() => navigator.mediaSession?.playbackState), { timeout: 30_000 }).toBe('playing')
  if (isMobile) {
    await p.getByRole('button', { name: 'Open the player' }).click()
    await expect(p.getByTestId('np-title')).toHaveText('Rich Song 1')
    await expect(p.getByTestId('now-playing').locator('img')).toBeVisible() // the light copy carries the cover too
  }
  const less = p.getByRole('button', { name: 'Use less data' }).filter({ visible: true })
  await expect(less).toHaveAttribute('aria-pressed', String(!!isMobile)) // on by itself on a phone only
  if (!isMobile) await less.click()
  await expect.poll(async () => Number(await position(p).inputValue()), { timeout: 20_000 }).toBeGreaterThan(1)
  if (shots) {
    if (!isMobile) await less.hover()
    await p.waitForTimeout(700)
    await p.screenshot({ path: `${shots}/player-${test.info().project.name}.png` })
  }
  if (isMobile && browserName === 'chromium') {
    // the whole song for a third of the data, and not one byte of the original
    await position(p).fill('230')
    await p.waitForTimeout(2000)
    expect(seen.original).toBe(0)
    expect(seen.light).toBe(row!.light!.size + 28)
  }

  // the original takes over from the same place
  await position(p).fill('120')
  await less.click()
  await expect(less).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(async () => Number(await position(p).inputValue()), { timeout: 20_000 }).toBeGreaterThan(120)
  expect(Number(await position(p).inputValue())).toBeLessThan(150)
  await expect.poll(() => p.evaluate(() => navigator.mediaSession?.playbackState)).toBe('playing')
  if (browserName === 'chromium') await expect.poll(() => seen.original).toBeGreaterThan(0)
  await context.close()
})

test('Settings makes them for what is already there', async ({ page, isMobile }) => {
  test.skip(!more.hasFfmpeg, 'needs ffmpeg')
  test.setTimeout(180_000)
  await setSmallerPref(page, 'keep')
  // a browser that did not make them while adding (its converter is away)
  await page.addInitScript(() => {
    if (sessionStorage.getItem('no-audio-decoder')) Reflect.deleteProperty(window, 'AudioDecoder')
  })
  await login(page, admin)
  await page.evaluate(() => sessionStorage.setItem('no-audio-decoder', '1'))
  await page.reload()
  await addFiles(page, [song(2), song(3)])
  await page.waitForTimeout(1500)
  expect((await rows(page)).filter((r) => !r.light)).toHaveLength(2)
  await page.evaluate(() => sessionStorage.removeItem('no-audio-decoder'))
  await page.goto('/settings')
  if (isMobile) {
    await expect(page.getByText('2 to make, from a computer')).toBeVisible()
    await page.getByText('Light copies').scrollIntoViewIfNeeded()
    if (shots) await page.screenshot({ path: `${shots}/settings-${test.info().project.name}.png` })
    return
  }
  await expect(page.getByText('2 to make')).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/settings-${test.info().project.name}.png` })
  await page.getByRole('button', { name: 'Make the light copies' }).click()
  await expect(page.getByText(/of 2\. Keep Vault open\./)).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/settings-running-${test.info().project.name}.png` })
  await expect(page.getByText('All 3 ready')).toBeVisible({ timeout: 120_000 })
  expect((await rows(page)).every((r) => r.light)).toBe(true)
})

test('a video plays from its light copy, and goes back to the original at the same moment', async ({ page, isMobile }) => {
  test.skip(!more.hasFfmpeg, 'needs ffmpeg')
  test.skip(!!isMobile, 'a phone leaves videos to a computer')
  test.setTimeout(180_000)
  await setSmallerPref(page, 'keep')
  await login(page, admin)
  const h264 = await page.evaluate(async () => typeof VideoEncoder !== 'undefined' && (await VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width: 854, height: 480, bitrate: 800_000 })).supported)
  test.skip(!h264, 'this browser has no H.264 encoder')
  await addFiles(page, [more.mp4Large('boat.mp4', 20)])
  await expect.poll(async () => (await rows(page)).find((r) => r.kind === 'video')?.light?.size ?? 0, { timeout: 120_000 }).toBeGreaterThan(0)
  const v = (await rows(page)).find((r) => r.kind === 'video')!
  expect(v.light!.size).toBeLessThan(v.size * 0.25)

  await openFile(page, 'boat.mp4')
  const video = page.locator('video').first()
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoHeight)).toBe(1080)
  const less = page.getByRole('button', { name: 'Use less data' }).filter({ visible: true }).first()
  await less.click()
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoHeight)).toBe(480)
  await video.evaluate((el: HTMLVideoElement) => void (el.currentTime = 8))
  await page.waitForTimeout(500)
  if (shots) {
    await less.hover()
    await page.waitForTimeout(700)
    await page.screenshot({ path: `${shots}/video-${test.info().project.name}.png` })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${shots}/video-1024-${test.info().project.name}.png` })
    await page.setViewportSize({ width: 1280, height: 720 })
  }
  await less.click()
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoHeight)).toBe(1080)
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => Math.round(el.currentTime))).toBe(8)
  await closeViewerAndSheets(page)
})
