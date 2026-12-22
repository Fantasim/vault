import { execFileSync } from 'node:child_process'
import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, login, setSmallerPref, trackChunkReads } from '../support/media'
import * as more from '../fixtures/more'

const test = withServer()
const admin = member('louis')
const TRACKS = 4

/** Five minutes at 160 kbit/s: 6 MB, two pieces. A path: Playwright takes no more than 50 MB of bytes. */
const song = (n: number) =>
  more.cachedPath(`long-${n}.mp3`, (out) => {
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `sine=frequency=${200 + n * 20}:duration=300`, '-c:a', 'libmp3lame', '-b:a', '160k', '-id3v2_version', '3', '-metadata', `title=Long Song ${n}`, '-metadata', 'artist=Test Artist', out], { stdio: 'ignore' })
  })

// What the music costs in data (it is played on phones, away from Wi-Fi). Every piece is 4 MB.
test('listing the music reads no song, and playing one reads only that one', async ({ page, server, browser, browserName, viewport, userAgent, isMobile, hasTouch }) => {
  test.skip(!more.hasFfmpeg, 'needs ffmpeg')
  test.skip(browserName !== 'chromium', "only Chromium reports the service worker's requests")
  await setSmallerPref(page, 'keep')
  await setUpAdmin(page, server, admin)
  await addFiles(page, Array.from({ length: TRACKS }, (_, i) => song(i + 1)))

  const context = await browser.newContext({ baseURL: server.url, viewport, userAgent, isMobile, hasTouch }) // a fresh device
  const p = await context.newPage()
  await login(p, admin)
  const chunks = trackChunkReads(p)
  await p.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).first().getByRole('link', { name: 'Music', exact: true }).click()
  await expect(p.getByRole('button', { name: 'Play Long Song 1' })).toBeVisible() // the title from its tags, not "track-1"
  await expect(p.getByText('Test Artist').first()).toBeVisible()
  await expect(p.getByText('4 tracks · 20 min')).toBeVisible()
  await p.waitForTimeout(3000) // anything read in the background would show by now
  expect(chunks.reads).toEqual([])

  await p.getByRole('button', { name: 'Play Long Song 1' }).click()
  await expect.poll(() => p.evaluate(() => navigator.mediaSession?.playbackState)).toBe('playing')
  await p.waitForTimeout(5000)
  expect(new Set(chunks.reads.map((r) => r.file)).size).toBe(1) // not the next song: this one may be stopped or skipped
  expect(chunks.reads.length).toBeLessThanOrEqual(2)

  // near its end the next one is fetched, so it follows without a gap
  if (isMobile) await p.getByRole('button', { name: 'Open the player' }).click()
  const slider = p.getByLabel('Position in the track').filter({ visible: true }).first()
  await slider.fill('290')
  await expect.poll(() => new Set(chunks.reads.map((r) => r.file)).size, { timeout: 20_000 }).toBe(2)
  await context.close()
})
