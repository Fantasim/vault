import { expect, member, setUpAdmin, withServer } from '../support/app'
import { addFiles, fileButton, login, longPress, setSmallerPref } from '../support/media'
import * as more from '../fixtures/more'
import type { Page } from '@playwright/test'

const test = withServer()
const admin = member('louis')

const needFfmpeg = !more.hasFfmpeg

/** Clicks a link of the app (no page reload: music must keep playing). */
async function goTo(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).first().getByRole('link', { name, exact: true }).click()
}

async function playbackState(page: Page): Promise<string | undefined> {
  return page.evaluate(() => navigator.mediaSession?.playbackState)
}

async function mediaTitle(page: Page): Promise<string | undefined> {
  return page.evaluate(() => navigator.mediaSession?.metadata?.title ?? undefined)
}

test('seed: dated photos, a video and a folder of music', async ({ page, server }) => {
  test.skip(needFfmpeg, 'ffmpeg is needed for the photo and video fixtures')
  test.setTimeout(180_000)
  await setSmallerPref(page, 'keep')
  await setUpAdmin(page, server, admin)
  await addFiles(page, [
    more.ffJpeg('IMG_july.jpg', 640, 480, { noise: 8, seed: 11, taken: '2026:07:14 18:42:00' }),
    more.ffJpeg('IMG_june.jpg', 640, 480, { noise: 8, seed: 12, taken: '2026:06:02 09:15:00' }),
    more.ffJpeg('IMG_christmas.jpg', 640, 480, { noise: 8, seed: 13, taken: '2025:12:25 20:00:00' }),
    more.webm('clip.webm', 4),
  ])
  // a folder with three tracks
  await page.getByRole('button', { name: 'New folder' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Piano')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('link', { name: 'Open folder Piano' }).click()
  await expect(page.getByRole('heading', { name: 'Piano' }).first()).toBeVisible()
  await addFiles(page, [
    more.mp3Tagged('01.mp3', 'First Song', 'Erik Satie', 'Gymnopédies'),
    more.mp3Tagged('02.mp3', 'Second Song', 'Erik Satie', 'Gymnopédies'),
    more.mp3Tagged('03.mp3', 'Third Song', 'Claude Debussy', 'Suite bergamasque'),
  ])
  await expect(fileButton(page, '03.mp3')).toBeVisible()
})

test('Photos lists photos and videos from every folder by date, with month headers, newest first', async ({ page }) => {
  test.skip(needFfmpeg, 'needs the seed')
  await login(page, admin)
  await goTo(page, 'Photos')
  await expect(page.getByRole('heading', { name: 'Photos', level: 1 }).first()).toBeAttached()
  const grid = page.getByTestId('photos-grid')
  await expect(grid.getByRole('button', { name: /^Photo IMG_july\.jpg/ })).toBeVisible()
  const heads = await grid.getByRole('heading', { level: 2 }).allInnerTexts()
  // a month header is its name and, on its own line, how many it holds
  const labels = heads.map((h) => h.replace(/\s+\d+\s*$/, '').trim())
  expect(labels).toContain('July 2026')
  expect(labels).toContain('June 2026')
  expect(labels).toContain('December 2025')
  expect(labels.indexOf('July 2026')).toBeLessThan(labels.indexOf('June 2026'))
  expect(labels.indexOf('June 2026')).toBeLessThan(labels.indexOf('December 2025'))
  await expect(grid.getByRole('heading', { name: /July 2026/ })).toContainText('1') // one photo that month
})

test('the filter shows only photos or only videos', async ({ page }) => {
  test.skip(needFfmpeg, 'needs the seed')
  await login(page, admin)
  await goTo(page, 'Photos')
  const show = page.getByRole('radiogroup', { name: 'Show' })
  await show.getByRole('radio', { name: 'Videos' }).click()
  await expect(page.getByRole('button', { name: /^Video clip\.webm/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Photo IMG_/ })).toHaveCount(0)
  await show.getByRole('radio', { name: 'Photos' }).click()
  await expect(page.getByRole('button', { name: /^Photo IMG_july\.jpg/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Video / })).toHaveCount(0)
})

test('selecting a photo offers Download, Move and Delete; Delete can be undone', async ({ page, isMobile }) => {
  test.skip(needFfmpeg, 'needs the seed')
  await login(page, admin)
  await goTo(page, 'Photos')
  const photo = page.getByRole('button', { name: /^Photo IMG_christmas\.jpg/ })
  await expect(photo).toBeVisible()
  if (isMobile) await longPress(page, photo) // a long press selects on a phone
  else await page.getByRole('checkbox', { name: 'Select IMG_christmas.jpg' }).click({ force: true })
  const bar = page.getByRole('toolbar', { name: 'Selected photos' })
  await expect(bar).toContainText('1 selected')
  await expect(bar.getByRole('button', { name: 'Download' })).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Move to…' })).toBeVisible()
  await bar.getByRole('button', { name: 'Delete' }).click()
  await expect(photo).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: /^Photo IMG_christmas\.jpg/ })).toBeVisible()
})

test('a photo from the Photos view opens in the gallery and steps through the dated list', async ({ page }) => {
  test.skip(needFfmpeg, 'needs the seed')
  await login(page, admin)
  await goTo(page, 'Photos')
  await page.getByRole('button', { name: /^Photo IMG_july\.jpg/ }).click()
  await expect(page.getByTestId('gallery-header')).toContainText('IMG_july.jpg')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('gallery-header')).not.toContainText('IMG_july.jpg')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a folder of music is a playlist; play, next, shuffle, repeat and queue work, and it keeps playing across screens', async ({ page, isMobile }) => {
  test.skip(needFfmpeg || isMobile, 'seeded by the video run; the phone has its own test below')
  await login(page, admin)
  await goTo(page, 'Music')
  await page.getByRole('navigation', { name: 'Playlists' }).getByRole('button', { name: /Piano/ }).click()
  const section = page.getByRole('region', { name: 'Piano' })
  await expect(section.getByText('First Song')).toBeVisible()
  await expect(section.getByText('Erik Satie').filter({ visible: true }).first()).toBeVisible()
  await section.getByRole('button', { name: 'Play First Song' }).click()
  const bar = page.getByTestId('player-bar')
  await expect(bar).toBeVisible()
  await expect.poll(() => mediaTitle(page)).toBe('First Song')
  await expect.poll(() => playbackState(page)).toBe('playing')
  // time really moves on (the audio is decoded and played, not just selected)
  await expect.poll(async () => Number(await bar.getByLabel('Position in the track').inputValue()), { timeout: 20_000 }).toBeGreaterThan(0)

  // it keeps playing when the member goes elsewhere (no reload)
  await goTo(page, 'Photos')
  await expect(page.getByRole('heading', { name: 'Photos', level: 1 }).first()).toBeAttached()
  await expect(bar).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect.poll(() => playbackState(page)).toBe('playing')

  await bar.getByRole('button', { name: 'Next track' }).click()
  await expect.poll(() => mediaTitle(page)).toBe('Second Song')
  await bar.getByRole('button', { name: 'Previous track' }).click()
  await expect.poll(() => mediaTitle(page)).toBe('First Song')

  const shuffle = bar.getByRole('button', { name: /^Shuffle/ })
  await expect(shuffle).toHaveAttribute('aria-pressed', 'false')
  await shuffle.click()
  await expect(shuffle).toHaveAttribute('aria-pressed', 'true')
  await shuffle.click()
  const repeat = bar.getByRole('button', { name: /^Repeat/ })
  const before = await repeat.getAttribute('aria-label')
  await repeat.click()
  expect(await repeat.getAttribute('aria-label')).not.toBe(before)
  expect(await repeat.getAttribute('aria-label')).toMatch(/Repeat/)

  await bar.getByRole('button', { name: 'Pause' }).click()
  await expect.poll(() => playbackState(page)).toBe('paused')
})

test('add to queue puts a track under Up next', async ({ page, isMobile }) => {
  test.skip(needFfmpeg || isMobile, 'desktop layout shows Up next beside the list')
  await login(page, admin)
  await goTo(page, 'Music')
  await page.getByRole('navigation', { name: 'Playlists' }).getByRole('button', { name: /Piano/ }).click()
  const section = page.getByRole('region', { name: 'Piano' })
  await section.getByRole('button', { name: 'Play First Song' }).click()
  await section.getByRole('button', { name: 'More for Third Song' }).click()
  await page.getByRole('menuitem', { name: 'Add to queue' }).click()
  // "Add to queue" puts the track at the END of the queue: the playlist goes on (Second Song, Third Song), then the queued one
  // the queue is opened from the player bar (its "Up next" button); a paused track cannot move on while it is read
  const bar = page.getByRole('region', { name: 'Music player' })
  await bar.getByRole('button', { name: 'Pause' }).click()
  await bar.getByRole('button', { name: 'Up next' }).click()
  await expect(page.getByRole('dialog', { name: 'Up next' })).toBeVisible()
  // the rows are read in the page itself (a title, then its length): Firefox's headless build crashed on a locator read of this list
  const titles = () => page.evaluate(() => [...document.querySelectorAll('[role=dialog] li')].map((li) => (li as HTMLElement).innerText.split('\n')[0]))
  await expect.poll(titles).toEqual(['Second Song', 'Third Song', 'Third Song'])
})

test('on a phone the mini player sits above the tab bar and opens a full Now playing screen', async ({ page, isMobile }) => {
  test.skip(needFfmpeg || !isMobile, 'phone layout')
  await login(page, admin)
  await goTo(page, 'Music')
  await page.getByRole('button', { name: /Piano/ }).first().click()
  await page.getByRole('button', { name: 'Play First Song' }).click()
  const mini = page.getByTestId('mini-player')
  await expect(mini).toBeVisible()
  const tabs = page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).first()
  const miniBox = (await mini.boundingBox())!
  const tabsBox = (await tabs.boundingBox())!
  expect(miniBox.y + miniBox.height).toBeLessThanOrEqual(tabsBox.y + 1)
  await page.getByRole('button', { name: 'Open the player' }).click()
  const full = page.getByRole('dialog')
  await expect(full.getByText('Now playing')).toBeVisible()
  await expect(full.getByTestId('np-title')).toHaveText('First Song')
  await page.getByRole('button', { name: 'Close the player' }).click()
  await expect(mini).toBeVisible()
})
